"""Projects on disk and the background jobs that work on them."""
from __future__ import annotations

import json
import os
import shutil
import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor

from . import analyze, commands, music, plan, render, styles, transcribe, youtube

DATA = styles.DATA
PROJECTS = os.path.join(DATA, "projects")
TMP = os.path.join(DATA, "tmp")
_pool = ThreadPoolExecutor(max_workers=int(os.environ.get("VE_WORKERS", "1")))
_jobs: dict[str, dict] = {}
_lock = threading.Lock()


# ---------------- jobs ----------------
def job(kind, fn, *args, **kw):
    jid = uuid.uuid4().hex[:12]
    j = {"id": jid, "kind": kind, "status": "queued", "progress": 0.0, "message": "Waiting", "result": None,
         "error": None, "started": time.time()}
    _jobs[jid] = j

    def progress(p, m=""):
        j["progress"] = round(float(p), 3)
        if m:
            j["message"] = m

    def run():
        j["status"] = "running"
        try:
            j["result"] = fn(*args, progress=progress, **kw)
            j["status"] = "done"
            j["progress"] = 1.0
        except Exception as e:  # shown to the person in plain words
            j["status"] = "error"
            j["error"] = str(e).split("\n")[0][:400]
            j["trace"] = traceback.format_exc()[-3000:]
    _pool.submit(run)
    return j


def get_job(jid):
    return _jobs.get(jid)


# ---------------- projects ----------------
def pdir(pid):
    if not pid or not all(c.isalnum() or c == "-" for c in pid):
        raise KeyError(pid)
    return os.path.join(PROJECTS, pid)


def load(pid):
    with open(os.path.join(pdir(pid), "project.json")) as fh:
        return json.load(fh)


def save(p):
    d = pdir(p["id"])
    os.makedirs(d, exist_ok=True)
    tmp = os.path.join(d, "project.json.tmp")
    with _lock:
        with open(tmp, "w") as fh:
            json.dump(p, fh, ensure_ascii=False)
        os.replace(tmp, os.path.join(d, "project.json"))


def public(p):
    """What the browser needs (no file paths)."""
    q = {k: v for k, v in p.items() if k not in ("clips",)}
    q["clips"] = [{k: v for k, v in c.items() if k != "path"} for c in p["clips"]]
    return q


def create(files, language="auto"):
    """files: [(filename, path-in-tmp)] — the first is the main (talking) clip, the rest are b-roll."""
    pid = uuid.uuid4().hex[:10]
    d = pdir(pid)
    os.makedirs(os.path.join(d, "clips"), exist_ok=True)
    clips = []
    for k, (name, tmp) in enumerate(files):
        ext = os.path.splitext(name)[1].lower() or ".mp4"
        cid = "main" if k == 0 else f"broll{k}"
        dst = os.path.join(d, "clips", cid + ext)
        shutil.move(tmp, dst)
        info = render.probe(dst)
        if not info["has_video"]:
            raise ValueError(f"{name} has no video.")
        clips.append({"id": cid, "name": name, "path": dst, "info": info})
    p = {"id": pid, "created": int(time.time()), "clips": clips, "broll": [], "language": language,
         "transcript": None, "edits": {"removed_words": [], "removed_ranges": [], "text": {}},
         "style": None, "aspect": "9:16", "renders": [], "history": [], "status": "transcribing"}
    p["broll"] = [{"id": c["id"], "duration": c["info"]["duration"]} for c in clips[1:]]
    save(p)
    return p, job("transcribe", _transcribe, pid)


def _transcribe(pid, progress):
    p = load(pid)
    main = p["clips"][0]
    progress(0.03, "Finding the speaker")
    for c in p["clips"]:
        c["face"] = render.face_center(c["path"], c["info"])
    if main["info"]["has_audio"]:
        progress(0.08, "Listening to the speech")
        try:
            tr = transcribe.transcribe(main["path"], p.get("language", "auto"),
                                       progress=lambda f: progress(0.08 + 0.9 * f, "Writing down every word"))
        finally:
            transcribe.release()
    else:
        tr = {"language": "en", "words": [], "duration": main["info"]["duration"], "segments": []}
    tr["duration"] = main["info"]["duration"]
    p = load(pid) | {"clips": p["clips"]}
    p["transcript"] = tr
    p["status"] = "ready"
    save(p)
    return {"words": len(tr["words"]), "language": tr["language"]}


