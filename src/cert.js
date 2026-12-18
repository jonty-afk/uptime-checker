import tls from 'node:tls';
import { isIP } from 'node:net';

const DAY_MS = 24 * 60 * 60 * 1000;

// Whole days from now until the certificate's end date. Negative once it
// has passed. Returns null if the date cannot be read.
export function daysUntil(validTo, now = Date.now()) {
  const end = new Date(validTo).getTime();
  return Number.isNaN(end) ? null : Math.floor((end - now) / DAY_MS);
}

// The note to add to a result, or '' when the certificate is not close to expiry.
export function certNote(validTo, warnDays, now = Date.now()) {
  const days = daysUntil(validTo, now);
  if (days === null || days > warnDays) return '';
  const date = new Date(validTo).toISOString().slice(0, 10);
  if (days < 0) return `Certificate expired on ${date}`;
  if (days === 0) return `Certificate expires within a day (${date})`;
  return `Certificate expires in ${days} day${days === 1 ? '' : 's'} (${date})`;
}

// Opens a TLS connection to read the end date of the server's certificate.
// Trust is not enforced here, so expired certificates can still be read; the
// normal check is what reports an untrusted certificate. Nothing is sent over
// the connection. Resolves to null if the date cannot be read.
export function readCertExpiry(address, timeoutMs = 5000) {
  const { hostname, port } = new URL(address);
  const host = hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve) => {
    let socket;
    let timer;
    const finish = (value) => {
      clearTimeout(timer);
      socket?.destroy();
      resolve(value);
    };
    try {
      socket = tls.connect({
        host,
        port: Number(port) || 443,
        // Server name indication must be a host name, never an IP address.
        servername: isIP(host) ? undefined : host,
        rejectUnauthorized: false,
      });
    } catch {
      finish(null);
      return;
    }
    timer = setTimeout(() => finish(null), timeoutMs);
    socket.once('secureConnect', () => finish(socket.getPeerCertificate()?.valid_to || null));
    socket.once('error', () => finish(null));
    socket.once('close', () => finish(null));
  });
}
