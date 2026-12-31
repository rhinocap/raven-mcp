// Without a browser no stylesheet is loaded, so a page that needs one is not graded.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'raven-browserless-')));
const startCwd = process.cwd();
process.env.RAVEN_NO_USAGE_LOG = '1';
process.env.RAVEN_NO_UPDATE_CHECK = '1';
process.env.RAVEN_NO_DAILY_DIGEST = '1';
process.env.RAVEN_DECISIONS_HOME = path.join(root, 'decisions');
process.env.RAVEN_TASTE_HOME = path.join(root, 'taste');
// Set before playwright is first imported: no browser is found.
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, 'no-browsers');
delete process.env.RAVEN_ALLOWED_DIRS;

const pages = {
  'rooted.html': '<link rel="stylesheet" href="/assets/app.css">',
  'parent.html': "<link href='../shared/nope.css' rel=stylesheet>",
  'imported.html': '<style>@import url("theme.css");</style>',
  'plain.html': '<!-- <link rel="stylesheet" href="old.css"> --><style>h1{color:#111}</style>'
};
for (const [name, head] of Object.entries(pages)) {
  writeFileSync(path.join(root, name), '<!doctype html><html lang="en"><head><title>t</title>' + head + '</head><body><h1>a</h1></body></html>');
}

let client;
let server;

before(async () => {
  process.chdir(root);
  const { buildServer } = await import('../dist/index.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  server = buildServer({});
  client = new Client({ name: 'path-checks-browserless', version: '1.0.0' }, { capabilities: {} });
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
  return { isError: !!result.isError, text: result.content.map((part) => part.text || '').join('\n') };
}

const url = (name) => pathToFileURL(path.join(root, name)).href;

for (const tool of ['audit_page', 'score_page', 'audit_url', 'talon_scan', 'audit']) {
  test(tool + ' gives no grade when stylesheets were not loaded', async () => {
    for (const name of ['rooted.html', 'parent.html', 'imported.html']) {
      const { text } = await call(tool, tool === 'audit' ? { surface: 'web', url: url(name) } : { url: url(name) });
      assert.match(text, tool === 'audit_url' ? /needs headless chromium/ : /stylesheets were not loaded|Not graded/is, name + ': ' + text.slice(0, 300));
      assert.doesNotMatch(text, /"grade": "[A-F]"|"score": \d/, name + ': ' + text.slice(0, 300));
    }
  });
}

test('a page that needs no stylesheet file is still audited', async () => {
  const { isError, text } = await call('audit_page', { url: url('plain.html') });
  assert.equal(isError, false, text);
  assert.match(text, /"grade": "[A-F]"/);
});
