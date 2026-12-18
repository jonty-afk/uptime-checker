import { certNote, daysUntil, readCertExpiry } from './cert.js';

const CERT_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

// Turns a network error into a short, readable reason.
export function describeError(err, timeoutMs, timedOut) {
  if (timedOut || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    return `Timed out after ${timeoutMs} ms`;
  }
  const code = err?.cause?.code || err?.code;
  switch (code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Domain not found (DNS lookup failed)';
    case 'ECONNREFUSED':
      return 'Connection refused';
    case 'ECONNRESET':
      return 'Connection reset by server';
    case 'ETIMEDOUT':
    case 'UND_ERR_CONNECT_TIMEOUT':
      return 'Connection timed out';
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Host unreachable';
    default:
      if (code && (CERT_CODES.has(code) || code.startsWith('ERR_TLS') || code.includes('CERT'))) {
        return `Certificate problem (${code})`;
      }
      return code || err?.cause?.message || err?.message || 'Unknown error';
  }
}

// Decides UP / SLOW / DOWN from an HTTP status code and the time taken.
export function classify(statusCode, ms, slowMs) {
  if (statusCode === 401 || statusCode === 403) {
    return { state: ms > slowMs ? 'SLOW' : 'UP', note: 'Responding, but needs sign-in' };
  }
  if (statusCode >= 400) return { state: 'DOWN', note: '' };
  return { state: ms > slowMs ? 'SLOW' : 'UP', note: '' };
}

// Largest amount of a page that is read when looking for expected text.
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

// Reads the response body (up to maxBytes) and reports whether it contains
// the expected text, ignoring upper and lower case. Stops as soon as the
// text is found. Decoding is streamed so a match split across chunks is
// still found.
export async function bodyContains(body, expected, maxBytes = MAX_BODY_BYTES) {
  const needle = expected.toLowerCase();
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        text += decoder.decode();
        return { found: text.toLowerCase().includes(needle), truncated: false };
      }
      const remaining = maxBytes - bytes;
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      bytes += chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
      if (text.toLowerCase().includes(needle)) return { found: true, truncated: false };
      if (bytes >= maxBytes) return { found: false, truncated: true };
      // Only the tail can still be part of a match that continues in the next chunk.
      if (text.length > needle.length * 4 + 65536) text = text.slice(-needle.length * 2);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

// Checks one address. Never throws: problems come back as a DOWN result.
export async function checkUrl(url, options = {}) {
  const { timeoutMs = 5000, slowMs = 2000, fetchImpl = globalThis.fetch } = options;
  const expectText = options.expectText ? String(options.expectText) : '';
  const base = { url, state: 'DOWN', statusCode: null, ms: null, note: '' };

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ...base, note: 'Not a valid address' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ...base, note: `Only http and https are supported (got ${parsed.protocol})` };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const started = performance.now();
  let statusCode = null;
  let ms = null;

  try {
    const res = await fetchImpl(parsed.href, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'uptime-checker (+https://github.com/jonty-afk/uptime-checker)' },
    });
    ms = Math.round(performance.now() - started);
    statusCode = res.status;
    let { state, note } = classify(res.status, ms, slowMs);
    const notes = [];
    if (expectText && state !== 'DOWN') {
      // The page answered, so look for the text. The timeout still applies.
      const result = res.body
        ? await bodyContains(res.body, expectText)
        : { found: false, truncated: false };
      if (!result.found) {
        state = 'DOWN';
        notes.push(
          result.truncated
            ? `Expected text not found in first ${MAX_BODY_BYTES / 1024 / 1024} MB`
            : 'Expected text not found',
        );
      }
    } else if (res.body && typeof res.body.cancel === 'function') {
      // Only the status matters, so drop the body to free the connection.
      await res.body.cancel().catch(() => {});
    }
    if (note) notes.push(note);
    if (res.status >= 400 && state === 'DOWN' && res.statusText) notes.push(res.statusText);
    if (res.redirected && res.url) {
      try {
        const finalHost = new URL(res.url).host;
        if (finalHost !== parsed.host) notes.push(`Redirected to ${finalHost}`);
        else notes.push('Redirected');
      } catch {
        notes.push('Redirected');
      }
    }
    return { url, state, statusCode: res.status, ms, note: notes.join('; ') };
  } catch (err) {
    // If the headers arrived but reading the page failed, keep the status code.
    const elapsed = Math.round(performance.now() - started);
    const reason = describeError(err, timeoutMs, timedOut);
    return {
      ...base,
      statusCode,
      ms: ms ?? elapsed,
      note: statusCode == null ? reason : `${reason} while reading the page`,
    };
  } finally {
    clearTimeout(timer);
  }
}

// Checks an address and, when certWarnDays is set, also reads the certificate
// of an https address. The warning goes in the note; the state is not changed.
// The certificate is that of the address as given, not of a redirect target.
async function checkWithCert(url, options) {
  const { certWarnDays, timeoutMs = 5000, certImpl = readCertExpiry } = options;
  if (certWarnDays == null || !/^https:/i.test(url)) return checkUrl(url, options);
  const [result, validTo] = await Promise.all([
    checkUrl(url, options),
    // An address that cannot be parsed is already reported by checkUrl.
    Promise.resolve()
      .then(() => certImpl(url, timeoutMs))
      .catch(() => null),
  ]);
  if (!validTo) return { ...result, certDaysLeft: null };
  const note = [result.note, certNote(validTo, certWarnDays)].filter(Boolean).join('; ');
  return { ...result, note, certDaysLeft: daysUntil(validTo) };
}

// Checks many addresses, a few at a time, and keeps the original order.
// Each item is either an address or { url, expect } to also look for text.
export async function checkAll(urls, options = {}) {
  const concurrency = Math.max(1, options.concurrency ?? 5);
  const results = new Array(urls.length);
  let next = 0;
  async function worker() {
    while (next < urls.length) {
      const i = next++;
      const item = urls[i];
      if (typeof item === 'string') {
        results[i] = await checkWithCert(item, options);
      } else {
        const expectText = item.expect || options.expectText;
        const result = await checkWithCert(item.url, { ...options, expectText });
        results[i] = expectText ? { ...result, expected: expectText } : result;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return results;
}
