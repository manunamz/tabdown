// Model -> ABC (abcnotation.com, v2.1), for abcjs and other ABC tools.
//
// ABC has pitches, not strings and frets, so the fingering is lost: a tool
// that draws tab from ABC (abcjs does) picks its own positions. Also lost:
// slides, bends, vibrato, dead and ghost notes, harmonics. Hammer-ons and
// pull-offs become slurs. Pitches are written as guitar music is, an octave
// above how they sound, and at concert pitch when there's a capo.

import { Q } from './rows.js';
import { decompose } from './alphatex.js';
import { midiToName } from './pitch.js';

const UNIT = Q / 2; // L:1/8
const LETTERS = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
const SHARP = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const BARS_PER_LINE = 4;

export function toAbc(model, options = {}) {
  const { meta } = model;
  const tabs = model.segments.filter(s => s.type === 'tab');
  const out = [];
  tabs.forEach((seg, i) => {
    if (i) out.push('');
    out.push(...tune(seg, meta, i + 1, tabs.length, options));
  });
  return out.join('\n') + '\n';
}

function tune(seg, meta, number, count, options) {
  const head = [`X:${number}`];
  const title = meta.title || 'Untitled';
  head.push(`T:${count > 1 ? `${title} (${number})` : title}`);
  if (meta.artist) head.push(`C:${meta.artist}`);
  const tuning = [...seg.tuning].reverse().map(m => midiToName(m).replace(/-?\d+$/, '')).join(' ');
  head.push(`% From tabdown. Tuning ${tuning}${meta.capo ? `, capo ${meta.capo}` : ''}. ABC has no strings or frets, so the fingering isn't kept.`);
  const firstTs = seg.bars.find(b => b.ts)?.ts;
  head.push(`M:${seg.timed && firstTs ? `${firstTs[0]}/${firstTs[1]}` : 'none'}`);
  head.push('L:1/8');
  head.push(`Q:1/4=${meta.tempo || (seg.fromSeconds ? 60 : 90)}`);
  head.push('K:C');

  const verses = Math.max(0, ...seg.bars.flatMap(b => b.events.map(e => e.lyrics?.length || 0)));
  const capo = meta.capo || 0;
  const pitch = n => seg.tuning[n.string - 1] + capo + n.fret + 12;
  const lines = [];
  let line = { music: '', lyrics: Array.from({ length: verses }, () => []), bars: 0 };
  const flush = () => {
    if (!line.bars) return;
    lines.push(line.music.trimEnd());
    for (const words of line.lyrics) lines.push(`w:${lyricLine(words)}`);
    line = { music: '', lyrics: Array.from({ length: verses }, () => []), bars: 0 };
  };

  let prevTs = firstTs;
  let slurOpen = false;
  seg.bars.forEach((bar, b) => {
    if (bar.section || line.bars >= (options.barsPerLine || BARS_PER_LINE)) flush();
    let music = '';
    if (b === 0 && bar.repeatStart) music += '|:';
    if (bar.section) music += `[P:${bar.section}]`;
    if (seg.timed && bar.ts && prevTs && (bar.ts[0] !== prevTs[0] || bar.ts[1] !== prevTs[1])) music += `[M:${bar.ts[0]}/${bar.ts[1]}]`;
    if (bar.ts) prevTs = bar.ts;

    // Accidentals last to the end of the bar, so each one is written only
    // when it changes.
    const accidentals = new Map();
    const note = (m) => {
      const pc = ((m % 12) + 12) % 12, octave = Math.floor(m / 12) - 1;
      const key = `${LETTERS[pc]}${octave}`;
      const sharp = SHARP[pc];
      let acc = '';
      if ((accidentals.get(key) || 0) !== sharp) { acc = sharp ? '^' : '='; accidentals.set(key, sharp); }
      let name = LETTERS[pc];
      if (octave >= 5) name = name.toLowerCase() + "'".repeat(octave - 5);
      else name += ','.repeat(4 - octave);
      return acc + name;
    };

    const pieces = [];
    const ts = bar.ts || [4, 4];
    const beat = ts[1] === 8 && ts[0] % 3 === 0 ? 3 * Q / 2 : 4 * Q / ts[1];
    let tick = 0;
    const events = [...bar.events].sort((a, c) => a.tick - c.tick);
    let cursor = 0;
    const rest = (len) => { for (const v of decompose(len)) pieces.push({ value: v, notes: [] }); };
    events.forEach((e, i) => {
      if (bar.ts && e.tick > cursor) rest(e.tick - cursor);
      let end = e.tick + e.dur;
      if (events[i + 1]) end = Math.min(end, events[i + 1].tick);
      if (bar.ts) end = Math.min(end, bar.length);
      const values = decompose(Math.max(end - e.tick, Q / 8));
      values.forEach((v, k) => pieces.push({ value: v, notes: e.notes, event: k === 0 ? e : null, tiedIn: k > 0 || e.tied }));
      cursor = Math.max(cursor, end);
    });
    if (bar.ts && cursor < bar.length) rest(bar.length - cursor);

    // The next piece in the tune, to know whether this one ties into it.
    const nextBar = seg.bars[b + 1];
    const nextEvent = nextBar && [...nextBar.events].sort((a, c) => a.tick - c.tick)[0];
    pieces.forEach((p, i) => {
      const next = pieces[i + 1];
      const tiesOn = p.notes.length && (next ? next.tiedIn && next.notes.length : nextEvent?.tied && nextEvent.tick === 0);
      // Triplets go in groups of three, (3; a run that isn't a multiple of
      // three gets one (3:2:n.
      if (p.value[3] && !pieces[i - 1]?.value[3]) {
        let n = 0;
        while (pieces[i + n]?.value[3]) n++;
        for (let k = 0; k < n; k++) pieces[i + k].tuplet = n % 3 ? (k ? '' : `(3:2:${n}`) : (k % 3 ? '' : '(3');
      }
      if (p.tuplet) music += p.tuplet;
      const e = p.event;
      if (e?.chord) music += `"${e.chord.replace(/"/g, '')}"`;
      if (e?.text) music += `"^${e.text.replace(/"/g, '')}"`;
      const legato = e && !p.tiedIn && p.notes.some(n => n.legato);
      if (legato && !slurOpen) { music += '('; slurOpen = true; }
      const ticks = p.value[3] ? p.value[0] * 3 / 2 : p.value[0];
      const len = length(ticks);
      if (!p.notes.length) music += `z${len}`;
      else {
        const heads = [...p.notes].sort((x, y) => pitch(x) - pitch(y)).map(n => note(pitch(n)));
        music += heads.length > 1 ? `[${heads.join('')}]${len}` : heads[0] + len;
      }
      if (tiesOn) music += '-';
      if (slurOpen && !legato && e && !p.tiedIn) { music += ')'; slurOpen = false; }
      // ABC beams notes written without a space between them: do that for
      // eighths and shorter within one beat.
      tick += p.value[0];
      const beamed = next && p.value[0] < Q && next.value[0] < Q && p.notes.length && next.notes.length && Math.round(tick) % beat !== 0;
      if (!beamed) music += ' ';
      // Every note takes a syllable in ABC, a tied one too, so a tied note
      // holds the syllable before it. Rests take none.
      if (p.notes.length) line.lyrics.forEach((words, v) => words.push((!p.tiedIn && e?.lyrics?.[v]) || null));
    });
    if (slurOpen && b === seg.bars.length - 1) { music = music.trimEnd() + ') '; slurOpen = false; }

    const last = b === seg.bars.length - 1;
    const close = bar.repeatEnd ? (nextBar?.repeatStart ? '::' : ':|') : nextBar?.repeatStart ? '|:' : last ? '|]' : '|';
    line.music += music.trimEnd() + ` ${close} `;
    line.bars++;
  });
  flush();
  return [...head, ...lines];
}

// Note length in eighths: 2, 3/2, /4 ...
function length(ticks) {
  let num = Math.round(ticks * 8 / UNIT), den = 8; // in 64ths of an eighth's 8ths
  const gcd = (a, c) => (c ? gcd(c, a % c) : a);
  const g = gcd(num, den);
  num /= g; den /= g;
  if (den === 1) return num === 1 ? '' : String(num);
  if (num === 1) return den === 2 ? '/' : `/${den}`;
  return `${num}/${den}`;
}

// One w: line. A note with no syllable holds the one before (_), or is
// skipped (*) when nothing has been sung yet.
function lyricLine(words) {
  let out = '';
  let sung = false;
  words.forEach((w, i) => {
    const sep = i === 0 ? '' : words[i - 1]?.endsWith('-') && w ? '' : ' ';
    if (!w) { out += sep + (sung ? '_' : '*'); return; }
    sung = true;
    const text = w.replace(/-+$/, '');
    out += sep + text.replace(/([_*~|\\-])/g, '\\$1') + (w.endsWith('-') ? '-' : '');
  });
  return out;
}
