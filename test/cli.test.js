import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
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

test('--expect marks a page DOWN when the text is missing', async () => {
  const ok = await run(['--expect', 'welcome BACK', `${server.base}/page`]);
  assert.equal(ok.code, 0);
  const missing = await run(['-e', 'Out of service', `${server.base}/page`]);
  assert.equal(missing.code, 1);
  assert.match(missing.stdout, /DOWN\s+200.*Expected text not found/);
});

test('a list file can give each address its own expected text', async () => {
  const list = join(dir, 'expect.txt');
  writeFileSync(list, `${server.base}/page | Staff Portal\n${server.base}/page | Closed for maintenance\n${server.base}/ok\n`);
  const { code, stdout } = await run(['--json', '--file', list]);
  assert.equal(code, 1);
  const data = JSON.parse(stdout);
  assert.deepEqual(data.results.map((r) => r.state), ['UP', 'DOWN', 'UP']);
  assert.equal(data.results[1].expected, 'Closed for maintenance');
  assert.equal(data.results[2].expected, undefined);
});

test('rejects an empty --expect', async () => {
  const { code, stderr } = await run(['--expect', ' ', 'example.com']);
  assert.equal(code, 2);
  assert.match(stderr, /--expect needs some text/);
});

test('rejects a bad --cert-days value', async () => {
  const { code, stderr } = await run(['--cert-days', 'soon', 'example.com']);
  assert.equal(code, 2);
  assert.match(stderr, /--cert-days must be a whole number/);
});

test('--watch with --rounds runs a set number of rounds and reports changes', async () => {
  const log = join(dir, 'watch-log.csv');
  const started = Date.now();
  const { code, stdout } = await run(['--watch', '5', '--rounds', '2', '--log', log, `${server.base}/flip`]);
  const elapsed = Date.now() - started;
  assert.equal(code, 1, 'exit code comes from the last round, which is down');
  assert.match(stdout, /Checking every 5 seconds/);
  assert.equal(stdout.match(/STATUS\s+CODE/g).length, 2, 'one table per round');
  assert.match(stdout, /Changed: .*\/flip changed from UP to DOWN \(Service Unavailable\)/);
  assert.ok(elapsed >= 4500, `second round waits for the interval (took ${elapsed} ms)`);
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(lines.length, 3, 'header once, then one row per round');
});

test('--watch with --json prints one line of JSON per round', async () => {
  const { code, stdout } = await run(['--watch', '5', '--rounds', '1', '--json', `${server.base}/ok`]);
  assert.equal(code, 0);
  const lines = stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).results[0].state, 'UP');
});

test('rejects a watch interval below 5 seconds and --rounds without --watch', async () => {
  const short = await run(['--watch', '2', 'example.com']);
  assert.equal(short.code, 2);
  assert.match(short.stderr, /--watch must be at least 5 seconds/);
  const zero = await run(['--watch', '0', 'example.com']);
  assert.equal(zero.code, 2);
  const alone = await run(['--rounds', '3', 'example.com']);
  assert.equal(alone.code, 2);
  assert.match(alone.stderr, /--rounds only works together with --watch/);
});

test('Ctrl+C stops watch mode with the last round\'s exit code', async () => {
  const child = spawn(process.execPath, [cli, '--watch', '60', `${server.base}/error`], {
    cwd: dir,
    env: { ...process.env, NO_COLOR: '1' },
  });
  let stdout = '';
  child.stdout.on('data', (d) => {
    stdout += d;
    if (stdout.includes('checked) at')) child.kill('SIGINT');
  });
  const code = await new Promise((resolve) => child.on('exit', resolve));
  assert.equal(code, 1);
  assert.match(stdout, /Stopped after 1 round\./);
});
