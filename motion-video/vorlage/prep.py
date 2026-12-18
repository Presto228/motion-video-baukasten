"""Material and timeline: material/ -> assets/, skript.py (+ words.json) -> data.js

usage: python -I prep.py                 photos, clips, textures, data.js
       python -I prep.py --sprechtext    only write sprechtext.md (every page's text, for recording)

data.js is the single source of truth for timing: page start and length on a frame grid and every spoken word.
If material/ holds no picture and no clip at all, demo pictures are generated there first (the demo film).
"""
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter, ImageOps

M = Path(__file__).resolve().parent
sys.path.insert(0, str(M))
import skript  # noqa: E402

A, MAT = M / "assets", M / "material"
FPS = skript.FPS
PIC = {".jpg", ".jpeg", ".png", ".webp"}
VID = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi"}
MAX_SIDE = 2400   # photos larger than this are scaled down (the frame is 1920 wide; room for a push-in)


def pid(stem):
    """photo id: the file name without extension, lower case, only a-z 0-9 _ -"""
    return re.sub(r"[^a-z0-9_-]", "_", stem.lower())


# ---------------- demo material (only when material/ is empty) ----------------
def bokeh(W, H, seed, t=0.0, n=26):
    """soft out-of-focus lights: the stand-in for real footage. t moves them (for the demo clip).
    Drawn at a quarter of the size and scaled up: the picture is blurred anyway (full size took minutes)"""
    w, h = W // 4, H // 4
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    img = np.zeros((h, w, 3), np.float32)
    top, bottom = rng.uniform(10, 40, 3), rng.uniform(40, 90, 3)
    img += (top[None, None, :] * (1 - yy[..., None] / h) + bottom[None, None, :] * (yy[..., None] / h))
    for _ in range(n):
        cx, cy, r = rng.uniform(0, w), rng.uniform(0, h), rng.uniform(0.03, 0.12) * w
        vx, vy = rng.uniform(-0.06, 0.06) * w, rng.uniform(-0.03, 0.03) * h
        col = rng.choice([[255, 190, 90], [120, 200, 255], [255, 120, 140], [190, 255, 200], [255, 240, 210]]) * rng.uniform(0.35, 0.9)
        x, y = cx + vx * t, cy + vy * t
        d = np.sqrt((xx - x) ** 2 + (yy - y) ** 2)
        img += np.clip(1.15 - d / r, 0, 1)[..., None] ** 1.4 * col[None, None, :]
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(w / 160)).resize((W, H), Image.BICUBIC)


def demo_material():
    if any(f.suffix.lower() in PIC | VID for f in MAT.iterdir()):
        return
    print("material/ is empty: generating demo pictures (demo_1.jpg, demo_2.jpg, demo_licht.mp4)")
    for k, seed in ((1, 3), (2, 8)):
        bokeh(1920, 1080, seed).save(MAT / f"demo_{k}.jpg", quality=92)
    tmp = M / "_demo_frames"
    tmp.mkdir(exist_ok=True)
    for i in range(120):   # 4 s, 960x540, upscaled by ffmpeg
        bokeh(960, 540, 5, t=i / 120).save(tmp / f"f_{i + 1:04d}.png")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", "30", "-i", str(tmp / "f_%04d.png"), "-vf", "scale=1920:1080:flags=bicubic,format=yuv420p",
                    "-c:v", "libx264", "-crf", "18", str(MAT / "demo_licht.mp4")], check=True)
    for f in tmp.glob("f_*.png"):
        f.unlink()
    tmp.rmdir()


