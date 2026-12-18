"""The sound on the timeline of data.js: voice (if any) + music + sound effects (events.json from render.py video).

usage: python -I sound.py
in:    ton/_wav/<id>.wav (woerter.py), material/musik.<mp3|wav|m4a|ogg|flac> (optional), events.json
out:   mix.wav, -14 LUFS, true peak below -2 dBTP (AAC adds up to 0.7 dB)

Music: material/musik.* if it exists (it must be free to use: own, CC0/CC-BY with credit, or licensed), looped to
the film's length; else a soft synthesised pad is generated here. The music ducks under the voice.
"""
import json
import re
import subprocess
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

M = Path(__file__).resolve().parent
DATA = json.loads((M / "data.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))
EVENTS = json.loads((M / "events.json").read_text(encoding="utf-8"))
SR = 48000
N = int(round(DATA["total"] * SR))
rng = np.random.default_rng(26)
VOICE_LUFS, MUSIC_GAIN, DUCK, SFX_GAIN, EDGE = -16.0, 0.20, 0.5, 0.30, 0.008
HAS_VOICE = any(p["ton"] for p in DATA["pages"])
if not HAS_VOICE:
    MUSIC_GAIN = 0.32   # no voice: the music carries the film


def pcm(path, ch=1):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", str(ch), "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True)
    x = np.frombuffer(r.stdout, np.float32).astype(np.float64)
    return x if ch == 1 else x.reshape(-1, ch).T


def lufs(path):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(path), "-af", "ebur128=framelog=quiet", "-f", "null", "-"], capture_output=True, text=True)
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", r.stderr)[-1])


def add(buf, i0, s):
    if 0 <= i0 < N:
        s = s[: N - i0]; buf[i0:i0 + len(s)] += s


def band(dur, lo, hi):
    return sosfilt(butter(2, [lo, hi], "band", fs=SR, output="sos"), rng.standard_normal(int(dur * SR)))


tt = lambda d: np.arange(int(d * SR)) / SR
hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)

# ---------------- voice ----------------
voice = np.zeros(N)
for p in DATA["pages"]:
    if not p["ton"]:
        continue
    f = M / "ton" / "_wav" / f"{p['id']}.wav"
    x = pcm(f) * 10 ** ((VOICE_LUFS - lufs(f)) / 20)
    k = int(EDGE * SR); r = np.linspace(0, 1, k); x[:k] *= r; x[-k:] *= r[::-1]
    add(voice, int(round((p["start"] + p["lead"]) * SR)), x)

