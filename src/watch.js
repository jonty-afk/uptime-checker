// Helpers for watch mode, kept free of timers and output so they can be tested.

// Compares two rounds of results and returns one line per address whose
// status changed (for example UP to DOWN). Addresses are matched by position
// and URL, so the same address listed twice is tracked separately.
export function describeChanges(previous, current) {
  if (!previous) return [];
  const lines = [];
  current.forEach((r, i) => {
    const before = previous[i];
    if (!before || before.url !== r.url || before.state === r.state) return;
    const reason = r.note ? ` (${r.note})` : '';
    lines.push(`${r.url} changed from ${before.state} to ${r.state}${reason}`);
  });
  return lines;
}

// How long to wait before the next round, so rounds start every intervalMs
// when they can. If a round took longer than the interval, the next one
// starts straight away instead of overlapping.
export function nextDelay(intervalMs, roundStartedAt, now) {
  return Math.max(0, intervalMs - (now - roundStartedAt));
}
