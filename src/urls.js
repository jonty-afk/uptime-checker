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

// Splits a list line like "example.com | Example Domain" into the address
// and the text the page should contain. The " | " needs a space on each
// side, so a | inside an address is left alone.
export function splitEntry(line) {
  const match = String(line).match(/^(\S+)\s+\|\s+(.*)$/);
  if (!match) return { url: String(line).trim(), expect: '' };
  return { url: match[1], expect: match[2].trim() };
}
