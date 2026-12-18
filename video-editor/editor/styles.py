"""Editing styles: the built-in library, user styles saved on disk, and how a style is shaped.

A style holds numbers and choices only (pacing, captions, zooms, transitions, colour, music), never any
footage, audio or words from a reference.
"""
from __future__ import annotations

import copy
import json
import os
import re
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.environ.get("VE_DATA", os.path.join(ROOT, "data"))
USER_STYLES = os.path.join(DATA, "styles")

DEFAULT = {
    "id": "default",
    "name": "Default",
    "description": "",
    "builtin": True,
    "source": "builtin",
    "pacing": {
        "target_shot_sec": 3.0,     # average time between cuts in the finished video
        "max_pause": 0.35,          # silences longer than this are cut down to it
        "remove_fillers": True,     # um, uh, er, আ, উম
        "speed": 1.0,               # playback speed of the footage
        "lead_in": 0.06,            # kept before the first word of a part
    },
    "zoom": {
        "punch_in": True,           # jump cuts alternate between wide and a closer crop
        "scale": 1.15,              # how close the punch-in is
        "every": 2,                 # every n-th shot is punched in
        "slow_zoom": 0.0,           # slow push-in per second during a shot (0.01 = 1% a second)
        "emphasis_zoom": True,      # a quick punch-in on emphasised words
    },
    "transitions": {
        "kind": "cut",              # cut | flash | fade | whip | dip
        "duration": 0.18,
        "frequency": 0.0,           # share of cuts that get the transition
    },
    "captions": {
        "enabled": True,
        "words_per_caption": 3,
        "position_y": 0.72,         # 0 top, 1 bottom (centre of the caption)
        "font": "Montserrat ExtraBold",
        "font_bn": "Hind Siliguri",
        "size": 0.055,              # caption height as a share of the frame height
        "uppercase": False,
        "color": "#FFFFFF",
        "highlight": "#FFD400",     # the word being spoken
        "highlight_mode": "word",   # word | none
        "outline": 0.0045,          # outline thickness, share of frame height
        "shadow": 0.002,
        "box": False,               # a solid box behind the words
        "box_color": "#000000",
        "animation": "pop",         # pop | fade | none
        "emphasis_font": "",        # e.g. a serif italic for emphasised words ("" = same font)
        "emphasis_scale": 1.0,
    },
    "color": {
        "saturation": 1.0,
        "contrast": 1.0,
        "brightness": 0.0,
        "gamma": 1.0,
        "warmth": 0.0,              # -1 cool … +1 warm
        "tint": 0.0,                # -1 green … +1 magenta
        "bw": False,                # whole video black and white
        "bw_shots": 0.0,            # share of cutaway shots in black and white
        "vignette": 0.0,
        "grain": 0.0,
        "fade": 0.0,                # lifted blacks
    },
    "music": {
        "enabled": True,
        "bpm": 100,
        "genre": "lofi",            # lofi | hype | ambient | cinematic | pulse
        "energy": 0.5,
        "volume_db": -21,
        "duck": True,
        "snap_cuts": True,          # move cuts onto the beat when close
        "drop_at_start": False,
    },
    "energy": 0.5,
    "audio": {"normalize": True, "voice_eq": True},
}