# ---------------- music ----------------
own = next((f for e in ("mp3", "wav", "m4a", "ogg", "flac") if (f := M / "material" / f"musik.{e}").exists()), None)
if own:
    r = subprocess.run(["ffmpeg", "-v", "error", "-stream_loop", "-1", "-i", str(own), "-t", str(DATA["total"]), "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True)
    music = np.frombuffer(r.stdout, np.float32).astype(np.float64).reshape(-1, 2).T
    music = np.pad(music, ((0, 0), (0, max(0, N - music.shape[1]))))[:, :N]
    print("music:", own.name)
else:
    # a slow pad (two detuned saws through a soft low-pass) and a quiet plucked arpeggio, I-vi-IV-V in C, 72 BPM
    BEAT = 60 / 72; BAR = 4 * BEAT
    L, R = np.zeros(N), np.zeros(N)
    CH = [(48, [60, 64, 67, 71]), (45, [60, 64, 67, 69]), (41, [60, 65, 69, 72]), (43, [59, 62, 67, 71])]
    lp = butter(2, 1400, "low", fs=SR, output="sos")
    def pad(m, d):
        t = tt(d + 1.0); f = hz(m)
        s = sum(2 * ((t * f * k) % 1) - 1 for k in (1.0, 1.004, 0.996)) / 3
        return sosfilt(lp, s) * np.minimum(1, t / 0.9) * np.clip((d + 1.0 - t) / 1.0, 0, 1)
    def pluck(m, d=1.2):
        t = tt(d); f = hz(m)
        return (np.sin(2 * np.pi * f * t) + 0.3 * np.sin(4 * np.pi * f * t) * np.exp(-t / 0.2)) * np.minimum(1, t / 0.003) * np.exp(-t / 0.45)
    t, n = 0.0, 0
    while t < DATA["total"]:
        root, ch = CH[n % 4]
        for k, m in enumerate(ch):
            s = 0.05 * pad(m, BAR); i = int(t * SR); add(L, i, s * (1.2 - 0.1 * k)); add(R, i, s * (0.8 + 0.1 * k))
        s = 0.08 * pad(root - 12, BAR); add(L, int(t * SR), s); add(R, int(t * SR), s)
        for b, m in enumerate([ch[0], ch[2], ch[1], ch[3], ch[2], ch[1], ch[3], ch[2]]):
            s = 0.045 * pluck(m + 12); i = int((t + b * BEAT / 2) * SR); add(L, i, s * (0.7 + 0.08 * b)); add(R, i, s * (1.3 - 0.08 * b))
        t += BAR; n += 1
    music = np.stack([L, R])
    print("music: generated pad (put material/musik.mp3 there for own music)")
music = sosfilt(butter(2, [40, 12000], "band", fs=SR, output="sos"), music)
fi, fo = int(0.8 * SR), int(1.5 * SR)
env = np.ones(N); env[:fi] = np.linspace(0, 1, fi); env[-fo:] = np.linspace(1, 0, fo)
music *= env
hop = SR // 100; fr = N // hop
rms = np.sqrt(np.mean(voice[: fr * hop].reshape(fr, hop) ** 2, axis=1)); g_env = np.zeros(fr); g = 0.0
for i, v in enumerate(rms): g = v if v > g else g * 0.96 + v * 0.04; g_env[i] = g
music *= np.interp(np.arange(N) / hop, np.arange(fr), 1 - DUCK * np.clip(g_env / 0.02, 0, 1)) * MUSIC_GAIN / (np.percentile(np.abs(music), 99.9) + 1e-9)


# ---------------- sound effects (names as the scenes send them with sfx()) ----------------
def sfx(k):
    if k == "stempel":    # rubber stamp: a dull thump and a click of the handle
        t = tt(0.3); return 0.9 * np.sin(2 * np.pi * np.cumsum(70 + 90 * np.exp(-t / 0.015)) / SR) * np.exp(-t / 0.07) + 0.3 * np.pad(band(0.04, 600, 3000) * np.exp(-tt(0.04) / 0.008), (0, len(t) - int(0.04 * SR)))
    if k == "tipp":       # a key of a keyboard
        t = tt(0.035); return 0.35 * (band(0.035, 2000, 7000) + 0.3 * np.sin(2 * np.pi * 1200 * t)) * np.exp(-t / 0.006)
    if k == "stift":      # a pen across paper
        t = tt(0.4); am = 0.5 + 0.5 * np.abs(np.sin(2 * np.pi * 11 * t + 2 * np.sin(2 * np.pi * 3 * t)))
        return 0.3 * band(0.4, 2500, 8000) * am * np.sin(np.pi * t / 0.4)
    if k == "klack":      # a split-flap: two quick clicks
        s = np.zeros(int(0.05 * SR)); c = band(0.012, 1200, 5000) * np.exp(-tt(0.012) / 0.003)
        for o, g in ((0, 1.0), (0.011, 0.6)): i = int(o * SR); s[i:i + len(c)] += g * c
        return 0.5 * s
    if k == "marker":     # a highlighter: a soft squeak
        t = tt(0.32); return 0.22 * (band(0.32, 1500, 4000) + 0.25 * np.sin(2 * np.pi * 2200 * t)) * np.sin(np.pi * t / 0.32)
    if k == "wisch":      # a whip / paper sliding
        t = tt(0.38); s = band(0.38, 700, 6000) * np.sin(np.pi * t / 0.38) ** 2; return 0.35 * s / np.max(np.abs(s))
    if k == "whoosh":
        t = tt(0.5); e = np.sin(np.pi * t / 0.5) ** 2.5; s = band(0.5, 500, 5200) * e; return 0.5 * s / np.max(np.abs(s))
    if k == "pop":
        t = tt(0.1); return 0.5 * np.sin(2 * np.pi * np.cumsum(620 + 700 * np.clip(t / 0.05, 0, 1)) / SR) * np.exp(-t / 0.03) * np.minimum(1, t / 0.002)
    raise ValueError(f"unknown sound {k!r}: add it to sfx() in sound.py")


fx, last = np.zeros(N), {}
for e in sorted(EVENTS, key=lambda e: e["t"]):
    if e["t"] - last.get(e["type"], -9) < 0.05: continue
    last[e["type"]] = e["t"]; add(fx, int(e["t"] * SR), SFX_GAIN * e["gain"] * sfx(e["type"]))

raw = M / "mix_raw.f32"
(np.stack([voice, voice]) + music + np.stack([fx, fx])).T.astype(np.float32).tofile(raw)
src = ["-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", str(raw)]
r = subprocess.run(["ffmpeg", "-hide_banner", *src, "-af", "loudnorm=I=-14:TP=-2:LRA=11:print_format=json", "-f", "null", "-"], capture_output=True, text=True)
m = json.loads(r.stderr[r.stderr.rindex("{"): r.stderr.rindex("}") + 1])
af = f"loudnorm=I=-14:TP=-2:LRA=11:linear=true:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}"
subprocess.run(["ffmpeg", "-v", "error", "-y", *src, "-af", af, "-ar", str(SR), "-c:a", "pcm_s24le", str(M / "mix.wav")], check=True)
raw.unlink()
db = lambda x: 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-12)
print(f"{len(EVENTS)} sounds; rms voice {db(voice):.1f}, music {db(music):.1f}, fx {db(fx):.1f} dB; mix {lufs(M / 'mix.wav')} LUFS")
