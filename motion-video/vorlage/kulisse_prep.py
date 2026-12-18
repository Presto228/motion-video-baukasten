"""Material for the film look (kulisse.js): soft copies of the clips and photos for the living background, and grain.

usage: python -I kulisse_prep.py
out:   assets/kulisse/<clip>/f_NNNN.jpg   every clip frame, half size, blurred (the background behind graphics)
       assets/kulisse/<photo>.jpg          the same for each photo in data.js
       assets/korn/k0..k7.png              grain tiles, one per frame in turn

The background behind text is blurred anyway, so half size is enough and saves the browser a full-frame CSS blur on
every frame. Sharp shots use the original frames in assets/clips and assets/fotos.
"""
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

M = Path(__file__).resolve().parent
DATA = json.loads((M / "data.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))
SOFT = 9          # px blur radius at half size (= 18 px on the 1080p frame)
HALF = (960, 540)
KORN_N, KORN_SIZE, KORN_SIGMA = 8, (640, 360), 34


def soft(src: Path, dst: Path):
    im = Image.open(src).convert("RGB")
    w, h = im.size
    s = max(HALF[0] / w, HALF[1] / h)
    im = im.resize((max(HALF[0], round(w * s)), max(HALF[1], round(h * s))), Image.LANCZOS)
    im.filter(ImageFilter.GaussianBlur(SOFT)).save(dst, quality=88)


def main():
    out = M / "assets" / "kulisse"
    for cid, c in DATA["clips"].items():
        d = out / cid
        d.mkdir(parents=True, exist_ok=True)
        for i in range(1, c["frames"] + 1):
            dst = d / f"f_{i:04d}.jpg"
            if not dst.exists():
                soft(M / "assets" / "clips" / cid / f"f_{i:04d}.jpg", dst)
        print(cid, c["frames"], "frames")
    for pid in DATA["photos"]:
        dst = out / (pid + ".jpg")
        if not dst.exists() or dst.stat().st_mtime < (M / "assets" / "fotos" / f"{pid}.jpg").stat().st_mtime:
            soft(M / "assets" / "fotos" / f"{pid}.jpg", dst)
    print(len(DATA["photos"]), "photos")
    korn = M / "assets" / "korn"
    korn.mkdir(exist_ok=True)
    rng = np.random.default_rng(26)
    for k in range(KORN_N):
        a = np.clip(128 + rng.normal(0, KORN_SIGMA, (KORN_SIZE[1], KORN_SIZE[0])), 0, 255).astype(np.uint8)
        Image.fromarray(a, "L").filter(ImageFilter.GaussianBlur(0.55)).save(korn / f"k{k}.png", optimize=True)
    print(KORN_N, "grain tiles")


if __name__ == "__main__":
    main()
