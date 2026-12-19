"""Speech to words with timings, offline, for English and Bangla.

English: NVIDIA Parakeet TDT 0.6B (sherpa-onnx, int8) gives word timings straight from the model.
Bangla (and English when Parakeet is missing): Whisper turbo (large-v3-turbo; medium also works) (sherpa-onnx) with token timestamps,
run on short voice segments found by Silero VAD, so timings stay tight.
"""
from __future__ import annotations

import os
import re
import subprocess
import unicodedata
from functools import lru_cache

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS = os.environ.get("VE_MODELS", os.path.join(ROOT, "models"))
SR = 16000


def _read(path):
    try:
        with open(path) as f:
            return f.read().split()
    except Exception:
        return None


def cpus() -> int:
    """CPUs this process may really use: VE_CPUS if set, else the container's quota (cgroup v2 or
    v1), not the host's count."""
    if os.environ.get("VE_CPUS", "").isdigit():
        return max(1, int(os.environ["VE_CPUS"]))
    n = os.cpu_count() or 2
    try:
        n = min(n, len(os.sched_getaffinity(0)))
    except Exception:
        pass
    v2 = _read("/sys/fs/cgroup/cpu.max")
    if v2 and v2[0] != "max":
        n = min(n, max(1, round(int(v2[0]) / int(v2[1]))))
    q, per = _read("/sys/fs/cgroup/cpu/cpu.cfs_quota_us"), _read("/sys/fs/cgroup/cpu/cpu.cfs_period_us")
    if q and per and int(q[0]) > 0:
        n = min(n, max(1, round(int(q[0]) / int(per[0]))))
    return max(1, n)


def memory_gb() -> float:
    """Memory this process may use, in GB (the container's limit, else the machine's)."""
    for path in ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"):
        v = _read(path)
        if v and v[0].isdigit() and int(v[0]) < 1 << 50:
            return int(v[0]) / 2**30
    try:
        with open("/proc/meminfo") as f:
            return int(f.readline().split()[1]) / 2**20
    except Exception:
        return 4.0


def render_jobs() -> int:
    """Shots rendered at the same time: one per CPU, and about one per 0.7 GB of memory (a 1080p
    shot's ffmpeg uses up to about 0.5 GB), leaving room for the app itself."""
    return max(1, min(cpus(), int((memory_gb() - 0.6) / 0.7)))


THREADS = cpus()


def load_audio(path: str) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
        check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def _m(*parts):
    return os.path.join(MODELS, *parts)


def _whisper_dir():
    for name in ("sherpa-onnx-whisper-large-v3", "sherpa-onnx-whisper-turbo", "sherpa-onnx-whisper-medium", "sherpa-onnx-whisper-small",
                 "sherpa-onnx-whisper-base", "sherpa-onnx-whisper-tiny"):
        d = _m(name)
        if os.path.isdir(d):
            return d, name.split("whisper-")[1]
    return None, None


def _pick(d, prefix, part):
    for cand in (f"{prefix}-{part}.int8.onnx", f"{prefix}-{part}.onnx"):
        if os.path.exists(os.path.join(d, cand)):
            return os.path.join(d, cand)
    raise FileNotFoundError(f"{prefix}-{part} in {d}")


@lru_cache(maxsize=4)
def _whisper(lang: str):
    import sherpa_onnx
    d, size = _whisper_dir()
    if not d:
        raise RuntimeError("No Whisper model. Run ./setup.sh")
    return sherpa_onnx.OfflineRecognizer.from_whisper(
        encoder=_pick(d, size, "encoder"), decoder=_pick(d, size, "decoder"),
        tokens=os.path.join(d, f"{size}-tokens.txt"), language=lang, task="transcribe",
        num_threads=THREADS,
    )


def _parakeet_dir():
    for name in sorted(os.listdir(MODELS)) if os.path.isdir(MODELS) else []:
        if "parakeet" in name and os.path.isdir(_m(name)):
            return _m(name)
    return None


@lru_cache(maxsize=1)
def _parakeet():
    import sherpa_onnx
    d = _parakeet_dir()
    if not d:
        return None
    return sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=_find(d, "encoder"),
        decoder=_find(d, "decoder"), joiner=_find(d, "joiner"), tokens=os.path.join(d, "tokens.txt"),
        num_threads=THREADS, model_type="nemo_transducer",
    )


def release():
    """Unload the speech models (VE_KEEP_MODELS=0, for small servers): the next project loads them
    again in a few seconds, and renders get the memory meanwhile."""
    if os.environ.get("VE_KEEP_MODELS", "1") != "0":
        return
    import ctypes
    import gc
    for f in (_whisper, _parakeet, _lid):
        f.cache_clear()
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception:
        pass


def _find(d, part):
    files = [f for f in os.listdir(d) if f.startswith(part) and f.endswith(".onnx")]
    files.sort(key=lambda f: (".int8." not in f, f))
    return os.path.join(d, files[0])


