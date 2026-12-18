"""Render the motion page (index.html) frame by frame in headless Chrome and encode it with ffmpeg.

usage:
  python -I render.py sheets [pages]            one contact sheet per page (a frame every ~2 s) -> sheets/SNN.jpg
  python -I render.py still <t> [<t> ...]       single frames at film times (s) -> sheets/t_<t>.jpg
  python -I render.py crop [pages]              text lines the camera cuts at a frame edge (exit 1 if any)
  python -I render.py video [pages] [-jN]       the picture, one file per page -> out/vNN.mp4, plus events.json

pages: "1-5,9" style list of page numbers (1 = first page of skript.py); default all pages.
The render stops if a speech cue was not found, a scene is missing, a picture did not load or a font is missing.
"""
import base64
import io
import json
import math
import subprocess
import sys
from multiprocessing import Pool
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

M = Path(__file__).resolve().parent
DATA = json.loads((M / "data.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))
FPS = DATA["fps"]
PAGE = {p["n"]: p for p in DATA["pages"]}
SHEETS, OUT = M / "sheets", M / "out"


def parse_pages(arg):
    if not arg:
        return [p["n"] for p in DATA["pages"]]
    out = []
    for part in arg.split(","):
        a, _, b = part.partition("-")
        out += list(range(int(a), int(b or a) + 1))
    return out


class Browser:
    def __init__(self):
        from playwright.sync_api import sync_playwright
        self.pw = sync_playwright().start()
        args = ["--force-device-scale-factor=1", "--hide-scrollbars", "--allow-file-access-from-files"]
        try:   # the installed Chrome (renders like the real browser); else Playwright's own Chromium
            self.b = self.pw.chromium.launch(channel="chrome", headless=True, args=args)
        except Exception:
            self.b = self.pw.chromium.launch(headless=True, args=args)
        self.page = self.b.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        self.page.add_init_script("window.FAIL = []; addEventListener('error', e => FAIL.push(e.message)); addEventListener('unhandledrejection', e => FAIL.push(String(e.reason && e.reason.message || e.reason)));")
        self.page.goto((M / "index.html").as_uri())
        self.page.wait_for_function("window.READY === true || window.FAIL.length", timeout=180000)
        if fail := self.page.evaluate("window.FAIL"):
            raise SystemExit("page error: " + "; ".join(fail))
        if missing := self.page.evaluate("window.MISSING_CUES"):
            raise SystemExit("not ready:\n  " + "\n  ".join(missing))
        self.cdp = self.page.context.new_cdp_session(self.page)

    def frame(self, t, strict=True):
        broken = self.page.evaluate("t => window.seekAndReady(t).then(() => window.BROKEN.splice(0))", t)
        # a picture that did not load would leave a hole or an old frame in the film: stop
        if broken and strict:
            raise SystemExit(f"t={t:.3f}: pictures did not load: {broken[:3]}")
        r = self.cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": 93, "optimizeForSpeed": True,
                                                     "clip": {"x": 0, "y": 0, "width": 1920, "height": 1080, "scale": 1}})
        return base64.b64decode(r["data"])

    def close(self):
        self.b.close(); self.pw.stop()


