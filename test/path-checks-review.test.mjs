// Review follow-ups: an unread file is never a pass, pattern-only contracts,
// folder settings, and local pages. Every file is made up in a temp folder.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.RAVEN_NO_USAGE_LOG = '1';
process.env.RAVEN_NO_UPDATE_CHECK = '1';
process.env.RAVEN_NO_DAILY_DIGEST = '1';
delete process.env.RAVEN_ALLOWED_DIRS;

const here = path.dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(path.join(tmpdir(), 'raven-review-'));
const project = path.join(root, 'project');
const outside = path.join(root, 'outside');
const startCwd = process.cwd();
const SECRET = 'SECRET-outside-value';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const url = (file) => pathToFileURL(file).href;
const html = (body) => '<!doctype html><html lang="en"><head><title>t</title></head><body>' + body + '</body></html>';

mkdirSync(project);
mkdirSync(outside);
writeFileSync(path.join(project, 'sample.js'), 'const count = 4;\n');
writeFileSync(path.join(project, 'shot.png'), PNG);
writeFileSync(path.join(outside, 'shot.png'), PNG);
writeFileSync(path.join(outside, 'secret.html'), html('<h1>' + SECRET + '</h1>'));
writeFileSync(path.join(outside, 'secret.css'), 'h1{color:red}');
writeFileSync(path.join(project, 'style.css'), 'h1{color:#111}');
writeFileSync(path.join(project, 'ok.html'), html('<link rel="stylesheet" href="style.css"><h1>Hello</h1>'));
writeFileSync(path.join(project, 'frame.html'), html('<iframe src="../outside/secret.html"></iframe>'));
writeFileSync(path.join(project, 'asset.html'), html('<link rel="stylesheet" href="../outside/secret.css"><h1>Hi</h1>'));
writeFileSync(path.join(project, 'jump.html'), html('<script>location.replace("../outside/secret.html")</script>'));
writeFileSync(path.join(project, 'later.html'), html('<h1>a</h1><script>setTimeout(function(){location="../outside/secret.html"},50)</script>'));
symlinkSync(path.join(outside, 'secret.html'), path.join(project, 'link.html'));
symlinkSync(path.join(outside, 'DESIGN.md'), path.join(project, 'DESIGN.md'));

let client;
let server;
let web;
let webUrl;

