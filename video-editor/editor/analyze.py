"""Measure the editing style of a reference video and turn it into a style.

Only numbers leave this module: cut timing, zoom amounts, colour statistics, caption layout, tempo and
energy. No frame, sound or word of the reference is kept; the caller deletes the file afterwards.
"""
from __future__ import annotations

import os
import subprocess
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from . import styles, transcribe
from .render import probe

AW = 192  # analysis width
os.environ.setdefault("OMP_THREAD_LIMIT", "1")  # tesseract threads fight each other otherwise


def _frames(path, info, fps, width, gray):
    h = int(info["height"] * width / max(1, info["width"])) // 2 * 2
    pix = "gray" if gray else "rgb24"
    ch = 1 if gray else 3
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vf", f"fps={fps},scale={width}:{h}",
                          "-f", "rawvideo", "-pix_fmt", pix, "-"], capture_output=True, check=True).stdout
    n = len(raw) // (width * h * ch)
    a = np.frombuffer(raw[: n * width * h * ch], np.uint8)
    return a.reshape(n, h, width) if gray else a.reshape(n, h, width, 3)


def detect_cuts(g, fps):
    """Frame indices where a new shot starts, plus flash and dip frames."""
    f = g.astype(np.float32) / 255.0
    d = np.abs(np.diff(f, axis=0)).mean(axis=(1, 2))
    d = np.concatenate([[0], d])
    # histogram distance catches cuts between similar-brightness shots
    hists = np.stack([np.histogram(x, bins=32, range=(0, 255))[0] for x in g]).astype(np.float32)
    hists /= hists.sum(axis=1, keepdims=True) + 1e-9
    hd = np.concatenate([[0], 0.5 * np.abs(np.diff(hists, axis=0)).sum(axis=1)])
    score = d + 0.5 * hd
    cuts = []
    for i in range(1, len(score)):
        lo, hi = max(1, i - 8), min(len(score), i + 9)
        nb = np.concatenate([score[lo:i], score[i + 1:hi]])
        base = np.median(nb) if len(nb) else 0
        if score[i] > 0.075 and score[i] > 3.0 * base + 0.02 and score[i] == score[max(1, i - 2):i + 3].max():
            if not cuts or i - cuts[-1] >= int(0.2 * fps):
                cuts.append(i)
    luma = f.mean(axis=(1, 2))
    flashes = [i for i in range(1, len(luma) - 1) if luma[i] > 0.82 and luma[i] - min(luma[i - 1], luma[i + 1]) > 0.25]
    dips = [i for i in range(1, len(luma) - 1) if luma[i] < 0.04 and max(luma[i - 1], luma[i + 1]) - luma[i] > 0.08]
    return cuts, flashes, dips, score


def same_angle_scale(a, b):
    """If frame b is the same camera angle as a, return the zoom from a to b (>1 = closer), else None."""
    import cv2
    best = (0.0, 1.0)
    h, w = a.shape
    for s in np.arange(1.0, 1.62, 0.04):
        for x, y, z in ((a, b, s), (b, a, 1 / s)):
            tw, th = int(w / s), int(h / s)
            if tw < 32 or th < 32:
                continue
            tmpl = cv2.resize(y, (tw, th), interpolation=cv2.INTER_AREA)
            r = cv2.matchTemplate(x, tmpl, cv2.TM_CCOEFF_NORMED)
            m = float(r.max())
            if m > best[0]:
                best = (m, z)
            if s == 1.0:
                break
    return best[1] if best[0] > 0.72 else None


