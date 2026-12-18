"""Turn footage + transcript + style into an edit: the shots, captions and effects on one timeline.

Times: "src" is seconds in the main clip; "out" is seconds in the finished video.
"""
from __future__ import annotations

import math
import re

FILLERS_EN = {"um", "umm", "uh", "uhh", "uhm", "er", "erm", "ah", "hmm", "mm", "mhm"}
FILLERS_BN = {"আ", "আআ", "উম", "উমম", "এ্যা", "অ্যা", "হুম"}
STOP = set("""a an the and or but so to of in on at for with is are was were be been it its this that
these those i you he she we they me my your our their as by from not no do does did have has had will would
can could just very really then than there here what when who how why if about into out up down over all
also like get got go going""".split())


def _bare(w):
    return re.sub(r"[^\w\u0980-\u09FF]", "", w.lower())


def is_filler(word, lang):
    b = _bare(word)
    return b in FILLERS_EN or b in FILLERS_BN


def kept_words(transcript, edits, style):
    removed = set(edits.get("removed_words", []))
    ranges = edits.get("removed_ranges", [])  # in src seconds
    texts = edits.get("text", {})
    out = []
    for w in transcript["words"]:
        if w["i"] in removed:
            continue
        mid = (w["s"] + w["e"]) / 2
        if any(a <= mid <= b for a, b in ranges):
            continue
        if style["pacing"]["remove_fillers"] and is_filler(w["w"], transcript.get("language")):
            continue
        ww = dict(w)
        if str(w["i"]) in texts:
            ww["w"] = texts[str(w["i"])]
            if not ww["w"].strip():
                continue
        out.append(ww)
    return out


def intervals(words, style, duration, edits):
    """Source ranges to keep, as [{s, e, words:[...]}]: speech with long pauses squeezed out."""
    pace = style["pacing"]
    if not words:
        # No speech: keep the footage, minus removed ranges.
        keep = [(0.0, duration)]
        for a, b in sorted(edits.get("removed_ranges", [])):
            nxt = []
            for s, e in keep:
                if b <= s or a >= e:
                    nxt.append((s, e))
                else:
                    if a > s:
                        nxt.append((s, a))
                    if b < e:
                        nxt.append((b, e))
            keep = nxt
        return [{"s": s, "e": e, "words": []} for s, e in keep if e - s > 0.2]
    lead = pace["lead_in"]
    gap_keep = pace["max_pause"]
    tail = min(0.12, gap_keep / 2 + 0.03)
    out = []
    cur = None
    prev_i = None
    for w in words:
        s = max(0.0, w["s"] - lead)
        e = min(duration, w["e"] + tail)
        contiguous = prev_i is not None and w["i"] == prev_i + 1
        if cur and (w["s"] - cur["last_e"] <= gap_keep) and contiguous:
            cur["e"] = max(cur["e"], e)
            cur["words"].append(w)
            cur["last_e"] = w["e"]
        elif cur and contiguous and w["s"] - cur["last_e"] <= gap_keep + lead + tail:
            # short pause: close the gap down to max_pause
            cur["e"] = max(cur["e"], e)
            cur["words"].append(w)
            cur["last_e"] = w["e"]
        else:
            if cur:
                out.append(cur)
            cur = {"s": s, "e": e, "words": [w], "last_e": w["e"]}
        prev_i = w["i"]
    out.append(cur)
    # Pauses inside an interval longer than max_pause are squeezed by splitting the interval.
    res = []
    for iv in out:
        ws = iv["words"]
        start = iv["s"]
        group = [ws[0]]
        for a, b in zip(ws, ws[1:]):
            if b["s"] - a["e"] > gap_keep:
                res.append({"s": start, "e": min(a["e"] + tail, b["s"]), "words": group})
                start = max(a["e"] + tail, b["s"] - lead)
                group = []
            group.append(b)
        res.append({"s": start, "e": iv["e"], "words": group})
    # never overlap
    for a, b in zip(res, res[1:]):
        if b["s"] < a["e"]:
            mid = (a["e"] + b["s"]) / 2
            a["e"], b["s"] = mid, mid
    return [r for r in res if r["e"] - r["s"] > 0.08]


