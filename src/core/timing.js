// Clock time -> bars. Notes timed in seconds (a yt-guitar-tabs export or a
// player's score) are quantized at a tempo and cut into bars, with ties where
// a note crosses a barline.

import { Q } from './rows.js';

// entries: [{ time, notes, end?, chord?, text?, lyrics?, section? }], sorted.
// The first note starts the first bar. A note lasts until the next one; the
// last lasts until its end, or a beat.
export function barsFromTimes(entries, { tempo, grid = Q / 4, ts = [4, 4] }) {
  if (!entries.length) return [];
  const toTicks = (t) => Math.round((t * tempo / 60) * Q / grid) * grid;
  const ticks = entries.map(e => toTicks(e.time));
  const offset = ticks[0];
  const len = ts[0] * (4 * Q / ts[1]);
  const events = entries.map((e, i) => ({ ...e, tick: ticks[i] - offset }));
  for (let i = 0; i < events.length; i++) {
    if (i + 1 < events.length && events[i + 1].tick <= events[i].tick) events[i + 1].tick = events[i].tick + grid;
    const last = events[i].end !== undefined ? Math.max(grid, toTicks(events[i].end) - offset - events[i].tick) : Q;
    events[i].dur = i + 1 < events.length ? Math.min(events[i + 1].tick - events[i].tick, 4 * Q) : Math.min(last, 4 * Q);
  }
  const bars = [];
  for (const e of events) {
    let at = e.tick, left = e.dur, tied = false;
    while (left > 0) {
      const b = Math.floor(at / len);
      while (bars.length <= b) bars.push({ ts, length: len, events: [] });
      const inBar = at - b * len;
      const d = Math.min(left, len - inBar);
      const ev = { tick: inBar, dur: d, notes: e.notes };
      if (tied) ev.tied = true;
      else {
        if (e.chord) ev.chord = e.chord;
        if (e.text) ev.text = e.text;
        if (e.lyrics) ev.lyrics = e.lyrics;
        if (e.section) bars[b].section ||= e.section;
      }
      bars[b].events.push(ev);
      at += d; left -= d; tied = true;
    }
  }
  return bars;
}
