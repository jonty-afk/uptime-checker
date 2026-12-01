import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTable, summarise, truncate } from '../src/table.js';
import { parseUrlList, normaliseUrl, splitEntry } from '../src/urls.js';
import { csvField, toCsvRows, CSV_HEADER } from '../src/csv.js';

const results = [
  { url: 'https://example.com', state: 'UP', statusCode: 200, ms: 120, note: '' },
  {
    url: 'https://a-very-long-address.example.com/with/a/long/path/that/goes/on/and/on',
    state: 'DOWN',
    statusCode: null,
    ms: 5001,
    note: 'Timed out after 5000 ms',
  },
];

test('table columns line up even with a long address', () => {
  const lines = formatTable(results, { maxUrlLength: 30 }).split('\n');
  const urlStart = lines[0].indexOf('URL');
  for (const line of lines.slice(2)) {
    assert.ok(line.slice(urlStart).startsWith('https://'), `misaligned: ${line}`);
  }
  assert.ok(lines[3].includes('...'));
});

test('colour codes do not change the column positions', () => {
  const plain = formatTable(results).split('\n');
  // eslint-disable-next-line no-control-regex
  const coloured = formatTable(results, { colour: true }).split('\n').map((l) => l.replace(/\x1b\[\d+m/g, ''));
  assert.deepEqual(coloured, plain);
});

test('summary counts each state', () => {
  assert.equal(summarise(results), '1 up, 0 slow, 1 down (2 checked)');
});

test('truncate leaves short text alone', () => {
  assert.equal(truncate('abc', 10), 'abc');
  assert.equal(truncate('abcdefghij', 6), 'abc...');
});

test('url list skips blanks and comments', () => {
  assert.deepEqual(parseUrlList('# sites\nexample.com\n\n  https://example.org  \r\n#x\n'), [
    'example.com',
    'https://example.org',
  ]);
});

test('addresses without a scheme get https://', () => {
  assert.equal(normaliseUrl('example.com'), 'https://example.com');
  assert.equal(normaliseUrl('http://example.com'), 'http://example.com');
});

test('csv fields are quoted and guarded against formulas', () => {
  assert.equal(csvField('plain'), 'plain');
  assert.equal(csvField('a, b'), '"a, b"');
  assert.equal(csvField('say "hi"'), '"say ""hi"""');
  assert.equal(csvField('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvField(null), '');
});

test('csv rows follow the header order', () => {
  assert.equal(CSV_HEADER.split(',').length, 6);
  const [row] = toCsvRows([results[0]], '2026-01-01T00:00:00.000Z');
  assert.equal(row, '2026-01-01T00:00:00.000Z,https://example.com,UP,200,120,');
});

test('splitEntry separates an address from its expected text', () => {
  assert.deepEqual(splitEntry('example.com | Example Domain'), { url: 'example.com', expect: 'Example Domain' });
  assert.deepEqual(splitEntry('https://example.com'), { url: 'https://example.com', expect: '' });
  assert.deepEqual(splitEntry('https://example.com/a|b'), { url: 'https://example.com/a|b', expect: '' });
});