@lru_cache(maxsize=1)
def _lid():
    """Whisper's language ID. Turbo and large-v3 use 128 mel bins, which sherpa-onnx's language ID
    cannot read, so a small 80-bin Whisper (base by default) is used for it."""
    import sherpa_onnx
    for size in ("base", "small", "tiny", "medium"):
        d = _m(f"sherpa-onnx-whisper-{size}")
        if os.path.isdir(d):
            break
    else:
        raise RuntimeError("No Whisper model for language ID")
    cfg = sherpa_onnx.SpokenLanguageIdentificationConfig(
        whisper=sherpa_onnx.SpokenLanguageIdentificationWhisperConfig(
            encoder=_pick(d, size, "encoder"), decoder=_pick(d, size, "decoder")),
        num_threads=THREADS)
    return sherpa_onnx.SpokenLanguageIdentification(cfg)


def voice_segments(audio: np.ndarray, max_len: float = 12.0):
    """[(start, end)] of speech, in seconds. Long stretches are split at their quietest point."""
    import sherpa_onnx
    cfg = sherpa_onnx.VadModelConfig()
    cfg.silero_vad.model = _m("silero_vad.onnx")
    cfg.silero_vad.min_silence_duration = 0.18
    cfg.silero_vad.min_speech_duration = 0.12
    cfg.silero_vad.threshold = 0.45
    cfg.silero_vad.max_speech_duration = 20
    cfg.sample_rate = SR
    vad = sherpa_onnx.VoiceActivityDetector(cfg, buffer_size_in_seconds=600)
    win = cfg.silero_vad.window_size
    segs = []
    pad = np.zeros(SR, dtype=np.float32)
    x = np.concatenate([audio, pad])
    for i in range(0, len(x) - win + 1, win):
        vad.accept_waveform(x[i:i + win])
        while not vad.empty():
            s = vad.front.start / SR
            segs.append((s, s + len(vad.front.samples) / SR))
            vad.pop()
    vad.flush()
    while not vad.empty():
        s = vad.front.start / SR
        segs.append((s, s + len(vad.front.samples) / SR))
        vad.pop()
    out = []
    for s, e in segs:
        e = min(e, len(audio) / SR)
        out.extend(_split_long(audio, max(0.0, s - 0.05), min(len(audio) / SR, e + 0.08), max_len))
    return out


def _split_long(audio, s, e, max_len):
    if e - s <= max_len:
        return [(s, e)]
    a = audio[int(s * SR):int(e * SR)]
    hop = int(0.02 * SR)
    rms = np.sqrt(np.convolve(a ** 2, np.ones(hop) / hop, mode="same")[::hop] + 1e-12)
    lo, hi = int(len(rms) * 0.3), int(len(rms) * 0.7)
    cut = s + (lo + int(np.argmin(rms[lo:hi]))) * 0.02
    return _split_long(audio, s, cut, max_len) + _split_long(audio, cut, e, max_len)


# Whisper often mistakes Bangla for a neighbouring language; this app's two caption languages are
# English and Bangla, so speech Whisper places in South Asia is treated as Bangla.
_NEAR_BN = {"bn", "as", "gu", "hi", "mr", "pa", "or", "ne", "ur", "sa", "si", "ta", "te", "kn", "ml", "sd"}


def detect_language(audio: np.ndarray, segs) -> str:
    """'en' or 'bn' (other languages are reported as Whisper names them)."""
    chunk = np.concatenate([audio[int(s * SR):int(e * SR)] for s, e in segs])[: SR * 30] if segs else audio[: SR * 30]
    try:
        lid = _lid()
    except Exception:
        return "en"
    votes, n = [], len(chunk)
    # several short windows, so one odd window cannot decide
    for a in range(0, max(1, n - SR * 4), SR * 6):
        st = lid.create_stream()
        st.accept_waveform(SR, chunk[a:a + SR * 8])
        v = lid.compute(st)
        if v:
            votes.append("bn" if v in _NEAR_BN else v)
        if len(votes) >= 4:
            break
    if not votes:
        return "en"
    if votes.count("en") * 2 > len(votes):
        return "en"
    if "bn" in votes:
        return "bn"
    return max(set(votes), key=votes.count)


_SPACE = "▁"


def _words_from_tokens(tokens, times, seg_start, seg_end):
    """Join sub-word tokens into words; each word starts at its first token's time."""
    words = []
    for tok, t in zip(tokens, times):
        if tok.startswith("<|") or not tok.strip(" " + _SPACE):
            if tok.startswith(" ") or tok.startswith(_SPACE):
                words.append(None)
            continue
        new = tok.startswith(" ") or tok.startswith(_SPACE) or not words or words[-1] is None
        piece = tok.replace(_SPACE, " ").strip() if new else tok.replace(_SPACE, " ")
        if new or _is_punct(piece):
            if _is_punct(piece) and words and words[-1] is not None:
                words[-1]["w"] += piece
                continue
            words.append({"w": piece, "s": seg_start + float(t)})
        else:
            words[-1]["w"] += piece
    words = [w for w in words if w and w["w"].strip()]
    return _finish(words, seg_end)


