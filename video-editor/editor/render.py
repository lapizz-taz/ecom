"""Render an edit with ffmpeg: each shot cut, framed, zoomed and graded, then captions, transitions,
music and the voice mixed into the final file."""
from __future__ import annotations

import json
import zlib
import math
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor

from . import captions, music, plan, transcribe

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONTS = os.path.join(ROOT, "fonts")
FPS = 30
ASPECTS = {"9:16": (1080, 1920), "1:1": (1080, 1080), "16:9": (1920, 1080), "4:5": (1080, 1350)}


def run(cmd):
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"ffmpeg failed: {' '.join(cmd[:6])} …\n{p.stderr[-2500:]}")
    return p


def probe(path):
    p = run(["ffprobe", "-v", "error", "-show_entries",
             "stream=codec_type,width,height,r_frame_rate:stream_tags=rotate:stream_side_data=rotation:format=duration",
             "-of", "json", path])
    j = json.loads(p.stdout)
    v = next((s for s in j["streams"] if s["codec_type"] == "video"), None)
    a = any(s["codec_type"] == "audio" for s in j["streams"])
    w, h = (v["width"], v["height"]) if v else (0, 0)
    rot = 0
    if v:
        rot = int(v.get("tags", {}).get("rotate", 0) or 0)
        for sd in v.get("side_data_list", []) or []:
            if "rotation" in sd:
                rot = int(sd["rotation"])
    if abs(rot) % 180 == 90:
        w, h = h, w
    num, den = (v["r_frame_rate"].split("/") if v else ("30", "1"))
    return {"width": w, "height": h, "fps": float(num) / float(den or 1) if float(den or 1) else 30,
            "duration": float(j["format"].get("duration", 0)), "has_audio": a, "has_video": v is not None}


