"""Style from a YouTube link, within YouTube's Terms of Service.

Nothing is downloaded from YouTube: no video, no audio, no captions file, no frames. What is used:
- the public oEmbed endpoint (title, channel, thumbnail URL for display),
- the YouTube Data API v3 when YOUTUBE_API_KEY is set (duration, tags, category, description),
- what the person does while watching it in YouTube's own embedded player inside the app: tapping at
  each cut (gives the real cut rhythm) and answering a few questions about the look.
These are turned into the closest style: a built-in one, adjusted by the measured rhythm and answers.
"""
from __future__ import annotations

import json
import os
import re
import urllib.parse
import urllib.request

import numpy as np

from . import styles

ID_RE = re.compile(r"(?:v=|/shorts/|youtu\.be/|/embed/|/live/)([A-Za-z0-9_-]{11})")


def video_id(url: str):
    m = ID_RE.search(url or "")
    if m:
        return m.group(1)
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", (url or "").strip()):
        return url.strip()
    return None


def _get(url, timeout=8):
    req = urllib.request.Request(url, headers={"User-Agent": "ai-video-editor/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def _iso_dur(s):
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", s or "")
    if not m:
        return None
    d, h, mi, se = (int(x or 0) for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + se


def metadata(url: str) -> dict:
    vid = video_id(url)
    if not vid:
        raise ValueError("That does not look like a YouTube link.")
    meta = {"id": vid, "is_short": "/shorts/" in url, "embed": f"https://www.youtube-nocookie.com/embed/{vid}",
            "title": None, "channel": None, "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "duration": None, "tags": [], "description": "", "source": []}
    try:
        o = _get("https://www.youtube.com/oembed?format=json&url=" +
                 urllib.parse.quote(f"https://www.youtube.com/watch?v={vid}"))
        meta.update(title=o.get("title"), channel=o.get("author_name"))
        if o.get("height") and o.get("width") and o["height"] > o["width"]:
            meta["is_short"] = True
        meta["source"].append("oembed")
    except Exception as e:
        meta["oembed_error"] = str(e)[:120]
    key = os.environ.get("YOUTUBE_API_KEY")
    if key:
        try:
            j = _get("https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id="
                     f"{vid}&key={urllib.parse.quote(key)}")
            if j.get("items"):
                it = j["items"][0]
                sn = it["snippet"]
                meta.update(title=sn.get("title") or meta["title"], channel=sn.get("channelTitle") or meta["channel"],
                            tags=sn.get("tags", [])[:30], description=(sn.get("description") or "")[:1500],
                            duration=_iso_dur(it["contentDetails"].get("duration")),
                            category=sn.get("categoryId"), language=sn.get("defaultAudioLanguage"))
                if meta["duration"] and meta["duration"] <= 180 and not meta["is_short"]:
                    meta["maybe_short"] = True
                meta["source"].append("data_api")
        except Exception as e:
            meta["api_error"] = str(e)[:120]
    return meta


KEYS = [
    ("podcast-clip", r"podcast|interview|episode|ep\.|conversation|talk show|panel"),
    ("hype-montage", r"montage|hype|edit|highlights|phonk|sigma|transformation|gym|workout|sports|trailer"),
    ("documentary-mono", r"documentary|history|story of|investigat|true crime|explained|essay"),
    ("one-word-cinematic", r"cinematic|story|aesthetic|journey|why i|how i|lessons|mistakes|things i"),
    ("warm-vlog", r"vlog|day in|travel|routine|diml|morning|trip|food|cook|recipe"),
    ("bold-pop", r"tips|hacks|how to|business|money|marketing|side hustle|sell|growth|secrets|\d+ ways"),
    ("bangla-reels", r"[\u0980-\u09FF]|bangla|bengali|bangladesh|বাংলা"),
    ("clean-talking-head", r"tutorial|review|guide|unboxing|update|q&a|course|lesson"),
]


def closest_style(meta: dict) -> tuple[str, list[str]]:
    text = " ".join([meta.get("title") or "", " ".join(meta.get("tags") or []), meta.get("description") or ""]).lower()
    why = []
    scores = {}
    for sid, pat in KEYS:
        n = len(re.findall(pat, text))
        if n:
            scores[sid] = scores.get(sid, 0) + n
    if meta.get("is_short") or meta.get("maybe_short"):
        for sid in ("bold-pop", "one-word-cinematic", "hype-montage", "bangla-reels"):
            scores[sid] = scores.get(sid, 0) + 0.5
        why.append("It is a Short, so a vertical short-form style.")
    elif meta.get("duration") and meta["duration"] > 900:
        scores["podcast-clip"] = scores.get("podcast-clip", 0) + 1
        scores["documentary-mono"] = scores.get("documentary-mono", 0) + 0.6
        why.append(f"It is long ({meta['duration']//60} min), so a calmer long-form style.")
    if not scores:
        return "clean-talking-head", why + ["Nothing in the title or tags points to a style; starting from Clean Talking Head."]
    best = max(scores, key=scores.get)
    why.append(f"Its title and tags read like “{styles.get_style(best)['name']}”.")
    return best, why


def style_from_link(url: str, taps=None, answers=None, name=None) -> dict:
    """taps: seconds (player time) at each cut the person tapped while watching in the embedded player.
    answers: {"captions": "one|few|sentence|none", "case": "upper|normal", "position": "top|middle|bottom",
              "look": "bw|muted|natural|vivid|warm|cool", "zoom": "none|some|lots", "music": "none|calm|upbeat|hype",
              "transitions": "cuts|flash|whip|fade"}"""
    meta = metadata(url)
    base_id, why = closest_style(meta)
    st = styles.complete(styles.get_style(base_id))
    st = {k: v for k, v in st.items() if k not in ("id", "builtin")}
    st["source"] = "youtube"
    st["name"] = name or f"Like “{(meta.get('title') or meta['id'])[:40]}”"
    measured = {}
    taps = sorted(t for t in (taps or []) if isinstance(t, (int, float)) and t >= 0)
    if len(taps) >= 4:
        gaps = np.diff(taps)
        gaps = gaps[(gaps > 0.15) & (gaps < 20)]
        if len(gaps) >= 3:
            med = float(np.median(gaps))
            # people tap a little late and miss some cuts; the median is robust to both
            st["pacing"]["target_shot_sec"] = med
            st["pacing"]["max_pause"] = float(np.clip(0.1 + 0.07 * med, 0.1, 0.6))
            rate = 60 / med
            st["energy"] = float(np.clip(rate / 50, 0.1, 1))
            measured["cuts_per_minute"] = round(rate, 1)
            measured["tapped_cuts"] = len(taps)
            why.append(f"You tapped {len(taps)} cuts: about one every {med:.1f} s ({rate:.0f} a minute).")
            # tempo guess: the beat is usually an even split of the cut rhythm
            bpm = 60 / med
            while bpm < 75:
                bpm *= 2
            while bpm > 160:
                bpm /= 2
            st["music"]["bpm"] = round(bpm)
    a = answers or {}
    cap = st["captions"]
    if a.get("captions") == "none":
        cap["enabled"] = False
    elif a.get("captions") in ("one", "few", "sentence"):
        cap["enabled"] = True
        cap["words_per_caption"] = {"one": 1, "few": 3, "sentence": 6}[a["captions"]]
        if a["captions"] == "one":
            cap["size"] = min(cap["size"], 0.04)
    if a.get("case") in ("upper", "normal"):
        cap["uppercase"] = a["case"] == "upper"
    if a.get("position") in ("top", "middle", "bottom"):
        cap["position_y"] = {"top": 0.22, "middle": 0.52, "bottom": 0.76}[a["position"]]
    col = st["color"]
    look = a.get("look")
    if look == "bw":
        col["bw"] = True
    elif look == "muted":
        col.update(saturation=0.75, contrast=1.05, fade=0.04)
    elif look == "vivid":
        col.update(saturation=1.3, contrast=1.12)
    elif look == "warm":
        col.update(warmth=0.4, saturation=1.08)
    elif look == "cool":
        col.update(warmth=-0.35)
    elif look == "natural":
        col.update(saturation=1.0, contrast=1.02, bw=False)
    z = a.get("zoom")
    if z == "none":
        st["zoom"].update(punch_in=False, slow_zoom=0)
    elif z == "some":
        st["zoom"].update(punch_in=True, scale=1.12, every=3)
    elif z == "lots":
        st["zoom"].update(punch_in=True, scale=1.25, every=2, emphasis_zoom=True)
    mu = a.get("music")
    if mu == "none":
        st["music"]["enabled"] = False
    elif mu in ("calm", "upbeat", "hype"):
        st["music"].update(enabled=True, genre={"calm": "lofi", "upbeat": "pulse", "hype": "hype"}[mu],
                           energy={"calm": 0.3, "upbeat": 0.6, "hype": 0.95}[mu])
    tr = a.get("transitions")
    if tr == "cuts":
        st["transitions"].update(kind="cut", frequency=0)
    elif tr in ("flash", "whip", "fade"):
        st["transitions"].update(kind=tr, frequency=0.15)
    if a:
        why.append("Your answers about captions, look, zoom and music were applied.")
    st["description"] = " ".join(why)
    st["analysis"] = {"report": why, "measured": measured, "youtube": {
        k: meta.get(k) for k in ("id", "title", "channel", "duration", "is_short", "source")}}
    st = styles.clamp_style(styles.complete(st))
    st.pop("id", None)
    st["builtin"] = False
    return st, meta