BUILTINS = [
    {
        "id": "clean-talking-head", "name": "Clean Talking Head",
        "description": "Calm and clear. Pauses trimmed, gentle punch-ins, three-word captions low on screen, soft lo-fi bed.",
        "pacing": {"target_shot_sec": 3.5, "max_pause": 0.4},
        "zoom": {"scale": 1.12, "every": 2, "emphasis_zoom": False},
        "captions": {"words_per_caption": 3, "position_y": 0.74, "size": 0.048, "highlight": "#7CC4FF"},
        "color": {"contrast": 1.04, "saturation": 1.05, "warmth": 0.1},
        "music": {"bpm": 88, "genre": "lofi", "energy": 0.35, "volume_db": -24},
        "energy": 0.35,
    },
    {
        "id": "bold-pop", "name": "Bold Pop",
        "description": "Fast short-form. Tight cuts every 1.5 s, big upper-case captions with a yellow active word, pop animation, punchy beat.",
        "pacing": {"target_shot_sec": 1.5, "max_pause": 0.15},
        "zoom": {"scale": 1.22, "every": 2, "emphasis_zoom": True},
        "transitions": {"kind": "whip", "frequency": 0.12, "duration": 0.16},
        "captions": {"words_per_caption": 2, "position_y": 0.66, "size": 0.075, "uppercase": True,
                     "font": "Montserrat Black", "highlight": "#FFE11A", "outline": 0.006},
        "color": {"contrast": 1.12, "saturation": 1.22},
        "music": {"bpm": 124, "genre": "hype", "energy": 0.85, "volume_db": -19},
        "energy": 0.85,
    },
    {
        "id": "one-word-cinematic", "name": "One-Word Cinematic",
        "description": "Moody story edit. One small word at a time near the centre, serif italic on key words, black-and-white cutaways, soft vignette and grain.",
        "pacing": {"target_shot_sec": 2.2, "max_pause": 0.22},
        "zoom": {"scale": 1.14, "every": 3, "slow_zoom": 0.008, "emphasis_zoom": False},
        "transitions": {"kind": "dip", "frequency": 0.06, "duration": 0.2},
        "captions": {"words_per_caption": 1, "position_y": 0.56, "size": 0.032, "font": "Inter",
                     "highlight_mode": "none", "outline": 0.0, "shadow": 0.003, "animation": "fade",
                     "emphasis_font": "Playfair Display", "emphasis_scale": 2.4},
        "color": {"contrast": 1.08, "saturation": 0.82, "warmth": -0.05, "bw_shots": 0.5,
                  "vignette": 0.35, "grain": 0.25, "fade": 0.04},
        "music": {"bpm": 76, "genre": "cinematic", "energy": 0.35, "volume_db": -23},
        "energy": 0.35,
    },
    {
        "id": "hype-montage", "name": "Hype Montage",
        "description": "High energy. Cuts under a second, flashes on the beat, strong colour, big two-word captions.",
        "pacing": {"target_shot_sec": 0.9, "max_pause": 0.1},
        "zoom": {"scale": 1.28, "every": 2, "slow_zoom": 0.02, "emphasis_zoom": True},
        "transitions": {"kind": "flash", "frequency": 0.25, "duration": 0.12},
        "captions": {"words_per_caption": 2, "position_y": 0.5, "size": 0.085, "uppercase": True,
                     "font": "Anton", "highlight": "#FF3B5C", "outline": 0.007},
        "color": {"contrast": 1.2, "saturation": 1.35, "vignette": 0.2},
        "music": {"bpm": 140, "genre": "hype", "energy": 1.0, "volume_db": -17, "drop_at_start": True},
        "energy": 1.0,
    },
    {
        "id": "podcast-clip", "name": "Podcast Clip",
        "description": "For interviews and podcasts. Slower cuts, full sentences in a box at the bottom, no music.",
        "pacing": {"target_shot_sec": 5.0, "max_pause": 0.5, "remove_fillers": True},
        "zoom": {"scale": 1.1, "every": 2, "emphasis_zoom": False},
        "captions": {"words_per_caption": 6, "position_y": 0.8, "size": 0.042, "box": True, "box_color": "#111111",
                     "highlight": "#9BE15D", "outline": 0.0, "animation": "none", "font": "Montserrat SemiBold"},
        "color": {"contrast": 1.03},
        "music": {"enabled": False},
        "energy": 0.25,
    },
    {
        "id": "warm-vlog", "name": "Warm Vlog",
        "description": "Friendly and sunny. Warm colour, slow push-ins, soft fades, rounded captions, upbeat acoustic-style beat.",
        "pacing": {"target_shot_sec": 2.8, "max_pause": 0.3},
        "zoom": {"scale": 1.1, "every": 3, "slow_zoom": 0.012, "emphasis_zoom": False},
        "transitions": {"kind": "fade", "frequency": 0.1, "duration": 0.25},
        "captions": {"words_per_caption": 3, "position_y": 0.7, "size": 0.05, "highlight": "#FFB86B",
                     "font": "Montserrat ExtraBold"},
        "color": {"warmth": 0.45, "saturation": 1.1, "contrast": 1.02, "fade": 0.05},
        "music": {"bpm": 98, "genre": "pulse", "energy": 0.55, "volume_db": -22},
        "energy": 0.55,
    },
    {
        "id": "documentary-mono", "name": "Documentary Mono",
        "description": "Serious and slow. Black and white, high contrast, sentence captions centred low, ambient pad, dips to black.",
        "pacing": {"target_shot_sec": 4.5, "max_pause": 0.6},
        "zoom": {"punch_in": True, "scale": 1.08, "every": 3, "slow_zoom": 0.006, "emphasis_zoom": False},
        "transitions": {"kind": "dip", "frequency": 0.2, "duration": 0.3},
        "captions": {"words_per_caption": 5, "position_y": 0.82, "size": 0.04, "highlight_mode": "none",
                     "font": "Inter", "outline": 0.002, "animation": "fade"},
        "color": {"bw": True, "contrast": 1.25, "grain": 0.3, "vignette": 0.3},
        "music": {"bpm": 70, "genre": "ambient", "energy": 0.2, "volume_db": -25},
        "energy": 0.2,
    },
    {
        "id": "bangla-reels", "name": "Bangla Reels",
        "description": "Made for Bangla speech. Large Hind Siliguri captions two words at a time, bright colour, quick cuts.",
        "pacing": {"target_shot_sec": 1.8, "max_pause": 0.18},
        "zoom": {"scale": 1.18, "every": 2, "emphasis_zoom": True},
        "transitions": {"kind": "whip", "frequency": 0.08},
        "captions": {"words_per_caption": 2, "position_y": 0.68, "size": 0.068, "font_bn": "Hind Siliguri",
                     "highlight": "#FFD400", "outline": 0.006},
        "color": {"contrast": 1.1, "saturation": 1.2, "warmth": 0.1},
        "music": {"bpm": 110, "genre": "pulse", "energy": 0.7, "volume_db": -21},
        "energy": 0.7,
    },
]


