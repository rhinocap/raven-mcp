// File and pattern inputs on the local tools: what may be opened, and how long a
// caller-supplied pattern may run. Every file here is made up in a temp folder.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

// decision_import writes to a decision store; keep it out of the real ones.
process.env.RAVEN_DECISIONS_HOME = (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/raven-store-');
process.env.RAVEN_NO_USAGE_LOG = '1';
process.env.RAVEN_NO_UPDATE_CHECK = '1';
process.env.RAVEN_NO_DAILY_DIGEST = '1';
delete process.env.RAVEN_ALLOWED_DIRS;

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(path.join(tmpdir(), 'raven-paths-'));
const project = path.join(root, 'project');
const outside = path.join(root, 'outside');
const taste = path.join(root, 'taste');
const SECRET = 'SECRET-outside-value';
const startCwd = process.cwd();

// 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

mkdirSync(path.join(project, 'sub'), { recursive: true });
mkdirSync(outside);
writeFileSync(path.join(project, 'a.swift'), 'let schemaVersion = "v2"\nlet userId = 1\n');
writeFileSync(path.join(project, 'b.js'), 'const schemaVersion = "v2"; const userId = 1;\n');
writeFileSync(path.join(project, 'big.txt'), 'userId\n' + 'x'.repeat(2 * 1024 * 1024));
writeFileSync(path.join(project, 'slow.txt'), 'a'.repeat(60) + '!');
writeFileSync(path.join(project, 'long.txt'), 'schemaVersion=' + 'z'.repeat(5000));
writeFileSync(path.join(project, 'DESIGN.md'), '---\ncolors:\n  ink: "#111111"\n---\nbody\n');
writeFileSync(path.join(project, 'shot.png'), PNG);
writeFileSync(path.join(project, 'fake.png'), SECRET);
writeFileSync(path.join(project, 'huge.png'), Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)]));
writeFileSync(path.join(outside, 'secret.txt'), 'userId ' + SECRET);
writeFileSync(path.join(outside, 'notes.md'), SECRET);
writeFileSync(path.join(outside, 'DESIGN.md'), SECRET);
writeFileSync(path.join(outside, 'shot.png'), PNG);
symlinkSync(path.join(outside, 'secret.txt'), path.join(project, 'leak.txt'));
symlinkSync(outside, path.join(project, 'leakdir'));
symlinkSync(path.join(outside, 'created.md'), path.join(project, 'dangling.md'));

let client;
let server;

