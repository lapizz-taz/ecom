"""Turn one reel script into a video: the product's photos (or MetaMuse clips) with camera moves, the
script's words styled by its look, transitions between scenes, and original music.

One ffmpeg call per reel. The full-size file is kept for paying clients; a small watermarked preview
is made from it for everyone else.
"""
from __future__ import annotations

import os
import re
import subprocess

import numpy as np
import soundfile as sf

from editor import music

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONTS = os.path.join(ROOT, "fonts")
FPS = 30
SIZES = {"9:16": (1080, 1920), "1:1": (1080, 1080), "4:5": (1080, 1350), "16:9": (1920, 1080)}
BN = re.compile(r"[\u0980-\u09FF]")

# Each look: fonts, colours (ASS &HBBGGRR), boxes, how scenes change and how fast.
LOOKS = {
    "bold": dict(font="Anton", body="Montserrat ExtraBold", text="FFFFFF", accent="00D7FF", box=None,
                 outline=6, trans=["slideleft", "slideup", "slideright"], speed=1.0, xf=0.3, energy=0.8, upper=True),
    "luxe": dict(font="Playfair Display", body="Playfair Display", text="F3EBDD", accent="6EA9C9", box=None,
                 outline=0, shadow=3, trans=["fade"], speed=1.25, xf=0.7, energy=0.35, italic=True, dim=0.28),
    "fast": dict(font="Bebas Neue", body="Bebas Neue", text="FFFFFF", accent="22E3FF", box=None, outline=5,
                 trans=["zoomin", "hblur", "slideleft"], speed=0.72, xf=0.18, energy=1.0, upper=True),
    "price": dict(font="Montserrat Black", body="Montserrat ExtraBold", text="FFFFFF", accent="2F2FE5",
                  box="2F2FE5", outline=4, trans=["squeezev", "slideup"], speed=1.0, xf=0.3, energy=0.7),
    "list": dict(font="Montserrat Black", body="Montserrat ExtraBold", text="FFFFFF", accent="00D4FF",
                 box=None, outline=5, trans=["smoothup"], speed=1.05, xf=0.35, energy=0.6, numbers=True),
    "ugc": dict(font="Inter SemiBold", body="Inter SemiBold", text="111111", accent="111111", box="FFFFFF",
                outline=10, trans=["fade"], speed=0.95, xf=0.15, energy=0.45),
    "story": dict(font="Playfair Display", body="Montserrat SemiBold", text="FFFFFF", accent="B0D3E8",
                  box=None, outline=0, shadow=4, trans=["fadeblack"], speed=1.2, xf=0.6, energy=0.3, dim=0.22),
    "clean": dict(font="Montserrat ExtraBold", body="Inter SemiBold", text="111111", accent="111111",
                  box="FFFFFF", outline=14, trans=["wipeleft", "slideleft"], speed=1.0, xf=0.35, energy=0.5),
}
ROLE_SECONDS = {"hook": 2.3, "feature": 2.0, "info": 1.8, "price": 2.4, "cta": 2.6}


def look_of(name):
    lk = dict(LOOKS["bold"])
    lk.update(LOOKS.get(name, {}))
    lk.setdefault("shadow", 0)
    lk.setdefault("dim", 0.12)
    return lk


def timeline(script):
    lk = look_of(script.get("look"))
    durs = [ROLE_SECONDS.get(s.get("role"), 2.0) * lk["speed"] for s in script["scenes"]]
    xf = min(lk["xf"], min(durs) / 3)
    starts, t = [], 0.0
    for i, d in enumerate(durs):
        starts.append(t)
        t += d - xf
    total = t + xf
    return durs, starts, xf, total


# ---------------- text (ASS) ----------------
def _ts(t):
    t = max(0.0, t)
    return f"{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}"


def _esc(s):
    return str(s).replace("\\", "").replace("{", "(").replace("}", ")").replace("\n", "\\N")


def _wrap(text, max_chars):
    words, lines, cur = str(text).split(), [], ""
    for w in words:
        if cur and len(cur) + 1 + len(w) > max_chars:
            lines.append(cur)
            cur = w
        else:
            cur = (cur + " " + w).strip()
    if cur:
        lines.append(cur)
    return "\\N".join(_esc(x) for x in lines)


