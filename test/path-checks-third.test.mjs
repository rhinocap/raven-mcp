// Third review: messages the user can act on, relative worktree pointers, required
// readers, and playgrounds in Raven's own folders. Every file is made up in temp.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.RAVEN_NO_USAGE_LOG = '1';
process.env.RAVEN_NO_UPDATE_CHECK = '1';
process.env.RAVEN_NO_DAILY_DIGEST = '1';
delete process.env.RAVEN_ALLOWED_DIRS;

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'raven-third-')));
const project = path.join(root, 'mono', 'app');
const outside = path.join(root, 'outside');
const startCwd = process.cwd();
const url = (file) => pathToFileURL(file).href;
const html = (body) => '<!doctype html><html lang="en"><head><title>t</title></head><body>' + body + '</body></html>';

// No decision may be written outside the fixture: a store above the project
// stands in for the checkout's own, and must stay empty.
const decoy = path.join(root, '.raven', 'decisions');
const store = path.join(root, 'decisions');
process.env.RAVEN_DECISIONS_HOME = store;
const repoNodes = fileURLToPath(new URL('../.raven/decisions/nodes.json', import.meta.url));
const repoNodesBefore = existsSync(repoNodes) ? readFileSync(repoNodes, 'utf8') : null;

mkdirSync(decoy, { recursive: true });
mkdirSync(project, { recursive: true });
mkdirSync(outside);
writeFileSync(path.join(project, 'rooted.html'), html('<link rel="stylesheet" href="/assets/app.css"><img src="/img/logo.png" alt=""><h1>a</h1>'));
writeFileSync(path.join(project, 'cssrooted.html'), html('<link rel="stylesheet" href="local.css"><h1>a</h1>'));
writeFileSync(path.join(project, 'local.css'), 'h1{background:url(/raven-no-such-dir/bg.png)}');
writeFileSync(path.join(project, 'parent.html'), html('<link rel="stylesheet" href="../shared/nope.css"><h1>a</h1>'));
writeFileSync(path.join(project, 'host.html'), html('<img src="file://evil.example/share/a.png" alt=""><h1>a</h1>'));

let client;
let server;
const { chromium } = await import('playwright').catch(() => ({ chromium: null }));
const noBrowser = await chromium?.launch().then((b) => b.close()).then(() => false, () => 'Chromium does not start here') ?? 'no playwright';

