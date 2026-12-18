import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { certNote, daysUntil, readCertExpiry } from '../src/cert.js';
import { checkAll } from '../src/check.js';
import { closedPort } from './helpers.js';

const now = Date.parse('2026-01-10T12:00:00Z');
const okFetch = async () => ({ status: 200, body: null });
const inDays = (n) => new Date(Date.now() + n * 86400000 + 3600000).toUTCString();

test('days until expiry counts whole days and goes negative afterwards', () => {
  assert.equal(daysUntil('Jan 20 12:00:00 2026 GMT', now), 10);
  assert.equal(daysUntil('Jan 10 18:00:00 2026 GMT', now), 0);
  assert.equal(daysUntil('Jan 10 11:00:00 2026 GMT', now), -1);
  assert.equal(daysUntil('not a date', now), null);
});

test('a note is only given inside the warning window', () => {
  assert.equal(certNote('Jan 20 12:00:00 2026 GMT', 9, now), '');
  assert.equal(certNote('Jan 20 12:00:00 2026 GMT', 10, now), 'Certificate expires in 10 days (2026-01-20)');
  assert.equal(certNote('Jan 11 12:00:00 2026 GMT', 10, now), 'Certificate expires in 1 day (2026-01-11)');
  assert.equal(certNote('Jan 10 18:00:00 2026 GMT', 10, now), 'Certificate expires within a day (2026-01-10)');
  assert.equal(certNote('Jan 01 12:00:00 2026 GMT', 10, now), 'Certificate expired on 2026-01-01');
});

test('the certificate warning is added without changing the state', async () => {
  const [result] = await checkAll(['https://example.test'], {
    certWarnDays: 30,
    fetchImpl: okFetch,
    certImpl: async () => inDays(5),
  });
  assert.equal(result.state, 'UP');
  assert.equal(result.certDaysLeft, 5);
  assert.match(result.note, /^Certificate expires in 5 days/);
});

test('certificates are only read for https and only when asked', async () => {
  let reads = 0;
  const certImpl = async () => {
    reads += 1;
    return inDays(5);
  };
  const [plain] = await checkAll(['http://example.test'], { certWarnDays: 30, fetchImpl: okFetch, certImpl });
  const [off] = await checkAll(['https://example.test'], { fetchImpl: okFetch, certImpl });
  assert.equal(reads, 0);
  assert.equal('certDaysLeft' in plain, false);
  assert.equal('certDaysLeft' in off, false);
});

test('an unreadable certificate leaves the result alone', async () => {
  const [result] = await checkAll(['https://example.test'], {
    certWarnDays: 30,
    fetchImpl: okFetch,
    certImpl: async () => {
      throw new Error('boom');
    },
  });
  assert.equal(result.state, 'UP');
  assert.equal(result.note, '');
  assert.equal(result.certDaysLeft, null);
});

test('reading from a closed port gives null', async () => {
  assert.equal(await readCertExpiry(`https://127.0.0.1:${await closedPort()}`, 1000), null);
});

test('reads the end date from a real TLS server', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'uptime-cert-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  try {
    // A throwaway self-signed certificate, made fresh so no key is kept in the repo.
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '10', '-subj', '/CN=localhost'],
      { stdio: 'ignore' },
    );
  } catch {
    t.skip('openssl is not available');
    return;
  }
  const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const validTo = await readCertExpiry(`https://127.0.0.1:${server.address().port}`, 3000);
  const days = daysUntil(validTo);
  assert.ok(days === 9 || days === 10, `expected about 10 days, got ${days}`);
});
