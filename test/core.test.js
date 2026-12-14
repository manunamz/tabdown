import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as alphaTab from '@coderline/alphatab';
import { parseSong, toAlphaTex, toText, Q } from '../src/core/index.js';
import { parseTuning, tuningFromNames } from '../src/core/pitch.js';

const fixture = (name) => readFileSync(new URL(`../src/samples/${name}.txt`, import.meta.url), 'utf8');
const tabs = (model) => model.segments.filter(s => s.type === 'tab');

// Note onsets across the whole segment: "tick:fret/string,...".
function onsets(model) {
  const out = [];
  for (const seg of tabs(model)) {
    let start = 0;
    for (const bar of seg.bars) {
      for (const e of bar.events) {
        if (!e.notes.length || e.tied) continue;
        out.push(`${start + e.tick}:${e.notes.map(n => `${n.fret}/${n.string}`).sort().join(',')}`);
      }
      start += bar.length;
    }
  }
  return out;
}

// The same two bars, written in each dialect.
const EXPECTED = [
  '0:0/5', '960:1/2', '1440:2/3', '1920:1/2', '2880:0/1',
  '3840:3/4', '4320:2/3', '4800:1/2', '5280:2/3', '5760:1/2', '6240:3/2', '6720:0/1,1/2',
];

for (const dialect of ['letters', 'counts', 'stems']) {
  test(`${dialect}: reads the rhythm row`, () => {
    const model = parseSong(fixture(dialect));
    assert.deepEqual(model.warnings, []);
    assert.deepEqual(onsets(model), EXPECTED);
    const [seg] = tabs(model);
    assert.equal(seg.timed, true);
    assert.deepEqual(seg.bars.map(b => b.ts), [[4, 4], [4, 4]]);
    assert.equal(seg.bars[0].events[0].chord, 'Am');
  });
}

test('letters: header, section, techniques', () => {
  const model = parseSong(fixture('letters'));
  assert.equal(model.meta.title, 'Lantern Walk');
  assert.equal(model.meta.tempo, 92);
  const [seg] = tabs(model);
  assert.equal(seg.bars[0].section, 'Intro');
  const hammer = seg.bars[1].events.flatMap(e => e.notes).find(n => n.legato);
  assert.deepEqual([hammer.fret, hammer.string], [1, 2]);
});

test('seconds: reads the yt-guitar-tabs export', () => {
  const model = parseSong(fixture('seconds'));
  const [seg] = tabs(model);
  assert.deepEqual(seg.tuning, [64, 59, 55, 50, 45, 40]);
  // no tempo given: one second reads as one beat
  assert.deepEqual(onsets(model).slice(0, 4), ['0:0/5', '480:2/3', '960:1/2', '1440:0/1']);
  assert.match(model.warnings[0], /without a tempo/);
  const notes = seg.bars.flatMap(b => b.events).flatMap(e => e.notes);
  const harmonic = notes.find(n => n.harmonic);
  assert.deepEqual([harmonic.fret, harmonic.touch, harmonic.harmonic], [7, 19, 'artificial']);
  assert.ok(notes.find(n => n.fret === 5).slide);
  // the title lines stay as text
  assert.equal(model.segments[0].type, 'text');
});

test('seconds: a tempo turns clock time into bars', () => {
  const model = parseSong(fixture('seconds'), { tempo: 120 });
  assert.deepEqual(model.warnings, []);
  assert.deepEqual(onsets(model).slice(0, 3), ['0:0/5', '960:2/3', '1920:1/2']);
  const [seg] = tabs(model);
  assert.equal(seg.bars.length, 3); // the last note, at 4.00s, opens bar 3
});

test('untimed: one quarter per note, bars, repeats, chords, margin note', () => {
  const model = parseSong(fixture('untimed'));
  const [seg, text1] = model.segments;
  assert.equal(seg.type, 'tab');
  assert.equal(seg.timed, false);
  assert.equal(seg.bars.length, 2);
  assert.equal(seg.bars[0].section, 'Verse');
  assert.equal(seg.bars[0].repeatStart, true);
  assert.equal(seg.bars[1].repeatEnd, 2);
  assert.equal(seg.bars[1].events[0].chord, 'G');
  assert.equal(seg.bars[1].events.at(-1).text, 'let ring');
  // 0h1 is two notes: a hammer from 0 to 1
  const b = seg.bars[0].events.map(e => e.notes.map(n => n.fret + (n.legato ? 'h' : '')).join());
  assert.deepEqual(b, ['0', '2', '1', '0h', '1']);
  assert.deepEqual(text1.lines, ['   C           G', 'Something to sing over']);
  assert.equal(model.meta.capo, 0);
});

