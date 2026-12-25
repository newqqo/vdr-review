// @ts-check
// SPDX-License-Identifier: MIT
// Group recorder files before the format-specific run offset is applied.
(function (root) {
'use strict';
function runs(files, rate, clock, maxSpread, splitAfterBroken = false) {
  const groups = [];
  let group = [], samples = 0, lo, hi;
  for (const f of files) {
    // Appending one file doesn't change any earlier deviation. Keep the
    // original subtraction, multiply and divide order at the split threshold.
    if (group.length) {
      const delta = samples - (f[clock] - group[0][clock]) * rate / 1000;
      lo = Math.min(lo, delta);
      hi = Math.max(hi, delta);
      if ((splitAfterBroken && group[group.length - 1].broken) || hi - lo > maxSpread * rate) {
        groups.push(group);
        group = [];
      }
    }
    if (!group.length) {
      samples = 0;
      lo = hi = 0; // Each run starts on its own clock.
    }
    group.push(f);
    samples += f.samples;
  }
  if (group.length) groups.push(group);
  return groups;
}
/**
 * Puts the files of a run end to end so that they lie evenly around the times of their names or heads: sets the `start` of each and gives how far
 * the run is from the first time, and the largest distance left. `ahead`: samples by which these times are early on average (names in whole seconds: half a second).
 * @param {any[]} run @param {number} rate @param {string} clock the field that holds the time, UTC ms @param {number} [ahead]
 */
function centre(run, rate, clock, ahead = 0) {
  const first = run[0][clock];
  let cum = 0, lo = 0, hi = 0; // the first file is on its own time
  for (const f of run) {
    const off = cum - (f[clock] - first) * rate / 1000;
    lo = Math.min(lo, off); hi = Math.max(hi, off);
    cum += f.samples;
  }
  const pos = ahead - (lo + hi) / 2;
  cum = 0;
  for (const f of run) { f.start = first + (pos + cum) * 1000 / rate; cum += f.samples; }
  return { offset_s: +(pos / rate).toFixed(4), max_off_s: +((hi - lo) / 2 / rate).toFixed(4) };
}
const api = { runs, centre };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRAlignment = api;
})(typeof window !== 'undefined' ? window : globalThis);
