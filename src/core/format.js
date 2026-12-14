// Model -> song text, with the rhythm row written in any dialect. This is how
// a tab written in one dialect gets shown or saved in another.
//
// Lossy spots: a length that needs ties (five 16ths, say) comes out as a note
// plus rests in letters and stems, and counts only mark where notes start.

import { Q } from './rows.js';
import { decompose } from './alphatex.js';
import { midiToName } from './pitch.js';

const LETTER = { 1: 'W', 2: 'H', 4: 'Q', 8: 'E', 16: 'S', 32: 'T' };
const MAX_WIDTH = 78;

export function toText(model, options = {}) {
  const rhythm = options.rhythm || 'letters';
  const out = [];
  const { meta } = model;
  if (meta.title) out.push(`Title: ${meta.title}`);
  if (meta.artist) out.push(`Artist: ${meta.artist}`);
  const firstTab = model.segments.find(s => s.type === 'tab');
  if (firstTab) out.push(`Tuning: ${[...firstTab.tuning].reverse().map(m => midiToName(m).replace(/-?\d+$/, '')).join(' ')}`);
  if (meta.capo) out.push(`Capo: ${meta.capo}`);
  if (meta.tempo) out.push(`Tempo: ${meta.tempo}`);
  if (out.length) out.push('');
  for (const seg of model.segments) {
    if (seg.type === 'text') out.push(...seg.lines, '');
    else if (rhythm === 'seconds') out.push(...secondsSegment(seg, meta), '');
    else out.push(...tabSegment(seg, rhythm), '');
  }
  while (out.length && !out.at(-1).trim()) out.pop();
  return out.join('\n') + '\n';
}

// One tab segment's lines, with its rhythm row in the given dialect.
export function formatSegment(seg, meta, rhythm) {
  return rhythm === 'seconds' ? secondsSegment(seg, meta) : tabSegment(seg, rhythm);
}

function labelsFor(tuning) {
  // Lowercase the top string when its name repeats lower down: e B G D A E.
  const names = tuning.map(m => midiToName(m).replace(/-?\d+$/, ''));
  return names.map((n, i) => (i === 0 && names.slice(1).includes(n) ? n.toLowerCase() : n));
}

// For h/p and slides: the next note on the same string decides the letter.
function linkNotes(seg) {
  const last = new Map();
  for (const bar of seg.bars) {
    for (const e of [...bar.events].sort((a, b) => a.tick - b.tick)) {
      if (e.tied) continue;
      for (const n of e.notes) {
        const prev = last.get(n.string);
        if (prev) prev.nextFret = n.fret;
        last.set(n.string, n);
      }
    }
  }
}

function noteText(n) {
  let s = n.dead ? 'x' : n.ghost ? `(${n.fret})` : n.harmonic === 'natural' ? `<${n.fret}>` : String(n.fret);
  if (n.harmonic === 'artificial') s += `<${n.touch}>`;
  if (n.bend) {
    s += `b${n.fret + n.bend[1] / 2}`;
    if (n.bend.length > 2) s += `r${n.fret + n.bend[2] / 2}`;
  }
  if (n.vibrato) s += '~';
  if (n.legato) s += n.nextFret !== undefined && n.nextFret < n.fret ? 'p' : 'h';
  else if (n.slide) s += n.nextFret !== undefined && n.nextFret < n.fret ? '\\' : '/';
  return s;
}

function valueToken(v, dialect) {
  const [, dur, dots, tuplet] = v;
  if (dialect === 'letters') return (LETTER[dur] || 'T') + (dots ? '.' : '') + (tuplet ? '3' : '');
  const flags = { 8: 1, 16: 2, 32: 3, 64: 4 }[dur] || 0;
  const head = dur === 1 ? 'o' : dur === 2 ? 'd' : '|' + "'".repeat(flags);
  return (tuplet ? '3' : '') + head + (dots ? '.' : '');
}