def emphasis_flags(words, style, lang):
    """Pick words to stress: numbers and longer content words, spaced out."""
    flags = {}
    last = -10.0
    gap = 2.2 if style["captions"]["words_per_caption"] <= 1 else 3.2
    for w in words:
        b = _bare(w["w"])
        if not b:
            continue
        score = 0
        if any(ch.isdigit() for ch in b):
            score = 3
        elif w["w"].isupper() and len(b) > 1:
            score = 3
        elif lang == "bn":
            score = 2 if len(b) >= 5 else 0
        elif b not in STOP and len(b) >= 6:
            score = 2
        if w["w"].rstrip().endswith(("!", "?")) and b not in STOP:
            score += 1
        if score >= 2 and w["s"] - last >= gap:
            flags[w["i"]] = True
            last = w["s"]
    return flags


def build(project, style, beats=None):
    """The edit: {"shots": [...], "duration": out_seconds, "words": [...out-timed words], "cuts": [...]}"""
    tr = project["transcript"]
    edits = project.get("edits", {})
    speed = style["pacing"]["speed"]
    words = kept_words(tr, edits, style)
    ivs = intervals(words, style, tr["duration"], edits)
    emph = emphasis_flags(words, style, tr.get("language")) if words else {}

    # Lay intervals on the output timeline
    t = 0.0
    for iv in ivs:
        iv["out_s"] = t
        t += (iv["e"] - iv["s"]) / speed
        iv["out_e"] = t
    total = t

    # Split long intervals into shots near the target length, preferring word gaps, sentence ends
    # and emphasised words, then snap the split to the music's beat when close.
    target = style["pacing"]["target_shot_sec"]
    shots = []
    for k, iv in enumerate(ivs):
        dur = iv["out_e"] - iv["out_s"]
        n = max(1, int(round(dur / target)))
        cands = []  # (out_time, quality, is_emphasis)
        ws = iv["words"]
        for a, b in zip(ws, ws[1:]):
            g_src = (a["e"] + b["s"]) / 2
            q = 1.0 + (1.5 if re.search(r"[.!?,।;:]$", a["w"]) else 0) + min(1.0, (b["s"] - a["e"]) * 4)
            q += 1.0 if emph.get(b["i"]) else 0
            cands.append((iv["out_s"] + (g_src - iv["s"]) / speed, q, bool(emph.get(b["i"]))))
        if not ws:
            cands = [(iv["out_s"] + x * 0.5, 1.0, False) for x in range(1, int(dur / 0.5))]
        splits = []
        if n > 1 and cands:
            for j in range(1, n):
                ideal = iv["out_s"] + dur * j / n
                best = max(cands, key=lambda c: c[1] - abs(c[0] - ideal) / max(0.4, target * 0.35))
                if all(abs(best[0] - s[0]) > 0.45 for s in splits) and \
                        best[0] - iv["out_s"] > 0.45 and iv["out_e"] - best[0] > 0.45:
                    splits.append(best)
        # emphasis punch-ins also start shots
        if style["zoom"]["emphasis_zoom"] and style["zoom"]["punch_in"]:
            for c in cands:
                if c[2] and all(abs(c[0] - s[0]) > 0.6 for s in splits) and \
                        c[0] - iv["out_s"] > 0.5 and iv["out_e"] - c[0] > 0.5:
                    splits.append(c)
        splits.sort()
        if beats and style["music"]["snap_cuts"]:
            snapped = []
            for c in splits:
                bt = min(beats, key=lambda b: abs(b - c[0]))
                tt = bt if abs(bt - c[0]) <= 0.22 else c[0]
                if (not snapped or tt - snapped[-1][0] > 0.4) and tt - iv["out_s"] > 0.35 and iv["out_e"] - tt > 0.35:
                    snapped.append((tt, c[1], c[2]))
            splits = snapped
        edges = [iv["out_s"]] + [c[0] for c in splits] + [iv["out_e"]]
        emph_at = {c[0] for c in splits if c[2]}
        for j in range(len(edges) - 1):
            a, b = edges[j], edges[j + 1]
            shots.append({
                "out_s": a, "out_e": b,
                "src_s": iv["s"] + (a - iv["out_s"]) * speed,
                "src_e": iv["s"] + (b - iv["out_s"]) * speed,
                "interval": k, "hard_cut": j == 0, "emphasis": a in emph_at,
            })

    # Zoom pattern, cutaways and colour per shot
    z = style["zoom"]
    broll = project.get("broll", [])
    bpos = {c["id"]: 0.0 for c in broll}
    bw_share = style["color"]["bw_shots"]
    cut_count = 0
    bw_acc = 0.0
    for i, sh in enumerate(shots):
        scale = 1.0
        if z["punch_in"] and z["scale"] > 1.001:
            if sh["emphasis"]:
                scale = z["scale"] + 0.06
            elif i % z["every"] == z["every"] - 1:
                scale = z["scale"]
        sh["scale"] = round(scale, 3)
        sh["source"] = "main"
        sh["bw"] = False
        # cutaway: every ~4th shot when there is b-roll, never the first shot
        if broll and i > 0 and (i % 4 == 2) and sh["out_e"] - sh["out_s"] >= 0.7:
            c = broll[cut_count % len(broll)]
            cut_count += 1
            need = (sh["out_e"] - sh["out_s"]) * speed
            start = bpos[c["id"]]
            if start + need > c["duration"]:
                start = 0.0
            bpos[c["id"]] = start + need
            sh.update(source=c["id"], src_s=start, src_e=min(c["duration"], start + need), scale=1.0)
            bw_acc += bw_share
            if bw_acc >= 0.999:
                sh["bw"] = True
                bw_acc -= 1.0
        elif not broll and bw_share > 0 and i > 0 and i % 5 == 3:
            # no b-roll: a short black-and-white beat on some punch-ins keeps the look
            bw_acc += bw_share
            if bw_acc >= 0.999 and sh["out_e"] - sh["out_s"] < 3.5:
                sh["bw"] = True
                bw_acc -= 1.0

    # Transitions on a share of the cuts
    tr_style = style["transitions"]
    trans = []
    if tr_style["kind"] != "cut" and tr_style["frequency"] > 0:
        acc = 0.0
        for sh in shots[1:]:
            acc += tr_style["frequency"]
            if acc >= 1:
                acc -= 1
                trans.append({"t": sh["out_s"], "kind": tr_style["kind"], "d": tr_style["duration"]})

    # Words on the output timeline
    out_words = []
    for k, iv in enumerate(ivs):
        for w in iv["words"]:
            s = iv["out_s"] + (w["s"] - iv["s"]) / speed
            e = iv["out_s"] + (min(w["e"], iv["e"]) - iv["s"]) / speed
            out_words.append({"i": w["i"], "w": w["w"], "s": round(max(iv["out_s"], s), 3),
                              "e": round(max(s + 0.05, e), 3), "emph": bool(emph.get(w["i"])), "interval": k})
    return {"shots": shots, "duration": total, "words": out_words, "intervals": ivs,
            "transitions": trans, "language": tr.get("language", "en")}