def do_render(pid, style, aspect, note="", progress=None):
    p = load(pid)
    if not p.get("transcript"):
        raise ValueError("The footage is still being transcribed.")
    style = styles.clamp_style(styles.complete(style))
    n = len(p["renders"]) + 1
    out_dir = os.path.join(pdir(pid), "renders")
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, f"v{n}_{aspect.replace(':', 'x')}.mp4")
    work = os.path.join(TMP, f"{pid}_{n}")
    try:
        edit = render.render(p, style, aspect, work, out, progress)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    render.thumbnail(out, out[:-4] + ".jpg", t=min(1.0, edit["duration"] / 3))
    p = load(pid)
    p["style"] = style
    p["aspect"] = aspect
    p["edit"] = {"duration": edit["duration"], "intervals": [{k: iv[k] for k in ("s", "e", "out_s", "out_e")}
                                                             for iv in edit["intervals"]],
                 "shots": len(edit["shots"]), "words": [{k: w[k] for k in ("i", "w", "s", "e")} for w in edit["words"]]}
    r = {"n": n, "file": os.path.basename(out), "aspect": aspect, "style": style["name"],
         "duration": round(edit["duration"], 2), "shots": len(edit["shots"]), "note": note, "at": int(time.time())}
    p["renders"].append(r)
    save(p)
    return r


def apply_command(pid, text, playhead=None, progress=None):
    p = load(pid)
    if not p.get("style") or not p.get("edit"):
        raise ValueError("Make the first edit before asking for changes.")
    edit = plan_edit(p)
    style, edits, aspect, notes, ok = commands.apply(text, p, p["style"], edit, playhead, p.get("aspect", "9:16"))
    if not ok:
        try:
            from . import llm
            res = llm.interpret(text, p, p["style"], edit, playhead, p.get("aspect", "9:16"))
        except Exception as e:  # no key or the model failed: say what is understood
            res = None
        if res:
            style, edits, aspect, notes = res
            ok = True
    if not ok:
        raise ValueError("I did not understand that change. Try for example: “faster”, “bigger captions”, "
                         "“remove 0:10 to 0:14”, “remove the part where I say ‘…’”, “no music”, “warmer”, “square”.")
    p["edits"] = edits
    p["history"].append({"text": text, "notes": notes, "at": int(time.time()), "playhead": playhead})
    save(p)
    r = do_render(pid, style, aspect, note=text, progress=progress)
    r["notes"] = notes
    return r


def plan_edit(p):
    """The current edit's timeline (for mapping the player's time back to the footage)."""
    st = styles.clamp_style(styles.complete(p["style"]))
    beats = music.beat_grid(p["edit"]["duration"] + 1, st["music"]["bpm"]) if st["music"]["enabled"] else None
    return plan.build(p, st, beats)


def analyze_reference(path, name, progress=None):
    try:
        st = analyze.analyze(path, name=name, progress=progress)
    finally:
        # the style keeps only numbers; the reference itself is never stored
        try:
            os.remove(path)
        except OSError:
            pass
    return st


def youtube_style(url, taps, answers, name, progress=None):
    progress(0.3, "Reading the video's public details")
    st, meta = youtube.style_from_link(url, taps, answers, name)
    return {"style": st, "meta": meta}


def update_words(pid, removed=None, restored=None, text=None):
    p = load(pid)
    e = p["edits"]
    rem = set(e.get("removed_words", []))
    rem |= set(removed or [])
    rem -= set(restored or [])
    e["removed_words"] = sorted(rem)
    if restored:
        # a restored word also leaves any removed time range it sat in
        words = {w["i"]: w for w in p["transcript"]["words"]}
        keep = []
        for a, b in e.get("removed_ranges", []):
            if not any(a <= (words[i]["s"] + words[i]["e"]) / 2 <= b for i in restored if i in words):
                keep.append([a, b])
        e["removed_ranges"] = keep
    for k, v in (text or {}).items():
        e.setdefault("text", {})[str(k)] = v
    save(p)
    return p
