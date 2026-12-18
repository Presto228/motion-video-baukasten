---
name: motion-video
description: Make a motion-graphics video (explainer / Erklärvideo, school or internship presentation film, kinetic-type film) from the user's photos, clips and text, with or without a voice recording. The video is a deterministic HTML page rendered frame by frame to a 1080p MP4 - living footage under every page, whip pans with motion blur, a camera that follows the voice, split-flap kinetic type, paper forms and stamps. Use when the user wants a video made from their material, e.g. "сделай видео про мою практику", "make a video about my internship", "mach ein Video aus meinen Fotos".
---

# Motion video (HTML to MP4)

Motion graphics (also: motion design, animated infographics, kinetic typography, explainer video) built as code:
one web page where **every visual value is a pure function of the time t**, rendered frame by frame in headless
Chrome and encoded with ffmpeg. Nothing is animated by timers or CSS transitions, so every frame can be rendered,
re-rendered and checked on its own.

The voice is optional. A page without recording gets a fixed length (`dauer`) and its moments are placed in seconds;
a page with recording (own voice, any text-to-speech, a voice clone) lets every moment hang on the spoken word.

## Files

`vorlage/` next to this file is a complete, working demo project (3 pages, no voice, generated pictures). **Never edit
it in place.** For every new film copy the whole folder to a new project folder and work there.

| file | what it is | edit per film? |
|---|---|---|
| `skript.py` | title, file name, language, pages (id, text, dauer, kulisse), clips, privacy limits | **yes** |
| `szenen.js` | one scene function per page: what appears when, where the camera goes | **yes** |
| `index.html` | stage, fonts, palette (CSS tokens), element styles | palette / fonts |
| `material/` | the user's photos and clips, optional `musik.mp3` | user puts files here |
| `ton/` | optional recordings, one per page: `ton/<page id>.mp3` | user puts files here |
| `bausteine.js` | building blocks: panels with whips, words, forms, stamps, pictures, clips, camera | add new blocks |
| `kulisse.js` | the living background, vignette, grain | rarely |
| `engine.js` | springs, tracks, speech cues, camera fit, seek | no |
| `prep.py` `woerter.py` `kulisse_prep.py` `glatt_prep.py` | material and timeline | no |
| `render.py` `sound.py` `assemble.py` `pruefen.py` | render, sound, join, check | no |

## Requirements (check before the first film)

