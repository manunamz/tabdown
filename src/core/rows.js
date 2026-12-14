// Classifies and reads the rows written above a tab staff: chord names, time
// signatures, and the rhythm row in any of its dialects.
//
// Rhythm dialects:
//   letters  W H Q E S T (whole..32nd), "." dotted, "3" suffix for triplets
//   counts   1 e & a 2 e & a ... (also + for &, "trip"/"let" for triplets)
//   stems    o whole, d half, | quarter, |' eighth, |'' 16th,
//            |_| beamed eighths, |=| beamed 16ths, "." dotted, "3" before a group
//   seconds  "sec 0.00 0.50 ..." as exported by yt-guitar-tabs

export const Q = 960; // ticks per quarter note
const LETTERS = { W: 4 * Q, H: 2 * Q, Q: Q, E: Q / 2, S: Q / 4, T: Q / 8 };

export const DIALECTS = ['letters', 'counts', 'stems', 'seconds'];

export function tokens(line) {
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(line))) out.push({ col: m.index, text: m[0] });
  return out;
}

const CHORD = /^(N\.?C\.?|[A-G][#b]?(m|maj|min|dim|aug|sus|add|M)?\d*(\(?(sus|add|maj|b|#|no)\d+\)?)*(\+|°|ø)?(\/[A-G][#b]?)?)$/;
const TIME_SIG = /^(\d{1,2})\/(\d{1,2})$/;
const LETTER = /^([WHQEST])(\.?)(3?)$/;
const COUNT = /^(\d{1,2}|e|&|\+|a|trip|let)$/;
const SECONDS = /^\d+(\.\d+)?$/;

// Returns { kind, ...data } or null when the row isn't an annotation row.
export function classifyRow(line, forced) {
  const t = tokens(line);
  if (!t.length) return null;
  if (t.every(x => TIME_SIG.test(x.text))) {
    return { kind: 'timesig', marks: t.map(x => { const [, n, d] = TIME_SIG.exec(x.text); return { col: x.col, num: +n, den: +d }; }) };
  }
  if (t[0].text === 'sec' && t.slice(1).every(x => SECONDS.test(x.text))) return readSeconds(t);
  const dialect = forced && forced !== 'auto' ? forced : detect(line, t);
  if (dialect === 'letters' && t.every(x => LETTER.test(x.text))) return readLetters(t);
  if (dialect === 'counts' && t.every(x => COUNT.test(x.text))) return readCounts(t);
  if (dialect === 'stems' && /^[\s|_='.od3]+$/.test(line)) return readStems(line);
  if (t.every(x => CHORD.test(x.text))) return { kind: 'chords', marks: t.map(x => ({ col: x.col, name: x.text })) };
  return null;
}

function detect(line, t) {
  if (t.every(x => LETTER.test(x.text))) {
    // A row of only "E" could be an E chord; three or more reads as eighths.
    if (t.some(x => x.text !== 'E') || t.length >= 3) return 'letters';
  }
  if (t.length > 1 && t.every(x => COUNT.test(x.text)) && t.some(x => /^\d/.test(x.text))) return 'counts';
  if (/^[\s|_='.od3]+$/.test(line) && /[|od]/.test(line)) return 'stems';
  return null;
}

function readLetters(t) {
  const marks = [];
  for (const x of t) {
    const [, l, dot, trip] = LETTER.exec(x.text);
    let ticks = LETTERS[l];
    if (dot) ticks *= 1.5;
    if (trip) ticks = ticks * 2 / 3;
    marks.push({ col: x.col, ticks });
  }
  return { kind: 'rhythm', dialect: 'letters', marks };
}

const FRACTIONS = { e: 1 / 4, '&': 1 / 2, '+': 1 / 2, a: 3 / 4, trip: 1 / 3, let: 2 / 3 };

function readCounts(t) {
  const marks = [];
  let beat = 1;
  for (const x of t) {
    if (/^\d/.test(x.text)) { beat = Number(x.text); marks.push({ col: x.col, beat, frac: 0 }); }
    else marks.push({ col: x.col, beat, frac: FRACTIONS[x.text] });
  }
  return { kind: 'rhythm', dialect: 'counts', marks };
}

function readSeconds(t) {
  return { kind: 'rhythm', dialect: 'seconds', marks: t.slice(1).map(x => ({ col: x.col, time: Number(x.text) })) };
}

function readStems(line) {
  const marks = [];
  let triplets = 0;
  for (let c = 0; c < line.length; c++) {
    const ch = line[c];
    if (ch === '3') { triplets = 3; continue; }
    let ticks = null;
    if (ch === 'o') ticks = 4 * Q;
    else if (ch === 'd') ticks = 2 * Q;
    else if (ch === '|') {
      let flags = 0;
      while (line[c + 1 + flags] === "'") flags++;
      const beam = (b) => (b === '=' ? 2 : b === '_' ? 1 : 0);
      flags = Math.max(flags, beam(line[c - 1]), beam(line[c + 1]));
      ticks = Q / 2 ** flags;
    }
    if (ticks === null) continue;
    let k = c + 1;
    while (line[k] === "'") k++;
    if (line[k] === '.') ticks *= 1.5;
    if (triplets) { ticks = ticks * 2 / 3; triplets--; }
    marks.push({ col: c, ticks });
  }
  return { kind: 'rhythm', dialect: 'stems', marks };
}