def deep_merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def complete(style: dict) -> dict:
    """Fill every missing setting from the default (but not the default's identity)."""
    out = deep_merge(DEFAULT, style)
    for k in ("id", "builtin", "source"):
        if k not in style:
            out.pop(k, None)
    out.setdefault("builtin", False)
    return out


def list_styles() -> list[dict]:
    out = [dict(complete(s), builtin=True, source="builtin") for s in BUILTINS]
    if os.path.isdir(USER_STYLES):
        for f in sorted(os.listdir(USER_STYLES)):
            if f.endswith(".json"):
                with open(os.path.join(USER_STYLES, f)) as fh:
                    out.append(complete(json.load(fh)))
    return out


def get_style(style_id: str) -> dict:
    for s in list_styles():
        if s["id"] == style_id:
            return s
    raise KeyError(style_id)


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "style"


def save_style(style: dict, name: str | None = None) -> dict:
    os.makedirs(USER_STYLES, exist_ok=True)
    s = complete(style)
    s["name"] = (name or s.get("name") or "My style").strip()[:60]
    s["builtin"] = False
    if s.get("source") == "builtin":
        s["source"] = "saved"
    sl = slug(s["name"])
    base = sl if sl.startswith("my-") else "my-" + sl
    sid, n = base, 2
    existing = {x["id"] for x in list_styles()}
    while sid in existing and not os.path.exists(os.path.join(USER_STYLES, sid + ".json")):
        sid, n = f"{base}-{n}", n + 1
    s["id"] = sid
    s["saved_at"] = int(time.time())
    with open(os.path.join(USER_STYLES, sid + ".json"), "w") as fh:
        json.dump(s, fh, indent=2, ensure_ascii=False)
    return s


def delete_style(style_id: str) -> bool:
    p = os.path.join(USER_STYLES, style_id + ".json")
    if os.path.exists(p):
        os.remove(p)
        return True
    return False


def clamp_style(s: dict) -> dict:
    """Keep every number inside a range that renders well."""
    def c(sec, key, lo, hi):
        s[sec][key] = max(lo, min(hi, float(s[sec][key])))
    c("pacing", "target_shot_sec", 0.5, 12)
    c("pacing", "max_pause", 0.05, 2)
    c("pacing", "speed", 0.5, 2)
    c("zoom", "scale", 1.0, 1.6)
    c("zoom", "slow_zoom", 0, 0.05)
    s["zoom"]["every"] = int(max(1, min(6, s["zoom"]["every"])))
    c("transitions", "frequency", 0, 1)
    c("transitions", "duration", 0.05, 0.8)
    s["captions"]["words_per_caption"] = int(max(1, min(10, s["captions"]["words_per_caption"])))
    c("captions", "position_y", 0.08, 0.92)
    c("captions", "size", 0.02, 0.14)
    c("captions", "emphasis_scale", 1, 3.5)
    for k, lo, hi in (("saturation", 0, 2), ("contrast", 0.5, 2), ("brightness", -0.3, 0.3), ("gamma", 0.5, 2),
                      ("warmth", -1, 1), ("tint", -1, 1), ("bw_shots", 0, 1), ("vignette", 0, 1),
                      ("grain", 0, 1), ("fade", 0, 0.3)):
        c("color", k, lo, hi)
    c("music", "bpm", 60, 180)
    c("music", "energy", 0, 1)
    c("music", "volume_db", -40, -8)
    s["energy"] = max(0.0, min(1.0, float(s.get("energy", 0.5))))
    return s