before(async () => {
  process.env.RAVEN_TASTE_HOME = path.join(root, 'taste');
  process.chdir(project);
  const { buildServer } = await import('../dist/index.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  server = buildServer({});
  client = new Client({ name: 'path-checks-review', version: '1.0.0' }, { capabilities: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  web = createServer((req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { location: url(path.join(outside, 'secret.html')) }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(html('<h1>Web page</h1>'));
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  webUrl = 'http://127.0.0.1:' + web.address().port;
});

after(async () => {
  await client.close();
  await server.close();
  await new Promise((resolve) => web.close(resolve));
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

// ── An unread file is never a positive result ────────────────────────────────

test('audit_asset_integrity: unread is inconclusive, not clean', async () => {
  const r = await call('audit_asset_integrity', { image_paths: [path.join(outside, 'shot.png'), 'nope.png'] });
  assert.deepEqual(r.json.results.map((x) => x.verdict), ['inconclusive', 'inconclusive']);
});

test('audit_device_frame: the summary says what was not analysed', async () => {
  const r = await call('audit_device_frame', { edge_frames: [{ label: 'e', frame: path.join(outside, 'shot.png') }] });
  assert.match(r.json.summary, /1 not analysed.*not a clean result/);
});

test('audit_contract: an unread file blocks even when nothing is missing from it', async () => {
  const r = await call('audit_contract', {
    contract_spec: { mode: 'tokens', fields: ['count'] },
    file_paths: [path.join(outside, 'secret.html')],
  });
  assert.equal(r.json.verdict, 'BLOCK');
  assert.match(r.json.block_reasons.join(), /not checked/);
});

for (const [label, args] of [
  ['refused images', { surface: 'diff', nodes: { asset_integrity: { image_paths: [path.join(outside, 'shot.png')] } } }],
  ['refused device frames', { surface: 'ios', nodes: { edge_frames: [{ label: 'e', frame: path.join(outside, 'shot.png') }] } }],
  ['a refused local page', { surface: 'web', url: url(path.join(outside, 'secret.html')) }],
]) {
  test('audit: no grade for ' + label, async () => {
    const r = await call('audit', args);
    assert.equal(r.json.summary.grade, 'N/A', r.text.slice(0, 600));
    assert.doesNotMatch(r.json.next, /No failures|No applicable/);
  });
}

test('review_diff and polish_diff: a dangling DESIGN.md link is refused, not skipped', async () => {
  const diff = 'diff --git a/x.css b/x.css\n--- a/x.css\n+++ b/x.css\n@@ -0,0 +1 @@\n+a{color:#111}\n';
  for (const name of ['review_diff', 'polish_diff']) {
    const r = await call(name, { diff, project });
    assert.ok(r.isError, name + ' ' + r.text.slice(0, 200));
  }
});

// ── Pattern-only contract ────────────────────────────────────────────────────

test('a spec with only schemaVersionPattern checks the version', async () => {
  const missing = await call('audit_contract', { contract_spec: { schemaVersionPattern: 'version=(v[0-9]+)' }, file_paths: ['sample.js'] });
  assert.equal(missing.json.verdict, 'BLOCK');
  assert.equal(missing.json.mode, 'envelope');
  const empty = await call('audit_contract', { contract_spec: { tokens: [], schemaVersionPattern: 'version=(v[0-9]+)' }, file_paths: ['sample.js'] });
  assert.equal(empty.json.verdict, 'BLOCK');
  const found = await call('audit_contract', { contract_spec: { schemaVersionPattern: 'count = ([0-9])' }, file_paths: ['sample.js'] });
  assert.equal(found.json.verdict, 'PASS');
});

test('tokens plus a pattern and no mode check both', async () => {
  const r = await call('audit_contract', { contract_spec: { tokens: ['count'], schemaVersionPattern: 'version=(v[0-9]+)' }, file_paths: ['sample.js'] });
  assert.equal(r.json.verdict, 'BLOCK');
  assert.match(r.json.block_reasons.join(), /missing schema version/);
});

// ── Folder settings ──────────────────────────────────────────────────────────

test('a folder that does not exist, or is a file, is named and widens nothing', async () => {
  const typo = path.join(root, 'outsdie');
  const file = path.join(outside, 'shot.png');
  process.env.RAVEN_ALLOWED_DIRS = [typo, file].join(path.delimiter);
  try {
    const r = await call('audit_contract', { contract_spec: { fields: ['x'] }, file_paths: [file] });
    assert.match(r.json.read_warnings[0], /outside the project folder/);
    assert.ok(r.json.read_warnings[0].includes('other than / and the home folder): ' + typo + ', ' + file), r.json.read_warnings[0]);
  } finally { delete process.env.RAVEN_ALLOWED_DIRS; }
});

test('--allowed-dirs adds folders, and an unfilled setting is ignored', async () => {
  const argv = process.argv;
  const check = () => call('audit_contract', { contract_spec: { fields: ['SECRET'] }, file_paths: [path.join(outside, 'secret.html')] });
  try {
    process.argv = [...argv, '--allowed-dirs', project, outside];
    assert.equal((await check()).json.verdict, 'PASS');
    process.argv = [...argv, '--allowed-dirs', '${user_config.allowed_dirs}'];
    const r = await check();
    assert.match(r.json.read_warnings[0], /outside the project folder/);
    assert.doesNotMatch(r.json.read_warnings[0], /user_config/);
  } finally { process.argv = argv; }
});

test('the extension offers a folder choice and README shows the setting', () => {
  const manifest = JSON.parse(readFileSync(path.join(here, '../manifest.json'), 'utf8'));
  assert.equal(manifest.user_config.allowed_dirs.type, 'directory');
  assert.equal(manifest.user_config.allowed_dirs.multiple, true);
  assert.deepEqual(manifest.server.mcp_config.args.slice(1), ['--allowed-dirs', '${user_config.allowed_dirs}']);
  assert.match(readFileSync(path.join(here, '../README.md'), 'utf8'), /"RAVEN_ALLOWED_DIRS": "\//);
});

// ── Local pages ──────────────────────────────────────────────────────────────

const RENDERERS = [
  ['audit_url', (u) => ({ url: u, })],
  ['audit_page', (u) => ({ url: u })],
  ['score_page', (u) => ({ url: u })],
  ['audit_contrast', (u) => ({ url: u })],
  ['audit_tap_targets', (u) => ({ url: u })],
  ['audit_typography', (u) => ({ url: u })],
  ['audit_responsive_visibility', (u) => ({ url: u })],
  ['audit_video_playback', (u) => ({ url: u })],
  ['talon_scan', (u) => ({ url: u })],
  ['design_gauntlet', (u) => ({ subject_url: u, reference_url: u })],
];

for (const [name, args] of RENDERERS) {
  test(name + ': a local page inside works, outside is refused', async () => {
    const ok = await call(name, args(url(path.join(project, 'ok.html'))));
    assert.ok(!ok.isError, ok.text.slice(0, 300));
    assert.doesNotMatch(ok.text, /outside the project folder|DID NOT RUN/);
    for (const file of [path.join(outside, 'secret.html'), path.join(project, 'link.html')]) {
      const r = await call(name, args(url(file)));
      assert.ok(r.isError, r.text.slice(0, 300));
      assert.match(r.text, /outside the project folder.*RAVEN_ALLOWED_DIRS/);
      assert.ok(!r.text.includes(SECRET));
    }
  });
}

for (const page of ['frame.html', 'asset.html', 'jump.html', 'later.html']) {
  test('a local page that loads from outside is refused: ' + page, async () => {
    for (const name of ['audit_page', 'audit_contrast', 'audit_url']) {
      // later.html leaves after load: only calls that outlast its timer see it.
      if (page === 'later.html' && name !== 'audit_page') continue;
      const r = await call(name, name === 'audit_url' ? { url: url(path.join(project, page)) } : { url: url(path.join(project, page)) });
      assert.ok(r.isError, name + ' ' + r.text.slice(0, 300));
      assert.match(r.text, /outside the project folder/);
      assert.ok(!r.text.includes(SECRET));
    }
  });
}

test('other local schemes are refused', async () => {
  const r = await call('audit_page', { url: 'view-source:' + url(path.join(outside, 'secret.html')) });
  assert.ok(r.isError);
  assert.match(r.text, /only http/);
  assert.ok(!r.text.includes(SECRET));
});

test('web addresses work as before, and a redirect cannot reach a file', async () => {
  const ok = await call('audit_page', { url: webUrl });
  assert.ok(!ok.isError, ok.text.slice(0, 300));
  const r = await call('audit_page', { url: webUrl + '/redirect' });
  assert.ok(r.isError);
  assert.ok(!r.text.includes(SECRET));
});

test('the browserless fallback follows the same rule', async () => {
  // Its own process: the browser location is read once, at import.
  const code = 'import {capturePage, verifyFindings} from ' + JSON.stringify(url(path.join(here, '../dist/capture.js'))) + ';' +
    'const u=' + JSON.stringify(url(path.join(outside, 'secret.html'))) + ';' +
    'for (const run of [() => capturePage(u), () => verifyFindings({url:u}, [{key:"k",kind:"issue",rule:"r",message:"m"}])]) {' +
    'try { console.log("RAN " + JSON.stringify(await run())) } catch (e) { console.log("REFUSED " + e.message) } }';
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code],
    { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(root, 'no-browsers') }, timeout: 20000 });
  assert.match(stdout, /^REFUSED .*outside the project folder/m);
  // Verification never opens it: its verdict stays inconclusive.
  assert.match(stdout, /^(REFUSED .*outside|RAN .*"inconclusive")[^\n]*$/m);
  assert.doesNotMatch(stdout, /confirmed|likely-artifact/);
  assert.ok(!stdout.includes(SECRET));
});

test('generate_mood_board: an image outside is skipped with the setting named', async () => {
  await call('create_taste_profile', { name: 'p', template: 'app' });
  await call('bind_taste_surface', { profile: 'p', project: 'proj', surface: 'app', design_notes: { color: 'dark' } });
  const r = await call('generate_mood_board', { profile: 'p', project: 'proj', image_paths: [path.join(outside, 'shot.png'), 'shot.png'] });
  assert.ok(!r.isError, r.text);
  const warnings = r.json.warnings.join('\n');
  assert.match(warnings, /outside the project folder.*RAVEN_ALLOWED_DIRS/);
  assert.equal((warnings.match(/outside the project folder/g) || []).length, 1);
});

test('design readers take the text from the checked file', async () => {
  const { readDesignMd } = await import('../dist/designmd.js');
  const { readSourceConfig, inventoryFromDesignMd } = await import('../dist/design-system-diff.js');
  const text = '---\ncolors:\n  ink: "#111111"\n---\nfrom the reader\n';
  assert.match(readDesignMd('never-opened.md', () => text).body, /from the reader/);
  assert.equal(readSourceConfig(project, () => '{"version":1}').version, 1);
  assert.equal(inventoryFromDesignMd('never-opened.md', () => text).tokens.length, 1);
});