def label_font():
    for f in ("C:/Windows/Fonts/segoeuib.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        if Path(f).exists():
            return ImageFont.truetype(f, 22)
    return ImageFont.load_default()


def sheets(pages):
    SHEETS.mkdir(exist_ok=True)
    br, f = Browser(), label_font()
    try:
        for n in pages:
            p = PAGE[n]
            k = max(4, min(16, round(p["dur"] / 2.2)))
            ts = [p["start"] + 0.5 + i * (p["dur"] - 1.1) / (k - 1) for i in range(k)]
            cols, rows = 4, math.ceil(k / 4)
            sheet = Image.new("RGB", (cols * 640, rows * 386), "white")
            d = ImageDraw.Draw(sheet)
            for i, t in enumerate(ts):
                im = Image.open(io.BytesIO(br.frame(t))).resize((640, 360))
                x, y = (i % cols) * 640, (i // cols) * 386
                sheet.paste(im, (x, y + 26))
                d.text((x + 6, y + 1), f"S{n:02d} {p['id']}  {t - p['start']:.1f}s", font=f, fill="red")
            sheet.save(SHEETS / f"S{n:02d}.jpg", quality=82)
            print("sheet", n, p["id"], flush=True)
    finally:
        br.close()


def stills(times):
    SHEETS.mkdir(exist_ok=True)
    br = Browser()
    try:
        for t in times:
            (SHEETS / f"t_{t:.2f}.jpg").write_bytes(br.frame(t, strict=False))
            print("still", t, flush=True)
    finally:
        br.close()


# the screenshots are full range JPEGs; players and editors expect limited range BT.709, or the contrast shifts
TV = ["-vf", "scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"]
ENC_THREADS = 2   # per page encoder; x264's default (one thread per core) in every worker can exhaust the memory


def video_worker(pages):
    br = Browser()
    try:
        for n in pages:
            p = PAGE[n]
            dst = OUT / f"v{n:02d}.mp4"
            enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg", "-i", "-",
                                    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-threads", str(ENC_THREADS), *TV,
                                    "-r", str(FPS), "-movflags", "+faststart", str(dst)], stdin=subprocess.PIPE)
            for f in range(p["f0"], p["f0"] + p["frames"]):
                enc.stdin.write(br.frame(f / FPS))
            enc.stdin.close()
            if enc.wait() != 0:
                raise SystemExit(f"ffmpeg failed on page {n}")
            print("page", n, p["id"], "done", flush=True)
        return br.page.evaluate("window.EVENTS")
    finally:
        br.close()


def video(pages, jobs):
    OUT.mkdir(exist_ok=True)
    order = sorted(pages, key=lambda n: -PAGE[n]["frames"])   # longest pages first, spread over the workers
    jobs = max(1, min(jobs, len(order)))
    buckets, load = [[] for _ in range(jobs)], [0] * jobs
    for n in order:
        i = load.index(min(load)); buckets[i].append(n); load[i] += PAGE[n]["frames"]
    with Pool(jobs) as pool:
        results = pool.map(video_worker, [b for b in buckets if b])
    (M / "events.json").write_text(json.dumps(results[0], indent=0), encoding="utf-8")
    print("events", len(results[0]))


TRAVEL_MAX = 1.5   # s a line may stay cut while the camera travels (a move with these springs takes ~1.2 s)
CROWD_SAFE = 72    # px from a frame edge that a camera push must leave free (the camera itself keeps 90)

# Text the camera cuts in half: a visible text line whose glyph box crosses a frame edge. Fully off-frame is fine
# (the camera chose not to show it).
CROP_JS = """(t) => {
  const W = 1920, H = 1080, cut = [], crowd = [], pushed = window.M.camZoom(t) > 1.001;
  const walker = document.createTreeWalker(window.M.world, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.trim()) continue;
    const el = n.parentElement;
    if (el.closest('.tex')) continue;
    let op = 1;
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') { op = 0; break; }
      op *= parseFloat(cs.opacity);
    }
    if (op < 0.5) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const g = range.getBoundingClientRect();
    const r = { left: g.left, top: g.top, right: g.right, bottom: g.bottom };
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const cp = e.style.clipPath || '', ins = cp.startsWith('inset(') ? cp.slice(6, -1).split(' ').map(parseFloat) : null;
      if (ins) { const q = e.getBoundingClientRect(); r.left = Math.max(r.left, q.left + q.width * ins[3] / 100); r.right = Math.min(r.right, q.right - q.width * ins[1] / 100); }
    }
    if (r.right - r.left < 1 || r.bottom - r.top < 1) continue;
    const m = 4;
    const seen = r.right > m && r.left < W - m && r.bottom > m && r.top < H - m;
    if (seen && ((r.top < -m && r.bottom > m) || (r.top < H - m && r.bottom > H + m) ||
        (r.left < -m && r.right > m) || (r.left < W - m && r.right > W + m)))
      cut.push(n.data.trim().slice(0, 40));
    else if (pushed && r.right > 0 && r.left < W && r.bottom > 0 && r.top < H &&
             (r.left < SAFE || r.right > W - SAFE || r.top < SAFE || r.bottom > H - SAFE)) {
      const [, ox, oy, z] = (window.M.world.style.transform.match(/translate\\(([-\\d.]+)px,\\s*([-\\d.]+)px\\)\\s*scale\\(([\\d.]+)\\)/) || [0, 0, 0, 1]).map(Number);
      const w = { left: (r.left - ox) / z, right: (r.right - ox) / z, top: (r.top - oy) / z, bottom: (r.bottom - oy) / z };
      if (!(w.left < SAFE || w.right > W - SAFE || w.top < SAFE || w.bottom > H - SAFE)) crowd.push(n.data.trim().slice(0, 40));
    }
  }
  const [x0, y0, z0] = window.M.camAt(t), [x1, y1, z1] = window.M.camAt(t + 0.1);
  const moving = Math.hypot(x1 - x0, y1 - y0) * z0 > 0.5 || Math.abs(z1 - z0) > 0.001;
  return [cut, crowd, moving];
}""".replace("SAFE", str(CROWD_SAFE))


