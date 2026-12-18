"""Smooth slow motion: four frames for every frame of each clip, by motion interpolation (ffmpeg minterpolate).

usage: python -I glatt_prep.py
out:   assets/dicht/<clip>/d_NNNNN.jpg   dense frame k shows the clip at source position 1 + (k - 1) / DICHTE
       assets/dicht/dicht.js             window.DICHT_N = {clip: number of dense frames}, read by bausteine.js

Measured on a test clip: d_k equals f_(1 + (k-1)/4) to JPEG noise (mean difference 1.1 against 21 to the
neighbours), d_3 lies halfway between f_1 and f_2. minterpolate stops at the second-to-last source frame, so a clip
of N frames gives (N - 2) * DICHTE + 1 dense frames.

Why: scenes play clips slowed down (rate 0.85 down to a few source frames a second). Every source frame then stands
on screen for 2 to 6 film frames and the picture moves in steps: the clip "lags", worst at the start of a slow move.
bausteine.js clip() and kulisse.js read these dense frames and blend the two nearest, so every film frame gets its
own picture.

Speed: minterpolate uses one core and makes about one 1080p frame a second. So every clip is cut into stretches of
CHUNK source frames that overlap by one frame and run in parallel; a stretch from s to e gives the positions s .. e-1,
the next one starts at e-1 and its first frame (a repeat) is dropped.
"""
import json
import os
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

M = Path(__file__).resolve().parent
DATA = json.loads((M / "data.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))
DICHTE = 4    # must match DICHTE in bausteine.js
CHUNK = 40    # source frames per ffmpeg run
JOBS = max(1, min(6, (os.cpu_count() or 2) // 2))   # one 1080p run holds ~0.8 GB


def chunks(n):
    out, s = [], 1
    while True:
        e = min(n, s + CHUNK)
        out.append((s, e))
        if e >= n:
            return out
        s = e - 1


def run(job):
    cid, k, s, e = job
    src, tmp = M / "assets" / "clips" / cid, M / "assets" / "dicht" / f"_{cid}" / f"c{k:03d}"
    tmp.mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(DATA["fps"]), "-start_number", str(s), "-i", str(src / "f_%04d.jpg"),
                    "-vf", f"trim=end_frame={e - s + 1},setpts=PTS-STARTPTS,minterpolate=fps={DATA['fps'] * DICHTE}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1",
                    "-q:v", "3", str(tmp / "d_%05d.jpg")], check=True)
    return job


def main():
    todo, counts = [], {}
    for cid, c in DATA["clips"].items():
        n, dst = c["frames"], M / "assets" / "dicht" / cid
        counts[cid] = (n - 2) * DICHTE + 1
        if dst.exists() and len(list(dst.glob("d_*.jpg"))) >= counts[cid]:
            print(cid, counts[cid], "kept", flush=True)
            continue
        todo += [(cid, k, s, e) for k, (s, e) in enumerate(chunks(n))]
    with ThreadPoolExecutor(JOBS) as ex:
        list(ex.map(run, todo))
    for cid in {j[0] for j in todo}:
        dst, tmp = M / "assets" / "dicht" / cid, M / "assets" / "dicht" / f"_{cid}"
        if dst.exists():
            shutil.rmtree(dst)
        dst.mkdir(parents=True)
        for k, (s, e) in enumerate(chunks(DATA["clips"][cid]["frames"])):
            got = sorted((tmp / f"c{k:03d}").glob("d_*.jpg"))
            if len(got) < (e - s - 1) * DICHTE + 1:
                raise SystemExit(f"{cid} frames {s}-{e}: {len(got)} dense frames, expected {(e - s - 1) * DICHTE + 1}")
            for j, f in enumerate(got[: (e - s - 1) * DICHTE + 1], 1):
                if k and j == 1:
                    continue   # the same position as the last frame of the stretch before
                f.replace(dst / f"d_{1 + (s - 1) * DICHTE + (j - 1):05d}.jpg")
        shutil.rmtree(tmp)
        have = len(list(dst.glob("d_*.jpg")))
        if have != counts[cid]:
            raise SystemExit(f"{cid}: {have} dense frames, expected {counts[cid]}")
        print(cid, have, "made", flush=True)
    (M / "assets" / "dicht" / "dicht.js").write_text("window.DICHT_N = " + json.dumps(counts) + ";\n", encoding="utf-8")


if __name__ == "__main__":
    main()