// Slots: one per printed beat, with its notes and the text above it.
function barSlots(bar, dialect) {
  const events = [...bar.events].sort((a, b) => a.tick - b.tick);
  const slots = [];
  if (dialect === 'counts') {
    const ticks = events.map(e => e.tick);
    const unit = [Q, Q / 2, Q / 4, Q / 3, Q / 6, Q / 8].find(u => ticks.every(t => t % u === 0) && (bar.length % u === 0)) || Q / 8;
    const beat = bar.ts ? (4 * Q) / bar.ts[1] : Q;
    const perBeat = Math.max(1, Math.round(beat / unit));
    const names = perBeat === 1 ? [''] : perBeat === 2 ? ['', '&'] : perBeat === 3 ? ['', 'trip', 'let'] : perBeat === 4 ? ['', 'e', '&', 'a'] : null;
    const len = bar.length || (events.length * Q);
    for (let t = 0; t < len; t += unit) {
      const e = events.find(x => x.tick === t);
      const k = Math.round((t % beat) / unit);
      const token = k === 0 ? String(Math.floor(t / beat) + 1) : names ? names[k] : '.';
      slots.push({ notes: e && !e.tied ? e.notes : [], token, chord: e?.chord, lyrics: e && !e.tied ? e.lyrics : undefined });
    }
    return slots;
  }
  // Letters and stems count every beat, so gaps and the bar's tail get rests.
  let cursor = 0;
  const push = (len, e) => decompose(len).forEach((v, k) => slots.push({
    notes: e && k === 0 && !e.tied ? e.notes : [],
    token: valueToken(v, dialect),
    value: v,
    chord: e && k === 0 ? e.chord : undefined,
    lyrics: e && k === 0 && !e.tied ? e.lyrics : undefined,
  }));
  events.forEach((e, i) => {
    if (dialect === 'none') {
      if (e.notes.length && !e.tied) slots.push({ notes: e.notes, token: '', chord: e.chord, lyrics: e.lyrics });
      return;
    }
    if (bar.ts && e.tick > cursor) push(e.tick - cursor);
    let end = e.tick + e.dur;
    if (events[i + 1]) end = Math.min(end, events[i + 1].tick);
    if (bar.ts) end = Math.min(end, bar.length);
    push(Math.max(end - e.tick, Q / 8), e);
    cursor = Math.max(cursor, end);
  });
  if (dialect !== 'none' && bar.ts && cursor < bar.length) push(bar.length - cursor);
  if (dialect === 'stems') {
    let t = 0;
    for (const s of slots) { s.tick = t; t += s.value[0]; }
  }
  return slots;
}

// Text that hangs off a slot (a chord name, a syllable) may run past it; widen
// only where it would run into the next one, or past the barline.
function makeRoom(slots, widths, textAt) {
  let last = -1;
  const need = (i) => { const t = textAt(slots[i]); return t.length + (t.endsWith('-') ? 0 : 1); };
  slots.forEach((s, i) => {
    if (!textAt(s)) return;
    if (last >= 0) {
      const room = widths.slice(last, i).reduce((a, b) => a + b, 0);
      if (room < need(last)) widths[i - 1] += need(last) - room;
    }
    last = i;
  });
  return last;
}

