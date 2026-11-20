import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './helpers.js';

const cli = fileURLToPath(new URL('../bin/uptime-check.js', import.meta.url));
let server;
let dir;

function run(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [cli, ...args], { cwd: dir, env: { ...process.env, NO_COLOR: '1' } }, (err, stdout, stderr) => {
      resolve({ code: err ? err.code : 0, stdout, stderr });
    });
  });
}

before(async () => {
  server = await startServer();
  dir = mkdtempSync(join(tmpdir(), 'uptime-test-'));
});
after(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

test('exits 0 and prints a table when everything is up', async () => {
  const { code, stdout } = await run([`${server.base}/ok`]);
  assert.equal(code, 0);
  assert.match(stdout, /STATUS\s+CODE\s+TIME\s+URL/);
  assert.match(stdout, /1 up, 0 slow, 0 down/);
});

test('exits 1 when something is down', async () => {
  const { code, stdout } = await run([`${server.base}/ok`, `${server.base}/error`]);
  assert.equal(code, 1);
  assert.match(stdout, /DOWN\s+500/);
});

test('reads a list file and writes a CSV log', async () => {
  const list = join(dir, 'sites.txt');
  const log = join(dir, 'log.csv');
  writeFileSync(list, `# test list\n${server.base}/ok\n${server.base}/missing\n`);
  await run(['--file', list, '--log', log]);
  await run(['--file', list, '--log', log]);
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(lines[0], 'checked_at,url,status,http_code,response_ms,note');
  assert.equal(lines.length, 5, 'header once, then two rows per run');
});

test('--json prints machine-readable output', async () => {
  const { stdout } = await run(['--json', `${server.base}/ok`]);
  const data = JSON.parse(stdout);
  assert.equal(data.results[0].state, 'UP');
});

test('exits 2 with help when no addresses are given', async () => {
  const { code, stderr } = await run([]);
  assert.equal(code, 2);
  assert.match(stderr, /no addresses given/);
});

test('rejects a bad timeout value', async () => {
  const { code, stderr } = await run(['--timeout', 'soon', 'example.com']);
  assert.equal(code, 2);
  assert.match(stderr, /--timeout must be a whole number/);
});
