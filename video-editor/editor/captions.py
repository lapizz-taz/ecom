"""Captions as an ASS subtitle file, burned in by libass (HarfBuzz shaping, so Bangla joins correctly)."""
from __future__ import annotations

import re

from .plan import caption_groups

BN = re.compile(r"[\u0980-\u09FF]")


def _ass_color(hex_color, alpha=0):
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return f"&H{alpha:02X}{b:02X}{g:02X}{r:02X}"


def _ts(t):
    t = max(0.0, t)
    cs = int(round(t * 100))
    h, cs = divmod(cs, 360000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _esc(text):
    return text.replace("\\", "\\\\").replace("{", "(").replace("}", ")").replace("\n", " ")


def _display(word, cap, lang):
    w = word.strip()
    if cap["uppercase"] and not BN.search(w):
        w = w.upper()
    if cap["words_per_caption"] <= 2:
        # short captions read cleaner without trailing commas and full stops
        w = re.sub(r"[,.;:।]+$", "", w) or w
    return w


def build_ass(edit, style, width, height):
    cap = style["captions"]
    lang = edit.get("language", "en")
    bangla = lang == "bn"
    font = cap["font_bn"] if bangla else cap["font"]
    size = cap["size"] * height
    if bangla:
        size *= 0.92  # Bangla glyphs are taller with their marks
    outline = cap["outline"] * height
    shadow = cap["shadow"] * height
    margin_v = int(height * (1 - cap["position_y"]))
    border_style = 3 if cap["box"] else 1
    back = _ass_color(cap["box_color"], 0x30) if cap["box"] else _ass_color("#000000", 0x80)
    out_col = _ass_color(cap["box_color"]) if cap["box"] else _ass_color("#000000")
    if cap["box"]:
        outline = max(outline, size * 0.28)
        shadow = 0
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,{font},{size:.1f},{_ass_color(cap['color'])},{_ass_color(cap['highlight'])},{out_col},{back},0,0,0,0,100,100,0,0,{border_style},{outline:.1f},{shadow:.1f},2,{int(width*0.08)},{int(width*0.08)},{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    if not cap["enabled"]:
        return head
    lines = []
    groups = caption_groups(edit, style)
    emph_font = cap["emphasis_font"]
    for gi, g in enumerate(groups):
        start = g[0]["s"]
        nxt = groups[gi + 1][0]["s"] if gi + 1 < len(groups) else edit["duration"]
        end = min(nxt, max(g[-1]["e"] + 0.25, start + 0.35))
        if nxt - end < 0.3:
            end = nxt
        end = min(end, edit["duration"])
        if end <= start:
            continue
        anim = ""
        if cap["animation"] == "pop":
            anim = r"\fscx82\fscy82\t(0,90,\fscx104\fscy104)\t(90,150,\fscx100\fscy100)"
        elif cap["animation"] == "fade":
            anim = r"\fad(90,70)"

        def word_tag(w, active):
            txt = _esc(_display(w["w"], cap, lang))
            tags = ""
            if w["emph"] and emph_font and cap["emphasis_scale"] > 1.0:
                sc = int(cap["emphasis_scale"] * 100)
                tags += rf"\fn{emph_font if not BN.search(txt) else 'Noto Serif Bengali'}\i1\fscx{sc}\fscy{sc}"
            if active:
                tags += rf"\c{_ass_color(cap['highlight'])}"
            if tags:
                return "{" + tags + "}" + txt + r"{\r}"
            return txt

        karaoke = cap["highlight_mode"] == "word" and len(g) > 1
        if karaoke:
            # one event per spoken word, the active word coloured
            for wi, w in enumerate(g):
                ws = start if wi == 0 else w["s"]
                we = g[wi + 1]["s"] if wi + 1 < len(g) else end
                if we <= ws:
                    continue
                body = " ".join(word_tag(x, x is w) for x in g)
                a = anim if wi == 0 else ""
                lines.append(f"Dialogue: 0,{_ts(ws)},{_ts(we)},Cap,,0,0,0,,{{{a}}}{body}")
        else:
            active = cap["highlight_mode"] == "word" and len(g) == 1 and g[0]["emph"]
            body = " ".join(word_tag(x, active) for x in g)
            lines.append(f"Dialogue: 0,{_ts(start)},{_ts(end)},Cap,,0,0,0,,{{{anim}}}{body}")
    return head + "\n".join(lines) + "\n"