# ---------------- textures (generated, nothing borrowed) ----------------
def noise(h, w, scale, seed):
    """smooth value noise in 0..1"""
    rng = np.random.default_rng(seed)
    small = rng.random((max(2, h // scale + 2), max(2, w // scale + 2)))
    im = Image.fromarray((small * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    return np.asarray(im, dtype=np.float64) / 255


def tinte(path, w=1024, h=512):
    """alpha mask of a rubber stamp: ink that did not take everywhere (white = ink)"""
    if path.exists():
        return
    n = 0.6 * noise(h, w, 3, 7) + 0.4 * noise(h, w, 14, 8)
    speck = noise(h, w, 1, 9)
    a = np.clip((n - 0.18) * 2.4, 0, 1) * (speck > 0.08)
    Image.fromarray((a * 255).astype(np.uint8), "L").save(path)


def papier(path, w=1600, h=1000):
    """off-white paper with a faint fibre"""
    if path.exists():
        return
    f = 0.6 * noise(h, w, 1, 11) + 0.4 * noise(h, w, 9, 12)
    img = np.clip(np.array([251, 248, 241])[None, None, :] + ((f - 0.5) * 9)[..., None], 0, 255).astype(np.uint8)
    Image.fromarray(img).save(path, quality=90)


def sprechtext():
    lines = [f"# Sprechtext: {skript.TITEL}", "",
             "One file per page: ton/<id>.mp3 (or .wav, .m4a ...). Own voice, any text-to-speech, or none at all.", ""]
    for i, p in enumerate(skript.PAGES, 1):
        lines += [f"## {i}. {p['id']}  ->  ton/{p['id']}.mp3", "", p.get("text", "(no text)"), ""]
    (M / "sprechtext.md").write_text("\n".join(lines), encoding="utf-8")
    print("sprechtext.md written,", len(skript.PAGES), "pages")


def main():
    for d in (A, A / "fotos", A / "clips", MAT):
        d.mkdir(parents=True, exist_ok=True)
    demo_material()

    # ---------------- photos ----------------
    sizes = {}
    for f in sorted(MAT.iterdir()):
        if f.suffix.lower() not in PIC:
            continue
        k, dst = pid(f.stem), A / "fotos" / f"{pid(f.stem)}.jpg"
        if k in sizes:
            raise SystemExit(f"two pictures give the photo id {k!r}: rename one of them in material/")
        if not dst.exists() or dst.stat().st_mtime < f.stat().st_mtime:
            im = ImageOps.exif_transpose(Image.open(f)).convert("RGB")
            if max(im.size) > MAX_SIDE:
                s = MAX_SIDE / max(im.size); im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
            im.save(dst, quality=92)
        sizes[k] = list(Image.open(dst).size)

    # ---------------- clips ----------------
    clips = {}
    for cid, (src, spans) in skript.CLIPS.items():
        if not (MAT / src).exists():
            raise SystemExit(f"clip {cid}: material/{src} not found")
        for k, (a, b) in enumerate(spans):
            name = f"{cid}_{k}"
            d = A / "clips" / name
            d.mkdir(parents=True, exist_ok=True)
            if not any(d.iterdir()):
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(a), "-to", str(b), "-i", str(MAT / src),
                                "-vf", f"fps={FPS},scale='min(1920,iw)':-2", "-q:v", "2", str(d / "f_%04d.jpg")], check=True)
            fr = sorted(d.glob("f_*.jpg"))
            if len(fr) < 3:
                raise SystemExit(f"clip {name}: only {len(fr)} frames between {a} and {b} s")
            clips[name] = {"frames": len(fr), "size": list(Image.open(fr[0]).size), "from": a}

    tinte(A / "tinte.png")
    papier(A / "papier.jpg")

    # ---------------- timeline ----------------
    wf = M / "words.json"
    words = json.loads(wf.read_text(encoding="utf-8")) if wf.exists() else {}
    pages, frame = [], 0
    for n, p in enumerate(skript.PAGES, 1):
        i, w = p["id"], words.get(p["id"])
        if w:
            sec = max(skript.LEAD + w["audio"] + skript.TAIL, p.get("dauer", 0))
        elif "dauer" in p:
            sec = p["dauer"]
        else:
            raise SystemExit(f"page {i}: no recording (ton/{i}.*, then woerter.py) and no 'dauer'")
        frames = round(sec * FPS)
        pages.append({"n": n, "id": i, "start": frame / FPS, "dur": frames / FPS, "f0": frame, "frames": frames,
                      "lead": skript.LEAD, "audio": w["audio"] if w else 0, "words": w["words"] if w else [],
                      "ton": bool(w), "kulisse": [list(s) for s in p.get("kulisse", [])]})
        frame += frames
    data = {"titel": skript.TITEL, "fps": FPS, "total": frame / FPS, "pages": pages, "photos": sizes, "clips": clips,
            "privat": skript.PRIVAT, "abblende": skript.ABBLENDE}
    (M / "data.js").write_text("window.DATA = " + json.dumps(data, ensure_ascii=False) + ";\n", encoding="utf-8")
    print(f"photos: {', '.join(sizes) or 'none'}")
    print("clips: ", ", ".join(f"{k} ({v['frames']} frames)" for k, v in clips.items()) or "none")
    print(f"{len(pages)} pages, {frame / FPS:.1f} s ({frame / FPS / 60:.2f} min), voice on {sum(p['ton'] for p in pages)} of {len(pages)} pages")


if __name__ == "__main__":
    sprechtext() if "--sprechtext" in sys.argv else main()