def _shot_stats(rgb):
    f = rgb.astype(np.float32) / 255.0
    mx, mn = f.max(axis=-1), f.min(axis=-1)
    sat = np.where(mx > 1e-3, (mx - mn) / (mx + 1e-6), 0)
    luma = 0.2126 * f[..., 0] + 0.7152 * f[..., 1] + 0.0722 * f[..., 2]
    h, w = luma.shape[-2:]
    cy, cx = h // 2, w // 2
    center = luma[..., cy - h // 6:cy + h // 6, cx - w // 6:cx + w // 6].mean()
    corners = np.concatenate([luma[..., :h // 8, :w // 6].ravel(), luma[..., -h // 8:, :w // 6].ravel(),
                              luma[..., :h // 8, -w // 6:].ravel(), luma[..., -h // 8:, -w // 6:].ravel()]).mean()
    import cv2
    grain = []
    for fr in (luma if luma.ndim == 3 else [luma])[:: max(1, len(luma) // 6) if luma.ndim == 3 else 1]:
        fr8 = (fr * 255).astype(np.uint8)
        hp = np.abs(fr8.astype(np.float32) - cv2.medianBlur(fr8, 3).astype(np.float32))
        edges = cv2.Canny(fr8, 60, 120) > 0
        flat = ~cv2.dilate(edges.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
        if flat.mean() > 0.2:
            grain.append(float(hp[flat].mean()))
    return {
        "sat": float(np.median(sat)), "sat_mean": float(sat.mean()),
        "contrast": float(luma.std()), "luma": float(luma.mean()),
        "warm": float((f[..., 0] - f[..., 2]).mean()), "tint": float((f[..., 1] - (f[..., 0] + f[..., 2]) / 2).mean()),
        "black": float(np.percentile(luma, 1)), "vig": float(corners / (center + 1e-6)),
        "grain": float(np.median(grain)) if grain else 0.0,
    }


def captions_ocr(path, info, fps=2.0, progress=None):
    """Caption layout from OCR boxes: position, size, case, colour, words on screen. Text is not kept."""
    try:
        import pytesseract
    except ImportError:
        return None
    W = 540
    rgb = _frames(path, info, fps, W, gray=False)
    H = rgb.shape[1]
    langs = "eng"
    try:
        if "ben" in pytesseract.get_languages(config=""):
            langs = "eng+ben"
    except Exception:
        pass

    def one(fr):
        import cv2
        gray = cv2.cvtColor(fr, cv2.COLOR_RGB2GRAY)
        out = []
        for img, inv in ((gray, False), (255 - gray, True)):
            d = pytesseract.image_to_data(img, lang=langs, config="--psm 11", output_type=pytesseract.Output.DICT)
            for k in range(len(d["text"])):
                t = d["text"][k].strip()
                conf = float(d["conf"][k])
                if conf < 60 or len(t) < 2 or not any(ch.isalpha() for ch in t):
                    continue
                x, y, w, h = d["left"][k], d["top"][k], d["width"][k], d["height"][k]
                if h < H * 0.012 or h > H * 0.2 or w > W * 0.95:
                    continue
                box = fr[y:y + h, x:x + w].reshape(-1, 3).astype(np.float32)
                lum = box @ np.array([0.2126, 0.7152, 0.0722])
                # the letters are the brightest (or, for dark text, darkest) pixels in the box
                text_col = box[lum >= np.percentile(lum, 85)] if not inv else box[lum <= np.percentile(lum, 15)]
                ring = fr[max(0, y - 3):y + h + 3, max(0, x - 3):x + w + 3].astype(np.float32)
                out.append({"y": (y + h / 2) / H, "x": (x + w / 2) / W, "h": h / H, "upper": t.isupper(),
                            "len": len(t), "color": np.median(text_col, axis=0).tolist() if len(text_col) else [255] * 3,
                            "inv": inv, "ring_std": float(ring.std()),
                            "key": (round(x / 8), round(y / 8), len(t))})
        # one entry per box (the plain and inverted passes can both read a word)
        uniq = {}
        for o in out:
            k = (round(o["x"] * 20), round(o["y"] * 40))
            if k not in uniq:
                uniq[k] = o
        return list(uniq.values())

    with ThreadPoolExecutor(max_workers=transcribe.cpus()) as ex:
        per_frame = list(ex.map(one, rgb))
    # Static text (logos, titles that stay) is not a caption: drop boxes seen at the same place for > 3 s.
    seen = {}
    for i, boxes in enumerate(per_frame):
        for b in boxes:
            seen.setdefault(b["key"], []).append(i)
    static = {k for k, v in seen.items() if len(v) > fps * 3}
    words = []
    counts = []
    for boxes in per_frame:
        bs = [b for b in boxes if b["key"] not in static]
        if bs:
            counts.append(len(bs))
            words.extend(bs)
    if len(words) < 6:
        return {"found": False, "frames_with_text": len(counts), "frames": len(per_frame)}
    # keep the main caption band (other text on screen, like a number card, is left out)
    y_med = float(np.median([w["y"] for w in words]))
    words = [w for w in words if abs(w["y"] - y_med) < 0.12]
    counts = []
    for boxes in per_frame:
        k = sum(1 for b in boxes if b["key"] not in static and abs(b["y"] - y_med) < 0.12)
        if k:
            counts.append(k)
    if len(words) < 6:
        return {"found": False, "frames_with_text": len(counts), "frames": len(per_frame)}
    hs = np.array([w["h"] for w in words])
    med_h = float(np.median(hs))
    big = hs > med_h * 1.7
    cols = np.array([w["color"] for w in words])
    main_col = np.median(cols[~big] if (~big).sum() else cols, axis=0)
    sats = (cols.max(axis=1) - cols.min(axis=1)) / (cols.max(axis=1) + 1e-6)
    hi = cols[(sats > 0.5) & (cols.max(axis=1) > 140)]
    return {
        "found": True,
        "coverage": len(counts) / max(1, len(per_frame)),
        "words_on_screen": float(np.median(counts)),
        "y": float(np.median([w["y"] for w in words])),
        "height": med_h,
        "upper": float(np.mean([w["upper"] for w in words if w["len"] > 1])),
        "color": "#%02X%02X%02X" % tuple(int(c) for c in main_col),
        "highlight": ("#%02X%02X%02X" % tuple(int(c) for c in np.median(hi, axis=0))) if len(hi) >= max(3, 0.08 * len(cols)) else None,
        "emphasis_share": float(big.mean()),
        "emphasis_ratio": float(np.median(hs[big]) / med_h) if big.sum() >= 2 else 1.0,
        "dark_text": float(np.mean([w["inv"] for w in words])),
    }


def audio_profile(path, cut_times):
    """Tempo, energy and whether music plays under the speech."""
    try:
        import librosa
    except ImportError:
        return {}
    from . import transcribe as tr
    try:
        y = tr.load_audio(path)
    except Exception:
        return {}
    if len(y) < tr.SR:
        return {}
    segs = tr.voice_segments(y)
    speech = np.zeros(len(y), bool)
    for s, e in segs:
        speech[int(s * tr.SR):int(e * tr.SR)] = True
    rms_all = float(np.sqrt(np.mean(y ** 2)) + 1e-9)
    gaps = y[~speech]
    gap_db = 20 * np.log10(np.sqrt(np.mean(gaps ** 2)) + 1e-9) if len(gaps) > tr.SR * 0.5 else -90
    speech_share = float(speech.mean())
    music = gap_db > -42 or speech_share < 0.25
    onset = librosa.onset.onset_strength(y=y, sr=tr.SR)
    tempo, beats = librosa.beat.beat_track(onset_envelope=onset, sr=tr.SR)
    tempo = float(np.atleast_1d(tempo)[0])
    while tempo < 70:
        tempo *= 2
    while tempo > 170:
        tempo /= 2
    btimes = librosa.frames_to_time(beats, sr=tr.SR)
    on_beat = 0.0
    if len(btimes) and cut_times:
        on_beat = float(np.mean([np.min(np.abs(btimes - t)) < 0.07 for t in cut_times]))
    pauses = [b[0] - a[1] for a, b in zip(segs, segs[1:])]
    return {
        "music": bool(music), "music_level_db": float(gap_db), "tempo": tempo,
        "onset_energy": float(np.mean(onset)), "cuts_on_beat": on_beat,
        "speech_share": speech_share, "loudness_db": float(20 * np.log10(rms_all)),
        "pause_p50": float(np.median(pauses)) if pauses else 0.4,
    }


def analyze(path, name="Reference style", progress=lambda p, m="": None) -> dict:
    info = probe(path)
    if not info["has_video"]:
        raise ValueError("The reference has no video track.")
    fps = min(30.0, info["fps"] or 30.0)
    progress(0.05, "Reading frames")
    g = _frames(path, info, fps, AW, gray=True)
    progress(0.2, "Finding cuts")
    cuts, flashes, dips, _ = detect_cuts(g, fps)
    n = len(g)
    dur = n / fps
    bounds = [0] + cuts + [n]
    shots = [(a, b) for a, b in zip(bounds, bounds[1:]) if b > a]
    lens = np.array([(b - a) / fps for a, b in shots])
    progress(0.3, "Measuring zooms")
    scales = []
    same = []
    for c in cuts:
        s = same_angle_scale(g[c - 1], g[c]) if c >= 1 and c < n else None
        same.append(s is not None)
        if s is not None:
            scales.append(s)
    punch = [s for s in scales if abs(s - 1) > 0.05]
    # slow push-in inside longer shots
    drifts = []
    for a, b in shots:
        if (b - a) / fps >= 1.5:
            s = same_angle_scale(g[a + 1], g[b - 2])
            if s is not None:
                drifts.append((s - 1) / ((b - a) / fps))
    # group shots into the main camera set-up and cutaways
    main_ids = set([0])
    for k, c in enumerate(cuts):
        if same[k] and k in main_ids:
            main_ids.add(k + 1)
        elif same[k]:
            pass
    talking = set()
    group = 0
    groups = [0]
    for k in range(len(cuts)):
        if not same[k]:
            group += 1
        groups.append(group)
    gl = {}
    for k, (a, b) in enumerate(shots):
        gl[groups[k]] = gl.get(groups[k], 0) + (b - a)
    progress(0.45, "Measuring colour")
    rgb = _frames(path, info, 4, 160, gray=False)
    stats = []
    for k, (a, b) in enumerate(shots):
        fa, fb = int(a / fps * 4), max(int(a / fps * 4) + 1, int(b / fps * 4))
        sub = rgb[fa:fb]
        if len(sub):
            st = _shot_stats(sub)
            st["len"] = (b - a) / fps
            stats.append(st)
        else:
            stats.append(None)
    valid = [s for s in stats if s]
    bw = [s for s in valid if s["sat_mean"] < 0.045]
    colour = [s for s in valid if s["sat_mean"] >= 0.045] or valid
    wsum = sum(s["len"] for s in colour) or 1

    def wavg(key, pool):
        tot = sum(s["len"] for s in pool) or 1
        return sum(s[key] * s["len"] for s in pool) / tot

    bw_time = sum(s["len"] for s in bw) / max(1e-6, sum(s["len"] for s in valid))
    progress(0.55, "Reading the captions' layout")
    cap = captions_ocr(path, info, progress=progress)
    progress(0.85, "Listening to tempo and energy")
    aud = audio_profile(path, [c / fps for c in cuts])
    progress(0.95, "Writing the style")

    # ---- turn the measurements into a style ----
    med = float(np.median(lens)) if len(lens) else 3.0
    mean = float(np.mean(lens)) if len(lens) else 3.0
    target = max(0.6, min(8.0, 0.6 * med + 0.4 * mean))
    cut_rate = len(cuts) / max(1, dur) * 60
    cutaway_share = 1 - (sum(1 for s in same if s) / max(1, len(same)))
    sat = wavg("sat_mean", colour)
    con = wavg("contrast", colour)
    warm = wavg("warm", colour)
    tint = wavg("tint", colour)
    vig = wavg("vig", valid) if valid else 1
    grain = wavg("grain", valid) if valid else 0
    black = wavg("black", valid) if valid else 0
    energy_parts = [min(1, cut_rate / 50), min(1, max(0, (aud.get("tempo", 100) - 70) / 80)) if aud.get("music") else 0.3,
                    min(1, max(0, (sat - 0.15) / 0.35))]
    energy = float(np.clip(np.mean(energy_parts), 0, 1))
    st = {
        "name": name, "description": "", "source": "reference",
        "pacing": {
            "target_shot_sec": round(target, 2),
            "max_pause": round(float(np.clip(aud.get("pause_p50", 0.35) * 0.6, 0.12, 0.6)), 2) if aud else
            round(float(np.clip(0.1 + 0.06 * med, 0.12, 0.6)), 2),
            "remove_fillers": True,
        },
        "zoom": {
            "punch_in": len(punch) >= max(2, 0.1 * len(cuts)),
            "scale": round(float(np.clip(np.median([max(s, 1 / s) for s in punch]) if punch else 1.12, 1.05, 1.5)), 3),
            "every": int(np.clip(round(len(cuts) / max(1, len(punch))), 1, 4)) if punch else 2,
            "slow_zoom": round(float(np.clip(np.median(drifts), 0, 0.04)), 4) if len(drifts) >= 2 and np.median(drifts) > 0.004 else 0.0,
            "emphasis_zoom": cut_rate > 30,
        },
        "transitions": _transitions(cuts, flashes, dips, fps),
        "color": {
            "saturation": round(float(np.clip(1 + (sat / 0.30 - 1) * 0.6, 0.5, 1.4)), 3),
            "contrast": round(float(np.clip(con / 0.21, 0.7, 1.5)), 3),
            "warmth": round(float(np.clip(warm / 0.12, -1, 1)) * 0.6, 3),
            "tint": round(float(np.clip(tint / 0.05, -1, 1)) * 0.3, 3),
            "bw": bw_time > 0.85,
            "bw_shots": round(float(np.clip(len(bw) / max(1, len(valid)) / max(0.15, cutaway_share), 0, 1)), 2) if bw_time <= 0.85 else 0.0,
            "vignette": round(float(np.clip((0.85 - vig) / 0.45, 0, 0.5)), 2),
            "grain": round(float(np.clip((grain - 1.6) / 3.5, 0, 1)), 2),
            "fade": round(float(np.clip(black - 0.03, 0, 0.12)), 3),
        },
        "music": {
            "enabled": bool(aud.get("music", True)),
            "bpm": int(round(aud.get("tempo", 100))),
            "energy": round(energy, 2),
            "snap_cuts": aud.get("cuts_on_beat", 0) > 0.35,
            "genre": "lofi",
        },
        "energy": round(energy, 2),
    }
    m = st["music"]
    if st["color"]["bw"] or st["color"]["vignette"] > 0.3 or (st["color"]["bw_shots"] > 0.3 and m["bpm"] < 100):
        m["genre"] = "cinematic"
    elif m["bpm"] >= 122 and energy > 0.55:
        m["genre"] = "hype"
    elif m["bpm"] < 80 and energy < 0.4:
        m["genre"] = "ambient"
    elif m["bpm"] >= 100:
        m["genre"] = "pulse"
    m["volume_db"] = int(np.clip(round(-24 + 6 * energy), -26, -17))
    if cap and cap.get("found"):
        wos = cap["words_on_screen"]
        upper = cap["upper"] > 0.6
        emph = cap["emphasis_share"] > 0.03 and cap["emphasis_ratio"] > 1.6
        st["captions"] = {
            "enabled": cap["coverage"] > 0.2,
            "words_per_caption": int(np.clip(round(wos), 1, 8)),
            "position_y": round(float(np.clip(cap["y"], 0.1, 0.9)), 3),
            "size": round(float(np.clip(cap["height"] * 1.35, 0.022, 0.12)), 4),
            "uppercase": upper,
            "color": cap["color"] if not cap["dark_text"] > 0.6 else cap["color"],
            "highlight": cap["highlight"] or "#FFD400",
            "highlight_mode": "word" if cap["highlight"] else "none",
            "outline": 0.004 if (cap["height"] > 0.04 and cap["dark_text"] < 0.5) else 0.0,
            "shadow": 0.002 if cap["height"] <= 0.04 else 0.002,
            "animation": "pop" if energy > 0.55 else "fade",
            "font": "Montserrat ExtraBold" if (upper or cap["height"] > 0.045) else "Inter",
            "emphasis_font": "Playfair Display" if emph else "",
            "emphasis_scale": round(float(np.clip(cap["emphasis_ratio"], 1, 3)), 2) if emph else 1.0,
        }
    else:
        st["captions"] = {"enabled": True}
    st = styles.clamp_style(styles.complete(st))
    report = _report(st, dict(duration=dur, cuts=len(cuts), cut_rate=cut_rate, median=med, punch=len(punch),
                              same=sum(same), drifts=drifts, bw_time=bw_time, cutaways=cutaway_share,
                              sat=sat, con=con, warm=warm, vig=vig, grain=grain, cap=cap, aud=aud,
                              flashes=len(flashes), dips=len(dips)))
    st["description"] = report[0]
    st["analysis"] = {"report": report, "measured": {
        "duration": round(dur, 2), "cuts": len(cuts), "cuts_per_minute": round(cut_rate, 1),
        "median_shot_sec": round(med, 2), "punch_in_cuts": len(punch), "bw_share": round(bw_time, 2),
        "cutaway_share": round(cutaway_share, 2), "tempo_bpm": round(aud.get("tempo", 0), 1) if aud else None,
        "music_detected": aud.get("music") if aud else None,
        "caption_words_on_screen": cap.get("words_on_screen") if cap and cap.get("found") else None}}
    progress(1.0, "Done")
    return st


def _transitions(cuts, flashes, dips, fps):
    n = max(1, len(cuts))
    if len(flashes) >= 2 and len(flashes) / n > 0.05:
        return {"kind": "flash", "frequency": round(min(0.6, len(flashes) / n), 2), "duration": 0.12}
    if len(dips) >= 2 and len(dips) / n > 0.05:
        return {"kind": "dip", "frequency": round(min(0.5, len(dips) / n), 2), "duration": 0.2}
    return {"kind": "cut", "frequency": 0.0, "duration": 0.15}


def _report(st, m):
    p, z, c, cap, mu = st["pacing"], st["zoom"], st["color"], st["captions"], st["music"]
    lines = []
    pace = "very fast" if m["cut_rate"] > 45 else "fast" if m["cut_rate"] > 25 else "steady" if m["cut_rate"] > 12 else "slow"
    lines.append(f"A {pace} edit: {m['cuts']} cuts in {m['duration']:.0f} s ({m['cut_rate']:.0f} a minute), "
                 f"a typical shot {m['median']:.1f} s.")
    if z["punch_in"]:
        lines.append(f"{m['punch']} punch-in cuts on the same shot, zooming about {round((z['scale']-1)*100)}%.")
    if z["slow_zoom"] > 0:
        lines.append(f"Slow push-ins of about {z['slow_zoom']*100:.1f}% a second inside shots.")
    if m["cutaways"] > 0.2:
        lines.append(f"About {round(m['cutaways']*100)}% of cuts go to a different shot (b-roll).")
    if c["bw"]:
        lines.append("Black and white throughout.")
    elif m["bw_time"] > 0.03:
        lines.append(f"Black-and-white shots for {round(m['bw_time']*100)}% of the time.")
    look = []
    look.append("muted colour" if c["saturation"] < 0.85 else "strong colour" if c["saturation"] > 1.15 else "natural colour")
    look.append("high contrast" if c["contrast"] > 1.12 else "soft contrast" if c["contrast"] < 0.9 else "normal contrast")
    if c["warmth"] > 0.15:
        look.append("warm")
    elif c["warmth"] < -0.15:
        look.append("cool")
    if c["vignette"] > 0.2:
        look.append("vignette")
    if c["grain"] > 0.2:
        look.append("film grain")
    lines.append("Look: " + ", ".join(look) + ".")
    capm = m["cap"]
    if capm and capm.get("found"):
        lines.append(f"Captions: about {round(capm['words_on_screen'])} word(s) at a time, "
                     f"{'upper case' if cap['uppercase'] else 'normal case'}, "
                     f"{round(cap['position_y']*100)}% down the frame"
                     + (", with much larger emphasis words" if cap["emphasis_font"] else "")
                     + (f", active word in {cap['highlight']}" if cap["highlight_mode"] == "word" else "") + ".")
    else:
        lines.append("No burned-in captions were found; captions use the default look.")
    a = m["aud"]
    if a:
        if a.get("music"):
            lines.append(f"Music under the voice at about {round(a['tempo'])} BPM"
                         + (f"; {round(a['cuts_on_beat']*100)}% of cuts land on the beat." if a.get("cuts_on_beat") else "."))
        else:
            lines.append("No music under the voice.")
    if m["flashes"]:
        lines.append(f"{m['flashes']} flash transitions.")
    if m["dips"]:
        lines.append(f"{m['dips']} dips to black.")
    lines.append(f"Overall energy {round(st['energy']*100)} of 100.")
    return lines