before(async () => {
  process.env.RAVEN_TASTE_HOME = path.join(root, 'taste');
  process.chdir(project);
  const { buildServer } = await import('../dist/index.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  server = buildServer({});
  client = new Client({ name: 'path-checks-third', version: '1.0.0' }, { capabilities: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
});

after(async () => {
  await client.close();
  await server.close();
  await (await import('../dist/motion-session.js')).stopMotionSession();
  process.chdir(startCwd);
  rmSync(root, { recursive: true, force: true });
});

async function call(name, args) {
  const result = await client.callTool({ name, arguments: args });
  return { isError: !!result.isError, text: result.content.map((part) => part.text || '').join('\n') };
}

async function message(name, args) {
  const result = await call(name, args);
  assert.ok(result.isError, name + ' was not refused: ' + result.text.slice(0, 300));
  return result.text;
}

for (const [page, address] of [['rooted.html', /"\/(assets\/app\.css|img\/logo\.png)"/], ['cssrooted.html', /"\/raven-no-such-dir\/bg\.png"/]]) {
  test(page + ': addresses that start with / get a message about serving the folder', { skip: noBrowser }, async () => {
    const text = await message('audit_page', { url: url(path.join(project, page)) });
    assert.match(text, /address that starts with "\/"/);
    assert.match(text, address);
    assert.match(text, /preview command.*http address/s);
    assert.doesNotMatch(text, /To allow it|RAVEN_ALLOWED_DIRS/);
  });
}

test('a missing file in a parent folder is named, with no folder to add', { skip: noBrowser }, async () => {
  const text = await message('audit_page', { url: url(path.join(project, 'parent.html')) });
  assert.ok(text.includes(path.join(root, 'mono', 'shared', 'nope.css') + ', which does not exist'), text);
  assert.doesNotMatch(text, /To allow it/);
});

test('a file address with a host is said not to be opened', { skip: noBrowser }, async () => {
  for (const args of [{ url: 'file://evil.example/share/a.html' }, { url: url(path.join(project, 'host.html')) }]) {
    const text = await message('audit_page', args);
    assert.match(text, /file addresses with a host are not opened/);
    assert.doesNotMatch(text, /To allow it/);
  }
});

test('a folder input is advised as itself', async () => {
  assert.ok((await message('decision_import', { repo_path: outside })).includes('add ' + outside + ' to RAVEN_ALLOWED_DIRS'));
});

test('the advice never names "/", the home folder, or a folder that is not there', async () => {
  for (const repo_path of [homedir(), path.parse(root).root, path.join(homedir(), 'raven-no-such-file'), path.join(root, 'gone', 'deeper')]) {
    const text = await message('decision_import', { repo_path });
    assert.match(text, /outside the project folder/);
    assert.doesNotMatch(text, /To allow it, add/, repo_path + ': ' + text);
  }
});

function git(dir, ...args) {
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { stdio: 'ignore' });
}

test('a repository in a parent folder: the note names the rule and what to add', async () => {
  git(path.join(root, 'mono'), 'init', '-q');
  git(path.join(root, 'mono'), 'commit', '-q', '--allow-empty', '-m', 'decided blue');
  writeFileSync(path.join(project, 'README.md'), '# We decided on blue\n');
  const { text } = await call('decision_import', { repo_path: project });
  assert.match(text, /a repository in a parent folder is not used; add the repository's top folder to RAVEN_ALLOWED_DIRS/);
});

test('a linked worktree with relative pointers gives its history', async () => {
  const main = path.join(root, 'main');
  const worktree = path.join(project, 'wt');
  mkdirSync(main);
  git(main, 'init', '-q');
  git(main, 'commit', '-q', '--allow-empty', '-m', 'decided green');
  git(main, 'worktree', 'add', '-q', worktree);
  const gitDir = path.join(main, '.git', 'worktrees', 'wt');
  writeFileSync(path.join(worktree, '.git'), 'gitdir: ' + path.relative(worktree, gitDir) + '\n');
  writeFileSync(path.join(gitDir, 'gitdir'), path.relative(gitDir, path.join(worktree, '.git')) + '\n');
  const { text } = await call('decision_import', { repo_path: worktree });
  assert.equal(JSON.parse(text).counts.commits, 1, text.slice(0, 600));
});

test('a playground written to Raven\'s own folder can be opened', async () => {
  const output_path = path.join(root, 'taste', 'custom', 'pg.html');
  assert.equal((await call('create_motion_playground', { motif: 'keyfob', output_path })).isError, false);
  const opened = await call('open_motion_playground', { html_path: output_path });
  assert.equal(opened.isError, false, opened.text);
});

test('no reader or writer falls back to plain file access', async () => {
  const designmd = await import('../dist/designmd.js');
  const diff = await import('../dist/design-system-diff.js');
  const { auditAssetIntegrity } = await import('../dist/asset-integrity.js');
  const frames = await import('../dist/device-frame.js');
  const file = path.join(project, 'DESIGN.md');
  writeFileSync(file, '---\ncolors:\n  primary: "#111111"\n---\n# f\n');
  assert.throws(() => designmd.readDesignMd(file));
  assert.throws(() => designmd.updateDesignMd(file, { set: { group: 'colors', name: 'a', value: '#222222' } }));
  await assert.rejects(designmd.initDesignMd(path.join(project, 'fresh.md'), 'blank'));
  assert.throws(() => diff.configureSource(project, { source: { kind: 'design-file', path: 'DESIGN.md' } }));
  assert.throws(() => diff.readSourceConfig(project));
  for (const run of [() => auditAssetIntegrity([file]), () => frames.auditClipMotion([{ label: 'a', firstFramePath: file, lastFramePath: file }]), () => frames.auditFrameEdges([{ label: 'a', framePath: file }])]) {
    assert.match(await run().then(JSON.stringify, String), /is not a function/);
  }
});

test('how an address was written is not guessed', { skip: noBrowser }, async () => {
  const text = await message('audit_page', { url: url(path.join(project, 'parent.html')) });
  assert.match(text, /If the page wrote .* may/s);
  assert.doesNotMatch(text, /The page file:\S+ uses addresses/);
});

// What a suggestion says to add must open the very target that was refused.
test('a folder is suggested only if adding it would open the target', async () => {
  const elsewhere = path.join(root, 'elsewhere');
  mkdirSync(elsewhere);
  writeFileSync(path.join(elsewhere, 'DESIGN.md'), '---\ncolors:\n  primary: "#111111"\n---\n# f\n');
  symlinkSync(path.join(elsewhere, 'DESIGN.md'), path.join(project, 'linked.md'));
  assert.ok((await message('read_design_md', { path: path.join(project, 'linked.md') })).includes('add ' + elsewhere + ' to'));

  const colon = path.join(root, 'folder' + path.delimiter + 'demo');
  mkdirSync(colon);
  assert.doesNotMatch(await message('decision_import', { repo_path: colon }), /To allow it, add/);

  const designed = path.join(root, 'designed');
  mkdirSync(path.join(designed, '.raven'), { recursive: true });
  const text = await message('inventory_design_system', { project_dir: designed });
  assert.ok(text.includes('add ' + designed + ' to'), text);
});

test('a linked playgrounds folder: what is created can be opened', async () => {
  const taste = path.join(root, 'taste-linked');
  const real = path.join(root, 'playgrounds-real');
  mkdirSync(taste);
  mkdirSync(real);
  symlinkSync(real, path.join(taste, 'playgrounds'));
  const previous = process.env.RAVEN_TASTE_HOME;
  process.env.RAVEN_TASTE_HOME = taste;
  try {
    const made = await call('create_motion_playground', { motif: 'keyfob' });
    assert.equal(made.isError, false, made.text);
    const opened = await call('open_motion_playground', { html_path: JSON.parse(made.text).html_path });
    assert.equal(opened.isError, false, opened.text);
  } finally {
    process.env.RAVEN_TASTE_HOME = previous;
  }
});

test('the home folder under another name is not one of Raven\'s own folders', async () => {
  const { ownFolders } = await import('../dist/safe-files.js');
  const alias = path.join(root, 'home-alias');
  symlinkSync(homedir(), alias);
  const real = realpathSync(homedir());
  assert.ok(!ownFolders(alias).some((dir) => realpathSync(path.dirname(dir)) && existsSync(dir) && realpathSync(dir) === real));
});

test('nothing was written to a decision store outside the fixture', () => {
  assert.deepEqual(readdirSync(decoy), []);
  assert.ok(existsSync(path.join(store, 'nodes.json')));
  assert.equal(existsSync(repoNodes) ? readFileSync(repoNodes, 'utf8') : null, repoNodesBefore);
});