def build_ass(script, W, H, brand=""):
    lk = look_of(script.get("look"))
    durs, starts, xf, total = timeline(script)
    bangla = script.get("lang") == "bn"
    head_font = "Hind Siliguri" if bangla else lk["font"]
    body_font = "Hind Siliguri" if bangla else lk["body"]
    u = min(W, H)
    box = lk["box"]
    bs = 3 if box else 1
    back = f"&H00{box}" if box else "&H64000000"
    out_col = f"&H00{box}" if box else "&H00000000"
    ital = -1 if lk.get("italic") else 0
    head = (f"Style: Head,{head_font},{u * 0.105:.0f},&H00{lk['text']},&H00{lk['accent']},{out_col},{back},"
            f"-1,{ital},0,0,100,100,0,0,{bs},{lk['outline']},{lk['shadow']},5,{W * .08:.0f},{W * .08:.0f},0,1")
    body = (f"Style: Body,{body_font},{u * 0.066:.0f},&H00{lk['text']},&H00{lk['accent']},{out_col},{back},"
            f"-1,0,0,0,100,100,0,0,{bs},{max(lk['outline'] * .8, 0):.0f},{lk['shadow']},2,{W * .08:.0f},{W * .08:.0f},{H * .16:.0f},1")
    small = (f"Style: Small,{body_font},{u * 0.042:.0f},&H00{lk['text']},&H00FFFFFF,&H00000000,&H64000000,"
             f"0,0,0,0,100,100,1,0,1,3,0,2,{W * .08:.0f},{W * .08:.0f},{H * .1:.0f},1")
    light = box and box.upper() in ("FFFFFF", "F3EBDD")
    badge_text = "FFFFFF"
    badge_box = "111111" if light else (lk["accent"] if box is None else box)
    badge = (f"Style: Badge,{head_font},{u * 0.15:.0f},&H00{badge_text},&H00FFFFFF,&H00{badge_box},&H00000000,"
             f"-1,0,0,0,100,100,0,0,3,{u * .03:.0f},0,5,{W * .08:.0f},{W * .08:.0f},0,1")
    lines = []
    chars = 16 if lk.get("upper") else 20
    nfeat = 0
    for i, sc in enumerate(script["scenes"]):
        a = starts[i] + (0.08 if i == 0 else xf * 0.5)
        b = starts[i] + durs[i] - xf * 0.5
        role = sc.get("role")
        text = sc.get("text") or ""
        if lk.get("upper") and not bangla:
            text = text.upper()
        pop = r"\fscx72\fscy72\t(0,180,\fscx104\fscy104)\t(180,260,\fscx100\fscy100)"
        fad = r"\fad(160,120)"
        if role == "hook":
            lines.append(f"Dialogue: 1,{_ts(a)},{_ts(b)},Head,,0,0,0,,{{\\an5\\pos({W / 2:.0f},{H * .36:.0f}){fad}{pop}}}{_wrap(text, chars)}")
        elif role == "price":
            lines.append(f"Dialogue: 2,{_ts(a)},{_ts(b)},Badge,,0,0,0,,{{\\an5\\pos({W / 2:.0f},{H * .62:.0f}){fad}{pop}}}{_esc(text)}")
            if sc.get("sub"):
                lines.append(f"Dialogue: 2,{_ts(a + .15)},{_ts(b)},Body,,0,0,0,,{{\\an5\\pos({W / 2:.0f},{H * .5:.0f})\\s1{fad}}}{_esc(sc['sub'])}")
        elif role == "cta":
            lines.append(f"Dialogue: 2,{_ts(a)},{_ts(total)},Head,,0,0,0,,{{\\an5\\pos({W / 2:.0f},{H * .7:.0f}){fad}{pop}\\fs{u * .085:.0f}}}{_wrap(text, chars + 2)}")
            if sc.get("sub"):
                lines.append(f"Dialogue: 2,{_ts(a + .2)},{_ts(total)},Small,,0,0,0,,{{\\fad(200,0)}}{_esc(sc['sub'])}")
        else:
            nfeat += 1
            label = ""
            if lk.get("numbers") and role == "feature":
                label = f"{{\\c&H00{lk['accent']}&}}{nfeat:02d}{{\\c&H00{lk['text']}&}} "
            lines.append(f"Dialogue: 1,{_ts(a)},{_ts(b)},Body,,0,0,0,,{{{fad}\\move({W / 2:.0f},{H * .86:.0f},{W / 2:.0f},{H * .84:.0f},0,250)}}"
                         f"{label}{_wrap(text, chars + 6)}")
    if brand and script.get("look") in ("luxe", "story", "clean", "ugc"):
        lines.append(f"Dialogue: 0,{_ts(0)},{_ts(total)},Small,,0,0,0,,{{\\an8\\pos({W / 2:.0f},{H * .05:.0f})\\alpha&H40&}}{_esc(brand.upper())}")
    return ("[Script Info]\nScriptType: v4.00+\nPlayResX: %d\nPlayResY: %d\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n"
            "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
            "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, "
            "MarginL, MarginR, MarginV, Encoding\n%s\n%s\n%s\n%s\n\n[Events]\nFormat: Layer, Start, End, Style, Name, "
            "MarginL, MarginR, MarginV, Effect, Text\n%s\n") % (W, H, head, body, small, badge, "\n".join(lines))