function layoutBar(bar, dialect, strings, verses) {
  const slots = barSlots(bar, dialect);
  const texts = slots.map(s => {
    const per = new Array(strings).fill('');
    for (const n of s.notes) per[n.string - 1] = noteText(n);
    return per;
  });
  const widths = slots.map((s, i) => Math.max(1, ...texts[i].map(t => t.length), s.token.replace(/^3/, '').length) + 1);
  if (dialect === 'counts') { const w = Math.max(...widths, 2); widths.fill(w); }
  makeRoom(slots, widths, s => s.chord);
  // Syllables go to notes in order, so a note with none gets a _ hold.
  const sungAt = (s, v) => s.lyrics?.[v] || (s.notes.length ? '_' : undefined);
  for (let v = 0; v < verses; v++) {
    const at = s => sungAt(s, v);
    const last = makeRoom(slots, widths, at);
    if (last >= 0) {
      const room = widths.slice(last).reduce((a, b) => a + b, 0) + 1;
      if (room < at(slots[last]).length) widths[widths.length - 1] += at(slots[last]).length - room;
    }
  }
  const width = 1 + widths.reduce((a, b) => a + b, 0);
  const lines = Array.from({ length: strings }, () => new Array(width).fill('-'));
  const rhythm = new Array(width).fill(' ');
  const chords = new Array(width).fill(' ');
  const lyrics = Array.from({ length: verses }, () => new Array(width + 1).fill(' '));
  let x = 1;
  const cols = [];
  slots.forEach((s, i) => {
    cols.push(x);
    texts[i].forEach((t, k) => { for (let j = 0; j < t.length; j++) lines[k][x + j] = t[j]; });
    let tok = s.token, tx = x;
    if (tok.startsWith('3') && dialect === 'stems') { tx = x - 1; }
    for (let j = 0; j < tok.length; j++) if (tx + j < width) rhythm[tx + j] = tok[j];
    if (s.chord) for (let j = 0; j < s.chord.length; j++) chords[x + j] = s.chord[j];
    lyrics.forEach((row, v) => { const l = sungAt(s, v) || ''; for (let j = 0; j < l.length; j++) row[x + j] = l[j]; });
    x += widths[i];
  });
  if (dialect === 'stems') beam(slots, cols, rhythm);
  if (bar.repeatStart && strings >= 4) { const m = Math.floor(strings / 2); lines[m - 1][0] = '*'; lines[m][0] = '*'; }
  if (bar.repeatEnd && strings >= 4) { const m = Math.floor(strings / 2); lines[m - 1][width - 1] = '*'; lines[m][width - 1] = '*'; }
  const note = [...bar.events].sort((a, b) => a.tick - b.tick).at(-1)?.text;
  return { width, lines, rhythm, chords, lyrics, firstCol: cols[0] ?? 1, note };
}

// Joins runs of identical eighths or 16ths inside one beat with _ or =.
function beam(slots, cols, rhythm) {
  for (let i = 0; i + 1 < slots.length; i++) {
    const a = slots[i], b = slots[i + 1];
    const [, da, dotA, ta] = a.value, [, db, dotB, tb] = b.value;
    if (da !== db || (da !== 8 && da !== 16) || dotA || dotB || ta !== tb) continue;
    if (!a.notes.length || !b.notes.length) continue;
    if (Math.floor(a.tick / Q) !== Math.floor(b.tick / Q)) continue;
    const ch = da === 8 ? '_' : '=';
    // Drop the flags; the beam carries them now.
    for (const s of [i, i + 1]) {
      let c = cols[s] + 1;
      while (rhythm[c] === "'") rhythm[c++] = ' ';
    }
    for (let c = cols[i] + 1; c < cols[i + 1]; c++) rhythm[c] = ch;
  }
}

