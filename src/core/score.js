// yt-guitar-tabs player score (score.json) -> model, so a transcription can
// be written as tabdown text or ABC.
//
// The score times every note in seconds but has no tempo or beats, so the
// tempo is estimated from the gaps between notes and the notes are quantized
// to 16ths at it. A performance that speeds up and slows down comes out close,
// not exact; options.tempo overrides the estimate.

import { Q } from './rows.js';
import { DEFAULT_TUNINGS, tuningFromNames } from './pitch.js';
import { barsFromTimes } from './timing.js';

export function fromScore(score, options = {}) {
  const warnings = [];
  const strings = score.stringLabels?.length || 6;
  const capo = Number(/capo\s*(\d+)/i.exec(score.setup || '')?.[1]) || 0;
  const tuning = tuningOf(score, strings, capo);
  const events = [...(score.events || [])].filter(e => e.notes?.length).sort((a, b) => a.time - b.time);
  const tempo = options.tempo || estimateTempo(events.map(e => e.time));

  // Section names start at the first note at or after their time.
  const sections = [...(score.sections || [])].sort((a, b) => a.start - b.start);
  let s = 0;
  const entries = events.map(e => {
    let section = null;
    while (s < sections.length && sections[s].start <= e.time + 1e-6) section = sections[s++].name;
    return {
      time: e.time,
      end: Math.max(...e.notes.map(n => n.end ?? e.time)),
      notes: e.notes.map(noteOf),
      ...(section ? { section } : {}),
    };
  });
  // A slide counts only when the next note on its string lands on the fret it
  // slides to, as the player draws it.
  const next = new Map();
  for (let i = events.length - 1; i >= 0; i--) {
    events[i].notes.forEach((n, k) => {
      const target = next.get(n.string);
      if (n.slide_to_fret && target?.fret !== n.slide_to_fret) delete entries[i].notes[k].slide;
      next.set(n.string, n);
    });
  }
  const bars = barsFromTimes(entries, { tempo, grid: Q / 4, ts: [4, 4] });
  return {
    meta: { title: score.title || null, artist: score.artist || null, tuning, capo, tempo, rhythm: null },
    segments: bars.length ? [{ type: 'tab', tuning, timed: true, bars, fromSeconds: true }] : [],
    warnings,
    estimatedTempo: !options.tempo,
  };
}

function noteOf(n) {
  const note = { string: n.string, fret: n.fret };
  if (n.slide_to_fret) note.slide = true;
  if (n.natural_harmonic) note.harmonic = 'natural';
  return note;
}

// Open strings from the notes themselves (pitch minus fret, minus the capo),
// then the setup line ("E2 · A2 · ..."), then the standard tuning.
function tuningOf(score, strings, capo) {
  const fallback = [...(DEFAULT_TUNINGS[strings] || DEFAULT_TUNINGS[6])];
  const names = (score.setup || '').split('·').map(x => x.trim()).filter(x => /^[A-G][#b]?-?\d$/.test(x));
  const fromSetup = names.length === strings ? tuningFromNames(names, strings <= 5) : null;
  const seen = Array.from({ length: strings }, () => new Map());
  for (const e of score.events || []) {
    for (const n of e.notes || []) {
      if (typeof n.pitch !== 'number' || !seen[n.string - 1]) continue;
      const open = n.pitch - n.fret - capo;
      seen[n.string - 1].set(open, (seen[n.string - 1].get(open) || 0) + 1);
    }
  }
  return seen.map((votes, i) => {
    if (votes.size) return [...votes].sort((a, b) => b[1] - a[1])[0][0];
    return (fromSetup || fallback)[i];
  });
}

// A tempo from the note onsets: the typical gap between notes is taken as an
// eighth, folded into 70-140 BPM, then nudged to where onsets best fit a 16th
// grid.
export function estimateTempo(times) {
  const onsets = [...new Set(times.map(t => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
  const gaps = onsets.slice(1).map((t, i) => t - onsets[i]).filter(g => g > 0.06).sort((a, b) => a - b);
  if (gaps.length < 3) return 90;
  let tempo = 30 / gaps[Math.floor(gaps.length / 2)];
  while (tempo < 70) tempo *= 2;
  while (tempo >= 140) tempo /= 2;
  let best = tempo, bestErr = Infinity;
  for (let t = tempo * 0.92; t <= tempo * 1.08; t += 0.25) {
    const step = 60 / t / 4;
    const err = onsets.reduce((sum, x) => {
      const r = ((x - onsets[0]) / step) % 1;
      return sum + Math.min(r, 1 - r) ** 2;
    }, 0);
    if (err < bestErr - 1e-9) { bestErr = err; best = t; }
  }
  return Math.round(best);
}
