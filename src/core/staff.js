// Reads one tab system (a run of string lines) into note columns and bars.
// Columns are absolute character positions in the source line, so rows
// written above the staff (chords, rhythm, time signatures) line up by index.

// "e|", "E4  |", "D#|", "B |" — a string label, then the first barline.
const STRING_LINE = /^\s*([A-Ga-g][#b]?-?\d?)\s*\|/;

export function isStringLine(line) {
  return STRING_LINE.test(line) && (line.match(/-/g) || []).length >= 3;
}

// Reads the string lines of one system. Returns
// { labels, firstCol, endCol, barCols, columns: Map(col -> notes[]), repeats, trailing }
export function parseSystem(lines) {
  const labels = [];
  const columns = new Map();
  const barColsPerLine = [];
  const repeatStart = new Set();
  const repeatEnd = new Set();
  let trailing = '';
  let endCol = 0;

  lines.forEach((line, i) => {
    const string = i + 1;
    const m = STRING_LINE.exec(line);
    labels.push(m[1]);
    const first = m[0].length - 1;
    const last = line.lastIndexOf('|');
    const after = line.slice(last + 1).trim();
    if (after && !trailing) trailing = after;
    endCol = Math.max(endCol, last);
    const bars = [];
    let prev = null; // last note on this string, for h/p, slides, bends
    let c = first;
    while (c <= last) {
      const ch = line[c];
      if (ch === '|') {
        bars.push(c);
        if (line[c + 1] === '*') repeatStart.add(c);
        if (line[c - 1] === '*') repeatEnd.add(c);
        c++;
        continue;
      }
      const note = readNote(line, c);
      if (note) {
        note.string = string;
        add(columns, note.col, note);
        prev = note;
        c = note.next;
        delete note.next;
        continue;
      }
      if (prev) {
        if (ch === 'h' || ch === 'p') prev.legato = true;
        else if (ch === '/' || ch === '\\' || ch === 's') prev.slide = true;
        else if (ch === '~') prev.vibrato = true;
        else if (ch === 'b') {
          const t = readNumber(line, c + 1);
          prev.bend = [0, (t ? t.value - prev.fret : 2) * 2];
          if (t) c = t.next - 1;
        } else if (ch === 'r' && prev.bend) {
          const t = readNumber(line, c + 1);
          prev.bend.push(t ? (t.value - prev.fret) * 2 : 0);
          if (t) c = t.next - 1;
        }
      }
      c++;
    }
    barColsPerLine.push(bars);
  });

  // Hand-written tab drifts; trust the barlines most lines agree on.
  const counts = new Map();
  for (const bars of barColsPerLine) for (const b of bars) counts.set(b, (counts.get(b) || 0) + 1);
  const barCols = [...counts].filter(([, n]) => n * 2 > lines.length).map(([b]) => b).sort((a, b) => a - b);
  const firstCol = Math.min(...lines.map(l => STRING_LINE.exec(l)[0].length - 1));

  return { labels, firstCol, endCol, barCols, columns, repeatStart, repeatEnd, trailing };
}

function add(map, col, note) {
  if (!map.has(col)) map.set(col, []);
  map.get(col).push(note);
}

function readNumber(line, c) {
  const m = /^\d{1,2}/.exec(line.slice(c));
  if (!m) return null;
  let s = m[0];
  if (s.length === 2 && Number(s) > 24) s = s[0]; // "35" is 3 then 5
  return { value: Number(s), next: c + s.length };
}

// A note starts at a digit, "x", "(" (ghost) or "<" (natural harmonic).
function readNote(line, c) {
  const ch = line[c];
  if (ch === 'x' || ch === 'X') return { col: c, fret: 0, dead: true, next: c + 1 };
  if (ch === '(') {
    const n = readNumber(line, c + 1);
    if (n && line[n.next] === ')') return { col: c, fret: n.value, ghost: true, next: n.next + 1 };
    return null;
  }
  if (ch === '<') {
    const n = readNumber(line, c + 1);
    if (n && line[n.next] === '>') return { col: c, fret: n.value, harmonic: 'natural', next: n.next + 1 };
    return null;
  }
  const n = readNumber(line, c);
  if (!n) return null;
  const note = { col: c, fret: n.value, next: n.next };
  // yt-guitar-tabs writes an artificial harmonic as 7<19>: hold 7, touch 19.
  if (line[n.next] === '<') {
    const t = readNumber(line, n.next + 1);
    if (t && line[t.next] === '>') {
      note.harmonic = 'artificial';
      note.touch = t.value;
      note.next = t.next + 1;
    }
  }
  return note;
}
