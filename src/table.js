const COLOURS = { UP: '\x1b[32m', SLOW: '\x1b[33m', DOWN: '\x1b[31m' };
const RESET = '\x1b[0m';

export function truncate(text, max) {
  if (text.length <= max) return text;
  if (max <= 3) return text.slice(0, max);
  return `${text.slice(0, max - 3)}...`;
}

// Builds a plain text table. Padding is worked out on the plain text,
// and colour (if any) is added afterwards so columns stay aligned.
export function formatTable(results, { maxUrlLength = 50, colour = false } = {}) {
  const headers = ['STATUS', 'CODE', 'TIME', 'URL', 'NOTE'];
  const rows = results.map((r) => [
    r.state,
    r.statusCode == null ? '-' : String(r.statusCode),
    r.ms == null ? '-' : `${r.ms} ms`,
    truncate(r.url, maxUrlLength),
    r.note || '',
  ]);
  const widths = headers.map((h, col) =>
    Math.max(h.length, ...rows.map((row) => row[col].length)),
  );
  const line = (cells, state) =>
    cells
      .map((cell, col) => {
        const padded = col === cells.length - 1 ? cell : cell.padEnd(widths[col]);
        if (col === 0 && colour && COLOURS[state]) return COLOURS[state] + padded + RESET;
        return padded;
      })
      .join('  ')
      .trimEnd();

  const out = [line(headers), line(widths.map((w) => '-'.repeat(w)))];
  rows.forEach((row, i) => out.push(line(row, results[i].state)));
  return out.join('\n');
}

export function summarise(results) {
  const count = (s) => results.filter((r) => r.state === s).length;
  return `${count('UP')} up, ${count('SLOW')} slow, ${count('DOWN')} down (${results.length} checked)`;
}
