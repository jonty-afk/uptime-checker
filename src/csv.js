import { existsSync, appendFileSync } from 'node:fs';

export const CSV_HEADER = 'checked_at,url,status,http_code,response_ms,note';

export function csvField(value) {
  let text = value == null ? '' : String(value);
  // Stop spreadsheet apps from treating a cell as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsvRows(results, checkedAt) {
  return results.map((r) =>
    [checkedAt, r.url, r.state, r.statusCode, r.ms, r.note].map(csvField).join(','),
  );
}

// Appends results to a CSV file, writing the header first if the file is new.
export function appendLog(path, results, checkedAt = new Date().toISOString()) {
  const lines = toCsvRows(results, checkedAt);
  const prefix = existsSync(path) ? '' : `${CSV_HEADER}\n`;
  appendFileSync(path, `${prefix}${lines.join('\n')}\n`);
}
