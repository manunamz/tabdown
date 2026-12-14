// Note names, tunings and the header lines that set them.

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// "E", "f#", "Bb3" -> { pc, octave|null }
export function parseNoteName(name) {
  const m = /^([A-Ga-g])([#b]?)(-?\d)?$/.exec(name.trim());
  if (!m) return null;
  let pc = STEPS[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  pc = (pc + 12) % 12;
  return { pc, octave: m[3] === undefined ? null : Number(m[3]) };
}

export function midiToName(midi) {
  return NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
}

// Default tunings, high string first (the order strings appear in tab).
export const DEFAULT_TUNINGS = {
  4: [43, 38, 33, 28], // bass G2 D2 A1 E1
  5: [43, 38, 33, 28, 23],
  6: [64, 59, 55, 50, 45, 40],
  7: [64, 59, 55, 50, 45, 40, 35],
  8: [64, 59, 55, 50, 45, 40, 35, 30],
};

// Names low to high -> midi high to low. Names without an octave climb from
// the lowest string, which sits between A1 and G#2 (A1..G#1 for bass).
export function tuningFromNames(namesLowToHigh, bass = false) {
  const notes = namesLowToHigh.map(parseNoteName);
  if (!notes.length || notes.some(n => !n)) return null;
  const midi = [];
  const floor = bass ? 21 : 33;
  for (const n of notes) {
    if (n.octave !== null) { midi.push((n.octave + 1) * 12 + n.pc); continue; }
    if (!midi.length) {
      let p = floor + ((n.pc - floor) % 12 + 12) % 12;
      midi.push(p);
    } else {
      const prev = midi[midi.length - 1];
      let p = prev + 1 + ((n.pc - prev - 1) % 12 + 12) % 12;
      midi.push(p);
    }
  }
  return midi.reverse();
}

const NAMED_TUNINGS = {
  standard: 'E A D G B E',
  'drop d': 'D A D G B E',
  'drop c': 'C G C F A D',
  dadgad: 'D A D G A D',
  'open g': 'D G D G B D',
  'open d': 'D A D F# A D',
  'half step down': 'Eb Ab Db Gb Bb Eb',
};

// Reads a tuning from a header value: "E A D G B E", "Drop D",
// "low to high: E2 A2 D3 G3 B3 E4", "Standard tuning".
export function parseTuning(value) {
  const highToLow = /high to low/i.test(value);
  let v = value.slice(value.lastIndexOf(':') + 1).replace(/\btuning\b/i, '').trim();
  const named = NAMED_TUNINGS[v.toLowerCase()];
  if (named) v = named;
  const names = v.split(/[\s,]+/).filter(Boolean);
  if (highToLow) names.reverse();
  return tuningFromNames(names);
}

export function parseCapo(value) {
  if (/no capo|none/i.test(value)) return 0;
  const m = /(\d+)/.exec(value);
  return m ? Number(m[1]) : 0;
}
