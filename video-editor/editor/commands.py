"""Change requests in plain words ("faster", "bigger captions", "remove this part") → changes to the
style or the cut. Understands English and common Bangla phrasing. Times the person types refer to the
finished video they watched; "this part" means what was on screen at the player's position.

When an Anthropic API key is set, requests the rules do not understand go to Claude (see llm.py)."""
from __future__ import annotations

import re

from . import plan, styles

NUM = r"(\d+(?:\.\d+)?)"


def _time(s):
    """'1:05', '65s', '65', '1m5s' → seconds"""
    s = s.strip().lower()
    m = re.fullmatch(r"(\d+):(\d{1,2}(?:\.\d+)?)", s)
    if m:
        return int(m.group(1)) * 60 + float(m.group(2))
    m = re.fullmatch(r"(?:(\d+)\s*m(?:in)?)?\s*(\d+(?:\.\d+)?)\s*s?(?:ec(?:onds?)?)?", s)
    if m:
        return int(m.group(1) or 0) * 60 + float(m.group(2))
    return None


TIME = r"(\d+:\d{1,2}(?:\.\d+)?|\d+(?:\.\d+)?\s*s(?:ec(?:onds?)?)?|\d+(?:\.\d+)?)"

COLORS = {"red": "#FF3B3B", "yellow": "#FFD400", "green": "#3BE37A", "blue": "#3B8BFF", "white": "#FFFFFF",
          "black": "#000000", "pink": "#FF5FB4", "orange": "#FF8A1F", "purple": "#A86BFF", "cyan": "#2EE6E6",
          "gold": "#F5C542", "lime": "#B6F23B", "লাল": "#FF3B3B", "হলুদ": "#FFD400", "সবুজ": "#3BE37A",
          "নীল": "#3B8BFF", "সাদা": "#FFFFFF"}


