// Reads a list of addresses from text: one per line, blank lines and
// lines starting with # are skipped.
export function parseUrlList(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

// Adds https:// when the address has no scheme, so "example.com" works.
export function normaliseUrl(input) {
  const value = String(input).trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  return `https://${value}`;
}