test('spacing: guesses rhythm from the dashes', () => {
  const model = parseSong(fixture('untimed'), { rhythm: 'spacing' });
  const [seg] = model.segments;
  assert.equal(seg.timed, true);
  assert.deepEqual(seg.bars[0].ts, [3, 4]);
  const ticks = seg.bars[0].events.map(e => e.tick);
  assert.equal(ticks[0], 0);
  assert.ok(ticks.every((t, i) => i === 0 || t > ticks[i - 1]) && ticks.at(-1) < 3 * Q, String(ticks));
});

test('none: ignores the rhythm row', () => {
  const model = parseSong(fixture('letters'), { rhythm: 'none' });
  assert.equal(tabs(model)[0].timed, false);
});

for (const from of ['letters', 'counts', 'stems']) {
  for (const to of ['letters', 'counts', 'stems']) {
    test(`round trip: ${from} -> ${to}`, () => {
      const model = parseSong(fixture(from));
      const text = toText(model, { rhythm: to });
      const back = parseSong(text);
      assert.deepEqual(back.warnings, [], text);
      assert.deepEqual(onsets(back), EXPECTED, text);
    });
  }
}

test('round trip: letters -> seconds -> letters keeps onsets at the same tempo', () => {
  const model = parseSong(fixture('letters'));
  const text = toText(model, { rhythm: 'seconds' });
  assert.match(text, /^sec {2}0\.00 /m);
  const back = parseSong(text);
  assert.deepEqual(onsets(back), EXPECTED.map(s => s), text);
});

function importTex(tex) {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  const score = importer.readScore();
  const diagnostics = [importer.lexerDiagnostics, importer.parserDiagnostics, importer.semanticDiagnostics]
    .flatMap(d => d?.items ?? []).map(d => d.message);
  return { score, diagnostics };
}

for (const name of ['letters', 'counts', 'stems', 'seconds', 'untimed', 'demo-lyrics']) {
  test(`alphaTex: ${name} imports cleanly into alphaTab`, () => {
    const model = parseSong(fixture(name));
    for (const seg of tabs(model)) {
      const tex = toAlphaTex(seg, model.meta);
      const { score, diagnostics } = importTex(tex);
      assert.deepEqual(diagnostics, [], tex);
      const bars = score.tracks[0].staves[0].bars;
      assert.equal(bars.length, seg.bars.length, tex);
      if (seg.timed) {
        // every bar fills its time signature
        for (const bar of bars) {
          const len = bar.voices[0].beats.reduce((a, b) => a + b.playbackDuration, 0);
          assert.equal(len, bar.masterBar.calculateDuration(), tex);
        }
      }
    }
  });
}

test('alphaTex: chords, sections, repeats, techniques', () => {
  const model = parseSong(fixture('untimed'));
  const tex = toAlphaTex(tabs(model)[0], model.meta);
  const { score } = importTex(tex);
  const [b1, b2] = score.tracks[0].staves[0].bars;
  assert.equal(b1.masterBar.section.text, 'Verse');
  assert.equal(b1.masterBar.isRepeatStart, true);
  assert.equal(b2.masterBar.repeatCount, 2);
  assert.equal(b2.voices[0].beats[0].chord.name, 'G');
  assert.ok(b1.voices[0].beats[3].notes[0].isHammerPullOrigin);
});