def apply(text, project, style, edit, playhead=None, aspect="9:16"):
    """Returns (style, edits, aspect, notes, understood)."""
    t = " " + text.lower().strip() + " "
    s = styles.complete(style)
    edits = {k: (list(v) if isinstance(v, list) else dict(v) if isinstance(v, dict) else v)
             for k, v in project.get("edits", {}).items()}
    edits.setdefault("removed_words", [])
    edits.setdefault("removed_ranges", [])
    notes = []

    def say(n):
        notes.append(n)

    def has(*words):
        return any(w in t for w in words)

    more = has("more", "bigger", "larger", "stronger", "louder", "faster", "increase", "বেশি", "বড়", "জোরে")
    less = has("less", "smaller", "weaker", "quieter", "softer", "slower", "fewer", "reduce", "কম", "ছোট", "আস্তে")

    # ---------- removing parts ----------
    m = re.search(rf"(?:remove|cut|delete|drop|trim|বাদ|কাট)[^\d]*?(?:from|between)?\s*{TIME}\s*(?:-|–|to|and|থেকে)\s*{TIME}", t)
    if m:
        a, b = _time(m.group(1)), _time(m.group(2))
        if a is not None and b is not None and b > a:
            sa, sb = plan.out_to_src(edit, a), plan.out_to_src(edit, b)
            n = _remove_src(edits, project, sa, sb)
            say(f"Removed {a:.1f}–{b:.1f} s of the video ({n} words).")
    elif re.search(r"(?:remove|cut|delete|drop|বাদ)\s+(?:the\s+)?(?:first|প্রথম)\s+" + TIME, t):
        m = re.search(r"(?:first|প্রথম)\s+" + TIME, t)
        b = _time(m.group(1))
        n = _remove_src(edits, project, -1, plan.out_to_src(edit, b))
        say(f"Removed the first {b:.1f} s ({n} words).")
    elif re.search(r"(?:remove|cut|delete|drop|বাদ)\s+(?:the\s+)?(?:last|শেষ)\s+" + TIME, t):
        m = re.search(r"(?:last|শেষ)\s+" + TIME, t)
        b = _time(m.group(1))
        n = _remove_src(edits, project, plan.out_to_src(edit, max(0, edit["duration"] - b)), 1e9)
        say(f"Removed the last {b:.1f} s ({n} words).")
    elif re.search(r"(?:remove|cut|delete|drop|বাদ)[^\"'“”‘’]*(?:say|says|said|word|words|line|part|বলি|বলেছি)?\s*[\"'“‘](.+?)[\"'”’]", t):
        q = re.search(r"[\"'“‘](.+?)[\"'”’]", text.lower()).group(1).strip()
        ids = _find_phrase(project, q)
        if ids:
            edits["removed_words"] = sorted(set(edits["removed_words"]) | set(ids))
            say(f"Removed “{q}” ({len(ids)} words).")
        else:
            say(f"Could not find “{q}” in the speech.")
    elif has("remove this", "cut this", "delete this", "drop this", "remove that", "cut that", "এটা বাদ", "এই অংশ বাদ",
             "এটুকু বাদ", "remove the part", "remove this part", "remove this sentence", "cut this part"):
        if playhead is None:
            say("Pause the video on the part to remove, then ask again.")
        else:
            ids = _sentence_at(project, edit, playhead)
            if ids:
                edits["removed_words"] = sorted(set(edits["removed_words"]) | set(ids))
                words = [w["w"] for w in project["transcript"]["words"] if w["i"] in set(ids)]
                say(f"Removed the sentence at {playhead:.1f} s: “{' '.join(words)[:80]}”.")
            else:
                say("Nothing is spoken there to remove.")
    elif has("remove the intro", "cut the intro"):
        ids = _first_sentence(project, edits)
        edits["removed_words"] = sorted(set(edits["removed_words"]) | set(ids))
        say("Removed the first sentence.")
    elif has("remove the last sentence", "cut the last sentence", "remove the ending", "cut the ending"):
        ids = _last_sentence(project, edits)
        edits["removed_words"] = sorted(set(edits["removed_words"]) | set(ids))
        say("Removed the last sentence.")
    if has("undo all cuts", "restore everything", "put everything back", "সব ফেরত"):
        edits["removed_words"], edits["removed_ranges"] = [], []
        say("Put every removed part back.")
    if has("keep the ums", "keep fillers", "keep filler"):
        s["pacing"]["remove_fillers"] = False
        say("Filler words are kept.")
    elif has("remove ums", "remove the ums", "remove filler", "no filler", "cut the ums"):
        s["pacing"]["remove_fillers"] = True
        say("Filler words are cut.")

    # ---------- pacing ----------
    pace_more = has("faster", "quicker", "snappier", "more cuts", "tighter", "punchier", "speed it up", "দ্রুত", "তাড়াতাড়ি", "fast paced")
    pace_less = has("slower", "calmer", "fewer cuts", "less cuts", "relax", "slow it down", "ধীরে", "আস্তে")
    if pace_more and not has("music", "beat", "speed up the video", "playback"):
        f = 0.6 if has("much", "a lot", "way", "অনেক") else 0.75
        s["pacing"]["target_shot_sec"] *= f
        s["pacing"]["max_pause"] *= f
        # pauses are often already tight, so the delivery itself also gets a little quicker
        s["pacing"]["speed"] = round(min(1.25, s["pacing"].get("speed", 1.0) * 1.05), 3)
        say(f"Faster: a cut every {s['pacing']['target_shot_sec']:.1f} s, shorter pauses, "
            f"speech at {s['pacing']['speed']:.2f}×.")
    elif pace_less and not has("music", "beat"):
        f = 1.6 if has("much", "a lot", "way", "অনেক") else 1.3
        s["pacing"]["target_shot_sec"] *= f
        s["pacing"]["max_pause"] = min(0.8, s["pacing"]["max_pause"] * f)
        if s["pacing"].get("speed", 1.0) > 1.0:
            s["pacing"]["speed"] = round(max(1.0, s["pacing"]["speed"] / 1.05), 3)
        say(f"Slower: a cut every {s['pacing']['target_shot_sec']:.1f} s and more breathing room.")
    m = re.search(r"(?:speed(?: it)? up|play(?:back)? at|speed)\s*(?:to\s*)?" + NUM + r"\s*x", t) or re.search(NUM + r"\s*x\s*speed", t)
    if m:
        s["pacing"]["speed"] = float(m.group(1))
        say(f"Playback speed {s['pacing']['speed']:g}×.")
    m = re.search(r"cut every\s*" + NUM, t)
    if m:
        s["pacing"]["target_shot_sec"] = float(m.group(1))
        say(f"A cut about every {float(m.group(1)):g} s.")

    # ---------- captions ----------
    cap = s["captions"]
    capt = has("caption", "subtitle", "text", "word", "font", "ক্যাপশন", "সাবটাইটেল", "লেখা")
    if capt:
        if has("no caption", "remove caption", "remove the caption", "hide caption", "captions off", "without caption",
               "ক্যাপশন বাদ", "ক্যাপশন লাগবে না"):
            cap["enabled"] = False
            say("Captions off.")
        elif has("add caption", "captions on", "show caption", "turn on caption", "ক্যাপশন দাও", "ক্যাপশন চাই"):
            cap["enabled"] = True
            say("Captions on.")
        if has("bigger", "larger", "bigger caption", "big caption", "huge", "বড়"):
            cap["size"] *= 1.5 if has("much", "a lot", "huge", "অনেক") else 1.25
            say(f"Captions bigger ({cap['size']*100:.1f}% of the height).")
        elif has("smaller", "tiny", "ছোট"):
            cap["size"] *= 0.65 if has("much", "a lot", "tiny", "অনেক") else 0.8
            say("Captions smaller.")
        if has(" up", "higher", "top", "উপরে"):
            cap["position_y"] = 0.2 if has("top") else max(0.15, cap["position_y"] - 0.12)
            say("Captions moved up.")
        elif has("down", "lower", "bottom", "নিচে"):
            cap["position_y"] = 0.84 if has("bottom") else min(0.88, cap["position_y"] + 0.1)
            say("Captions moved down.")
        elif has("center", "centre", "middle", "মাঝে"):
            cap["position_y"] = 0.52
            say("Captions in the middle.")
        m = re.search(r"(\d+|one|two|three|four|five|six)\s*words?", t)
        if m:
            n = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6}.get(m.group(1)) or int(m.group(1))
            cap["words_per_caption"] = n
            say(f"{n} word(s) per caption.")
        elif has("one word at a time", "single word", "word by word", "একটা একটা"):
            cap["words_per_caption"] = 1
            say("One word at a time.")
        elif has("full sentence", "whole sentence", "more words", "longer caption"):
            cap["words_per_caption"] = 6
            say("Longer captions, up to 6 words.")
        if has("uppercase", "upper case", "all caps", "capital"):
            cap["uppercase"] = True
            say("Captions in upper case.")
        elif has("lowercase", "lower case", "normal case", "no caps"):
            cap["uppercase"] = False
            say("Captions in normal case.")
        if has("box", "background"):
            cap["box"] = not has("no box", "without box", "remove box", "no background")
            say("Caption box " + ("on." if cap["box"] else "off."))
        if has("no highlight", "remove highlight"):
            cap["highlight_mode"] = "none"
            say("No highlighted word.")
        for name, hexc in COLORS.items():
            if re.search(rf"\b{name}\b" if name.isascii() else name, t):
                if has("highlight", "active", "current word", "হাইলাইট"):
                    cap["highlight"] = hexc
                    cap["highlight_mode"] = "word"
                    say(f"Spoken word highlighted in {name}.")
                else:
                    cap["color"] = hexc
                    say(f"Caption text {name}.")
                break
        if has("no animation", "static caption"):
            cap["animation"] = "none"
        elif has("pop", "bounce", "animated"):
            cap["animation"] = "pop"
            say("Captions pop in.")
        for fam in ("Montserrat Black", "Montserrat ExtraBold", "Anton", "Bebas Neue", "Inter", "Playfair Display"):
            if fam.lower() in t:
                cap["font"] = fam
                say(f"Caption font {fam}.")
                break
        if has("serif"):
            cap["emphasis_font"] = "Playfair Display"
            cap["emphasis_scale"] = max(cap["emphasis_scale"], 1.8)
            say("Key words in a large serif italic.")

    # ---------- zoom ----------
    if has("zoom", "punch", "জুম"):
        if has("no zoom", "remove zoom", "stop zoom", "without zoom", "জুম বাদ"):
            s["zoom"]["punch_in"] = False
            s["zoom"]["slow_zoom"] = 0
            say("No zooms.")
        elif more or has("add zoom", "zoom in more"):
            s["zoom"]["punch_in"] = True
            s["zoom"]["scale"] = min(1.45, s["zoom"]["scale"] + 0.08)
            s["zoom"]["every"] = max(1, s["zoom"]["every"] - 1)
            say(f"More zoom: punch-ins of {round((s['zoom']['scale']-1)*100)}% more often.")
        elif less:
            s["zoom"]["scale"] = max(1.04, s["zoom"]["scale"] - 0.06)
            s["zoom"]["every"] = min(5, s["zoom"]["every"] + 1)
            say("Gentler zoom.")
        if has("slow zoom", "push in", "ken burns"):
            s["zoom"]["slow_zoom"] = 0.0 if has("no slow") else max(0.01, s["zoom"]["slow_zoom"] * 1.5)
            say("Slow push-ins during shots.")

    # ---------- transitions ----------
    if has("transition", "flash", "whip", "dip", "fade between", "ট্রানজিশন"):
        if has("no transition", "remove transition", "only cuts", "just cuts", "hard cuts"):
            s["transitions"]["kind"] = "cut"
            s["transitions"]["frequency"] = 0
            say("Hard cuts only.")
        else:
            for k in ("flash", "whip", "dip", "fade"):
                if k in t:
                    s["transitions"]["kind"] = k
            s["transitions"]["frequency"] = min(0.5, max(0.12, s["transitions"]["frequency"] * (1.6 if more else 1)))
            if less:
                s["transitions"]["frequency"] *= 0.5
            say(f"{s['transitions']['kind'].title()} transitions on {round(s['transitions']['frequency']*100)}% of cuts.")

    # ---------- colour ----------
    col = s["color"]
    if has("black and white", "black & white", "b&w", "monochrome", "greyscale", "grayscale", "সাদা কালো"):
        col["bw"] = not has("no black", "remove black", "colour back", "color back", "in colour", "in color")
        say("Black and white." if col["bw"] else "Back to colour.")
    elif has("in colour", "in color", "colour back", "color back", "full colour"):
        col["bw"] = False
        say("Back to colour.")
    if has("warmer", "warm ", "গরম"):
        col["warmth"] = min(1, col["warmth"] + 0.25)
        say("Warmer colour.")
    if has("cooler", "colder", "cool tone", "ঠান্ডা"):
        col["warmth"] = max(-1, col["warmth"] - 0.25)
        say("Cooler colour.")
    if has("more contrast", "punchier colour", "contrasty"):
        col["contrast"] = min(1.6, col["contrast"] + 0.1)
        say("More contrast.")
    elif has("less contrast", "flatter"):
        col["contrast"] = max(0.7, col["contrast"] - 0.1)
        say("Less contrast.")
    if has("brighter", "lighter", "উজ্জ্বল"):
        col["brightness"] = min(0.2, col["brightness"] + 0.05)
        say("Brighter.")
    elif has("darker", "moodier", "অন্ধকার"):
        col["brightness"] = max(-0.2, col["brightness"] - 0.05)
        col["vignette"] = min(0.8, col["vignette"] + 0.15)
        say("Darker and moodier.")
    if has("more saturated", "more colourful", "more colorful", "vivid", "pop the colour", "pop the color"):
        col["saturation"] = min(1.8, col["saturation"] + 0.15)
        say("More saturated.")
    elif has("less saturated", "muted", "desaturate"):
        col["saturation"] = max(0.3, col["saturation"] - 0.15)
        say("More muted colour.")
    if has("grain", "film look"):
        col["grain"] = 0 if has("no grain", "remove grain") else min(1, col["grain"] + 0.3)
        say("Film grain " + ("off." if not col["grain"] else "added."))
    if has("vignette"):
        col["vignette"] = 0 if has("no vignette", "remove vignette") else min(1, col["vignette"] + 0.25)
        say("Vignette " + ("off." if not col["vignette"] else "added."))

    # ---------- music ----------
    mu = s["music"]
    if has("music", "song", "beat", "track", "মিউজিক", "গান"):
        if has("no music", "remove music", "without music", "music off", "মিউজিক বাদ", "গান বাদ"):
            mu["enabled"] = False
            say("No music.")
        else:
            if has("add music", "music on", "with music"):
                mu["enabled"] = True
            if has("louder", "more music", "জোরে"):
                mu["volume_db"] += 4
                mu["enabled"] = True
                say(f"Music louder ({mu['volume_db']:.0f} dB).")
            elif has("quieter", "softer", "lower the music", "music down", "আস্তে"):
                mu["volume_db"] -= 4
                say(f"Music quieter ({mu['volume_db']:.0f} dB).")
            if has("more energ", "hype", "upbeat", "faster music", "faster beat", "energetic"):
                mu["bpm"] = min(170, mu["bpm"] + 18)
                mu["energy"] = min(1, mu["energy"] + 0.25)
                mu["genre"] = "hype" if mu["energy"] > 0.75 else "pulse"
                mu["enabled"] = True
                say(f"More energetic music at {mu['bpm']:.0f} BPM.")
            elif has("calmer music", "chill", "relaxed music", "slower music", "softer music", "lofi", "lo-fi"):
                mu["bpm"] = max(65, mu["bpm"] - 18)
                mu["energy"] = max(0.1, mu["energy"] - 0.25)
                mu["genre"] = "lofi"
                mu["enabled"] = True
                say(f"Calmer music at {mu['bpm']:.0f} BPM.")
            for g in ("cinematic", "ambient", "pulse", "hype", "lofi"):
                if g in t:
                    mu["genre"] = g
            m = re.search(NUM + r"\s*bpm", t)
            if m:
                mu["bpm"] = float(m.group(1))
                say(f"Music at {mu['bpm']:.0f} BPM.")
            if has("on the beat", "on beat", "to the beat", "sync"):
                mu["snap_cuts"] = True
                say("Cuts snap to the beat.")

    # ---------- format ----------
    if has("square", "1:1"):
        aspect = "1:1"
        say("Square 1:1.")
    elif has("landscape", "16:9", "youtube format", "horizontal", "wide"):
        aspect = "16:9"
        say("Landscape 16:9.")
    elif has("vertical", "9:16", "portrait", "reels", "tiktok", "shorts"):
        aspect = "9:16"
        say("Vertical 9:16.")
    elif has("4:5", "instagram feed"):
        aspect = "4:5"
        say("4:5 for the feed.")

    # ---------- overall energy ----------
    if not notes and has("more energy", "more exciting", "more dynamic", "hype it up", "এনার্জি"):
        s["pacing"]["target_shot_sec"] *= 0.7
        s["zoom"]["scale"] = min(1.4, s["zoom"]["scale"] + 0.05)
        s["transitions"]["kind"], s["transitions"]["frequency"] = "flash", max(0.15, s["transitions"]["frequency"])
        s["music"]["bpm"] = min(170, s["music"]["bpm"] + 15)
        s["energy"] = min(1, s.get("energy", 0.5) + 0.2)
        say("More energy: faster cuts, stronger zooms, flashes and a quicker beat.")
    elif not notes and has("calmer", "more chill", "less busy", "simpler", "cleaner"):
        s["pacing"]["target_shot_sec"] *= 1.4
        s["transitions"]["frequency"] = 0
        s["zoom"]["emphasis_zoom"] = False
        s["energy"] = max(0, s.get("energy", 0.5) - 0.2)
        say("Calmer: fewer cuts, no transitions.")

    s = styles.clamp_style(s)
    return s, edits, aspect, notes, bool(notes)