`python --version` (3.10+), `ffmpeg -version`, `ffprobe -version`, then
`python -m pip install playwright numpy pillow scipy` and `python -m playwright install chromium`
(render.py uses the installed Google Chrome if there is one, else Playwright's Chromium).
Only with a voice: `python -m pip install faster-whisper` (downloads a ~500 MB model on first use).
Run every script with `python -I` from inside the project folder.

## Pipeline

```
prep.py --sprechtext   # optional: sprechtext.md with every page's text, for recording
woerter.py             # only with recordings in ton/: trimmed WAVs + words.json (word times)
prep.py                # material -> assets/, timeline -> data.js (run again after any change to skript.py or ton/)
kulisse_prep.py        # blurred copies for the background, film grain
glatt_prep.py          # interpolated frames for smooth slow clips (minterpolate, split into parallel stretches)
render.py sheets       # contact sheets per page -> sheets/SNN.jpg   LOOK AT THEM
render.py crop         # text cut by the frame edge (must report 0 held cuts)
render.py video -j4    # the picture -> out/vNN.mp4 + events.json (-jN parallel browsers; 6 needs ~16 GB RAM)
sound.py               # voice + music + effects -> mix.wav (-14 LUFS)
assemble.py            # -> <DATEI>.mp4
pruefen.py             # checks the MP4 itself: format, black, freeze, silence, loudness, words (with voice)
```

`render.py still 12.5 30` renders single frames to `sheets/t_*.jpg` for a quick look at a moment.
Measured cost: a 10:45 film with 26 pages rendered in 23 min with `-j6` on a 16 GB laptop. glatt_prep: a 4 s 1080p
clip takes ~2.5 min (minterpolate makes ~1 frame/s per core; the stretches run on up to 6 cores). The demo film
(23 s) goes through the whole pipeline in about 6 minutes.

## How to work with the user

1. **Ask little, then propose.** Topic, what material exists (photos, clips, documents, facts), voice or not, target
   length, language, deadline, who watches it (a teacher, a class). Then propose **one concept** in two sentences and
   the page list (id + what is said/shown) before building anything.
2. **Facts come from the user or from sources.** Never invent facts about a real company, person or place and present
   them as true. If a sentence is invented to fill a gap, mark it in skript.py (`"pruefen": "..."`) and list all of
   them for the user to confirm before the film is handed in.
3. With a voice: write the text first (skript.py `text`), let the user record it (`prep.py --sprechtext`), then build
   the scenes on the real word times. ~130-150 words per minute of film (German, calm reading). `TEMPO = 1.05-1.1`
   in skript.py speeds a slow recording up without changing the pitch.
4. Show contact sheets and single stills while building; render the full video only when the sheets look right.

## Design rules (each one learned from a film that failed without it)

- **Never a slide.** The first version of a film that put text on flat colour pages was rejected as "a presentation".
  Every page has a living background (`kulisse` in skript.py): a clip that plays or a photo that pushes in, graded dark
  and blurred, floating with a hand-held camera, with parallax to the camera's zoom. kulisse.js stops the render if a
  page has none. Only a page that is itself an object (a map, a full-screen form) may cover it.
- **The frame never stands still.** A 2 % drift over every page, a hand-held float (a few px, a hair of rotation),
  Ken Burns on every photo, clips always moving. pruefen.py fails on any still picture longer than 4 s.
- **Transitions are camera moves, not slides:** `panel(t, end, {enter: 'right' | 'left' | 'up'})` is a whip pan where the
  old and new panel move together with motion blur and the background smears with them. `zoom` and `iris` for a
  chapter start. Never fade from one static page to the next.
- **The camera follows the voice.** `kamera(s, [[t, cx, cy, zoom], ...])` pushes onto what is being talked about at the
  moment it is named. The zoom is a wish: `fitCamera` lowers it until no text line is cut by the frame edge.
- **Everything enters on a word or a beat**, never all at once. Short kinetic text on screen (3-6 words, a number, a
  name), not the spoken sentences. Dense information goes on paper objects (a form that fills itself in, a card).
- **One concept per film** that carries the facts, taken from real objects of the place: a form being filled in, a
  waiting-room display calling the chapters, a phone screen, a travel diary, a recipe card, a match report.
  Different films for the same audience need different concepts, fonts and palettes.
- **Palette from the material** (a colour of the place, its signs, its logo); at most 2-3 fonts (SIL OFL fonts in
  `assets/fonts`, credit them); light text on the dark graded footage, dark text on paper (the CSS tokens of `.nacht`
  do this automatically).
- **Every script needs its glyphs.** Barlow and Courier Prime have no Cyrillic; index.html maps Cyrillic letters to
  Fira Sans (Condensed) and IBM Plex Mono with `unicode-range`. A new font: check it has every letter the film uses,
  or the browser sets them in a serif fallback. index.html stops the render if a font family has no loaded face
  (an `@font-face` rule with an invalid descriptor is dropped silently - that happened once).
- **Slowed clips are interpolated.** A slowed clip that shows each source frame for several film frames looks laggy.
  `clip()` and the background read the dense frames of glatt_prep.py and blend the two nearest. Measured on a real
  film: repeated pictures in slowed clip stretches fell from 18-54 % to 0-0.3 %.
- **Real material beats stock.** The user's own clips and photos first; freely licensed photos (e.g. Wikimedia Commons,
  with author and licence on the sources page) second.

## Privacy, rights, honesty

- No faces of strangers (customers, visitors, colleagues who did not agree). Cut such stretches out of `CLIPS`, or
  set `PRIVAT = {"clip_0": first_allowed_frame}`: the render fails if any scene or background shows an earlier frame.
  No readable screens, documents with personal data or licence plates.
