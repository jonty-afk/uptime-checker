import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { checkUrl, checkAll, classify, describeError } from '../src/check.js';
import { startServer, closedPort } from './helpers.js';

let server;
before(async () => {
  server = await startServer();
});
after(async () => {
  await server.close();
});

test('a 200 response is UP with a code and a time', async () => {
  const r = await checkUrl(`${server.base}/ok`);
  assert.equal(r.state, 'UP');
  assert.equal(r.statusCode, 200);
  assert.equal(typeof r.ms, 'number');
});

test('a 500 response is DOWN and keeps the status text', async () => {
  const r = await checkUrl(`${server.base}/error`);
  assert.equal(r.state, 'DOWN');
  assert.equal(r.statusCode, 500);
  assert.match(r.note, /Internal Server Error/);
});

test('a 404 response is DOWN', async () => {
  const r = await checkUrl(`${server.base}/missing`);
  assert.equal(r.state, 'DOWN');
  assert.equal(r.statusCode, 404);
});

test('a 401 response counts as up but notes the sign-in', async () => {
  const r = await checkUrl(`${server.base}/locked`);
  assert.equal(r.state, 'UP');
  assert.match(r.note, /sign-in/);
});

test('a redirect is followed and noted', async () => {
  const r = await checkUrl(`${server.base}/moved`);
  assert.equal(r.state, 'UP');
  assert.equal(r.statusCode, 200);
  assert.match(r.note, /Redirected/);
});

test('a response slower than the timeout is DOWN with a timeout note', async () => {
  const r = await checkUrl(`${server.base}/slow`, { timeoutMs: 300 });
  assert.equal(r.state, 'DOWN');
  assert.equal(r.statusCode, null);
  assert.match(r.note, /Timed out after 300 ms/);
  assert.ok(r.ms < 1200, `should stop near the timeout, took ${r.ms} ms`);
});

test('a response slower than the slow limit is SLOW', async () => {
  const r = await checkUrl(`${server.base}/slowish`, { slowMs: 50 });
  assert.equal(r.state, 'SLOW');
});

test('a closed port is DOWN with connection refused', async () => {
  const port = await closedPort();
  const r = await checkUrl(`http://127.0.0.1:${port}/`);
  assert.equal(r.state, 'DOWN');
  assert.equal(r.note, 'Connection refused');
});

test('an invalid address is DOWN and does not throw', async () => {
  const r = await checkUrl('http://exa mple.com');
  assert.equal(r.state, 'DOWN');
  assert.equal(r.note, 'Not a valid address');
});

test('a non-web address is DOWN with a clear reason', async () => {
  const r = await checkUrl('ftp://example.com/file');
  assert.equal(r.state, 'DOWN');
  assert.match(r.note, /Only http and https/);
});

test('checkAll keeps results in the same order as the input', async () => {
  const urls = [`${server.base}/slowish`, `${server.base}/ok`, `${server.base}/error`];
  const results = await checkAll(urls, { concurrency: 3 });
  assert.deepEqual(results.map((r) => r.url), urls);
  assert.deepEqual(results.map((r) => r.statusCode), [200, 200, 500]);
});

test('classify uses the status code, not just whether a reply came back', () => {
  assert.equal(classify(200, 10, 2000).state, 'UP');
  assert.equal(classify(301, 10, 2000).state, 'UP');
  assert.equal(classify(503, 10, 2000).state, 'DOWN');
  assert.equal(classify(200, 3000, 2000).state, 'SLOW');
});

test('describeError explains common network failures', () => {
  const withCode = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
  assert.match(describeError(withCode('ENOTFOUND'), 5000, false), /DNS/);
  assert.match(describeError(withCode('CERT_HAS_EXPIRED'), 5000, false), /Certificate problem/);
  assert.equal(describeError(new Error('x'), 5000, true), 'Timed out after 5000 ms');
});

test('expected text that is on the page keeps it UP, ignoring case', async () => {
  const r = await checkUrl(`${server.base}/page`, { expectText: 'staff portal' });
  assert.equal(r.state, 'UP');
  assert.equal(r.statusCode, 200);
  assert.equal(r.note, '');
});

test('expected text that is missing marks the page DOWN', async () => {
  const r = await checkUrl(`${server.base}/page`, { expectText: 'Out of service' });
  assert.equal(r.state, 'DOWN');
  assert.equal(r.statusCode, 200);
  assert.equal(r.note, 'Expected text not found');
});

test('expected text split across two pieces of the response is still found', async () => {
  const r = await checkUrl(`${server.base}/split`, { expectText: 'Staff Portal' });
  assert.equal(r.state, 'UP');
});

test('only the first 2 MB of a page is searched', async () => {
  const r = await checkUrl(`${server.base}/huge`, { expectText: 'needle', timeoutMs: 10000 });
  assert.equal(r.state, 'DOWN');
  assert.match(r.note, /not found in first 2 MB/);
});

test('a page that stops sending is DOWN but keeps its status code', async () => {
  const r = await checkUrl(`${server.base}/stall`, { expectText: 'Ready', timeoutMs: 300 });
  assert.equal(r.state, 'DOWN');
  assert.equal(r.statusCode, 200);
  assert.match(r.note, /Timed out after 300 ms while reading the page/);
});

test('an error status stays DOWN with its own reason when text is expected', async () => {
  const r = await checkUrl(`${server.base}/error`, { expectText: 'broken' });
  assert.equal(r.state, 'DOWN');
  assert.match(r.note, /Internal Server Error/);
  assert.doesNotMatch(r.note, /Expected text/);
});

test('without expected text the page body is not needed', async () => {
  const r = await checkUrl(`${server.base}/stall`, { timeoutMs: 300 });
  assert.equal(r.state, 'UP');
});

test('checkAll uses per-address text and falls back to the shared one', async () => {
  const results = await checkAll(
    [
      { url: `${server.base}/page`, expect: 'Welcome back' },
      { url: `${server.base}/page`, expect: '' },
      `${server.base}/ok`,
    ],
    { expectText: 'Nope' },
  );
  assert.deepEqual(results.map((r) => r.state), ['UP', 'DOWN', 'DOWN']);
  assert.equal(results[0].expected, 'Welcome back');
  assert.equal(results[1].expected, 'Nope');
});
