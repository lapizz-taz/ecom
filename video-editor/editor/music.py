"""Original background music, made from scratch for each edit (no samples, no licensed tracks).

The track follows the style's tempo and energy; its beat times are used to put cuts on the beat.
"""
from __future__ import annotations

import numpy as np
import soundfile as sf

SR = 44100
CHORDS = {
    "lofi": [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 65]],      # Am7 Fmaj7 Cmaj7 G7
    "pulse": [[48, 52, 55], [55, 59, 62], [57, 60, 64], [53, 57, 60]],                   # C G Am F
    "hype": [[45, 48, 52], [41, 45, 48], [48, 52, 55], [43, 47, 50]],                    # Am F C G (low)
    "cinematic": [[45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59], [40, 47, 52, 55]],
    "ambient": [[50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61]],
}


def _hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def _env(n, a=0.005, r=0.2):
    t = np.arange(n) / SR
    e = np.minimum(1, t / max(a, 1e-4)) * np.exp(-t / max(r, 1e-4))
    return e


def _lp(x, cutoff):
    # one-pole low-pass
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    b = 1 - a
    for i in range(len(x)):  # small buffers only
        acc = b * x[i] + a * acc
        y[i] = acc
    return y


def _lp_fast(x, cutoff):
    # FFT low-pass for long buffers
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    X *= 1 / np.sqrt(1 + (f / cutoff) ** 4)
    return np.fft.irfft(X, len(x))


def kick(n=int(0.35 * SR), hard=False):
    t = np.arange(n) / SR
    f = 45 + (140 if hard else 90) * np.exp(-t * 35)
    ph = 2 * np.pi * np.cumsum(f) / SR
    x = np.sin(ph) * np.exp(-t * (7 if hard else 9))
    x += 0.3 * np.random.randn(n) * np.exp(-t * 300) if hard else 0
    return np.tanh(x * (1.8 if hard else 1.2))


def snare(n=int(0.22 * SR), clap=False):
    t = np.arange(n) / SR
    noise = np.random.randn(n)
    noise = noise - _lp(noise[:n], 1200) if n < 20000 else noise
    body = np.sin(2 * np.pi * 190 * t) * np.exp(-t * 30)
    x = 0.6 * noise * np.exp(-t * (22 if clap else 16)) + (0 if clap else 0.5 * body)
    return x * 0.8


def hat(n=int(0.06 * SR), open_=False):
    n = int(0.25 * SR) if open_ else n
    t = np.arange(n) / SR
    noise = np.random.randn(n)
    noise = np.diff(np.concatenate([[0], noise]))  # bright
    return 0.25 * noise * np.exp(-t * (14 if open_ else 70))


def tone(freq, n, kind="keys", bright=1.0):
    t = np.arange(n) / SR
    if kind == "keys":       # soft electric-piano-ish
        x = np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(4 * np.pi * freq * t) * np.exp(-t * 3) \
            + 0.12 * np.sin(6 * np.pi * freq * t) * np.exp(-t * 6)
        return x * _env(n, 0.006, 0.9)
    if kind == "pad":
        x = sum(np.sin(2 * np.pi * freq * d * t + p) for d, p in ((1, 0), (1.004, 1.3), (0.996, 2.1), (2.001, 0.4)))
        att = np.minimum(1, t / 0.6)
        rel = np.minimum(1, (t[-1] - t + 1e-3) / 0.5)
        return x / 3.5 * att * rel
    if kind == "pluck":
        x = np.sign(np.sin(2 * np.pi * freq * t)) * 0.5 + np.sin(2 * np.pi * freq * t)
        return _lp_fast(x * _env(n, 0.002, 0.18), 1800 * bright)
    if kind == "bass":
        x = np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(4 * np.pi * freq * t)
        return np.tanh(1.5 * x) * _env(n, 0.004, 0.5)
    if kind == "saw":
        x = 2 * ((freq * t) % 1) - 1
        return _lp_fast(x, 900 * bright) * _env(n, 0.003, 0.35)
    raise ValueError(kind)


def _add(buf, x, at):
    i = int(at * SR)
    if i >= len(buf):
        return
    j = min(len(buf), i + len(x))
    buf[i:j] += x[: j - i]


