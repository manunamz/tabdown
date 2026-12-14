// Model -> alphaTex, the text format alphaTab renders as tab, standard
// notation, or both. One tab segment becomes one score.

import { Q } from './rows.js';
import { midiToName } from './pitch.js';

// Note values alphaTab can draw, longest first: [ticks, duration, dots, tuplet].
const PLAIN = [];
const ALL = [];
for (const d of [1, 2, 4, 8, 16, 32, 64]) {
  const base = (4 * Q) / d;
  PLAIN.push([base, d, 0, false]);
  if (d <= 32) PLAIN.push([base * 1.5, d, 1, false]);
  ALL.push([base, d, 0, false]);
  if (d <= 32) ALL.push([base * 1.5, d, 1, false]);
  if (d >= 2) ALL.push([(base * 2) / 3, d, 0, true]);
}
PLAIN.sort((a, b) => b[0] - a[0]);
ALL.sort((a, b) => b[0] - a[0]);

// Splits a length into drawable note values, tied together when it takes more
// than one. Plain and dotted values first; triplets only when needed.
export function decompose(ticks) {
  const greedy = (values) => {
    const out = [];
    let left = ticks;
    for (const v of values) while (left >= v[0] - 0.01) { out.push(v); left -= v[0]; }
    return { out, left };
  };
  const plain = greedy(PLAIN);
  if (Math.abs(plain.left) < 0.5) return plain.out;
  const all = greedy(ALL);
  return all.out.length ? all.out : [ALL.at(-1)];
}

const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function noteTex(n, tied) {
  const fx = [];
  if (tied) fx.push('t');
  else {
    if (n.legato) fx.push('h');
    if (n.slide) fx.push('sl');
    if (n.vibrato) fx.push('v');
    if (n.ghost) fx.push('g');
    if (n.harmonic === 'natural') fx.push('nh');
    if (n.harmonic === 'artificial') fx.push(`ah ${n.touch - n.fret}`);
    if (n.bend) fx.push(`b (${n.bend.join(' ')})`);
  }
  const fret = n.dead && !tied ? 'x' : n.fret;
  return `${fret}.${n.string}${fx.length ? `{${fx.join(' ')}}` : ''}`;
}

function beatTex(notes, value, extra = {}) {
  const [, dur, dots, tuplet] = value;
  let head;
  if (!notes.length) head = 'r';
  else if (notes.length === 1) head = noteTex(notes[0], extra.tied);
  else head = `(${notes.map(n => noteTex(n, extra.tied)).join(' ')})`;
  const fx = [];
  if (dots) fx.push('d');
  if (tuplet) fx.push('tu 3');
  if (extra.chord) fx.push(`ch ${quote(extra.chord)}`);
  if (extra.text) fx.push(`txt ${quote(extra.text)}`);
  // One syllable per verse; the verse number is only needed past the first.
  (extra.lyrics || []).forEach((l, i) => { if (l) fx.push(extra.lyrics.length > 1 ? `lyrics (${i} ${quote(l)})` : `lyrics ${quote(l)}`); });
  return `${head}.${dur}${fx.length ? `{${fx.join(' ')}}` : ''}`;
}

export function toAlphaTex(segment, meta = {}) {
  const head = [];
  if (meta.title) head.push(`\\title (${quote(meta.title)})`);
  if (meta.artist) head.push(`\\artist (${quote(meta.artist)})`);
  head.push(`\\tempo (${meta.tempo || (segment.fromSeconds ? 60 : 90)})`);
  head.push(`\\tuning (${segment.tuning.map(m => midiToName(m).toLowerCase()).join(' ')})`);
  if (meta.capo) head.push(`\\capo (${meta.capo})`);
  // Guitar music is written an octave above how it sounds. (alphaTex's sign
  // runs opposite to the written direction.)
  head.push('\\displaytranspose (12)');

  let prevTs = null;
  const bars = segment.bars.map(bar => {
    const parts = [];
    if (bar.ts && (!prevTs || bar.ts[0] !== prevTs[0] || bar.ts[1] !== prevTs[1])) {
      parts.push(`\\ts (${bar.ts[0]} ${bar.ts[1]})`);
      prevTs = bar.ts;
    }
    if (bar.section) parts.push(`\\section (${quote(bar.section)})`);
    if (bar.repeatStart) parts.push('\\ro');
    if (bar.repeatEnd) parts.push(`\\rc (${bar.repeatEnd})`);

    const events = [...bar.events].sort((a, b) => a.tick - b.tick);
    let cursor = 0;
    const rest = (len) => { for (const v of decompose(len)) parts.push(beatTex([], v)); };
    events.forEach((e, i) => {
      if (bar.ts && e.tick > cursor) rest(e.tick - cursor);
      let end = e.tick + e.dur;
      if (events[i + 1]) end = Math.min(end, events[i + 1].tick);
      if (bar.ts) end = Math.min(end, bar.length);
      const values = decompose(Math.max(end - e.tick, Q / 8));
      values.forEach((v, k) => {
        const extra = k === 0 ? { chord: e.chord, text: e.text, lyrics: e.lyrics, tied: e.tied } : { tied: e.notes.length > 0 };
        parts.push(beatTex(e.notes, v, extra));
      });
      cursor = Math.max(cursor, end);
    });
    if (bar.ts && cursor < bar.length) rest(bar.length - cursor);
    if (!events.length && !bar.ts) parts.push('r.4');
    return parts.join(' ');
  });
  return `${head.join('\n')}\n${bars.join(' |\n')}\n`;
}
