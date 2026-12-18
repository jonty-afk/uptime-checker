#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseUrlList, normaliseUrl, splitEntry } from '../src/urls.js';
import { checkAll } from '../src/check.js';
import { formatTable, summarise } from '../src/table.js';
import { appendLog } from '../src/csv.js';
import { describeChanges, nextDelay } from '../src/watch.js';

const HELP = `Usage: uptime-check [options] [url ...]

Checks each address and prints a status table.
With no addresses and no --file, it reads urls.txt in the current folder.

Options:
  -f, --file <path>       Read addresses from a file (one per line, # for comments)
  -t, --timeout <ms>      Give up on an address after this long (default 5000)
  -s, --slow <ms>         Mark as SLOW when slower than this (default 2000)
  -c, --concurrency <n>   How many addresses to check at once (default 5)
  -e, --expect <text>     Mark as DOWN unless the page contains this text
                          (case ignored). In a list file, add it per line
                          as: example.com | Example Domain
      --cert-days <n>     Add a note when an https certificate expires
                          within this many days
  -l, --log <path>        Append results to a CSV file
      --json              Print results as JSON instead of a table
  -w, --watch <seconds>   Keep checking, starting a new round this often
                          (at least 5). Stop with Ctrl+C.
      --rounds <n>        With --watch, stop after this many rounds
  -h, --help              Show this help

Exit code: 0 when everything is up (or slow), 1 when anything is down,
2 for a usage problem. In watch mode the code comes from the last round.`;

function fail(message) {
  console.error(`Error: ${message}\n`);
  console.error(HELP);
  process.exit(2);
}

function positiveInt(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) fail(`${name} must be a whole number above 0 (got "${value}")`);
  return n;
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: 'string', short: 'f' },
      timeout: { type: 'string', short: 't', default: '5000' },
      slow: { type: 'string', short: 's', default: '2000' },
      concurrency: { type: 'string', short: 'c', default: '5' },
      expect: { type: 'string', short: 'e' },
      'cert-days': { type: 'string' },
      log: { type: 'string', short: 'l' },
      json: { type: 'boolean', default: false },
      watch: { type: 'string', short: 'w' },
      rounds: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
} catch (err) {
  fail(err.message);
}

const { values, positionals } = parsed;
if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const timeoutMs = positiveInt(values.timeout, '--timeout');
const slowMs = positiveInt(values.slow, '--slow');
const concurrency = positiveInt(values.concurrency, '--concurrency');

const certWarnDays = values['cert-days'] === undefined ? null : positiveInt(values['cert-days'], '--cert-days');

const MIN_WATCH_SECONDS = 5;
const watchSeconds = values.watch === undefined ? null : positiveInt(values.watch, '--watch');
if (watchSeconds !== null && watchSeconds < MIN_WATCH_SECONDS) {
  fail(`--watch must be at least ${MIN_WATCH_SECONDS} seconds (got "${values.watch}")`);
}
const rounds = values.rounds === undefined ? null : positiveInt(values.rounds, '--rounds');
if (rounds !== null && watchSeconds === null) fail('--rounds only works together with --watch');

if (values.expect !== undefined && values.expect.trim() === '') fail('--expect needs some text to look for');

let inputs = [...positionals];
const listFile = values.file ?? (positionals.length === 0 && existsSync('urls.txt') ? 'urls.txt' : null);
if (listFile) {
  try {
    inputs.push(...parseUrlList(readFileSync(listFile, 'utf8')));
  } catch (err) {
    fail(`could not read ${listFile} (${err.code || err.message})`);
  }
}
if (inputs.length === 0) fail('no addresses given. Pass them as arguments, use --file, or create urls.txt.');

const urls = inputs.map((line) => {
  const { url, expect } = splitEntry(line);
  return { url: normaliseUrl(url), expect: expect || values.expect || '' };
});
async function runRound(previous) {
  const checkedAt = new Date();
  const results = await checkAll(urls, { timeoutMs, slowMs, concurrency, certWarnDays });

  if (values.json) {
    const data = { checkedAt: checkedAt.toISOString(), results };
    // In watch mode each round is one line of JSON, so the output can be read line by line.
    console.log(watchSeconds === null ? JSON.stringify(data, null, 2) : JSON.stringify(data));
  } else {
    const colour = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
    if (watchSeconds !== null && previous) console.log('');
    console.log(formatTable(results, { colour }));
    console.log(`\n${summarise(results)} at ${checkedAt.toLocaleString()}`);
    for (const line of describeChanges(previous, results)) console.log(`Changed: ${line}`);
  }

  if (values.log) {
    try {
      appendLog(values.log, results, checkedAt.toISOString());
    } catch (err) {
      console.error(`Warning: could not write log file ${values.log} (${err.code || err.message})`);
    }
  }
  return results;
}

const exitCodeFor = (results) => (results.some((r) => r.state === 'DOWN') ? 1 : 0);

if (watchSeconds === null) {
  process.exitCode = exitCodeFor(await runRound(null));
} else {
  let last = null;
  let done = 0;
  process.on('SIGINT', () => {
    if (!values.json) console.log(`\nStopped after ${done} round${done === 1 ? '' : 's'}.`);
    process.exit(last ? exitCodeFor(last) : 0);
  });
  if (!values.json) console.log(`Checking every ${watchSeconds} seconds. Press Ctrl+C to stop.\n`);
  while (rounds === null || done < rounds) {
    const startedAt = Date.now();
    last = await runRound(last);
    done += 1;
    if (rounds !== null && done >= rounds) break;
    await new Promise((resolve) => setTimeout(resolve, nextDelay(watchSeconds * 1000, startedAt, Date.now())));
  }
  process.exitCode = exitCodeFor(last);
}