def make(duration, bpm=100, genre="lofi", energy=0.5, seed=7, drop_at_start=False):
    """Returns (stereo float array, beat times in seconds)."""
    rng = np.random.default_rng(seed)
    np.random.seed(seed)
    beat = 60.0 / bpm
    n = int((duration + 2) * SR)
    drums = np.zeros(n)
    music = np.zeros(n)
    chords = CHORDS.get(genre, CHORDS["lofi"])
    swing = 0.08 * beat if genre == "lofi" else 0.0
    beats = []
    bar = 4 * beat
    nbars = int(duration / bar) + 2
    k = kick(hard=genre == "hype")
    s = snare(clap=genre in ("hype", "pulse"))
    h = hat()
    oh = hat(open_=True)
    intro_bars = 0 if drop_at_start else (1 if energy > 0.4 else 2)
    for b in range(nbars):
        t0 = b * bar
        ch = chords[b % len(chords)]
        drums_on = b >= intro_bars and genre != "ambient"
        for q in range(4):
            beats.append(t0 + q * beat)
        # harmony
        if genre in ("lofi",):
            for m in ch:
                _add(music, 0.12 * tone(_hz(m), int(bar * SR), "keys"), t0 + rng.uniform(0, 0.02))
        elif genre in ("ambient", "cinematic"):
            for m in ch:
                _add(music, 0.11 * tone(_hz(m), int(bar * SR * 1.05), "pad"), t0)
        else:
            for m in ch:
                _add(music, 0.05 * tone(_hz(m + 12), int(bar * SR * 1.02), "pad"), t0)
            steps = 8 if energy < 0.75 else 16
            for st in range(steps):
                if rng.random() < 0.55 + 0.3 * energy:
                    m = ch[rng.integers(len(ch))] + 12 * int(rng.integers(1, 3))
                    _add(music, 0.08 * tone(_hz(m), int(0.3 * SR), "pluck", 0.6 + energy), t0 + st * bar / steps)
        # bass
        if genre != "ambient":
            root = ch[0] - 12 if ch[0] > 45 else ch[0]
            pattern = [0, 2] if energy < 0.5 else [0, 1.5, 2, 3.5]
            kind = "saw" if genre == "hype" else "bass"
            for p in pattern:
                _add(music, 0.22 * tone(_hz(root), int(beat * SR * 0.9), kind, 0.8 + energy), t0 + p * beat)
        if not drums_on:
            continue
        # drums
        if genre == "cinematic":
            for q in (0, 2.5):
                _add(drums, 0.7 * kick(), t0 + q * beat)
            if b % 2 == 1:
                _add(drums, 0.35 * snare(), t0 + 3 * beat)
            continue
        kick_steps = [0, 1, 2, 3] if genre == "hype" else ([0, 2.5] if energy < 0.6 else [0, 1.75, 2.5])
        for q in kick_steps:
            _add(drums, 0.9 * k, t0 + q * beat)
        for q in (1, 3):
            _add(drums, 0.55 * s, t0 + q * beat)
        hat_div = 4 if energy > 0.75 else 2
        for st in range(4 * hat_div):
            sw = swing if st % 2 == 1 else 0
            vel = 0.8 if st % 2 == 0 else 0.5
            _add(drums, vel * (oh if (genre == "hype" and st % hat_div == hat_div - 1 and st % 4 == 3) else h),
                 t0 + st * beat / hat_div + sw)
    mix = 0.9 * drums + music
    if genre == "lofi":
        mix = _lp_fast(mix, 5200)
        crackle = (rng.random(n) < 0.0006) * rng.normal(0, 0.25, n)
        mix += crackle + 0.004 * rng.normal(size=n)
    mix = mix[: int(duration * SR)]
    fade = int(min(1.5, duration / 4) * SR)
    mix[-fade:] *= np.linspace(1, 0, fade)
    fi = int(0.02 * SR)
    mix[:fi] *= np.linspace(0, 1, fi)
    peak = np.max(np.abs(mix)) + 1e-9
    mix = np.tanh(mix / peak * 1.2) * 0.8
    # stereo width: slight delay on one side
    d = int(0.011 * SR)
    right = np.concatenate([np.zeros(d), mix[:-d]]) * 0.35 + mix * 0.65
    left = mix * 0.65 + np.concatenate([mix[d:], np.zeros(d)]) * 0.35
    stereo = np.stack([left, right], axis=1)
    return stereo, [b for b in beats if b < duration]


def write(path, duration, style, seed=7):
    m = style["music"]
    audio, beats = make(duration, m["bpm"], m["genre"], m["energy"], seed, m.get("drop_at_start", False))
    sf.write(path, audio.astype(np.float32), SR)
    return beats


def beat_grid(duration, bpm):
    return list(np.arange(0, duration, 60.0 / bpm))