def face_center(path, info, samples=12):
    """Where the main subject sits, as (x, y) shares of the frame (YuNet face detector).
    Centre when no face is found."""
    try:
        import cv2
        import numpy as np
    except ImportError:
        return 0.5, 0.42
    model = os.path.join(ROOT, "models", "face_detection_yunet_2023mar.onnx")
    if not os.path.exists(model) or not info.get("has_video"):
        return 0.5, 0.42
    w = 480
    h = int(info["height"] * w / max(1, info["width"])) // 2 * 2
    det = cv2.FaceDetectorYN.create(model, "", (w, h), 0.7)
    xs, ys = [], []
    dur = info["duration"]
    for k in range(samples):
        t = dur * (k + 0.5) / samples
        raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", path, "-frames:v", "1",
                              "-vf", f"scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
                             capture_output=True).stdout
        if len(raw) != w * h * 3:
            continue
        img = np.frombuffer(raw, np.uint8).reshape(h, w, 3)
        _, faces = det.detect(img)
        if faces is not None and len(faces):
            x, y, fw, fh = max(faces, key=lambda f: f[2] * f[3])[:4]
            xs.append((x + fw / 2) / w)
            ys.append((y + fh / 2) / h)
    if not xs:
        return 0.5, 0.42
    return float(sorted(xs)[len(xs) // 2]), float(sorted(ys)[len(ys) // 2])


def framing(info, W, H, face):
    """crop: cut the frame to the new shape around the subject; fill: fit it over a blurred copy."""
    sw, sh = info["width"], info["height"]
    src_ar, dst_ar = sw / sh, W / H
    keep = min(src_ar, dst_ar) / max(src_ar, dst_ar)
    if keep < 0.45:
        return {"mode": "fill"}
    if src_ar > dst_ar:
        cw, ch = sh * dst_ar, sh
    else:
        cw, ch = sw, sw / dst_ar
    fx, fy = face
    cx = min(max(fx * sw, cw / 2), sw - cw / 2)
    # keep the face a little above the middle
    cy = min(max((fy + 0.06) * sh, ch / 2), sh - ch / 2)
    return {"mode": "crop", "cw": cw, "ch": ch, "cx": cx, "cy": cy}


def color_filters(cs, bw=False):
    f = []
    if abs(cs["contrast"] - 1) > 1e-3 or abs(cs["saturation"] - 1) > 1e-3 or abs(cs["brightness"]) > 1e-3 \
            or abs(cs["gamma"] - 1) > 1e-3:
        f.append(f"eq=contrast={cs['contrast']:.3f}:brightness={cs['brightness']:.3f}:"
                 f"saturation={cs['saturation']:.3f}:gamma={cs['gamma']:.3f}")
    w, tnt = cs["warmth"], cs["tint"]
    if abs(w) > 1e-3 or abs(tnt) > 1e-3:
        f.append(f"colorbalance=rm={0.10*w:.3f}:bm={-0.10*w:.3f}:rh={0.05*w:.3f}:bh={-0.06*w:.3f}:"
                 f"gm={-0.08*tnt:.3f}")
    if cs["fade"] > 1e-3:
        lo = cs["fade"]
        f.append(f"curves=all='0/{lo:.3f} 0.5/{0.5+lo/3:.3f} 1/{1-lo/3:.3f}'")
    if cs["bw"] or bw:
        f.append("hue=s=0")
    return f


def shot_cmd(sh, src, info, frame, style, W, H, nframes, out):
    speed = style["pacing"]["speed"]
    start = max(0.0, sh["src_s"])
    vf = []
    if not info["has_video"]:
        raise RuntimeError("clip has no video")
    if speed != 1.0:
        vf.append(f"setpts=PTS/{speed:.4f}")
    scale = sh["scale"]
    slow = style["zoom"]["slow_zoom"]
    if frame["mode"] == "crop":
        cw, ch = frame["cw"] / scale, frame["ch"] / scale
        cx, cy = frame["cx"], frame["cy"]
        if slow > 0:
            # push in over the shot: zoom = scale*(1+slow*t)
            zx = f"(1+{slow:.4f}*t)"
            wexp = f"{cw:.1f}/{zx}"
            hexp = f"{ch:.1f}/{zx}"
            vf.append(f"crop=w='trunc({wexp}/2)*2':h='trunc({hexp}/2)*2':"
                      f"x='min(max({cx:.1f}-({wexp})/2,0),iw-({wexp}))':y='min(max({cy:.1f}-({hexp})/2,0),ih-({hexp}))'")
        else:
            x0 = min(max(cx - cw / 2, 0), info["width"] - cw)
            y0 = min(max(cy - ch / 2, 0), info["height"] - ch)
            vf.append(f"crop={int(cw)//2*2}:{int(ch)//2*2}:{int(x0)}:{int(y0)}")
        vf.append(f"scale={W}:{H}:flags=lanczos,setsar=1")
    else:
        # fit over a blurred, darkened copy of itself
        z = scale * (1 + slow * 2)
        vf.append(f"split[a][b];[a]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
                  f"gblur=sigma=40,eq=brightness=-0.12[bg];[b]scale={int(W*z)//2*2}:{int(H*z)//2*2}:"
                  f"force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1")
    vf += color_filters(style["color"], sh.get("bw"))
    vf.append(f"fps={FPS},format=yuv420p")
    return ["ffmpeg", "-y", "-v", "error", "-ss", f"{start:.3f}", "-i", src, "-an", "-vf", ",".join(vf),
            "-frames:v", str(nframes), "-c:v", "libx264", "-preset", "veryfast", "-crf", "15",
            "-threads", str(min(4, transcribe.cpus())), "-filter_threads", "1",
            "-r", str(FPS), out]


def final_filters(edit, style, W, H, ass_path):
    f = []
    cs = style["color"]
    if cs["vignette"] > 0.01:
        f.append(f"vignette=angle={0.25 + 0.45 * cs['vignette']:.3f}")
    for tr in edit["transitions"]:
        a, d = tr["t"], tr["d"]
        if tr["kind"] == "flash":
            f.append(f"drawbox=c=white@0.85:t=fill:enable='between(t,{a-0.01:.3f},{a+d*0.45:.3f})'")
            f.append(f"drawbox=c=white@0.4:t=fill:enable='between(t,{a+d*0.45:.3f},{a+d:.3f})'")
        elif tr["kind"] in ("dip", "fade"):
            al = 0.9 if tr["kind"] == "dip" else 0.55
            f.append(f"drawbox=c=black@{al/2:.2f}:t=fill:enable='between(t,{a-d/2:.3f},{a-d/4:.3f})'")
            f.append(f"drawbox=c=black@{al:.2f}:t=fill:enable='between(t,{a-d/4:.3f},{a+d/4:.3f})'")
            f.append(f"drawbox=c=black@{al/2:.2f}:t=fill:enable='between(t,{a+d/4:.3f},{a+d/2:.3f})'")
        elif tr["kind"] == "whip":
            f.append(f"avgblur=sizeX={max(8, W//28)}:sizeY=1:enable='between(t,{a-d/2:.3f},{a+d/2:.3f})'")
    if cs["grain"] > 0.01:
        f.append(f"noise=alls={int(4 + 16 * cs['grain'])}:allf=t")
    esc = ass_path.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")
    fdir = FONTS.replace("\\", "/").replace(":", "\\:")
    f.append(f"ass='{esc}':fontsdir='{fdir}'")
    f.append("format=yuv420p")
    return ",".join(f)


def render(project, style, aspect, workdir, out_path, progress=lambda p, m="": None):
    W, H = ASPECTS.get(aspect, ASPECTS["9:16"])
    os.makedirs(workdir, exist_ok=True)
    main = project["clips"][0]
    clips = {c["id"]: c for c in project["clips"]}
    progress(0.02, "Planning the edit")
    # music first, so cuts can land on its beat
    pre = plan.build(project, style)
    beats = None
    music_path = os.path.join(workdir, "music.wav")
    if style["music"]["enabled"]:
        beats = music.beat_grid(pre["duration"] + 1, style["music"]["bpm"])
    edit = plan.build(project, style, beats)
    if style["music"]["enabled"]:
        music.write(music_path, edit["duration"] + 0.5, style, seed=zlib.crc32(project["id"].encode()) % 10000)
    frames = {}
    for cid, c in clips.items():
        info = c["info"]
        frames[cid] = framing(info, W, H, tuple(c.get("face", (0.5, 0.45))))

    # frame-exact shot lengths on the output timeline
    shots = edit["shots"]
    for sh in shots:
        sh["f0"] = plan.round_frames(sh["out_s"], FPS)
        sh["f1"] = plan.round_frames(sh["out_e"], FPS)
    shots = [s for s in shots if s["f1"] > s["f0"]]
    progress(0.08, f"Cutting {len(shots)} shots")
    paths = []
    cmds = []
    for i, sh in enumerate(shots):
        c = clips[sh["source"]] if sh["source"] in clips else main
        p = os.path.join(workdir, f"shot_{i:04d}.mp4")
        paths.append(p)
        cmds.append(shot_cmd(sh, c["path"], c["info"], frames[c["id"]], style, W, H, sh["f1"] - sh["f0"], p))
    done = [0]

    def go(cmd):
        run(cmd)
        done[0] += 1
        progress(0.08 + 0.6 * done[0] / len(cmds), f"Cut {done[0]} of {len(cmds)} shots")

    with ThreadPoolExecutor(max_workers=transcribe.render_jobs()) as ex:
        list(ex.map(go, cmds))
    lst = os.path.join(workdir, "shots.txt")
    with open(lst, "w") as fh:
        for p in paths:
            fh.write(f"file '{p}'\n")
    video = os.path.join(workdir, "video.mp4")
    run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", video])

    progress(0.72, "Building the voice track")
    total = shots[-1]["f1"] / FPS if shots else edit["duration"]
    voice = os.path.join(workdir, "voice.wav")
    _voice(main, edit, style, voice, total)

    progress(0.78, "Captions, colour, music and the final mix")
    ass = os.path.join(workdir, "captions.ass")
    with open(ass, "w", encoding="utf-8") as fh:
        fh.write(captions.build_ass(edit, style, W, H))
    vf = final_filters(edit, style, W, H, ass)
    inputs = ["-i", video, "-i", voice]
    m = style["music"]
    if m["enabled"]:
        inputs += ["-i", music_path]
        if m["duck"]:
            af = (f"[1:a]asplit=2[v][sc];[2:a]volume={m['volume_db']}dB[m];"
                  f"[m][sc]sidechaincompress=threshold=0.03:ratio=6:attack=15:release=350[md];"
                  f"[v][md]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[aout]")
        else:
            af = (f"[2:a]volume={m['volume_db']}dB[m];[1:a][m]amix=inputs=2:duration=first:normalize=0,"
                  f"alimiter=limit=0.95[aout]")
    else:
        af = "[1:a]alimiter=limit=0.95[aout]"
    run(["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex", f"[0:v]{vf}[vout];{af}",
         "-map", "[vout]", "-map", "[aout]", "-threads", str(min(4, transcribe.cpus())), "-c:v", "libx264", "-preset", "medium", "-crf", "19",
         # film grain is noise to the encoder; cap the rate at what social apps accept anyway
         "-maxrate", "14M", "-bufsize", "28M",
         "-profile:v", "high", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
         "-movflags", "+faststart", "-t", f"{total:.3f}", out_path])
    progress(1.0, "Done")
    return edit


def _voice(main, edit, style, out, total):
    """The kept speech, joined with tiny fades so cuts never click."""
    speed = style["pacing"]["speed"]
    src = main["path"]
    if not main["info"]["has_audio"]:
        run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", f"{total:.3f}", out])
        return
    parts = []
    for k, iv in enumerate(edit["intervals"]):
        d = iv["e"] - iv["s"]
        fd = min(0.012, d / 4)
        chain = f"[0:a]atrim={iv['s']:.4f}:{iv['e']:.4f},asetpts=PTS-STARTPTS"
        if speed != 1.0:
            chain += f",atempo={speed:.4f}"
        chain += f",afade=t=in:d={fd:.4f},afade=t=out:st={max(0, d/speed - fd):.4f}:d={fd:.4f}[a{k}]"
        parts.append(chain)
    n = len(parts)
    au = style.get("audio", {})
    post = []
    if au.get("voice_eq", True):
        post.append("highpass=f=75,equalizer=f=3000:t=q:w=1.2:g=2")
    post.append("acompressor=threshold=0.08:ratio=3:attack=8:release=120:makeup=1.6")
    if au.get("normalize", True):
        post.append("loudnorm=I=-15:TP=-1.5:LRA=9")
    graph = ";".join(parts) + ";" + "".join(f"[a{k}]" for k in range(n)) + \
        f"concat=n={n}:v=0:a=1," + ",".join(post) + ",aresample=48000,aformat=channel_layouts=stereo,apad[out]"
    script = out + ".filter"
    with open(script, "w") as fh:
        fh.write(graph)
    run(["ffmpeg", "-y", "-v", "error", "-i", src, "-filter_complex_script", script, "-map", "[out]",
         "-t", f"{total:.3f}", "-ar", "48000", out])


def thumbnail(video, out, t=1.0):
    run(["ffmpeg", "-y", "-v", "error", "-ss", f"{t:.2f}", "-i", video, "-frames:v", "1", "-vf", "scale=360:-2", out])
