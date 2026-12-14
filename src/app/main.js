import * as alphaTab from '@coderline/alphatab';
import { parseSong, tidy, toAbc, toAlphaTex, toText } from '../core/index.js';
import { parseSheet } from '../core/sheet.js';
import letters from '../samples/letters.txt?raw';
import counts from '../samples/counts.txt?raw';
import stems from '../samples/stems.txt?raw';
import seconds from '../samples/seconds.txt?raw';
import untimed from '../samples/untimed.txt?raw';
import porchLight from '../samples/porch-light.txt?raw';
import lowTide from '../samples/low-tide.txt?raw';
import demoLetters from '../samples/demo-letters.txt?raw';
import demoCounts from '../samples/demo-counts.txt?raw';
import demoStems from '../samples/demo-stems.txt?raw';
import demoSeconds from '../samples/demo-seconds.txt?raw';
import demoLyrics from '../samples/demo-lyrics.txt?raw';

const SAMPLES = [
  { id: 'letters', name: 'Letters + chord sheet', text: letters },
  { id: 'counts', name: 'Counts (1 & 2 &)', text: counts },
  { id: 'stems', name: 'Stems (| |_|)', text: stems },
  { id: 'seconds', name: 'yt-guitar-tabs export', text: seconds },
  { id: 'untimed', name: 'No rhythm (classic tab)', text: untimed },
  { id: 'porch-light', name: 'Song: Porch Light', text: porchLight },
  { id: 'low-tide', name: 'Song: Low Tide (capo 2, 3/4)', text: lowTide },
  { id: 'demo-letters', name: 'Full tab: letters', text: demoLetters },
  { id: 'demo-counts', name: 'Full tab: counts', text: demoCounts },
  { id: 'demo-stems', name: 'Full tab: stems', text: demoStems },
  { id: 'demo-seconds', name: 'Full tab: yt-guitar-tabs seconds', text: demoSeconds },
  { id: 'demo-lyrics', name: 'Full tab: melody + lyrics', text: demoLyrics },
];

// Saved state, versioned so a later format change can migrate it.
const STORE = 'tabdown:v1';
const DEFAULTS = { text: letters, sample: 'letters', view: 'both', rhythm: 'auto', tempo: '', pane: 'edit', muted: false, autoTidy: true };
function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE) || '{}') }; } catch { return { ...DEFAULTS }; }
}
function save() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* private mode */ }
}
const state = load();

const $ = (s) => document.querySelector(s);
const editor = $('#editor');
const output = $('#output');
const warningsEl = $('#warnings');
const sampleSel = $('#sample');
const rhythmSel = $('#rhythm');
const tempoIn = $('#tempo');
const muteBtn = $('#mute');

for (const s of SAMPLES) sampleSel.add(new Option(s.name, s.id));
sampleSel.add(new Option('Your text', 'custom'));
editor.value = state.text;
sampleSel.value = state.sample;
rhythmSel.value = state.rhythm;
tempoIn.value = state.tempo;

// --- rendering --------------------------------------------------------------

const PROFILES = { tab: alphaTab.StaveProfile.Tab, score: alphaTab.StaveProfile.Score, both: alphaTab.StaveProfile.ScoreTab };
let scores = []; // { api, seg, button }

function colors() {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  return {
    mainGlyphColor: v('--ink'),
    secondaryGlyphColor: v('--muted'),
    scoreInfoColor: v('--ink'),
    staffLineColor: v('--staff'),
    barSeparatorColor: v('--staff'),
    barNumberColor: v('--muted'),
  };
}

function settingsFor(seg) {
  const untimedTab = !seg.timed && state.view === 'tab';
  return {
    // The plugin copies the font to /font/; in a build alphaTab would look
    // next to its own script in /assets/ instead.
    // Scores here are short, so draw them whole rather than as they scroll in.
    core: { engine: 'svg', logLevel: 'warning', enableLazyLoading: false, fontDirectory: new URL('font/', document.baseURI).href },
    display: {
      staveProfile: untimedTab ? alphaTab.StaveProfile.TabMixed : PROFILES[state.view] ?? PROFILES.both,
      scale: window.innerWidth < 600 ? 0.8 : 1,
      resources: colors(),
    },
    notation: {
      rhythmMode: seg.timed ? alphaTab.TabRhythmMode.ShowWithBars : alphaTab.TabRhythmMode.Hidden,
      elements: new Map([[alphaTab.NotationElement.EffectDynamics, false]]),
    },
    player: { playerMode: alphaTab.PlayerMode.Disabled },
  };
}

function sheetEl(lines) {
  const div = document.createElement('div');
  div.className = 'sheet';
  for (const row of parseSheet(lines)) {
    const el = document.createElement('div');
    if (row.type === 'blank') el.className = 'gap';
    else if (row.type === 'label') { el.className = 'label'; el.textContent = row.text; }
    else {
      el.className = 'row';
      const hasChord = row.pieces.some(p => p.chord);
      for (const p of row.pieces) {
        const col = document.createElement('span');
        col.className = 'column';
        if (hasChord) col.append(Object.assign(document.createElement('span'), { className: 'chord', textContent: p.chord }));
        col.append(Object.assign(document.createElement('span'), { className: 'lyrics', textContent: p.text }));
        el.append(col);
      }
    }
    div.append(el);
  }
  return div;
}