def crop(pages, step=0.25, hold=0.75):
    """A line cut for >= hold seconds with the camera at rest is a defect; cuts while the camera travels between
    two framings, and shorter runs, are only counted."""
    br = Browser()
    found = brief = crowded = 0
    crowd = {}
    for n in pages:
        p = PAGE[n]
        t, runs, open_ = p["start"] + 0.5, [], {}
        while t < p["start"] + p["dur"] - 0.5:
            br.page.evaluate("t => window.seekAndReady(t)", t)
            cut_now, crowd_now, moving = br.page.evaluate(CROP_JS, t)
            now = set(cut_now)
            if not moving:
                for txt in crowd_now:
                    crowded += 1
                    crowd.setdefault((n, txt), []).append(t - p["start"])
            for txt in now - open_.keys():
                open_[txt] = [t, 0]
            for txt in now:
                open_[txt][1] += 0 if moving else 1
            for txt in [x for x in open_ if x not in now]:
                a, rest = open_.pop(txt); runs.append((txt, a, t, rest))
            t += step
        runs += [(txt, a, t, rest) for txt, (a, rest) in open_.items()]
        for txt, a, b, rest in runs:
            if rest * step >= hold or b - a >= TRAVEL_MAX:
                found += 1
                print(f"S{n:02d} {a - p['start']:6.2f}-{b - p['start']:6.2f}s  cut: {txt}" + ("" if rest * step >= hold else "  (while travelling)"))
            else:
                brief += 1
    held = 0
    for (n, txt), ts in crowd.items():
        runs = [[ts[0], ts[0]]]
        for x in ts[1:]:
            if x - runs[-1][1] <= step * 1.5: runs[-1][1] = x
            else: runs.append([x, x])
        for a, b in runs:
            if b - a + step >= hold:
                held += 1
                print(f"S{n:02d} {a:6.2f}-{b + step:6.2f}s  pushed against an edge by the camera: {txt}")
    fit = br.page.evaluate("window.CAMFIT")
    br.close()
    lowered = [f for f in fit if f["z"] < f["want"]]
    print(f"camera fit: {len(lowered)} of {len(fit)} pushes lowered")
    print(f"crop check: {found} cut text line(s) held >= {hold}s, {brief} brief cut(s) in camera moves and whips, "
          f"{held} line(s) pushed within {CROWD_SAFE}px of an edge for >= {hold}s, {len(pages)} page(s)")
    return found + held


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    args = [a for a in sys.argv[2:] if not a.startswith("-j")]
    jobs = next((int(a[2:]) for a in sys.argv[2:] if a.startswith("-j")), 4)
    if mode == "sheets":
        sheets(parse_pages(args[0] if args else ""))
    elif mode == "still":
        stills([float(a) for a in args])
    elif mode == "video":
        video(parse_pages(args[0] if args else ""), jobs)
    elif mode == "crop":
        sys.exit(1 if crop(parse_pages(args[0] if args else "")) else 0)
    else:
        print(__doc__)
