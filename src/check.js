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

// Checks one address. Never throws: problems come back as a DOWN result.
export async function checkUrl(url, options = {}) {
  const { timeoutMs = 5000, slowMs = 2000, fetchImpl = globalThis.fetch } = options;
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

  try {
    const res = await fetchImpl(parsed.href, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'uptime-checker (+https://github.com/jonty-afk/uptime-checker)' },
    });
    const ms = Math.round(performance.now() - started);
    // Only the status matters, so drop the body to free the connection.
    if (res.body && typeof res.body.cancel === 'function') {
      await res.body.cancel().catch(() => {});
    }
    const { state, note } = classify(res.status, ms, slowMs);
    const notes = [];
    if (note) notes.push(note);
    if (state === 'DOWN' && res.statusText) notes.push(res.statusText);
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
    const ms = Math.round(performance.now() - started);
    return { ...base, ms, note: describeError(err, timeoutMs, timedOut) };
  } finally {
    clearTimeout(timer);
  }
}

// Checks many addresses, a few at a time, and keeps the original order.
export async function checkAll(urls, options = {}) {
  const concurrency = Math.max(1, options.concurrency ?? 5);
  const results = new Array(urls.length);
  let next = 0;
  async function worker() {
    while (next < urls.length) {
      const i = next++;
      results[i] = await checkUrl(urls[i], options);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return results;
}
