"""The film in one place: title, pages, spoken text, material, backgrounds. Every other script reads this file.

A page is one stretch of the film with its own scene (szenen.js: SZENEN[id]). Its length comes from the recording
ton/<id>.* if there is one (lead + speech + tail), else from "dauer" (seconds). A page without recording works fully
(s.t(seconds) in the scene); a page with recording can hang every moment on a spoken word (s.t('Wort')).

Page fields:
  id        short name, a-z 0-9 _ (also the name of the recording: ton/<id>.mp3 / .wav / .m4a ...)
  text      what is spoken on this page (for recording; python prep.py --sprechtext writes them all to sprechtext.md)
  dauer     seconds, for a page without recording (with recording: the shortest length the page may have)
  kulisse   the living background: [(src, {options}), ...], see kulisse.js. Never leave a page without one.

This file is the demo film of the kit (three pages, no voice, generated pictures). Replace it for a real film.
"""

TITEL = "Demo: Motion-Video-Baukasten"
DATEI = "Demo_Film"        # the finished film: <this folder>/<DATEI>.mp4
SPRACHE = "de"             # language of the recordings (speech recognition: woerter.py, pruefen.py)
FPS = 30
TEMPO = 1.0                # recordings are sped up by this factor (1.08 = 8 % faster, pitch kept)
LAENGE = None              # (min, max) seconds the film must have, checked by pruefen.py; None = any length
ABBLENDE = 1.0             # seconds of fade to black at the very end
LEAD, TAIL = 0.3, 0.45     # seconds before the first and after the last spoken word of a page

# Clips from material/: name -> (file, [(from s, to s), ...]). Every stretch becomes the clip id <name>_<k>.
# Cut out stretches with strangers' faces, readable screens, licence plates: they are never extracted.
CLIPS = {
    "licht": ("demo_licht.mp4", [(0.0, 4.0)]),
}
# Clip stretches where the first frames still show something private: the film never shows a frame below this.
PRIVAT = {}   # e.g. {"flur_0": 140}

# Photos: every picture in material/ (jpg, png, webp) is a photo id = its file name without extension, lower case,
# spaces and odd characters as _. Example: material/Mein Büro.jpg -> "mein_b_ro". prep.py prints the ids it made.

PAGES = [
    {"id": "titel", "dauer": 7.0,
     "kulisse": [("licht_0", {})],
     "text": "Drei Wochen, ein Betrieb, viele neue Eindrücke: das ist mein Praktikum."},
    {"id": "ablauf", "dauer": 9.0,
     "kulisse": [("demo_1", {}), ("demo_2", {"at": 5.0})],
     "text": "Am ersten Tag habe ich meine Mappe bekommen. Name, Betrieb, Zeitraum: alles ausgefüllt, alles erledigt."},
    {"id": "ende", "dauer": 7.0,
     "kulisse": [("licht_0", {"dark": 0.62, "lo": 30})],
     "text": "Danke fürs Zuschauen."},
]
BY_ID = {p["id"]: p for p in PAGES}