test('tunings', () => {
  assert.deepEqual(parseTuning('Tuning: Drop D'), [64, 59, 55, 50, 45, 38]);
  assert.deepEqual(parseTuning('Tuning, low to high: E2 A2 D3 G3 B3 E4'), [64, 59, 55, 50, 45, 40]);
  assert.deepEqual(tuningFromNames('B E A D G B E'.split(' ')), [64, 59, 55, 50, 45, 40, 35]);
  assert.deepEqual(tuningFromNames('E A D G'.split(' '), true), [43, 38, 33, 28]);
  // labels on the staff set the tuning when no header does
  const model = parseSong(fixture('counts').replace(/^E\|/m, 'D|').replace('Tuning: E A D G B E\n', ''));
  assert.equal(tabs(model)[0].tuning[5], 38);
});

test('ticks: a quarter note is 960', () => assert.equal(Q, 960));

test('round trip: seconds -> letters fills rests and keeps bars whole', () => {
  const model = parseSong(fixture('seconds'), { tempo: 120 });
  const text = toText(model, { rhythm: 'letters' });
  const back = parseSong(text);
  assert.deepEqual(back.warnings, [], text);
  assert.deepEqual(onsets(back), onsets(model), text);
});

test('round trip: untimed keeps repeats, chords and the margin note', () => {
  const model = parseSong(fixture('untimed'));
  const text = toText(model, { rhythm: 'none' });
  const [seg] = parseSong(text).segments;
  assert.equal(seg.bars[0].repeatStart, true);
  assert.equal(seg.bars[1].repeatEnd, 2);
  assert.equal(seg.bars[1].events[0].chord, 'G');
  assert.equal(seg.bars[1].events.at(-1).text, 'let ring');
});

test('sheet: chords split the lyric at their columns, spaces kept', async () => {
  const { parseSheet } = await import('../src/core/sheet.js');
  const rows = parseSheet(['[Verse]', 'C                     G', 'we walk until the dark turns gold', '', 'Am  F', 'no chords here']);
  assert.deepEqual(rows[0], { type: 'label', text: 'Verse' });
  assert.deepEqual(rows[1].pieces, [{ chord: 'C', text: 'we walk until the dark' }, { chord: 'G', text: ' turns gold' }]);
  assert.equal(rows[2].type, 'blank');
  // a chord line followed by plain text still pairs with it
  assert.deepEqual(rows[3].pieces.map(p => p.chord), ['Am', 'F']);
  assert.equal(rows[3].pieces.map(p => p.text).join(''), 'no chords here');
});

// Syllables per note, in order: "lit-/so" for two verses.
const sung = (model) => tabs(model).flatMap(s => s.bars.flatMap(b => b.events.filter(e => e.lyrics && !e.tied).map(e => e.lyrics.join('/'))));

const LYRIC_TAB = `   Q   E E Q   Q
e|-------------0----|
B|-----1---1--------|
G|-------2----------|
D|------------------|
A|-0----------------|
E|------------------|
   A lit-tle _ way
   Oh so far
`;

// Syllables per note in the first bar, verse 1 ("·" where there is none).
const firstBar = (model) => tabs(model)[0].bars[0].events.map(e => e.lyrics?.[0] || '·').join(' ');

test('lyrics: syllables go to the notes in order, one line per verse; _ holds a note', () => {
  const model = parseSong(LYRIC_TAB);
  assert.deepEqual(model.warnings, []);
  assert.deepEqual(sung(model), ['A/Oh', 'lit-/so', 'tle/far', 'way/']);
  assert.equal(firstBar(model), 'A lit- tle · way');
  assert.equal(model.segments.length, 1, 'lyric lines are not chord-sheet text');
});

test('lyrics: a blank line before text keeps it a chord sheet', () => {
  const model = parseSong(LYRIC_TAB.replace('   A ', '\n   A '));
  assert.deepEqual(sung(model), []);
  assert.equal(model.segments.at(-1).type, 'text');
});

test('lyrics: spacing does not matter', () => {
  const staff = LYRIC_TAB.split('\n').slice(0, 7).join('\n');
  for (const line of ['To-ge-ther we\'re home.', '      To - ge - ther    we\'re   home.', 'To-ge-ther we\'re home. and more']) {
    const model = parseSong(`${staff}\n${line}\n`);
    assert.equal(firstBar(model), "To- ge- ther we're home.", line);
  }
  const over = parseSong(`${staff}\nTo-ge-ther we're home. and more\n`);
  assert.deepEqual(over.warnings, ['The lyrics "and more" run past the last note of their staff.']);
});

