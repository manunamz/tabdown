# <img src="logo/logo.svg" width="32" height="32" alt="" align="top"> tabdown

[![underhood: no magic](https://underhood-badge.netlify.app/badges/code-only.svg)](https://underhood-badge.netlify.app)

[![Demo: a song typed as plain-text tab next to its rendered sheet music; lyrics typed loosely under the tab, then lined up under their notes when the editor loses focus; the rhythm row rewritten as beat counts, letters and note stems; the score switched between tab, staff and both; playback with a cursor moving through the notes and lyrics; the tab copied as ABC notation; and an end card with the logo](media/demo.webp)](media/demo.mp4)

Plain-text guitar tab, the kind people already type, with an optional rhythm row above the fret numbers. tabdown reads that text and renders it as tab, standard notation, or both, and plays it back. The rhythm row can be written four ways (duration letters, beat counts, ASCII note stems, or the seconds that [yt-guitar-tabs](https://github.com/Robinnnnn/yt-guitar-tabs) exports), and any of them can be rewritten as any other. Lyric lines under a staff are sung on its notes, and chords-over-lyrics sections render alongside the tab.

## Run it

```sh
yarn install
yarn dev     # http://localhost:5540
yarn demo    # the built site, http://localhost:5541
yarn test    # parser unit tests (test/*.test.js)
yarn e2e     # Playwright, phone and desktop (test/*.spec.js)
```

## Controls

| action | desktop | mobile |
|---|---|---|
| edit the tab | type in the left pane | **Edit** tab |
| see it rendered | right pane | **Preview** tab |
| tab / staff / both | **Tab · Staff · Both** | same |
| read the rhythm row as a given format | **Rhythm row** menu | same |
| rewrite the rhythm row in another format | **Rewrite rhythm row as** buttons (with Undo) | same |
| play / pause a score (a cursor follows along) | **▶ Play** above it | same |
| line everything up after loose typing | **Tidy** or Shift+Alt+F (also on leaving the editor, with Undo) | same |
| export as ABC notation | **Copy as ABC** · **Save .abc** | same |
| mute | `M` | 🔊 button |

Text and settings are saved in the browser. **Reset to sample** clears them.

## The format

A song is plain text, and it can sit inside a markdown code fence (```` ```tabdown ````), which tabdown skips. Lines that look like tab (a string label, `|`, dashes) are tab. The rows just above a tab system can hold chord names, a time signature, and a rhythm row, in any order. Everything else is a chords-over-lyrics sheet.

```
Title: Lantern Walk
Tuning: E A D G B E
Tempo: 92

[Intro]
   Am                 F
   Q   E E Q   Q      E E E E E E Q
e|-------------0----|-------------0----|
B|-----1---1--------|-----1---1h3-1----|
G|-------2----------|---2---2----------|
D|------------------|-3----------------|
A|-0----------------|------------------|
E|------------------|------------------|
```

### Rhythm rows

Each mark sits over the note it times. A mark over no note is a rest.

| dialect | looks like | notes |
|---|---|---|
| letters | `Q   E E Q.  S S` | `W H Q E S T` = whole … 32nd, `.` dotted, `E3` triplet |
| counts | `1 & 2 & 3 & 4 &` | `1 e & a` for 16ths, `1 trip let` for triplets; notes between marks are placed by column |
| stems | `\|   \|_\| \|.  \|''` | `o` whole, `d` half, `\|` quarter, `\|'` 8th, `\|''` 16th, `\|_\|` beamed 8ths, `\|=\|` beamed 16ths, `.` dotted, `3\|_\|_\|` triplets |
| seconds | `sec  0.00 0.50 1.00` | the yt-guitar-tabs export; add `Tempo:` to get real bars (without it a second reads as a beat) |

With no rhythm row the tab still renders, with one even beat per note. **Guess from spacing** reads rhythm off the dashes (fuzzy, for classic tab). **Ignore rhythm** drops the row.

Auto-detect picks the dialect per system. `Rhythm: counts` in the text, or the menu, forces one.

### Lyrics

A line right under the staff, with no blank line between, is lyrics. Syllables go to the staff's notes in order, one each, so the spacing doesn't matter: `To-ge-ther we're home.` sings five notes however it's spaced. A hyphen splits a word across notes, and `_` is a note that holds the syllable before it. This is how ABC and LilyPond lyrics work. **Tidy** then lines each syllable up under its note.

```
   Q     E   E     Q     Q
e|-----------------3-----0---|
B|-5-----3---5---------------|
...
   Leave the porch light on,
   Keep  the ket-  tle   warm,
```

Each line under the first is another verse. Text after a blank line is a chord sheet again. Lyrics show under the notation in Staff and Both, and above the tab in Tab (alphaTab places them there), and they come along when the rhythm row is rewritten.

### Tidy

Type loosely and let **Tidy** line it up: rhythm marks over their notes, syllables under theirs, and bars widened to fit. It rewrites only the tab, in the rhythm format you used, and leaves every other line as typed. It re-reads its own output first and won't touch the text if the notes, chords, lyrics or sections would change. It runs when you leave the editor (switch that off with the checkbox), from the button, or with Shift+Alt+F, and it can always be undone. It's off with **Guess from spacing**, where the spacing is the rhythm.

### Export to ABC

**Copy as ABC** and **Save .abc** write the tab as [ABC notation](https://abcnotation.com/wiki/abc:standard:v2.1), which [abcjs](https://www.abcjs.net) and other ABC tools read. Pitches, rhythm, chord names, lyrics (as `w:` lines), sections, repeats and time changes all carry over, and hammer-ons and pull-offs become slurs. ABC has no strings or frets, so the fingering is lost: abcjs's guitar tab picks its own positions. Slides, bends, vibrato, dead and ghost notes and harmonics are dropped too. Notes are written an octave above how they sound, as guitar music is.

### Headers and marks

- `Tuning: E A D G B E`, `Tuning: Drop D`, or `Tuning, low to high: E2 A2 D3 G3 B3 E4`. Without one, the staff's string labels set it (`D|` on the bottom string means drop D). 4 to 8 strings work.
- `Capo: 2`, `Tempo: 96` (or `BPM:`), `Time: 3/4`, `Title:`, `Artist:`.
- `[Section]` names the next bar. A `3/4` row above the staff changes the time signature at that column.
- Techniques: `5h7` `7p5` `5/7` `7\5` `7b9` `7b9r7` `7~` `x` `(7)` `<12>` `7<19>`.
- `|*` and `*|` are repeat signs. Text after the last barline ("let ring") is kept as a note on the last beat.

## How it's put together

- `src/core/` is the parser and has no browser code. `song.js` turns text into one model (bars of timed events, a quarter note = 960 ticks) whatever the rhythm dialect. `rows.js` reads the rows above the staff, `staff.js` reads the string lines, and `sheet.js` lays out chords over lyrics.
- `alphatex.js` writes the model as [alphaTex](https://alphatab.net/docs/alphatex/introduction), which [alphaTab](https://alphatab.net) engraves and plays. Tab, staff, or both is alphaTab's stave profile.
- `abc.js` writes the model as ABC.
- `score.js` reads a [yt-guitar-tabs](https://github.com/manunamz/yt-guitar-tabs) player score (`score.json`), which times notes in seconds with no beats: it estimates a tempo and cuts the notes into bars with `timing.js`. The player's **Tabdown** and **ABC** downloads use it.
- `format.js` writes the model back to text with any rhythm row. Lengths that need a tie come out as a note plus rests in letters and stems, and counts only mark where notes start.
- `src/app/` is the page: an editor, the settings, and one alphaTab score per run of tab. The player loads on the first tap.

Known gaps: one voice per staff (bass notes held under a melody end when the next note starts), no ties in the text formats, and alphaTab shows a 4/4 on untimed tab.

## License

MIT. alphaTab is MPL-2.0; its Bravura font is OFL and its Sonivox soundfont is Apache-2.0 (licenses ship next to them in the build).
