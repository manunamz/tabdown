// Chords over lyrics -> rows of (chord, lyric) pieces, split at each chord's
// column so the pieces can wrap on a narrow screen and keep every space.
//
//   { type: 'label', text }                  [Chorus]
//   { type: 'line', pieces: [{ chord, text }] }
//   { type: 'blank' }

import { classifyRow } from './rows.js';

const SECTION = /^\s*\[([^\]]+)\]\s*$/;

export function parseSheet(lines) {
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { rows.push({ type: 'blank' }); continue; }
    const label = SECTION.exec(line);
    if (label) { rows.push({ type: 'label', text: label[1].trim() }); continue; }
    const chords = classifyRow(line)?.kind === 'chords' ? classifyRow(line).marks : null;
    if (!chords) { rows.push({ type: 'line', pieces: [{ chord: '', text: line }] }); continue; }
    const next = lines[i + 1];
    const lyric = next !== undefined && next.trim() && !SECTION.test(next) && classifyRow(next)?.kind !== 'chords' ? next : null;
    if (lyric !== null) i++;
    rows.push({ type: 'line', pieces: split(chords, lyric ?? '') });
  }
  return rows;
}

function split(chords, lyric) {
  const pieces = [];
  if (chords[0].col > 0 && lyric.slice(0, chords[0].col).trim()) pieces.push({ chord: '', text: lyric.slice(0, chords[0].col) });
  chords.forEach((c, k) => {
    const end = chords[k + 1]?.col ?? Math.max(lyric.length, c.col);
    pieces.push({ chord: c.name, text: lyric.slice(c.col, end) });
  });
  return pieces;
}
