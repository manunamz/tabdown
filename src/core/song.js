// Song text -> model. A song is plain text: header lines (Tuning:, Capo:,
// Tempo:, Time:), [Section] markers, chords-over-lyrics, and tab systems with
// optional rows above them and lyric lines right below them. Every rhythm
// dialect lands in the same model:
//
//   { meta, segments: [{ type: 'text', lines } | { type: 'tab', tuning, timed, bars }], warnings }
//   bar   = { ts: [num, den] | null, length, events, section?, repeatStart?, repeatEnd?, tempo? }
//   event = { tick, dur, notes: [{ string, fret, ...techniques }], chord?, text?, lyrics?, tied? }
//
// lyrics holds one syllable per verse ('' where a verse has none).
//
// Ticks: a quarter note is 960.

import { isStringLine, parseSystem } from './staff.js';
import { classifyRow, Q } from './rows.js';
import { barsFromTimes } from './timing.js';
import { DEFAULT_TUNINGS, parseCapo, parseTuning, tuningFromNames, parseNoteName } from './pitch.js';

const HEADER = /^\s*(tuning|capo|tempo|bpm|time|rhythm|title|artist)\b[^:\n]*:\s*(.*)$/i;
const SECTION = /^\s*\[([^\]]+)\]\s*$/;

export const RHYTHM_OPTIONS = ['auto', 'letters', 'counts', 'stems', 'seconds', 'spacing', 'none'];

// options: { rhythm: 'auto' | dialect | 'spacing' | 'none', tempo, grid }
export function parseSong(text, options = {}) {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const meta = { title: null, artist: null, tuning: null, capo: 0, tempo: null, rhythm: null };
  const warnings = [];

  // Header lines anywhere in the song set its metadata.
  for (const line of lines) {
    const m = HEADER.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === 'tuning') meta.tuning = parseTuning(line) || meta.tuning;
    else if (key === 'capo') meta.capo = parseCapo(value);
    else if (key === 'tempo' || key === 'bpm') meta.tempo = Number(/\d+/.exec(value)?.[0]) || meta.tempo;
    else if (key === 'rhythm') meta.rhythm = value.toLowerCase();
    else if (key === 'title') meta.title = value;
    else if (key === 'artist') meta.artist = value;
  }
  const rhythm = options.rhythm && options.rhythm !== 'auto' ? options.rhythm : meta.rhythm || 'auto';
  const tempo = options.tempo || meta.tempo || null;
  const ctx = { rhythm, tempo, grid: options.grid || Q / 4, warnings, ts: null };

  const items = itemize(lines, rhythm);
  const segments = [];
  let run = null; // the tab segment being built
  let textSeg = null;
  let pendingSection = null;
  let pendingSectionAt = null;

  const closeRun = () => {
    if (!run) return;
    flushSeconds(run, ctx);
    run.timed = run.bars.length > 0 && run.bars.every(b => b.ts);
    run = null;
  };
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.type === 'system') {
      textSeg = null;
      if (!run) {
        // from/to: the lines it came from, so tidy can rewrite them in place.
        run = { type: 'tab', tuning: null, bars: [], pending: [], cursor: 0, from: pendingSectionAt ?? it.at, dialects: new Set() };
        segments.push(run);
      }
      run.to = it.end;
      run.tuning ||= tuningFor(it.system.labels, meta, warnings);
      addSystem(run, it, pendingSection, ctx);
      pendingSection = null;
      pendingSectionAt = null;
    } else if (it.type === 'section') {
      const next = items.slice(i + 1).find(x => x.type !== 'blank' && x.type !== 'header');
      if (next?.type === 'system') { pendingSection = it.name; pendingSectionAt = it.at; continue; }
      closeRun();
      if (!textSeg) segments.push(textSeg = { type: 'text', lines: [] });
      textSeg.lines.push(it.line);
    } else if (it.type === 'blank' || it.type === 'header') {
      if (textSeg && it.type === 'blank') textSeg.lines.push('');
      if (it.type === 'header' && /^\s*time\b/i.test(it.line)) {
        const m = /(\d+)\s*\/\s*(\d+)/.exec(it.line);
        if (m) ctx.ts = [+m[1], +m[2]];
      }
    } else {
      closeRun();
      if (!textSeg) segments.push(textSeg = { type: 'text', lines: [] });
      textSeg.lines.push(it.line);
    }
  }
  closeRun();
  for (const s of segments) {
    if (s.type === 'tab') { delete s.pending; delete s.cursor; }
    if (s.type === 'text') while (s.lines.length && !s.lines.at(-1).trim()) s.lines.pop();
  }
  return { meta: { ...meta, tempo }, segments: segments.filter(s => s.type === 'tab' || s.lines.length), warnings };
}