test('lyrics: a row for the next staff ends them', () => {
  const staff = LYRIC_TAB.split('\n').slice(0, 7).join('\n');
  const [seg] = tabs(parseSong(`${staff}\n   la la\n   C\n${staff}\n`));
  assert.equal(seg.bars.length, 2);
  assert.equal(seg.bars[1].events[0].chord, 'C');
  assert.equal(seg.bars[1].events[0].lyrics, undefined);
});

test('lyrics: writing them back lines each syllable up under its note, with holds', () => {
  const text = toText(parseSong(LYRIC_TAB), { rhythm: 'letters' });
  const lines = text.split('\n');
  const staff = lines.findIndex(l => l.startsWith('e|'));
  const notes = [...lines[staff + 1].matchAll(/\d/g)].map(m => m.index).concat([...lines[staff + 2].matchAll(/\d/g)].map(m => m.index), [...lines[staff + 4].matchAll(/\d/g)].map(m => m.index), [...lines[staff].matchAll(/\d/g)].map(m => m.index)).sort((a, b) => a - b);
  const syllables = [...lines[staff + 6].matchAll(/[^\s-]+/g)].map(m => m.index);
  assert.deepEqual(syllables, notes, text);
  assert.match(lines[staff + 6], /^\s+A\s+lit-\s*tle\s+_\s+way$/);
});

for (const rhythm of ['letters', 'counts', 'stems', 'seconds', 'none']) {
  test(`lyrics: survive a rewrite as ${rhythm}`, () => {
    const model = parseSong(fixture('demo-lyrics'));
    const back = parseSong(toText(model, { rhythm }), { tempo: model.meta.tempo });
    assert.deepEqual(back.warnings, []);
    assert.deepEqual(sung(back), sung(model));
  });
}

test('alphaTex: lyrics land on their beats, verse by verse', () => {
  const model = parseSong(LYRIC_TAB);
  const { score } = importTex(toAlphaTex(tabs(model)[0], model.meta));
  const beats = score.tracks[0].staves[0].bars[0].voices[0].beats;
  assert.deepEqual(beats[0].lyrics, ['A', 'Oh']);
  assert.deepEqual(beats[2].lyrics, ['tle', 'far']);
  assert.equal(beats[3].lyrics, null);
  assert.deepEqual(beats[4].lyrics, ['way']);
});