def _is_punct(p):
    return bool(p) and all(unicodedata.category(c).startswith("P") or c in "।" for c in p)


def _finish(words, seg_end):
    for i, w in enumerate(words):
        nxt = words[i + 1]["s"] if i + 1 < len(words) else seg_end
        w["e"] = max(w["s"] + 0.06, min(nxt, w["s"] + 0.25 + 0.09 * len(w["w"])))
        w["s"] = round(w["s"], 3)
        w["e"] = round(w["e"], 3)
    return words


_BN_MARKS = set(chr(c) for c in range(0x09BC, 0x09D8)) | {"\u0981", "\u0982", "\u0983", "\u200c", "\u200d"}


def _syllables(word):
    """Rough spoken length of a word: Bangla counts base letters (vowel signs and the virama ride on them),
    English counts vowel groups."""
    core = [c for c in word if c.isalnum() or "\u0980" <= c <= "\u09FF"]
    if any("\u0980" <= c <= "\u09FF" for c in core):
        return max(1, sum(1 for c in core if c not in _BN_MARKS))
    return max(1, len(re.findall(r"[aeiouy]+", word.lower())) + (1 if any(c.isdigit() for c in word) else 0))


def _speech_span(a, s, e):
    """Trim the quiet edges of a voice segment so words are spread over the speech itself."""
    hop = int(0.01 * SR)
    if len(a) < hop * 10:
        return s, e
    rms = np.sqrt(np.convolve(a ** 2, np.ones(hop) / hop, mode="same")[::hop] + 1e-12)
    thr = max(rms.max() * 0.08, 1e-4)
    idx = np.where(rms > thr)[0]
    if not len(idx):
        return s, e
    return s + idx[0] * 0.01, s + (idx[-1] + 1) * 0.01


def _even_words(text, s, e):
    """Timing for Whisper text: spread words over the speech by their spoken length."""
    toks = text.split()
    if not toks:
        return []
    weights = np.array([_syllables(t) + 0.6 for t in toks], dtype=float)
    edges = s + np.concatenate([[0], np.cumsum(weights)]) / weights.sum() * (e - s)
    return [{"w": t, "s": round(float(edges[i]), 3), "e": round(float(edges[i + 1]), 3)} for i, t in enumerate(toks)]


def _sane(words, s, e):
    if not words:
        return False
    ts = [w["s"] for w in words]
    return all(b >= a - 1e-3 for a, b in zip(ts, ts[1:])) and ts[0] >= s - 0.3 and ts[-1] <= e + 0.3 \
        and (len(words) < 4 or ts[-1] - ts[0] > 0.15 * (e - s))


def _clean_whisper(text: str) -> str:
    text = re.sub(r"<\|[^|]*\|>", " ", text)
    text = re.sub(r"\[(music|music playing|applause|laughter|silence)\]|\((music|applause)\)", " ", text, flags=re.I)
    # unassigned code points (Whisper sometimes emits half a Bangla character), and runs of one
    # character repeated (a known Whisper loop)
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Cn")
    text = re.sub(r"(.)\1{5,}", r"\1", text)
    text = re.sub(r"\*?gibberish\*?", " ", text, flags=re.I)
    return re.sub(r"\s+", " ", text).strip()


def transcribe(path: str, language: str = "auto", progress=None) -> dict:
    """{"language": "en"|"bn", "words": [{w, s, e}], "duration": seconds}"""
    audio = load_audio(path)
    dur = len(audio) / SR
    segs = voice_segments(audio)
    if not _whisper_dir()[0]:
        lang = "en"   # English-only install (no Whisper): Parakeet does everything
    else:
        lang = language if language in ("en", "bn") else detect_language(audio, segs)
    if lang not in ("en", "bn"):
        lang = "en"
    words = []
    par = _parakeet() if lang == "en" else None
    rec = par or _whisper(lang)
    for i, (s, e) in enumerate(segs):
        a = audio[int(s * SR):int(e * SR)]
        if len(a) < SR * 0.15:
            continue
        st = rec.create_stream()
        if par is None:
            # Bangla script uses several tokens per syllable; the default cap (6 a second) cuts sentences short
            st.set_option("max_tokens_per_second", "40")
        st.accept_waveform(SR, a)
        rec.decode_stream(st)
        r = st.result
        if par is not None:
            ws = _words_from_tokens(list(r.tokens), list(r.timestamps), s, e)
        else:
            text = _clean_whisper(r.text)
            ws = []
            if text:
                ws = _even_words(text, *_speech_span(a, s, e))
            if _hallucination(text, e - s):
                ws = []
        words.extend(ws)
        if progress:
            progress((i + 1) / max(1, len(segs)))
    for i, w in enumerate(words):
        w["i"] = i
    return {"language": lang, "words": words, "duration": round(dur, 3), "segments": segs}


def _hallucination(text, seg_dur):
    # Whisper sometimes repeats one phrase on noise; drop text far longer than the audio can hold.
    n = len(text.split())
    return n > 8 * max(seg_dur, 0.5) + 4