function render() {
  for (const s of scores) s.api.destroy();
  scores = [];
  output.replaceChildren();
  const tempo = Number(state.tempo) || undefined;
  let model;
  try {
    model = parseSong(state.text, { rhythm: state.rhythm, tempo });
  } catch (err) {
    warningsEl.replaceChildren(li(`Couldn't read this text: ${err.message}`));
    return;
  }
  warningsEl.replaceChildren(...model.warnings.map(li));
  if (!model.segments.length) output.append(Object.assign(document.createElement('p'), { textContent: 'Nothing to show yet. Paste some tab.' }));

  let titled = false;
  for (const seg of model.segments) {
    if (seg.type === 'text') {
      output.append(sheetEl(seg.lines));
      continue;
    }
    const wrap = document.createElement('div');
    wrap.className = 'score';
    const bar = document.createElement('div');
    bar.className = 'score-bar';
    const button = document.createElement('button');
    button.className = 'play';
    button.textContent = '▶ Play';
    const note = document.createElement('span');
    note.className = 'note';
    if (!seg.timed && state.view !== 'tab') note.textContent = 'No rhythm given: notes shown as even quarters.';
    bar.append(button, note);
    const surface = document.createElement('div');
    wrap.append(bar, surface);
    output.append(wrap);

    const api = new alphaTab.AlphaTabApi(surface, settingsFor(seg));
    api.error.on(e => warningsEl.append(li(`Renderer: ${e.message || e}`)));
    // Only the first score carries the title.
    api.tex(toAlphaTex(seg, titled ? { ...model.meta, title: null, artist: null } : model.meta));
    titled = true;
    const entry = { api, seg, button };
    button.addEventListener('click', () => play(entry));
    api.playerStateChanged.on(e => {
      button.textContent = e.state === alphaTab.synth.PlayerState.Playing ? '❚❚ Pause' : '▶ Play';
    });
    scores.push(entry);
  }
}

function li(text) {
  const el = document.createElement('li');
  el.textContent = text;
  return el;
}

// The player loads on the first tap, so the page stays silent until then.
function play(entry) {
  for (const s of scores) if (s !== entry && s.api.playerState === alphaTab.synth.PlayerState.Playing) s.api.pause();
  const { api } = entry;
  if (api.settings.player.playerMode === alphaTab.PlayerMode.Disabled) {
    entry.button.textContent = 'Loading…';
    api.settings.player.playerMode = alphaTab.PlayerMode.EnabledSynthesizer;
    api.settings.player.soundFont = new URL('soundfont/sonivox.sf3', document.baseURI).href;
    // A cursor follows playback: the bar is shaded, a line marks the beat,
    // the notes sounding light up, and the page scrolls to keep up.
    api.settings.player.enableCursor = true;
    api.settings.player.enableAnimatedBeatCursor = true;
    api.settings.player.enableElementHighlighting = true;
    api.settings.player.scrollMode = alphaTab.ScrollMode.Continuous;
    api.settings.player.scrollOffsetY = -120;
    api.updateSettings();
    api.playerReady.on(() => {
      api.masterVolume = state.muted ? 0 : 1;
      api.playPause();
    });
    api.render();
    return;
  }
  api.masterVolume = state.muted ? 0 : 1;
  api.playPause();
}

let timer = 0;
function scheduleRender() {
  clearTimeout(timer);
  timer = setTimeout(render, 250);
}

// --- controls ----------------------------------------------------------------

function setView(view) {
  state.view = view;
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-checked', String(b.dataset.view === view));
  save();
}
function setPane(pane) {
  state.pane = pane;
  for (const b of document.querySelectorAll('[data-pane]')) b.setAttribute('aria-current', String(b.dataset.pane === pane));
  $('.pane.edit').hidden = pane !== 'edit';
  $('.pane.preview').hidden = pane !== 'preview';
  save();
  if (pane === 'preview') render(); // alphaTab measures its container, so draw once visible
}
function setMuted(muted) {
  state.muted = muted;
  muteBtn.textContent = muted ? '🔇' : '🔊';
  muteBtn.setAttribute('aria-pressed', String(muted));
  for (const s of scores) if (s.api.player) s.api.masterVolume = muted ? 0 : 1;
  save();
}

// Replace the editor text through the browser's own undo stack when it can.
let typedSinceTidy = false;

// Replaces the whole text through the editor, so the browser's own undo
// works too. keepPlace leaves the caret and scroll about where they were.
function replaceText(text, { keepPlace = false } = {}) {
  const caret = editor.selectionStart, scroll = editor.scrollTop;
  editor.focus();
  editor.select();
  if (!document.execCommand?.('insertText', false, text)) editor.value = text;
  editor.setSelectionRange(keepPlace ? Math.min(caret, text.length) : 0, keepPlace ? Math.min(caret, text.length) : 0);
  editor.scrollTop = keepPlace ? scroll : 0;
  typedSinceTidy = false; // insertText fired an input event, but nobody typed
  onText();
}