def out_to_src(edit, t):
    """Map a time in the finished video back to the main clip."""
    for iv in edit["intervals"]:
        if iv["out_s"] <= t <= iv["out_e"]:
            sp = (iv["e"] - iv["s"]) / max(1e-6, iv["out_e"] - iv["out_s"])
            return iv["s"] + (t - iv["out_s"]) * sp
    if edit["intervals"] and t > edit["intervals"][-1]["out_e"]:
        return edit["intervals"][-1]["e"]
    return 0.0


def caption_groups(edit, style):
    """Split the words into captions: n words, never across a cut in the speech or a sentence end."""
    n = style["captions"]["words_per_caption"]
    groups, cur = [], []
    for w in edit["words"]:
        if cur and (len(cur) >= n or w["interval"] != cur[-1]["interval"] or
                    re.search(r"[.!?।]$", cur[-1]["w"]) or w["s"] - cur[-1]["e"] > 0.6 or
                    (n > 1 and w["emph"] and style["captions"]["emphasis_scale"] > 1.3)):
            groups.append(cur)
            cur = []
        cur.append(w)
        if n > 1 and w["emph"] and style["captions"]["emphasis_scale"] > 1.3:
            groups.append(cur)
            cur = []
    if cur:
        groups.append(cur)
    return [g for g in groups if g]


def round_frames(t, fps):
    return int(math.floor(t * fps + 0.5))
