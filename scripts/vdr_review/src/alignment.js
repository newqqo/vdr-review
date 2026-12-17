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
const api = { runs };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VDRAlignment = api;
})(typeof window !== 'undefined' ? window : globalThis);
