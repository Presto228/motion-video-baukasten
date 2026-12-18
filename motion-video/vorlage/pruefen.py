"""Check the finished film itself (the MP4, not the project): format, length, black, freeze, silence, loudness and,
with a voice, every word at its time. A source that is not the project: what ffmpeg and a speech recogniser find in
the file.

usage: python -I pruefen.py [--ohne-wort]     exit 1 if anything is out of range
out:   sheets/film_N.jpg                       frames taken from the MP4, one every 6 s, to look through
"""
import difflib
import json
import math
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

M = Path(__file__).resolve().parent
sys.path.insert(0, str(M))
import skript  # noqa: E402

DATA = json.loads((M / "data.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))
FILM = M / f"{skript.DATEI}.mp4"
FPS = DATA["fps"]
bad = []


def check(name, ok, text):
    print("ok  " if ok else "FAIL", name, text, flush=True)
    if not ok: bad.append(name)


def page_at(t):
    return next((p["id"] for p in DATA["pages"] if t < p["start"] + p["dur"]), DATA["pages"][-1]["id"])


sys.stdout.reconfigure(encoding="utf-8", errors="replace")
info = json.loads(subprocess.run(["ffprobe", "-v", "error", "-count_packets", "-show_streams", "-show_format", "-of", "json", str(FILM)], capture_output=True, text=True, check=True).stdout)
v = next(s for s in info["streams"] if s["codec_type"] == "video"); a = next(s for s in info["streams"] if s["codec_type"] == "audio")
want = sum(p["frames"] for p in DATA["pages"])
check("picture", (v["codec_name"], v["width"], v["height"], v["pix_fmt"], v["r_frame_rate"]) == ("h264", 1920, 1080, "yuv420p", f"{FPS}/1") and v.get("color_space") == "bt709" and int(v["nb_read_packets"]) == want,
      f"{v['codec_name']} {v['width']}x{v['height']} {v['pix_fmt']} {v['r_frame_rate']} {v['nb_read_packets']}/{want} frames")
dur = float(v["duration"])
lo, hi = skript.LAENGE or (0, 1e9)
check("length", lo <= dur <= hi and abs(dur - float(a["duration"])) < 0.15, f"video {dur:.2f} s, audio {float(a['duration']):.2f} s" + (f", asked for {lo:.0f} to {hi:.0f} s" if skript.LAENGE else ""))
log = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(FILM), "-vf", "blackdetect=d=0.2:pix_th=0.06,freezedetect=n=-62dB:d=1.5",
                      "-af", "silencedetect=n=-45dB:d=1.2,ebur128=peak=true:framelog=quiet", "-f", "null", "-"], capture_output=True, text=True).stderr
# black: only the closing fade may be black, i.e. a black stretch that runs into the last frame
blacks = [(float(a_), float(b_)) for a_, b_ in re.findall(r"black_start:([\d.]+) black_end:([\d.]+)", log)]
wrong = [f"{a_:.1f}-{b_:.1f} s ({page_at(a_)})" for a_, b_ in blacks if b_ < dur - 0.1]
check("black", not wrong, ", ".join(wrong) or ("only the closing fade" if blacks else "none"))
# freeze: a picture that stands still for more than FREEZE_MAX s is a stuck render or a dead slide; the living
# background should never let that happen. Pages in STANDBILD_OK (a sources page to pause and read) may.
FREEZE_MAX = 4.0
OK = set(getattr(skript, "STANDBILD_OK", ["quellen"]))
fr = [(float(a_), float(d_)) for a_, d_ in re.findall(r"freeze_start: ([\d.]+)\s.*?freeze_duration: ([\d.]+)", log, re.S)]
long_ = [f"{a_:.1f} s for {d_:.1f} s ({page_at(a_)})" for a_, d_ in fr if d_ > FREEZE_MAX and page_at(a_) not in OK]
print(f"     still pictures of 1.5-{FREEZE_MAX:.0f} s: {sum(d_ <= FREEZE_MAX for _, d_ in fr)} ({sum(d_ for _, d_ in fr):.0f} s in all)")
check("freeze", not long_, ", ".join(long_) or f"none longer than {FREEZE_MAX:.0f} s")
hits = [f"{float(x):.1f} s ({page_at(float(x))})" for x in re.findall(r"silence_start: ([\d.]+)", log) if float(x) < dur - 2.0]
check("silence", not hits, ", ".join(hits) or "none")
lu, pk = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", log)[-1]), float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS", log)[-1])
check("loudness", -15 <= lu <= -13 and pk <= -0.9, f"{lu} LUFS, peak {pk} dBFS")

spoken = [p for p in DATA["pages"] if p["ton"]]
if spoken and "--ohne-wort" not in sys.argv:
    from faster_whisper import WhisperModel
    norm = lambda s: re.sub(r"[^\w]", "", s.lower())
    model = WhisperModel("small", device="cpu", compute_type="int8")
    plan = [(norm(w), p["start"] + p["lead"] + s, p["id"]) for p in spoken for s, _, w in p["words"]]
    segs, _ = model.transcribe(str(FILM), language=skript.SPRACHE, beam_size=5, word_timestamps=True)
    heard = [(norm(w.word), w.start) for s in segs for w in s.words]
    off, got, total = [], {}, {}
    for op, i1, i2, j1, _ in difflib.SequenceMatcher(None, [w[0] for w in plan], [w[0] for w in heard], autojunk=False).get_opcodes():
        if op == "equal":
            for k in range(i2 - i1): off.append((heard[j1 + k][1] - plan[i1 + k][1], plan[i1 + k])); got[plan[i1 + k][2]] = got.get(plan[i1 + k][2], 0) + 1
    for w in plan: total[w[2]] = total.get(w[2], 0) + 1
    print("words found per page:", " ".join(f"{n}:{got.get(n, 0)}/{total[n]}" for n in total))
    o = np.array([x[0] for x in off]) if off else np.array([9.0])
    check("words", len(off) / max(1, len(plan)) > 0.85, f"{len(off)}/{len(plan)} heard where the timeline has them")
    check("timing", abs(np.median(o)) < 0.1 and np.percentile(np.abs(o), 90) < 0.3, f"median {np.median(o):+.3f} s, p90 {np.percentile(np.abs(o), 90):.3f} s")
elif not spoken:
    print("     (no voice: words not checked)")

every, per = 6, 24
(M / "sheets").mkdir(exist_ok=True)
for old in (M / "sheets").glob("film_*.jpg"): old.unlink()
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(FILM), "-vf", f"select='not(mod(n\\,{every * FPS}))',scale=480:-1,tile=4x{per // 4}", "-fps_mode", "vfr", "-q:v", "4", str(M / "sheets" / "film_%d.jpg")], check=True)
print("overview pictures: sheets/film_1.jpg ..", f"film_{math.ceil(want / FPS / every / per)}.jpg")
sys.exit(1 if bad else 0)