function tabSegment(seg, dialect) {
  linkNotes(seg);
  const strings = seg.tuning.length;
  const verses = verseCount(seg);
  const labels = labelsFor(seg.tuning);
  const pad = Math.max(...labels.map(l => l.length));
  const out = [];
  let system = [];
  let systemWidth = 0;
  let prevTs = null;
  const flush = () => {
    if (!system.length) return;
    const prefix = pad + 1;
    const total = prefix + system.reduce((a, b) => a + b.width + 1, 0);
    const tsRow = new Array(total).fill(' ');
    const chordRow = new Array(total).fill(' ');
    const rhythmRow = new Array(total).fill(' ');
    const lyricRows = Array.from({ length: verses }, () => new Array(total).fill(' '));
    const rows = Array.from({ length: strings }, (_, k) => [...labels[k].padEnd(pad), '|']);
    let x = prefix;
    for (const b of system) {
      if (b.tsText) for (let j = 0; j < b.tsText.length; j++) tsRow[x + b.firstCol + j] = b.tsText[j];
      for (let j = 0; j < b.width; j++) { chordRow[x + j] = b.chords[j]; rhythmRow[x + j] = b.rhythm[j]; }
      // A syllable may reach the barline column.
      lyricRows.forEach((r, v) => { for (let j = 0; j <= b.width; j++) if (b.lyrics[v][j] !== ' ') r[x + j] = b.lyrics[v][j]; });
      b.lines.forEach((l, k) => rows[k].push(...l, '|'));
      x += b.width + 1;
    }
    const trim = (r) => r.join('').replace(/\s+$/, '');
    if (trim(tsRow)) out.push(trim(tsRow));
    if (trim(chordRow)) out.push(trim(chordRow));
    if (dialect !== 'none' && trim(rhythmRow)) out.push(trim(rhythmRow));
    // A margin note ("let ring") goes after the system, mid-staff.
    const note = system.at(-1).note;
    if (note) rows[Math.floor((strings - 1) / 2)].push('  ', note);
    out.push(...rows.map(r => r.join('')));
    // Lyrics go right under the staff, one line per verse. A verse with no
    // words in this system still gets its line so the verses stay in order.
    // Holds after a verse's last syllable say nothing; drop them.
    const sung = lyricRows.map(r => trim(r).replace(/(\s*_)+$/, ''));
    if (sung.some(Boolean)) for (const r of sung) out.push(r || '_');
    out.push('');
    system = [];
    systemWidth = 0;
  };
  for (const bar of seg.bars) {
    const laid = layoutBar(bar, dialect, strings, verses);
    if (bar.ts && (!prevTs || bar.ts[0] !== prevTs[0] || bar.ts[1] !== prevTs[1]) && dialect !== 'none') {
      laid.tsText = `${bar.ts[0]}/${bar.ts[1]}`;
    }
    if (!bar.ts && bar.tsMark) laid.tsText = `${bar.tsMark[0]}/${bar.tsMark[1]}`;
    if (bar.ts) prevTs = bar.ts;
    if (bar.section || (system.length && (systemWidth + laid.width > MAX_WIDTH || system.length >= 4))) flush();
    if (bar.section) out.push(`[${bar.section}]`);
    system.push(laid);
    systemWidth += laid.width + 1;
  }
  flush();
  while (out.length && !out.at(-1).trim()) out.pop();
  return out;
}

function verseCount(seg) {
  return Math.max(0, ...seg.bars.flatMap(b => b.events.map(e => e.lyrics?.length || 0)));
}

// The yt-guitar-tabs layout: a "sec" row of start times, twelve per system,
// pitch-named strings, no bars.
function secondsSegment(seg, meta) {
  const tempo = meta.tempo || 60;
  const labels = seg.tuning.map(m => midiToName(m));
  const events = [];
  let barStart = 0;
  for (const bar of seg.bars) {
    for (const e of [...bar.events].sort((a, b) => a.tick - b.tick)) {
      if (e.tied || !e.notes.length) continue;
      events.push({ time: ((barStart + e.tick) / Q) * 60 / tempo, notes: e.notes, lyrics: e.lyrics });
    }
    barStart += bar.length;
  }
  linkNotes(seg);
  const verses = verseCount(seg);
  const out = [];
  for (let start = 0; start < events.length; start += 12) {
    const block = events.slice(start, start + 12);
    const times = block.map(e => e.time.toFixed(2));
    // A column is as wide as its time, or its longest syllable.
    const widths = block.map((e, i) => Math.max(times[i].length, ...(e.lyrics || []).map(l => l.length)) + 1);
    out.push('sec  ' + times.map((t, i) => t.padEnd(widths[i])).join('').trimEnd());
    labels.forEach((label, k) => {
      const values = block.map(e => { const n = e.notes.find(n => n.string === k + 1); return n ? noteText(n) : '-'; });
      out.push(`${label.padEnd(3)} |` + values.map((v, i) => v.padEnd(widths[i], '-')).join('') + '|');
    });
    const lyricRows = Array.from({ length: verses }, (_, v) => ('     ' + block.map((e, i) => (e.lyrics?.[v] || '_').padEnd(widths[i])).join('')).trimEnd().replace(/(\s*_)+$/, ''));
    if (lyricRows.some(r => r.trim())) out.push(...lyricRows.map(r => r || '_'));
    out.push('');
  }
  while (out.length && !out.at(-1).trim()) out.pop();
  return out;
}