- Filming at a workplace needs the company's permission: remind the user.
- A sources page (`quellen`) for anything not made by the user: photos with author and licence, music, fonts, facts.
  `window.A.USED` holds exactly the photos the film shows.
- If the voice is synthetic (TTS, voice clone), say so on the sources page and tell the user to clear it with the
  teacher if it is for school.
- Put no personal data of the user into requests to outside services.

## Checks before calling a film done

A film is done when the **MP4** passes, not when the code ran:

1. `render.py sheets` for every page, looked at: text readable on the footage, nothing overlapping, nothing empty.
2. `render.py crop`: `0 cut text line(s) held` and `0 line(s) pushed ... for >= 0.75s`.
3. `pruefen.py`: every line `ok`. With a voice, the words check must find >85 % of the planned words, median timing
   offset under 0.1 s. Look through `sheets/film_*.jpg` (a frame every 6 s, taken from the MP4 itself).
4. Watch the transitions and the first seconds of every slowed clip in a real player.
5. Report the numbers to the user, and say plainly what was not checked.

## Troubleshooting

- `not ready: ... cue "X"`: the word is not in words.json as heard. Look at what the recogniser wrote (words.json) and
  cue that spelling; `'Dr|Doktor'` accepts either; a cue of 5+ letters matches word starts, shorter ones whole words.
- `pictures did not load`: a path in szenen.js / skript.py is wrong, or a prep step was not run.
- `no dense frames for X`: run glatt_prep.py (after every new clip stretch).
- Fonts missing: the file name in `@font-face` does not exist in `assets/fonts`.
- Out of memory while rendering: lower `-j`. A page that changed only needs `render.py video <page number>` again,
  then sound.py (if timing changed) and assemble.py.
- After any change in skript.py or ton/: prep.py, then the steps after it. data.js is the single source of truth for
  timing; never edit it by hand.

## Building blocks (bausteine.js, `window.A`)

All times are absolute film seconds; use `s.t(...)` to get them. `P` is a panel (or any parent element).

```js
const P = panel(t0, t1, { enter: 'right' | 'left' | 'up' | 'zoom' | 'iris' | 'cut', bg: undefined | 'paper' | 'dark' | '#hex' });
wort(P, t0, t1, 'Big Words', x, y, size, { c: true /* centred */, color })     // split-flap kinetic type
zeile(P, t0, t1, 'a small line', x, y, size, { color: 'var(--mute)' })
chip(P, t0, t1, 'label', x, y, size, { dunkel: true })        schild(P, t0, t1, 'Sign', x, y, size, { sub: 'small line' })
marker(P, t, t1, x, y, w, h, { color })                       stempel(P, t, t1, 'TEXT', x, y, size, color, rot)
const b = blatt(P, t0, t1, x, y, w, h, { rot });  feld(b, t, t1, x, y, w, 'Label', 'typed value');  haken(b, t, t1, x, y)
const i = bild(P, t0, t1, 'photo_id', [x, y, w, h], { rahmen: true, zoom, focus: [fx, fy] });  i.z.to(t, 1.3)
clip(P, t0, t1, 'clip_0', [x, y, w, h], { rate: 0.6, from: 0.5 /* s */ })    postkarte(P, t0, t1, 'photo_id', x, y, w, 'caption')
linie(P, t, t1, x1, y1, x2, y2, { color, w })                  fly(P, t0, t1, node, (u, t) => ({ x, y, r, s, op }))
kamera(s, [[t, cx, cy, zoom], ...], { aus: t })               live(node, t0, t1, { enter, exit })  // any custom element
```

Every element can be extended: `live()` returns an `El` with springs (`e.to(t, {x, y, sc, rot, op}, {w, z} | {out} | {lin})`)
and `e.fx.push((t) => ...)` for any per-frame value computed from t. Sounds: `sfx(name, t, gain)` with the names in
sound.py (`klack wisch whoosh pop stempel tipp stift marker`); add new ones there.