before(async () => {
  process.env.RAVEN_TASTE_HOME = taste;
  process.chdir(project);
  const { buildServer } = await import('../dist/index.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  server = buildServer({});
  client = new Client({ name: 'path-checks', version: '1.0.0' }, { capabilities: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
});

after(async () => {
  await client.close();
  await server.close();
  process.chdir(startCwd);
  rmSync(root, { recursive: true, force: true });
});

async function call(name, args) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content[0].text;
  let json = null;
  try { json = JSON.parse(text); } catch (_e) { /* plain-text error */ }
  return { isError: result.isError === true, text, json };
}

async function withEnv(name, value, fn) {
  const old = process.env[name];
  process.env[name] = value;
  try { return await fn(); } finally {
    if (old === undefined) delete process.env[name]; else process.env[name] = old;
  }
}

const contract = (files, spec = { fields: ['userId'] }) => call('audit_contract', { contract_spec: spec, file_paths: files });

test('audit_contract: a normal check works, relative and absolute inside', async () => {
  const r = await contract(['a.swift', path.join(project, 'b.js')], { fields: ['userId'], schemaVersionPattern: 'schemaVersion = "([^"]+)"' });
  assert.equal(r.json.verdict, 'PASS');
  assert.deepEqual(r.json.read_warnings, []);
  assert.deepEqual(Object.values(r.json.cross_layer.schema_versions), ['v2', 'v2']);
});

for (const [label, file] of [
  ['an absolute path outside', path.join(outside, 'secret.txt')],
  ['".." out of the folder', '../outside/secret.txt'],
  ['".." through a subfolder', 'sub/../../outside/secret.txt'],
  ['a link that leads out', 'leak.txt'],
  ['a linked folder that leads out', 'leakdir/secret.txt'],
  ['a missing file outside', '../outside/nope.txt'],
  ['a Windows drive path', 'C:\\Windows\\win.ini'],
  ['a Windows UNC path', '\\\\host\\share\\secret.txt'],
  ['a device', '/dev/null'],
]) {
  test('audit_contract: not opened — ' + label, async () => {
    const r = await contract([file], { fields: ['userId'] });
    assert.equal(r.json.read_warnings.length, 1);
    assert.match(r.json.read_warnings[0], /outside the project folder/);
    assert.equal(r.json.verdict, 'BLOCK');
    assert.ok(!r.text.includes(SECRET));
  });
}

test('audit_contract: missing file inside, folder, and a file above 2 MB are refused', async () => {
  const r = await contract(['nope.txt', 'sub', 'big.txt']);
  assert.match(r.json.read_warnings[0], /ENOENT/);
  assert.match(r.json.read_warnings[1], /not a regular file/);
  assert.match(r.json.read_warnings[2], /2 MB/);
  assert.equal(r.json.verdict, 'BLOCK');
});

test('audit_contract: RAVEN_ALLOWED_DIRS adds a folder', async () => {
  await withEnv('RAVEN_ALLOWED_DIRS', outside, async () => {
    const r = await contract(['../outside/secret.txt']);
    assert.deepEqual(r.json.read_warnings, []);
    assert.equal(r.json.verdict, 'PASS');
  });
});

test('audit_contract: a server started in "/" or the home folder has no project folder', async () => {
  for (const cwd of ['/', (await import('node:os')).homedir()]) {
    process.chdir(cwd);
    try {
      const r = await contract([path.join(project, 'a.swift')]);
      assert.match(r.json.read_warnings[0], /outside the project folder.*RAVEN_ALLOWED_DIRS/);
    } finally { process.chdir(project); }
  }
});

test('schemaVersionPattern: a slow pattern is stopped with a clear message', async () => {
  // In a child with a deadline, so the unfixed code fails instead of hanging.
  const code = 'import {auditContract} from ' + JSON.stringify(pathToFileURL(path.join(here, '../dist/contract.js')).href) +
    ';try{auditContract({mode:"envelope",schemaVersionPattern:"^(a+)+$"},[{path:"x",content:"a".repeat(60)+"!"}]);console.log("RAN")}catch(e){console.log(e.message)}';
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', code], { timeout: 8000 });
  assert.match(stdout, /more than 250 ms.*stopped/);
});

test('schemaVersionPattern: at most 200 characters', async () => {
  const r = await contract(['a.swift'], { mode: 'envelope', schemaVersionPattern: 'a'.repeat(201) });
  assert.ok(r.isError);
  assert.match(r.text, /200 characters/);
});

test('schemaVersionPattern: at most 64 characters of a match come back', async () => {
  const r = await contract(['long.txt'], { mode: 'envelope', schemaVersionPattern: '([\\s\\S]*)' });
  assert.equal(r.json.cross_layer.schema_versions['long.txt'].length, 64);
  assert.equal(r.json.layers[0].schema_version.length, 64);
  assert.ok(!r.text.includes('z'.repeat(65)));
});

test('schemaVersionPattern: versions that differ after 64 characters still differ', async () => {
  const { auditContract } = await import('../dist/contract.js');
  const r = auditContract({ mode: 'envelope', schemaVersionPattern: 'v=(\\S+)' }, [
    { path: 'a', content: 'v=' + 'q'.repeat(70) + '1' },
    { path: 'b', content: 'v=' + 'q'.repeat(70) + '2' },
  ]);
  assert.equal(r.verdict, 'BLOCK');
});

const bind = (url) => call('bind_taste_surface', { profile: 'p', project: 'proj', surface: 'app', references: [{ url }] });

test('bind_taste_surface: screenshot references', async (t) => {
  await call('create_taste_profile', { name: 'p', template: 'app' });
  const ok = await bind('shot.png');
  assert.ok(ok.json.binding.references[0].traits, ok.text);
  for (const [label, url, message] of [
    ['outside', path.join(outside, 'shot.png'), /outside the project folder.*RAVEN_ALLOWED_DIRS/],
    ['not a PNG', 'fake.png', /not a PNG/],
    ['too large', 'huge.png', /20 MB/],
  ]) {
    await t.test(label, async () => {
      const r = await bind(url);
      assert.ok(r.json, r.text);
      assert.match((r.json.warnings || []).join('\n'), message);
      assert.equal(r.json.binding.references[0].traits, undefined);
    });
  }
  await t.test('file: and other local schemes are rejected without opening them', async () => {
    for (const url of [pathToFileURL(path.join(outside, 'secret.txt')).href, 'view-source:file:///etc/hosts']) {
      const started = Date.now();
      const r = await bind(url);
      assert.match(r.text, /must be (a valid|an) http/);
      // Opening it meant launching a browser first.
      assert.ok(Date.now() - started < 500);
    }
  });
  await t.test('a named folder allows a screenshot elsewhere', async () => {
    await withEnv('RAVEN_ALLOWED_DIRS', outside, async () => {
      const r = await bind(path.join(outside, 'shot.png'));
      assert.ok(r.json.binding.references[0].traits, r.text);
    });
  });
});

test('audit_asset_integrity and audit_device_frame: inside only', async () => {
  const out = path.join(outside, 'shot.png');
  const a = await call('audit_asset_integrity', { image_paths: [out, 'huge.png', 'shot.png'] });
  assert.match(a.json.results[0].warnings.join(), /outside the project folder/);
  assert.match(a.json.results[1].warnings.join(), /20 MB/);
  assert.doesNotMatch(a.json.results[2].warnings.join(), /outside|Could not read/);
  const d = await call('audit_device_frame', {
    clips: [{ label: 'c', first_frame: out, last_frame: out }],
    edge_frames: [{ label: 'e', frame: out }],
  });
  assert.match(d.json.clips[0].warnings.join(), /outside the project folder/);
  assert.match(d.json.edge_frames[0].reason, /outside the project folder/);
});

test('decision_import: repository inside only, and patterns are bounded', async () => {
  const bad = await call('decision_import', { repo_path: outside });
  assert.ok(bad.isError);
  assert.match(bad.text, /outside the project folder/);
  assert.ok(!bad.text.includes(SECRET));
  const long = await call('decision_import', { repo_path: project, doc_globs: ['a'.repeat(201)] });
  assert.ok(long.isError);
  assert.match(long.text, /200 characters/);
  writeFileSync(path.join(project, 'sub', 'a'.repeat(120) + '.md'), 'x');
  const started = Date.now();
  const slow = await call('decision_import', { repo_path: project, doc_globs: ['sub/' + '*a'.repeat(12) + '*b'] });
  assert.ok(slow.isError, slow.text.slice(0, 200));
  assert.match(slow.text, /more than 250 ms.*stopped/);
  assert.ok(Date.now() - started < 5000);
});

test('design tools: a DESIGN.md inside works', async () => {
  assert.equal((await call('read_design_md', { path: 'DESIGN.md' })).isError, false);
  assert.equal((await call('inventory_design_system', { design_file_path: 'DESIGN.md' })).isError, false);
  assert.equal((await call('configure_design_system_source', { project_dir: project, source_kind: 'design-file' })).isError, false);
  assert.equal((await call('diff_design_system', { project_dir: project })).isError, false);
});

test('design tools: nothing outside is read or written', async () => {
  const out = path.join(outside, 'DESIGN.md');
  const diff = 'diff --git a/x.css b/x.css\n--- a/x.css\n+++ b/x.css\n@@ -0,0 +1 @@\n+a{color:#111}\n';
  mkdirSync(path.join(project, 'escape'), { recursive: true });
  const calls = [
    ['read_design_md', { path: out }],
    ['read_design_md', { path: path.join(outside, 'notes.md') }],
    ['inventory_design_system', { design_file_path: out }],
    ['diff_design_system', { design_file_path: out }],
    ['diff_design_system', { project_dir: outside }],
    ['inventory_design_system', { project_dir: outside }],
    ['configure_design_system_source', { project_dir: outside, source_kind: 'design-file' }],
    ['init_design_md', { path: path.join(outside, 'new.md'), from: 'blank' }],
    ['init_design_md', { path: 'dangling.md', from: 'blank' }],
    ['update_design_md', { path: out, set: { group: 'colors', name: 'ink', value: '#000' } }],
    ['review_diff', { diff, project: outside }],
    ['polish_diff', { diff, project: outside }],
    ['map_reference_to_tokens', { captured: { color: '#111' }, design_file_path: out }],
    ['start_grab_session', { path: out }],
  ];
  for (const [name, args] of calls) {
    const r = await call(name, args);
    assert.ok(r.isError, name + ' ' + r.text.slice(0, 200));
    assert.match(r.text, /outside the project folder/, name);
    assert.ok(!r.text.includes(SECRET), name);
  }
  assert.ok(!existsSync(path.join(outside, 'new.md')));
  assert.ok(!existsSync(path.join(outside, 'created.md')));
  assert.ok(!existsSync(path.join(outside, '.raven')));
});

test('a configured design-system source cannot point outside', async () => {
  await call('configure_design_system_source', { project_dir: project, source_kind: 'design-file', design_file_path: '../outside/DESIGN.md' });
  for (const name of ['inventory_design_system', 'diff_design_system']) {
    const r = await call(name, { project_dir: project });
    assert.match(r.text, /outside the project folder/, name);
  }
});