// Tidy lines the tab back up. From the button or shortcut it says why when
// it can't; on leaving the editor it only acts when there was typing.
function runTidy({ quiet = false, focus = true } = {}) {
  typedSinceTidy = false;
  const before = editor.value;
  const result = tidy(before, { rhythm: state.rhythm, tempo: Number(state.tempo) || undefined });
  if (!result.changed) {
    if (!quiet) toast(result.reason || 'Already tidy');
    return;
  }
  if (focus) replaceText(result.text, { keepPlace: true });
  else { editor.value = result.text; onText(); }
  toast('Tidied', { label: 'Undo', run: () => replaceText(before, { keepPlace: true }) });
}

function onText() {
  state.text = editor.value;
  const match = SAMPLES.find(s => s.text === state.text);
  state.sample = match ? match.id : 'custom';
  sampleSel.value = state.sample;
  save();
  scheduleRender();
}

let toastTimer = 0;
function toast(message, action) {
  const el = $('#toast');
  el.replaceChildren(document.createTextNode(message));
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.addEventListener('click', () => { action.run(); el.classList.remove('show'); });
    el.append(b);
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 6000 : 2200);
}

editor.addEventListener('input', () => { typedSinceTidy = true; onText(); });
editor.addEventListener('blur', () => { if (state.autoTidy && typedSinceTidy) runTidy({ quiet: true, focus: false }); });
editor.addEventListener('keydown', (e) => {
  if (e.altKey && e.shiftKey && e.code === 'KeyF') { e.preventDefault(); runTidy(); }
});
$('#tidy').addEventListener('click', () => runTidy());
const autoTidy = $('#auto-tidy');
autoTidy.checked = state.autoTidy;
autoTidy.addEventListener('change', () => { state.autoTidy = autoTidy.checked; save(); });
sampleSel.addEventListener('change', () => {
  const s = SAMPLES.find(x => x.id === sampleSel.value);
  if (!s) return;
  state.rhythm = 'auto';
  rhythmSel.value = 'auto';
  replaceText(s.text);
});
rhythmSel.addEventListener('change', () => { state.rhythm = rhythmSel.value; save(); render(); });
tempoIn.addEventListener('input', () => { state.tempo = tempoIn.value; save(); scheduleRender(); });
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => { setView(b.dataset.view); render(); });
for (const b of document.querySelectorAll('[data-pane]')) b.addEventListener('click', () => setPane(b.dataset.pane));
for (const b of document.querySelectorAll('[data-rewrite]')) {
  b.addEventListener('click', () => {
    const before = editor.value;
    const model = parseSong(before, { rhythm: state.rhythm, tempo: Number(state.tempo) || undefined });
    replaceText(toText(model, { rhythm: b.dataset.rewrite }));
    state.rhythm = 'auto';
    rhythmSel.value = 'auto';
    save();
    toast(`Rewritten as ${b.dataset.rewrite}`, { label: 'Undo', run: () => replaceText(before) });
  });
}
// ABC keeps the notes, chords and lyrics but not the frets.
function currentAbc() {
  return toAbc(parseSong(editor.value, { rhythm: state.rhythm, tempo: Number(state.tempo) || undefined }));
}
$('#copy-abc').addEventListener('click', async () => {
  const abc = currentAbc();
  try { await navigator.clipboard.writeText(abc); toast('ABC copied (frets aren\u2019t kept)'); } catch { toast('Couldn\u2019t reach the clipboard; try Save .abc'); }
});
$('#save-abc').addEventListener('click', () => {
  const model = parseSong(editor.value);
  const name = (model.meta.title || 'tab').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'tab';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([currentAbc()], { type: 'text/vnd.abc' }));
  a.download = `${name}.abc`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#reset').addEventListener('click', () => {
  try { localStorage.removeItem(STORE); } catch { /* ignore */ }
  Object.assign(state, DEFAULTS);
  rhythmSel.value = 'auto';
  tempoIn.value = '';
  autoTidy.checked = state.autoTidy;
  sampleSel.value = 'letters';
  editor.value = letters;
  setView(state.view);
  save();
  render();
});
muteBtn.addEventListener('click', () => setMuted(!state.muted));
document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'm' && !e.metaKey && !e.ctrlKey && !e.altKey && !/^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName)) setMuted(!state.muted);
});
$('#share').addEventListener('click', async () => {
  const data = { title: 'tabdown', text: 'Plain-text guitar tab, rendered as tab, sheet music, or both.', url: location.href };
  if (navigator.share) {
    try { await navigator.share(data); } catch { /* dismissed */ }
    return;
  }
  try { await navigator.clipboard.writeText(location.href); toast('Link copied'); } catch { toast(location.href); }
});
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if ((window.innerWidth < 600) !== (lastWidth < 600)) scheduleRender();
  lastWidth = window.innerWidth;
});

setView(state.view);
setMuted(state.muted);
setPane(window.innerWidth >= 960 ? 'edit' : state.pane);
render();
