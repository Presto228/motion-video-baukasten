"""Optional voice: the recordings in ton/ -> trimmed WAVs + the time of every spoken word (words.json).

usage: python -I woerter.py            (then prep.py again: the pages take the length of their recording)
in:    ton/<page id>.<mp3|wav|m4a|ogg|flac|aac|opus>   one file per page; pages without a file stay silent
out:   ton/_wav/<id>.wav    mono 48 kHz, silence at both ends cut, sped up by skript.TEMPO
       words.json           {id: {"audio": seconds, "words": [[start, end, word], ...]}}

Where the voice comes from does not matter: an own recording (phone), any text-to-speech, a voice clone. The words
are heard back by speech recognition (faster-whisper), so a scene can hang a moment on the word that is spoken.
"""
import json
import subprocess
import sys
from pathlib import Path

M = Path(__file__).resolve().parent
sys.path.insert(0, str(M))
import skript  # noqa: E402

TON, OUT = M / "ton", M / "ton" / "_wav"
EXT = [".mp3", ".wav", ".m4a", ".ogg", ".flac", ".aac", ".opus"]
SR = 48000
MODEL = "small"   # faster-whisper model: small is good for German and English; "medium" for hard recordings


def dauer(f):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)], capture_output=True, text=True, check=True)
    return float(r.stdout.strip())


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    found = {}
    for p in skript.PAGES:
        src = next((TON / f"{p['id']}{e}" for e in EXT if (TON / f"{p['id']}{e}").exists()), None)
        if src:
            found[p["id"]] = src
    if not found:
        print("no recordings in ton/: the film runs on the 'dauer' of every page")
        (M / "words.json").unlink(missing_ok=True)
        return
    # cut silence at both ends (keep 0.1 s), loudness is set later in sound.py; atempo keeps the pitch
    trim = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.1"
    af = f"{trim},areverse,{trim},areverse" + (f",atempo={skript.TEMPO}" if skript.TEMPO != 1 else "")
    for i, src in found.items():
        dst = OUT / f"{i}.wav"
        if not dst.exists() or dst.stat().st_mtime < src.stat().st_mtime or "--neu" in sys.argv:
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-af", af, "-ac", "1", "-ar", str(SR), str(dst)], check=True)
    from faster_whisper import WhisperModel
    model = WhisperModel(MODEL, device="cpu", compute_type="int8")
    out = {}
    for i in found:
        f = OUT / f"{i}.wav"
        # no initial_prompt with the page text: it can make the recogniser "hear" words that were not spoken
        segs, _ = model.transcribe(str(f), language=skript.SPRACHE, beam_size=5, word_timestamps=True)
        ws = [[round(w.start, 3), round(w.end, 3), w.word.strip()] for s in segs for w in s.words if w.word.strip()]
        out[i] = {"audio": round(dauer(f), 3), "words": ws}
        print(f"{i}: {out[i]['audio']:.1f} s, {len(ws)} words: {' '.join(w[2] for w in ws[:12])}{' ...' if len(ws) > 12 else ''}")
    (M / "words.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"words.json: {len(out)} of {len(skript.PAGES)} pages have a voice")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    main()
