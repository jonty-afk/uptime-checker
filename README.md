# uptime-checker

A small command-line tool that checks a list of websites and prints a table showing which ones are up, slow or down, with the HTTP status code, response time and a short reason when something fails.

I made it for the kind of quick check you do on a help desk when someone says "the system is down": is it the site, the network, or just one page?

## Requirements

Node.js 20 or newer. It has no other dependencies. Tested on Node 24 on macOS.

## How to run it

```bash
git clone https://github.com/jonty-afk/uptime-checker.git
cd uptime-checker
node bin/uptime-check.js https://example.com github.com
```

To check a saved list, copy the example file and edit it:

```bash
cp urls.example.txt urls.txt
node bin/uptime-check.js
```

With no addresses on the command line, it reads `urls.txt` in the current folder. You can also point it at any file with `--file`.

## Checking for text on the page

A site can answer with 200 and still be broken, for example when it shows a maintenance page or an error message instead of the normal screen. To catch that, give some text the working page always shows. If the text is missing, the address is marked DOWN.

For one or more addresses on the command line:

```bash
node bin/uptime-check.js --expect "Example Domain" https://example.com
```

In a list file, put the text after the address with ` | ` (a space on each side of the bar):

```
https://example.com | Example Domain
https://www.iana.org
```

Example output from a run where the second line looks for text that is not on the page:

```
STATUS  CODE  TIME   URL                   NOTE
------  ----  -----  --------------------  -----------------------
UP      200   97 ms  https://example.com
DOWN    200   70 ms  https://example.com   Expected text not found
UP      200   87 ms  https://www.iana.org

2 up, 0 slow, 1 down (3 checked) at 12/1/2026, 7:10:28 PM
```

How the text check works:

- Upper and lower case are ignored.
- Text given in the file wins over `--expect`. Lines without their own text use `--expect` if it was given.
- The check only runs when the page answered normally. A page that is already DOWN because of its status code keeps that reason.
- Only the first 2 MB of a page is searched. If the text is not in that part, the note says so.
- The timeout covers reading the page as well. If the server sends its headers and then stops, the result is DOWN with the status code and the note "Timed out ... while reading the page".
- TIME is still the time until the server answered, not the time to download the whole page.
- The text is matched against the raw HTML the server sends, so text that a page only adds later with JavaScript will not be found.
- With `--json`, results that had a text check include an `expected` field with the text that was looked for.

## Certificate expiry

An expired certificate takes a site down for everyone, and it is easy to see coming. Give `--cert-days` a number of days, and any https address whose certificate ends within that many days gets a note with the days left and the date.

```bash
node bin/uptime-check.js --cert-days 90 https://example.com https://github.com http://example.com
```

Output from a run on 18 December 2026:

```
STATUS  CODE  TIME    URL                  NOTE
------  ----  ------  -------------------  -------------------------------------------
UP      200   105 ms  https://example.com  Certificate expires in 66 days (2027-02-22)
UP      200   138 ms  https://github.com   Certificate expires in 40 days (2027-01-27)
UP      200   59 ms   http://example.com
```

How the certificate check works:

- It is a warning only. The status and the exit code stay the same. A certificate that has already expired still makes the address DOWN, as it does without this option.
- It reads the certificate over a second connection to the address as you gave it. If that address redirects to another host, the other host's certificate is not checked.
- If the certificate cannot be read, no note is added.
- `http` addresses are skipped.
- With `--json`, https results include `certDaysLeft`, whether or not they are inside the warning window. It is `null` if the certificate could not be read.
- With `--log`, the warning is saved in the note column. The CSV columns are unchanged.

## Watching over time

To keep checking instead of running once, give `--watch` a number of seconds. A new round starts that often (the shortest allowed is 5 seconds). Press Ctrl+C to stop.

```bash
node bin/uptime-check.js --file urls.txt --watch 60 --log uptime-log.csv
```

Each round prints a fresh table with the time it ran. From the second round on, any address whose status changed gets a line under the table, for example:

```
Changed: https://intranet.example.com changed from UP to DOWN (Timed out after 5000 ms)
```

How watch mode works:

