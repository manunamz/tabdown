// Tidy: lines a song's tab back up after free typing. Each run of tab is
// rewritten in place, in the rhythm format it was written in: marks over
// their notes, syllables under theirs, bars widened to fit. Every other line
// stays as typed.
//
// Tidy re-reads its own output and gives up, leaving the text alone, if the
// notes, chords, lyrics or sections would come out different.

import { parseSong } from './song.js';
import { formatSegment } from './format.js';

// Returns { text, changed } or { text (unchanged), changed: false, reason }.
export function tidy(text, options = {}) {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const model = parseSong(text, options);
  const before = music(model); // before formatting, which annotates the notes
  const runs = model.segments.filter(s => s.type === 'tab');
  if (!runs.length) return { text, changed: false };
  for (const run of runs) {
    if (run.dialects.has('spacing')) return { text, changed: false, reason: 'Tidy would change the spacing that "Guess from spacing" reads the rhythm from.' };
    if (run.dialects.size > 1) return { text, changed: false, reason: `Tidy can't rewrite a run of tab that mixes rhythm formats (${[...run.dialects].join(', ')}).` };
  }
  const out = [...lines];
  for (const run of [...runs].reverse()) {
    const [dialect] = run.dialects;
    const written = formatSegment(run, model.meta, dialect);
    out.splice(run.from, run.to - run.from, ...written);
  }
  const tidied = out.join('\n');
  const changed = tidied !== lines.join('\n');
  if (!changed) return { text, changed: false };
  if (music(parseSong(tidied, options)) !== before) {
    return { text, changed: false, reason: 'Tidy would have changed the music, so it left the text alone.' };
  }
  return { text: tidied, changed: true };
}

// What has to survive a tidy: every note's onset, pitch and techniques, and
// the chords, lyrics, sections and repeats.
function music(model) {
  return JSON.stringify(model.segments.filter(s => s.type === 'tab').map(seg => {
    let start = 0;
    return seg.bars.flatMap(bar => {
      const events = bar.events.filter(e => !e.tied && (e.notes.length || e.chord || e.lyrics)).map(e => [start + e.tick, e.notes.map(({ col, ...n }) => n), e.chord || null, e.lyrics || null, e.text || null]);
      start += bar.length;
      return [[bar.section || null, !!bar.repeatStart, bar.repeatEnd || 0, bar.ts || bar.tsMark || null], ...events];
    });
  }));
}