def watermark_ass(W, H, word="PREVIEW"):
    ev = []
    for row in range(5):
        for col in range(2):
            x = W * (0.28 + 0.44 * col + (0.1 if row % 2 else 0))
            y = H * (0.1 + 0.2 * row)
            ev.append(f"Dialogue: 0,0:00:00.00,9:00:00.00,W,,0,0,0,,{{\\an5\\pos({x:.0f},{y:.0f})\\frz28}}{_esc(word)}")
    return ("[Script Info]\nScriptType: v4.00+\nPlayResX: %d\nPlayResY: %d\n\n[V4+ Styles]\nFormat: Name, Fontname, "
            "Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, "
            "ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
            "Style: W,Montserrat Black,%d,&HA0FFFFFF,&HA0FFFFFF,&HC0000000,&H00000000,-1,0,0,0,100,100,4,0,1,2,0,5,0,0,0,1\n\n"
            "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n%s\n"
            % (W, H, int(min(W, H) * 0.09), "\n".join(ev)))


def _fesc(p):
    # forward slashes work on Windows too, and need no escaping inside a filter graph
    return p.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


# ---------------- pictures ----------------
def _image_size(path):
    try:
        out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                              "stream=width,height", "-of", "csv=p=0", path], capture_output=True, text=True, timeout=30)
        w, h = out.stdout.strip().split("\n")[0].split(",")[:2]
        return int(w), int(h)
    except Exception:
        return 1000, 1000