// Splits lines into systems (with the rows above and lyric lines below them),
// sections, headers, blanks and plain text.
function itemize(lines, rhythm) {
  const kinds = lines.map(l => (isStringLine(l) ? 'string' : null));
  const items = [];
  const consumed = new Set();
  const systems = [];
  for (let i = 0; i < lines.length; ) {
    if (kinds[i] !== 'string') { i++; continue; }
    let j = i;
    while (j < lines.length && kinds[j] === 'string') j++;
    if (j - i >= 4 && j - i <= 8) {
      const rows = [];
      for (let k = i - 1; k >= 0 && lines[k].trim() && !consumed.has(k) && kinds[k] !== 'string'; k--) {
        const row = classifyRow(lines[k], rhythm);
        if (!row) break;
        rows.unshift(row);
        consumed.add(k);
      }
      for (let k = i; k < j; k++) consumed.add(k);
      // Lines right under the staff, with no blank between, are lyrics: one
      // per verse. A row that belongs above the next staff ends them.
      const lyrics = [];
      let end = j;
      while (end < lines.length && isLyricLine(lines[end], rhythm)) { lyrics.push(lines[end]); consumed.add(end); end++; }
      systems.push({ at: i - rows.length, end, rows, lyrics, system: parseSystem(lines.slice(i, j)) });
    }
    i = j;
  }
  let s = 0;
  for (let i = 0; i < lines.length; i++) {
    if (s < systems.length && systems[s].at === i) {
      items.push({ type: 'system', ...systems[s] });
      i = systems[s].end - 1;
      s++;
      continue;
    }
    if (consumed.has(i)) continue;
    const line = lines[i];
    // A markdown code fence (```tabdown) around the song is only a wrapper.
    if (!line.trim() || /^\s*(```|~~~)/.test(line)) items.push({ type: 'blank' });
    else if (SECTION.test(line)) items.push({ type: 'section', name: SECTION.exec(line)[1].trim(), line, at: i });
    else if (HEADER.test(line)) items.push({ type: 'header', line });
    else items.push({ type: 'text', line });
  }
  return items;
}

function isLyricLine(line, rhythm) {
  if (!line.trim() || isStringLine(line) || SECTION.test(line) || HEADER.test(line)) return false;
  // "_" alone keeps a verse's line in a system where it has no words.
  return /^[\s_]+$/.test(line) || !classifyRow(line, rhythm);
}

// Lyric syllables, in order: words split at spaces and at hyphens within a
// word ("riv-er" is "riv-" then "er"). Each _ is a note that holds the
// syllable before it (null here). A lone - joins the words either side of it,
// so songbook spacing ("riv - er") reads the same.
function syllables(line) {
  const out = [];
  for (const word of line.trim().split(/\s+/)) {
    if (/^-+$/.test(word)) {
      if (out.at(-1) && !out.at(-1).endsWith('-')) out[out.length - 1] += '-';
      continue;
    }
    if (word.startsWith('-') && out.at(-1) && !out.at(-1).endsWith('-')) out[out.length - 1] += '-';
    for (const piece of word.match(/[^-_]+-*|_/g) || []) out.push(piece === '_' ? null : piece);
  }
  return out;
}

function tuningFor(labels, meta, warnings) {
  const n = labels.length;
  if (meta.tuning?.length === n) return meta.tuning;
  if (meta.tuning) warnings.push(`Tuning has ${meta.tuning.length} strings but the tab has ${n}; using the tab's labels.`);
  const parsed = labels.map(parseNoteName);
  if (parsed.every(Boolean)) {
    const fromLabels = tuningFromNames([...labels].reverse(), n <= 5);
    if (fromLabels) return fromLabels;
  }
  return DEFAULT_TUNINGS[n] || DEFAULT_TUNINGS[6];
}

function barLength(ts) {
  return ts ? ts[0] * (4 * Q / ts[1]) : 4 * Q;
}

function addSystem(run, it, section, ctx) {
  const { system, rows } = it;
  const rhythmRow = ctx.rhythm === 'none' || ctx.rhythm === 'spacing' ? null : rows.find(r => r.kind === 'rhythm');
  run.dialects.add(rhythmRow?.dialect || (ctx.rhythm === 'spacing' ? 'spacing' : 'none'));
  const chordRow = rows.find(r => r.kind === 'chords');
  const tsRow = rows.find(r => r.kind === 'timesig');
  const noteCols = [...system.columns.keys()].sort((a, b) => a - b);
  const chordAt = chordMarks(chordRow, noteCols);
  const lyricAt = lyricMarks(it.lyrics, noteCols, ctx.warnings);

  if (rhythmRow?.dialect === 'seconds') {
    for (const col of noteCols) {
      const mark = nearest(rhythmRow.marks, col);
      run.pending.push({ time: mark.time, notes: system.columns.get(col), chord: chordAt.get(col), lyrics: lyricAt.get(col), section });
      section = null;
    }
    if (system.trailing && run.pending.length) run.pending.at(-1).text = system.trailing;
    return;
  }
  flushSeconds(run, ctx);

  // Bar ranges from the barlines; a system without inner barlines is one bar.
  let cols = system.barCols.length ? [...system.barCols] : [system.firstCol];
  if (cols.at(-1) < system.endCol) cols.push(system.endCol + 1);
  if (cols.length < 2) cols.push(system.endCol + 1);
  const ranges = [];
  for (let k = 0; k + 1 < cols.length; k++) {
    const [start, end] = [cols[k], cols[k + 1]];
    const inside = noteCols.filter(c => c > start && c < end);
    const marks = rhythmRow ? rhythmRow.marks.filter(m => m.col > start - 1 && m.col < end) : [];
    if (!inside.length && !marks.length && end - start < 3) continue;
    ranges.push({ start, end, inside, marks });
  }

  ranges.forEach((r, k) => {
    let marked = null;
    for (const m of tsRow?.marks || []) {
      if ((m.col >= r.start && m.col < r.end) || (k === 0 && m.col < r.start)) marked = ctx.ts = [m.num, m.den];
    }
    const bar = { ts: null, length: 0, events: [] };
    // Untimed tab ignores a written time signature but keeps it for the text.
    if (marked) bar.tsMark = marked;
    if (k === 0 && section) bar.section = section;
    if (system.repeatStart.has(r.start)) bar.repeatStart = true;
    if (system.repeatEnd.has(r.end)) bar.repeatEnd = 2;

    const notesAt = c => system.columns.get(c);
    if (!rhythmRow && ctx.rhythm !== 'spacing') {
      r.inside.forEach((c, n) => bar.events.push({ tick: n * Q, dur: Q, notes: notesAt(c), chord: chordAt.get(c), lyrics: lyricAt.get(c) }));
      bar.length = Math.max(Q, r.inside.length * Q);
    } else if (!rhythmRow) {
      bar.ts = ctx.ts || [4, 4];
      bar.length = barLength(bar.ts);
      // Beat one sits just after the barline's leading dash: |-0---
      const zero = r.start + 2, span = Math.max(1, r.end - zero);
      let last = -1;
      for (const c of r.inside) {
        let tick = Math.round((Math.max(0, c - zero) / span) * bar.length / ctx.grid) * ctx.grid;
        if (tick <= last) tick = last + ctx.grid;
        if (tick >= bar.length) break;
        bar.events.push({ tick, notes: notesAt(c), chord: chordAt.get(c), lyrics: lyricAt.get(c) });
        last = tick;
      }
      fillDurations(bar);
    } else if (rhythmRow.dialect === 'counts') {
      bar.ts = ctx.ts || [Math.max(...r.marks.map(m => m.beat), 1), 4];
      bar.length = barLength(bar.ts);
      const beat = 4 * Q / bar.ts[1];
      const anchors = r.marks.map(m => ({ col: m.col, tick: (m.beat - 1 + m.frac) * beat }));
      anchors.push({ col: r.end, tick: bar.length });
      let last = -1;
      for (const c of r.inside) {
        let tick = Math.round(interpolate(anchors, c) / 120) * 120;
        if (tick <= last) tick = last + 120;
        bar.events.push({ tick, notes: notesAt(c), chord: chordAt.get(c), lyrics: lyricAt.get(c) });
        last = tick;
      }
      fillDurations(bar);
    } else {
      // letters and stems: each mark is one beat, in order; a mark over no
      // note is a rest.
      const byMark = new Map(r.marks.map(m => [m, []]));
      for (const c of r.inside) {
        const m = nearest(r.marks, c);
        if (!m) continue;
        if (Math.abs(m.col - c) > 2) ctx.warnings.push(`A note at column ${c + 1} sits ${Math.abs(m.col - c)} columns from its rhythm mark.`);
        byMark.get(m).push(c);
      }
      let tick = 0;
      for (const m of r.marks) {
        const cs = byMark.get(m);
        const notes = cs.flatMap(c => notesAt(c));
        bar.events.push({ tick, dur: m.ticks, notes, chord: cs.map(c => chordAt.get(c)).find(Boolean), lyrics: cs.map(c => lyricAt.get(c)).find(Boolean) });
        tick += m.ticks;
      }
      bar.length = tick;
      const expect = ctx.ts && barLength(ctx.ts);
      bar.ts = ctx.ts && expect === tick ? ctx.ts : tsFor(tick);
      if (ctx.ts && expect !== tick) ctx.warnings.push(`Bar ${run.bars.length + 1} adds up to ${tick / Q} beats, not ${ctx.ts[0]}/${ctx.ts[1]}.`);
    }
    for (const e of bar.events) if (!e.lyrics) delete e.lyrics;
    run.bars.push(bar);
  });
  const lastEvent = run.bars.at(-1)?.events.at(-1);
  if (system.trailing && lastEvent) lastEvent.text = system.trailing;
}

// Seconds (yt-guitar-tabs) carry clock time, not bars: quantize at the tempo
// (60 when none is given, so a second is a beat), then cut into bars.
function flushSeconds(run, ctx) {
  if (!run.pending.length) return;
  const tempo = ctx.tempo || 60;
  if (!ctx.tempo && !ctx.warnedTempo) {
    ctx.warnings.push('Timestamps without a tempo: reading one second as one beat. Add "Tempo: 96" for real bars.');
    ctx.warnedTempo = true;
  }
  const bars = barsFromTimes(run.pending, { tempo, grid: ctx.grid, ts: ctx.ts || [4, 4] });
  run.bars.push(...bars);
  run.pending = [];
  run.fromSeconds = true;
}

function fillDurations(bar) {
  bar.events.forEach((e, i) => { e.dur = (bar.events[i + 1]?.tick ?? bar.length) - e.tick; });
}

function tsFor(ticks) {
  if (ticks % Q === 0) return [ticks / Q, 4];
  if (ticks % (Q / 2) === 0) return [ticks / (Q / 2), 8];
  return [Math.max(1, Math.round(ticks / (Q / 4))), 16];
}

function nearest(marks, col) {
  let best = null;
  for (const m of marks) if (!best || Math.abs(m.col - col) < Math.abs(best.col - col)) best = m;
  return best;
}

function interpolate(anchors, col) {
  if (col <= anchors[0].col) return anchors[0].tick;
  for (let i = 0; i + 1 < anchors.length; i++) {
    const a = anchors[i], b = anchors[i + 1];
    if (col <= b.col) return a.tick + (b.tick - a.tick) * (col - a.col) / Math.max(1, b.col - a.col);
  }
  return anchors.at(-1).tick;
}

// Each chord name attaches to the first note at or just before its column.
function chordMarks(row, noteCols) {
  const out = new Map();
  for (const m of row?.marks || []) {
    const col = noteCols.find(c => c >= m.col - 1) ?? noteCols.at(-1);
    if (col !== undefined && !out.has(col)) out.set(col, m.name);
  }
  return out;
}

// Syllables go to the system's notes in order, one each; spacing doesn't
// matter. Returns col -> [syllable per verse].
function lyricMarks(lines, noteCols, warnings) {
  const out = new Map();
  (lines || []).forEach((line, verse) => {
    const sung = syllables(line);
    sung.forEach((text, k) => {
      if (k >= noteCols.length) {
        if (k === noteCols.length) warnings.push(`The lyrics "${sung.slice(k).filter(Boolean).join(' ')}" run past the last note of their staff.`);
        return;
      }
      if (text === null) return;
      if (!out.has(noteCols[k])) out.set(noteCols[k], new Array(lines.length).fill(''));
      out.get(noteCols[k])[verse] = text;
    });
  });
  return out;
}
