// Second review: one test per finding. Every file is made up in a temp folder.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// decision_import writes to a decision store; keep it out of the real ones.
process.env.RAVEN_DECISIONS_HOME = (await import('node:fs')).mkdtempSync((await import('node:os')).tmpdir() + '/raven-store-');
process.env.RAVEN_NO_USAGE_LOG = '1';
process.env.RAVEN_NO_UPDATE_CHECK = '1';
process.env.RAVEN_NO_DAILY_DIGEST = '1';
delete process.env.RAVEN_ALLOWED_DIRS;

const here = path.dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(path.join(tmpdir(), 'raven-second-'));
const project = path.join(root, 'project');
const outside = path.join(root, 'outside');
const startCwd = process.cwd();
const SECRET = 'SECRET-outside-value';
const url = (file) => pathToFileURL(file).href;
const html = (body) => '<!doctype html><html lang="en"><head><title>t</title></head><body>' + body + '</body></html>';
const design = (color) => '---\ncolors:\n  primary: "' + color + '"\n---\n# Fixture\n';
const run = promisify(execFile);
const safeUrl = new URL('../dist/safe-files.js', import.meta.url).href;

mkdirSync(path.join(project, 'sub'), { recursive: true });
mkdirSync(outside);
writeFileSync(path.join(outside, 'secret.html'), html('<h1>' + SECRET + '</h1>'));
writeFileSync(path.join(outside, 'DESIGN.md'), design('#bada55'));
writeFileSync(path.join(outside, 'font.otf'), 'OTTO' + 'x'.repeat(64));
writeFileSync(path.join(project, 'ok.html'), html('<h1>Hello</h1>'));
writeFileSync(path.join(project, 'popup.html'), html('<h1>a</h1><script>window.open("../outside/secret.html")</script>'));

let client;
let server;
let safe;

