"""Join the rendered pages (out/vNN.mp4) with mix.wav into the finished film.

usage: python -I assemble.py
out:   <this folder>/<skript.DATEI>.mp4
"""
import json
import subprocess
import sys
from pathlib import Path

M = Path(__file__).resolve().parent
sys.path.insert(0, str(M))
import skript  # noqa: E402

DATA = json.loads((M / "data.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))
probe = lambda f, e: subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", e, "-of", "csv=p=0", str(f)], capture_output=True, text=True, check=True).stdout.strip().strip(",")
lst = M / "out" / "liste.txt"
for p in DATA["pages"]:
    f = M / "out" / f"v{p['n']:02d}.mp4"
    if not f.exists():
        raise SystemExit(f"page {p['n']} {p['id']}: out/{f.name} missing (render.py video)")
    n = int(probe(f, "stream=nb_frames"))
    assert n == p["frames"], f"page {p['n']} {p['id']}: {n} frames, data.js says {p['frames']} (render again after prep.py)"
lst.write_text("".join(f"file 'v{p['n']:02d}.mp4'\n" for p in DATA["pages"]), encoding="utf-8")
film = M / f"{skript.DATEI}.mp4"
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-i", str(M / "mix.wav"), "-map", "0:v", "-map", "1:a",
                "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(film)], check=True)
print(film.name, probe(film, "format=duration"), "s", round(film.stat().st_size / 1e6, 1), "MB")