def _remove_src(edits, project, a, b):
    ids = [w["i"] for w in project["transcript"]["words"] if a <= (w["s"] + w["e"]) / 2 <= b]
    edits["removed_words"] = sorted(set(edits["removed_words"]) | set(ids))
    edits["removed_ranges"].append([max(0, a), b])
    return len(ids)


def _norm(w):
    return re.sub(r"[^\w\u0980-\u09FF]", "", w.lower())


def _find_phrase(project, q):
    words = project["transcript"]["words"]
    target = [_norm(x) for x in q.split() if _norm(x)]
    if not target:
        return []
    norm = [_norm(w["w"]) for w in words]
    hits = []
    for i in range(len(words) - len(target) + 1):
        if norm[i:i + len(target)] == target:
            hits.extend(words[k]["i"] for k in range(i, i + len(target)))
    return hits


def _sentences(project):
    sents, cur = [], []
    for w in project["transcript"]["words"]:
        cur.append(w)
        if re.search(r"[.!?।]$", w["w"]):
            sents.append(cur)
            cur = []
    if cur:
        sents.append(cur)
    return sents


def _sentence_at(project, edit, playhead):
    src = plan.out_to_src(edit, playhead)
    for sent in _sentences(project):
        if sent[0]["s"] - 0.3 <= src <= sent[-1]["e"] + 0.3:
            return [w["i"] for w in sent]
    return []


def _first_sentence(project, edits):
    rem = set(edits["removed_words"])
    for sent in _sentences(project):
        ids = [w["i"] for w in sent if w["i"] not in rem]
        if ids:
            return ids
    return []


def _last_sentence(project, edits):
    rem = set(edits["removed_words"])
    for sent in reversed(_sentences(project)):
        ids = [w["i"] for w in sent if w["i"] not in rem]
        if ids:
            return ids
    return []