test('abc: pitches, lengths, chords, sections and lyrics', async () => {
  const { toAbc } = await import('../src/core/abc.js');
  const abc = toAbc(parseSong(fixture('demo-lyrics')));
  assert.match(abc, /^X:1$/m);
  assert.match(abc, /^M:4\/4$/m);
  assert.match(abc, /^Q:1\/4=96$/m);
  // B string, 5th fret is E4, written an octave up as e
  assert.match(abc, /\[P:Chorus\]"C"e2 de g2 e2 \|/);
  assert.match(abc, /^w:Leave the porch light on, _ I'll/m);
  assert.match(abc, /^w:Keep the ket-tle warm,/m);
});

test('abc: triplets, ties, repeats, slurs, accidentals', async () => {
  const { toAbc } = await import('../src/core/abc.js');
  assert.match(toAbc(parseSong(fixture('demo-letters'))), /\(3"G"dcd \(3edc/);
  const untimed = toAbc(parseSong(fixture('untimed')));
  assert.match(untimed, /^M:none$/m);
  assert.match(untimed, /^\|:\[P:Verse\].*\(B2 c2\).*:\|$/m);
  // a note held over the barline is tied; a sharp holds for the rest of its
  // bar, and the next bar writes it again
  const fs = [{ string: 4, fret: 4 }]; // F#3, written F#4
  const bar = (events) => ({ ts: [4, 4], length: 4 * Q, events });
  const tied = { meta: {}, segments: [{ type: 'tab', tuning: [64, 59, 55, 50, 45, 40], timed: true, bars: [
    bar([{ tick: 0, dur: 2 * Q, notes: fs }, { tick: 2 * Q, dur: Q, notes: fs }, { tick: 3 * Q, dur: Q, notes: fs }]),
    bar([{ tick: 0, dur: Q, notes: fs, tied: true }, { tick: Q, dur: 3 * Q, notes: [{ string: 4, fret: 3 }] }]),
  ] }] };
  assert.match(toAbc(tied), /\^F4 F2 F2- \| \^F2 =F6 \|\]/);
});

for (const name of ['letters', 'counts', 'stems', 'seconds', 'untimed', 'demo-letters', 'demo-counts', 'demo-stems', 'demo-seconds', 'demo-lyrics', 'porch-light', 'low-tide']) {
  test(`abc: ${name} parses in abcjs with no warnings and every bar full`, async () => {
    const { toAbc } = await import('../src/core/abc.js');
    const abcjs = (await import('abcjs')).default;
    const model = parseSong(fixture(name));
    const abc = toAbc(model);
    const tunes = abcjs.parseOnly(abc);
    assert.equal(tunes.length, tabs(model).length);
    tunes.forEach((tune, t) => {
      assert.deepEqual(tune.warnings || [], [], abc);
      if (!tabs(model)[t].timed) return;
      const meter = tune.getMeterFraction();
      const full = meter.num / meter.den;
      // sum durations between barlines
      for (const line of tune.lines) for (const staff of line.staff || []) for (const voice of staff.voices) {
        let sum = 0, triplet = 1;
        for (const el of voice) {
          if (el.el_type === 'bar') { if (sum) assert.ok(Math.abs(sum - full) < 1e-6, `${sum} vs ${full}\n${abc}`); sum = 0; continue; }
          // abcjs puts the multiplier on a group's first note only
          if (el.startTriplet) triplet = el.tripletMultiplier;
          if (el.duration) sum += el.duration * triplet;
          if (el.endTriplet) triplet = 1;
        }
      }
    });
  });
}

const LOOSE = `Tuning: E A D G B E

   Am                 F
   |   |_| |   |      |_| |_| |_| |
e|-------------0----|-------------0----|
B|-----1---1--------|-----1---1h3-1----|
G|-------2----------|---2---2----------|
D|------------------|-3----------------|
A|-0----------------|------------------|
E|------------------|------------------|
   To-ge-ther we're home.
`;

test('tidy: lines lyrics up under their notes and keeps the rhythm format', async () => {
  const { tidy } = await import('../src/core/tidy.js');
  const { text, changed } = tidy(LOOSE);
  assert.ok(changed);
  const lines = text.split('\n');
  assert.equal(lines[0], 'Tuning: E A D G B E', 'lines outside the tab stay as typed');
  assert.ok(lines.some(l => /^\s+\|\s+\|__\|/.test(l)), 'still stems');
  const a = lines.find(l => l.startsWith('A|')), b = lines.find(l => l.startsWith('B|')), g = lines.find(l => l.startsWith('G|')), e = lines.find(l => l.startsWith('e|'));
  const lyric = lines.find(l => l.includes('To-'));
  assert.equal(lyric.indexOf('To-'), a.indexOf('0'));
  assert.equal(lyric.indexOf('ge-'), b.indexOf('1'));
  assert.equal(lyric.indexOf('ther'), g.indexOf('2'));
  assert.equal(lyric.indexOf("we're"), b.indexOf('1', b.indexOf('1') + 1));
  assert.equal(lyric.indexOf('home.'), e.indexOf('0'));
  assert.equal(tidy(text).changed, false, 'tidy is stable');
});

test('tidy: every sample comes out the same music, and a second tidy changes nothing', async () => {
  const { tidy } = await import('../src/core/tidy.js');
  for (const name of ['letters', 'counts', 'stems', 'seconds', 'untimed', 'porch-light', 'low-tide', 'demo-letters', 'demo-counts', 'demo-stems', 'demo-seconds', 'demo-lyrics']) {
    const once = tidy(fixture(name));
    assert.equal(once.reason, undefined, name);
    assert.deepEqual(onsets(parseSong(once.text)), onsets(parseSong(fixture(name))), name);
    assert.equal(tidy(once.text).changed, false, name);
  }
  // the untimed sample keeps the 3/4 written over it
  assert.match(tidy(fixture('untimed')).text, /^\s+3\/4$/m);
});

test('tidy: leaves the text alone when it would change the music', async () => {
  const { tidy } = await import('../src/core/tidy.js');
  const result = tidy(fixture('untimed'), { rhythm: 'spacing' });
  assert.equal(result.changed, false);
  assert.match(result.reason, /spacing/);
});

// A player score (yt-guitar-tabs score.json) for a melody at a known tempo,
// with a little timing wobble, a slide, a harmonic and two sections.
function playerScore({ tempo = 96, wobble = 0.012, setup = 'Standard tuning' } = {}) {
  const beat = 60 / tempo;
  const rhythm = [1, 0.5, 0.5, 1, 1, 0.5, 0.5, 0.5, 0.5, 2, 1, 1, 0.5, 0.5, 1, 4];
  const events = [];
  let t = 0;
  rhythm.forEach((len, i) => {
    const time = Math.round((t * beat + (i % 2 ? wobble : -wobble) * (i ? 1 : 0)) * 1000) / 1000;
    const fret = [0, 2, 3, 5][i % 4];
    const note = { string: 2, fret, pitch: 59 + fret, start: time, end: time + len * beat * 0.9 };
    if (i === 2) note.slide_to_fret = 5; // slides into the next note
    if (i === 3) note.slide_to_fret = 7; // the next note is a 0: not a slide
    if (i === 15) Object.assign(note, { fret: 12, pitch: 71, natural_harmonic: true });
    events.push({ id: i, time, measure: 1, notes: [note] });
    t += len;
  });
  return { title: 'Study', artist: 'Synthesized', setup, stringLabels: ['e', 'B', 'G', 'D', 'A', 'E'], sections: [{ name: 'A', start: 0 }, { name: 'B', start: 10 * beat - 0.05 }], measures: [], events };
}

test('score: a player score becomes bars at an estimated tempo', async () => {
  const { fromScore } = await import('../src/core/score.js');
  const model = fromScore(playerScore());
  assert.equal(model.meta.tempo, 96);
  const [seg] = tabs(model);
  // 12 beats of onsets, then a last note ringing 3.6 beats: four bars
  assert.equal(seg.bars.length, 4);
  assert.deepEqual(seg.bars.map(b => b.section || null), ['A', null, 'B', null]);
  const text = toText(model, { rhythm: 'letters' });
  assert.match(text, /^ +Q +E +E +Q +Q +\|? *Q? */m);
  assert.match(text, /Q +E +E +Q +Q/, 'the wobble is quantized away');
  assert.match(text, /3\/-?5/, 'slide');
  assert.doesNotMatch(text, /5[\\/]/, 'no slide without a landing note');
  assert.match(text, /<12>/, 'harmonic');
  const back = parseSong(text);
  assert.deepEqual(back.warnings, []);
  assert.deepEqual(onsets(back), onsets(model));
});

test('score: tempo override, capo and tuning come through', async () => {
  const { fromScore } = await import('../src/core/score.js');
  const score = playerScore({ setup: 'D2 · A2 · D3 · G3 · B3 · E4 · Capo 2' });
  for (const e of score.events) for (const n of e.notes) n.pitch += 2; // sounding pitch with the capo
  const model = fromScore(score, { tempo: 120 });
  assert.equal(model.meta.tempo, 120);
  assert.equal(model.meta.capo, 2);
  assert.equal(model.meta.tuning[1], 59, 'B string from the notes');
  assert.equal(model.meta.tuning[5], 38, 'drop D from the setup line');
});

test('score: estimateTempo folds into 70-140 BPM', async () => {
  const { estimateTempo } = await import('../src/core/score.js');
  const at = (tempo, n) => Array.from({ length: n }, (_, i) => i * 30 / tempo);
  assert.equal(estimateTempo(at(84, 16)), 84);
  assert.equal(estimateTempo(at(200, 16)), 100);
  assert.equal(estimateTempo([0, 1]), 90);
});

test('a markdown code fence around a song is ignored', () => {
  const fenced = '# Lantern Walk\n\n```tabdown\n' + fixture('letters') + '```\n';
  assert.deepEqual(onsets(parseSong(fenced)), onsets(parseSong(fixture('letters'))));
  assert.ok(!parseSong(fenced).segments.some(s => s.type === 'text' && s.lines.some(l => l.includes('```'))));
});