MOVES = [
    ("min(zoom+{r},{z})", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"),                 # push in
    ("if(eq(on,0),{z},max(zoom-{r},1.0))", "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"),  # pull out
    ("{z}", "(iw-iw/zoom)*on/{n}", "ih/2-(ih/zoom/2)"),                              # pan right
    ("{z}", "(iw-iw/zoom)*(1-on/{n})", "ih/2-(ih/zoom/2)"),                          # pan left
    ("min(zoom+{r},{z})", "iw/2-(iw/zoom/2)", "(ih-ih/zoom)*0.35"),                  # push in, high
]


def scene_filter(idx, src, kind, d, W, H, move, lk, label):
    """Filter for one scene: [idx:v] → [label] with d seconds at W×H, 30 fps."""
    n = max(2, int(round(d * FPS)))
    dim = lk["dim"]
    if kind == "clip":
        return (f"[{idx}:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},fps={FPS},"
                f"trim=duration={d:.3f},setpts=PTS-STARTPTS,eq=brightness=-{dim * .5:.2f},format=yuv420p,setsar=1[{label}]")
    iw, ih = _image_size(src)
    close = abs((iw / ih) - (W / H)) < 0.18
    z = 1.14 if lk["speed"] < 0.9 else 1.10
    r = (z - 1) / n
    zx, xx, yx = (m.format(z=z, r=f"{r:.5f}", n=n) for m in MOVES[move % len(MOVES)])
    W2, H2 = W * 2, H * 2
    if close:
        canvas = (f"[{idx}:v]scale={W2}:{H2}:force_original_aspect_ratio=increase,crop={W2}:{H2},"
                  f"eq=brightness=-{dim * .4:.2f},format=yuv420p[c{label}]")
    else:
        fw = int(W2 * 0.9)
        canvas = (f"[{idx}:v]split[a{label}][b{label}];"
                  f"[a{label}]scale={W2 // 8}:{H2 // 8}:force_original_aspect_ratio=increase,crop={W2 // 8}:{H2 // 8},"
                  f"boxblur=10:2,scale={W2}:{H2},eq=brightness=-{0.18 + dim:.2f}:saturation=1.2[g{label}];"
                  f"[b{label}]scale={fw}:{int(H2 * 0.7)}:force_original_aspect_ratio=decrease[f{label}];"
                  f"[g{label}][f{label}]overlay=(W-w)/2:(H-h)/2-{int(H2 * 0.03)},format=yuv420p[c{label}]")
    return (canvas + f";[c{label}]zoompan=z='{zx}':x='{xx}':y='{yx}':d={n}:s={W}x{H}:fps={FPS},"
            f"trim=end_frame={n},setpts=PTS-STARTPTS,setsar=1[{label}]")


def write_music(path, script, total, seed):
    lk = look_of(script.get("look"))
    m = script.get("music") or {}
    audio, _ = music.make(total, int(m.get("bpm", 110)), m.get("genre", "pulse"), lk["energy"], seed)
    n = int(total * music.SR)
    audio = audio[:n]
    fade = int(min(1.2, total / 4) * music.SR)
    audio[-fade:] *= np.linspace(1, 0, fade)[:, None] if audio.ndim == 2 else np.linspace(1, 0, fade)
    sf.write(path, (audio * 0.85).astype(np.float32), music.SR)


def render(script, images, out_path, aspect="9:16", brand="", clips=None, workdir=None, threads=2):
    """images: local photo paths. clips: {scene index: local video path} from MetaMuse."""
    W, H = SIZES.get(aspect, SIZES["9:16"])
    clips = clips or {}
    workdir = workdir or os.path.dirname(out_path)
    os.makedirs(workdir, exist_ok=True)
    lk = look_of(script.get("look"))
    durs, starts, xf, total = timeline(script)
    stem = os.path.splitext(os.path.basename(out_path))[0]
    ass = os.path.join(workdir, stem + ".ass")
    with open(ass, "w", encoding="utf-8") as f:
        f.write(build_ass(script, W, H, brand))
    wav = os.path.join(workdir, stem + ".wav")
    write_music(wav, script, total, seed=int(script.get("n", 1)) * 13 + 5)

    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    parts = []
    for i, sc in enumerate(script["scenes"]):
        if i in clips:
            cmd += ["-t", f"{durs[i] + 0.2:.3f}", "-i", clips[i]]
            kind, src = "clip", clips[i]
        else:
            src = images[(sc.get("image") or 0) % len(images)]
            cmd += ["-i", src]
            kind = "image"
        parts.append(scene_filter(i, src, kind, durs[i], W, H, i + int(script.get("n", 0)), lk, f"s{i}"))
    cmd += ["-i", wav]
    trans = lk["trans"]
    prev = "s0"
    for i in range(1, len(durs)):
        off = starts[i]
        t = trans[(i + int(script.get("n", 0))) % len(trans)]
        parts.append(f"[{prev}][s{i}]xfade=transition={t}:duration={xf:.3f}:offset={off:.3f}[x{i}]")
        prev = f"x{i}"
    parts.append(f"[{prev}]subtitles='{_fesc(ass)}':fontsdir='{_fesc(FONTS)}',format=yuv420p[v]")
    cmd += ["-filter_complex", ";".join(parts), "-map", "[v]", "-map", f"{len(durs)}:a",
            "-t", f"{total:.3f}", "-r", str(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-maxrate", "8M", "-bufsize", "16M", "-pix_fmt", "yuv420p", "-threads", str(threads),
            "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out_path]
    p = subprocess.run(cmd, capture_output=True, text=True)
    for x in (ass, wav):
        try:
            os.remove(x)
        except OSError:
            pass
    if p.returncode != 0 or not os.path.exists(out_path):
        raise RuntimeError("ffmpeg: " + (p.stderr or "")[-600:])
    return total


def preview(full, out, aspect="9:16", word="PREVIEW", threads=2):
    W, H = SIZES.get(aspect, SIZES["9:16"])
    w, h = W // 2, H // 2
    ass = out + ".ass"
    with open(ass, "w", encoding="utf-8") as f:
        f.write(watermark_ass(w, h, word))
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", full, "-vf",
           f"scale={w}:{h},boxblur=10:2,subtitles='{_fesc(ass)}':fontsdir='{_fesc(FONTS)}'", "-c:v", "libx264", "-preset",
           "veryfast", "-crf", "30", "-threads", str(threads), "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", out]
    p = subprocess.run(cmd, capture_output=True, text=True)
    os.remove(ass)
    if p.returncode != 0:
        raise RuntimeError("ffmpeg preview: " + (p.stderr or "")[-400:])


def poster(video, out, t=None, blurred=None):
    """A still for the gallery, and a blurred one for people who have not paid."""
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", f"{t or 0.9:.2f}", "-i", video,
                    "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4", out], capture_output=True)
    if blurred:
        subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", out, "-vf", "boxblur=12:2",
                        "-q:v", "5", blurred], capture_output=True)