before(async () => {
  process.env.RAVEN_TASTE_HOME = path.join(root, 'taste');
  process.chdir(project);
  safe = await import(safeUrl);
  const { buildServer } = await import('../dist/index.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  server = buildServer({});
  client = new Client({ name: 'path-checks-second', version: '1.0.0' }, { capabilities: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
});

after(async () => {
  await client.close();
  await server.close();
  (await import('../dist/motion-session.js')).stopMotionSession?.();
  process.chdir(startCwd);
  rmSync(root, { recursive: true, force: true });
});

async function call(name, args) {
  const result = await client.callTool({ name, arguments: args });
  return { isError: !!result.isError, text: result.content.map((part) => part.text || '').join('\n') };
}

async function refused(name, args, pattern = /outside the project folder/) {
  const result = await call(name, args);
  assert.ok(result.isError, name + ' was not refused: ' + result.text.slice(0, 300));
  assert.match(result.text, pattern);
  assert.ok(!result.text.includes(SECRET));
  return result.text;
}

// A fresh process: settings are read from its own environment and arguments.
async function allows(target, { cwd = project, setting, args = [] } = {}) {
  const code = 'const s = await import(process.argv[1]); try { s.allowedPath(process.argv[2]); console.log("allowed"); } catch (e) { console.log(e.message); }';
  const env = { ...process.env };
  delete env.RAVEN_ALLOWED_DIRS;
  if (setting !== undefined) env.RAVEN_ALLOWED_DIRS = setting;
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', code, '--', safeUrl, target, ...args], { cwd, env });
  return stdout.trim();
}

test('open_motion_playground refuses a page outside the allowed folders', async () => {
  await refused('open_motion_playground', { html_path: path.join(outside, 'secret.html') });
});

test('a registered playground is checked again on reload', async () => {
  // The folder, not the file, is swapped: refusing a linked file alone does not catch this.
  const folder = path.join(project, 'plays');
  mkdirSync(folder);
  const file = path.join(folder, 'secret.html');
  writeFileSync(file, html('<h1>mine</h1>'));
  const opened = await call('open_motion_playground', { html_path: file });
  const address = opened.text.match(/http:\/\/127\.0\.0\.1:\d+\/p\/[A-Za-z0-9_-]+/)[0];
  assert.equal((await fetch(address)).status, 200);
  renameSync(folder, folder + '-old');
  symlinkSync(outside, folder);
  const again = await fetch(address);
  assert.ok(!(await again.text()).includes(SECRET));
});

test('a popup of a local page is held to the folder rule', async () => {
  await refused('audit_contrast', { url: url(path.join(project, 'popup.html')) }, /asked for a file Raven may not open/);
});

test('a font outside the allowed and font folders is refused before it is read', async () => {
  const timeline = JSON.parse(readFileSync(path.join(here, 'fixtures/motion/wordmark.json'), 'utf8'));
  timeline.fonts.wordmark.path = path.join(outside, 'font.otf');
  await refused('create_motion_playground', { timeline });
});

test('letter case and accents do not refuse a folder on macOS', { skip: process.platform !== 'darwin' }, async () => {
  writeFileSync(path.join(project, 'sub', 'a.txt'), 'a');
  assert.equal(await allows(path.join(root, 'PROJECT', 'sub', 'a.txt')), 'allowed');
  const accented = path.join(root, 'caf\u00e9');
  mkdirSync(accented);
  writeFileSync(path.join(accented, 'a.txt'), 'a');
  assert.equal(await allows(path.join(root, 'cafe\u0301', 'a.txt'), { setting: accented }), 'allowed');
});

test('audit gives no grade when no audit ran', async () => {
  const result = await call('audit', { surface: 'web', url: url(path.join(project, 'missing.html')) });
  const report = JSON.parse(result.text);
  assert.deepEqual(report.ran, []);
  assert.equal(report.summary.grade, 'N/A');
});

test('an address with leading spaces is checked like any other', () => {
  for (const lead of [' ', '\t', '\n ']) assert.throws(() => safe.assertPageUrl(lead + url(path.join(outside, 'secret.html'))), /outside the project folder/);
});

test('without a browser, a pipe and an oversized page are refused', { skip: process.platform === 'win32', timeout: 30000 }, async () => {
  execFileSync('mkfifo', [path.join(project, 'pipe.html')]);
  writeFileSync(path.join(project, 'big.html'), html('x'.repeat(3 * 1024 * 1024)));
  const code = 'const c = await import(process.argv[1]); try { await c.capturePage(process.argv[2]); console.log("captured"); } catch (e) { console.log(e.message); }';
  for (const [name, pattern] of [['pipe.html', /not a regular file/], ['big.html', /larger than 2 MB/]]) {
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', code, '--', new URL('../dist/capture.js', import.meta.url).href, url(path.join(project, name))],
      { cwd: project, env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(root, 'no-browsers') }, timeout: 8000 });
    assert.match(stdout, pattern, name);
  }
});

function repository(dir, message) {
  mkdirSync(dir, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { stdio: 'ignore' });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', message);
}

test('decision_import does not follow a .git pointer out of the folder', async () => {
  repository(path.join(outside, 'repo'), 'decided ' + SECRET);
  const pointed = path.join(project, 'pointed');
  mkdirSync(pointed);
  writeFileSync(path.join(pointed, '.git'), 'gitdir: ' + path.join(outside, 'repo', '.git') + '\n');
  writeFileSync(path.join(pointed, 'README.md'), '# We decided on blue\n');
  const result = await call('decision_import', { repo_path: pointed });
  assert.ok(!result.text.includes(SECRET), result.text.slice(0, 500));
});

test('decision_import does not read the history of a parent folder', async () => {
  const parent = path.join(root, 'parent');
  repository(parent, 'decided ' + SECRET);
  mkdirSync(path.join(parent, 'child'));
  writeFileSync(path.join(parent, 'child', 'README.md'), '# We decided on blue\n');
  process.chdir(path.join(parent, 'child'));
  try {
    const result = await call('decision_import', { repo_path: path.join(parent, 'child') });
    assert.ok(!result.text.includes(SECRET), result.text.slice(0, 500));
  } finally {
    process.chdir(project);
  }
});

test('the folder setting takes only absolute or ~/ folders, and names the rest', async () => {
  const target = path.join(outside, 'secret.html');
  assert.notEqual(await allows(target, { cwd: path.parse(root).root, setting: '.' }), 'allowed');
  assert.match(await allows(target, { setting: '../outside' }), /Ignored in RAVEN_ALLOWED_DIRS[^]*\.\.\/outside/);
  for (const wide of [path.parse(root).root, '~']) assert.match(await allows(target, { setting: wide }), /Ignored in RAVEN_ALLOWED_DIRS/);
  assert.notEqual(await allows(target, { args: ['--allowed-dirs', project, '--some-flag', outside] }), 'allowed');
});

test('the grab session stays on the DESIGN.md that was checked', async () => {
  const file = path.join(project, 'swap.md');
  writeFileSync(file, design('#111111'));
  const session = JSON.parse((await call('start_grab_session', { path: file })).text);
  try {
    const key = session.script_tag.match(/key=([a-f0-9]+)/)[1];
    unlinkSync(file);
    symlinkSync(path.join(outside, 'DESIGN.md'), file);
    const response = await fetch('http://127.0.0.1:' + session.port + '/tokens?key=' + key);
    assert.ok(!(await response.text()).includes('#bada55'));
  } finally {
    await call('stop_grab_session', {});
  }
});

test('DESIGN.md writes go through the caller\'s checked writer', async () => {
  const { initDesignMd } = await import('../dist/designmd.js');
  const written = [];
  await initDesignMd(path.join(project, 'new', 'DESIGN.md'), 'blank', { exists: () => false, mkdir: () => {}, write: (file) => written.push(file) });
  assert.equal(written.length, 1);
});

test('register_creative_asset says nothing about files outside the folder', async () => {
  const warnings = async (name) => JSON.parse((await call('register_creative_asset', { uri: path.join(outside, name), name: 'a', type: 'document' })).text).asset.warnings;
  const there = await warnings('secret.html');
  assert.ok(Array.isArray(there));
  assert.deepEqual(there, await warnings('not-there.html'));
});

test('the refusal names the Claude Desktop setting, and decision_import adds no prefix', async () => {
  const text = await refused('decision_import', { repo_path: outside });
  assert.match(text, /Folders Raven may open/);
  assert.doesNotMatch(text, /repo_path \//);
});

test('a folder is not opened as a page', async () => {
  await refused('audit_page', { url: url(path.join(project, 'sub')) }, /not a regular file/);
});

test('output folders and files must be allowed or Raven\'s own', async () => {
  await refused('create_motion_playground', { motif: 'keyfob', output_path: path.join(outside, 'out.html') });
  await refused('generate_mood_board', { profile: 'none', output_dir: path.join(outside, 'boards') }, /outside the project folder|not found|No /);
  await refused('generate_taste_portrait', { profile: 'none', output_dir: path.join(outside, 'portrait') }, /outside the project folder|not found|No /);
});