- Rounds never overlap. If a round takes longer than the interval, the next one starts as soon as it finishes.
- `--rounds <n>` stops after that many rounds, which is handy in a script.
- With `--log`, every round adds its rows to the same CSV file, and the header is written once.
- With `--json`, each round is printed as one line of JSON, so another program can read the output line by line.
- The exit code comes from the last finished round: 1 if anything was down in it, otherwise 0. That is also the code you get after Ctrl+C.
- It keeps running only while the terminal is open. For checks that carry on after you close it, run it once at a time from cron, launchd or Windows Task Scheduler instead.

## Example output

```
STATUS  CODE  TIME     URL                             NOTE
------  ----  -------  ------------------------------  -----------------------
UP      200   78 ms    https://example.com
SLOW    200   3109 ms  https://www.iana.org
DOWN    503   657 ms   https://httpbin.org/status/503  Service Unavailable
DOWN    -     5004 ms  https://down.example.invalid    Timed out after 5000 ms

1 up, 1 slow, 2 down (4 checked) at 20/11/2026, 7:10:43 pm
```

## What it does

- Checks each address with a normal GET request and follows redirects. If a redirect ends up on a different host, the note says where.
- Marks a site **UP** for 2xx and 3xx responses, **SLOW** when it answers but takes longer than the slow limit, and **DOWN** for 4xx and 5xx responses, timeouts and connection errors.
- Treats 401 and 403 as up, with the note "Responding, but needs sign-in", because the server is working and only the login is missing.
- Gives a plain reason for failures: timeout, connection refused, connection reset, DNS lookup failed, host unreachable, or a certificate problem.
- An address without `http://` or `https://` gets `https://` added. Anything that is not a valid web address is reported as DOWN instead of stopping the run.
- Checks five addresses at a time by default and keeps the results in the order you gave them.
- Exits with code 0 when nothing is down, 1 when something is down, and 2 for a usage mistake, so it can be used from a scheduled task or another script.

## Options

| Option | What it does | Default |
| --- | --- | --- |
| `-f, --file <path>` | Read addresses from a file, one per line. Lines starting with `#` are ignored. | `urls.txt` if it exists |
| `-t, --timeout <ms>` | Give up on an address after this many milliseconds. | 5000 |
| `-s, --slow <ms>` | Mark a site SLOW when it takes longer than this. | 2000 |
| `-c, --concurrency <n>` | How many addresses to check at once. | 5 |
| `-e, --expect <text>` | Mark an address DOWN unless the page contains this text. | off |
| `--cert-days <n>` | Add a note when an https certificate expires within this many days. | off |
| `-l, --log <path>` | Append results to a CSV file (header is written once). | off |
| `--json` | Print JSON instead of the table. | off |
| `-w, --watch <seconds>` | Keep checking, starting a new round this often (5 or more). | off |
| `--rounds <n>` | With `--watch`, stop after this many rounds. | until Ctrl+C |
| `-h, --help` | Show help. | |

Colours are used in the STATUS column when printing to a terminal. Set `NO_COLOR=1` to turn them off.

## Keeping a log

```bash
node bin/uptime-check.js --file urls.txt --log uptime-log.csv
```

Each run adds one row per address with the time, address, status, HTTP code, response time and note. The file opens in Excel or Google Sheets. Cells that start with `=`, `+`, `-` or `@` are prefixed with `'` so a spreadsheet does not treat them as formulas.

## Tests

```bash
npm test
```

The tests use Node's built-in test runner and start a small local web server, so they do not need an internet connection. They cover normal, error, redirect, sign-in, slow and timed-out responses, a closed port, bad addresses, the text check (found, missing, case, text split across two pieces of a response, the 2 MB limit and a page that stops sending), watch mode (rounds, change lines, interval, JSON per round, Ctrl+C), certificate expiry (day counting, notes, and reading a certificate from a local server, which is skipped if `openssl` is not installed), table alignment with long addresses, CSV escaping and the CLI exit codes.

## Project layout

```
bin/uptime-check.js   command-line entry point and options
src/check.js          the check itself and how results are classified
src/cert.js           certificate expiry date and warning note
src/table.js          table and summary formatting
src/csv.js            CSV log writing
src/urls.js           reading address lists and per-line expected text
src/watch.js          watch mode helpers (status changes, wait between rounds)
test/                 tests
```

## Limits

- It can check that a page contains some text, but it does not log in or run the page's JavaScript.
- Watch mode does not send alerts. It prints changes to the terminal and, with `--log`, to the CSV file.

## Licence

MIT
