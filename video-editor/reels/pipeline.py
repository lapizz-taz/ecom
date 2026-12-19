"""The work behind one product link: fetch the site → write the scripts → (MetaMuse clips) → render reels.

Runs in background threads inside the server. Everything it does is written to the database, so after a
restart the reels still waiting are picked up again.
"""
from __future__ import annotations

import os
import queue
import shutil
import threading
import time
import traceback

from . import compose, db, muse, scrape, writer

_projects: "queue.Queue[int]" = queue.Queue()
_started = False
_wake = threading.Event()


def project_dir(pid):
    return os.path.join(db.REELS_DIR, f"p{pid}")


def reel_paths(pid, n):
    d = project_dir(pid)
    return {"full": os.path.join(d, "full", f"reel-{n:02d}.mp4"),
            "preview": os.path.join(d, "preview", f"reel-{n:02d}.mp4"),
            "poster": os.path.join(d, "poster", f"reel-{n:02d}.jpg"),
            "poster_blur": os.path.join(d, "poster", f"reel-{n:02d}-blur.jpg")}


def _status(pid, status, message=""):
    db.run("update projects set status=?, message=? where id=?", (status, message, pid))


def _workers():
    v = os.environ.get("VE_REEL_WORKERS")
    if v:
        return max(1, int(v))
    try:
        from editor import transcribe
        return max(1, min(4, transcribe.render_jobs()))
    except Exception:  # noqa: BLE001
        return 1


def start():
    global _started
    if _started:
        return
    _started = True
    db.init()
    db.run("update reels set status='queued' where status='rendering'")
    for p in db.q("select id from projects where status in ('new','fetching','writing','ai_clips')"):
        _projects.put(p["id"])
    threading.Thread(target=_project_loop, daemon=True, name="reels-projects").start()
    for i in range(_workers()):
        threading.Thread(target=_render_loop, daemon=True, name=f"reels-render-{i}").start()


def submit(pid):
    _projects.put(pid)


# ---------------- projects ----------------
def _project_loop():
    while True:
        pid = _projects.get()
        try:
            prepare(pid)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            _status(pid, "error", str(e)[:500])
        finally:
            _wake.set()


def prepare(pid):
    p = db.one("select * from projects where id=?", (pid,))
    if not p:
        return
    d = project_dir(pid)
    os.makedirs(d, exist_ok=True)
    _status(pid, "fetching", "Reading the product page…")
    try:
        data = scrape.scrape(p["url"])
    except scrape.ScrapeError as e:
        raise RuntimeError(str(e)) from None
    prod = data["product"]
    if not prod.get("images"):
        raise RuntimeError("No product photos were found on that page. Paste the link of one product's page.")
    _status(pid, "fetching", f"Downloading {min(len(prod['images']), 10)} photos…")
    imgs = scrape.download_images(prod["images"], os.path.join(d, "img"))
    if not imgs:
        raise RuntimeError("The product photos could not be downloaded.")
    prod["images_local"] = imgs
    db.run("update projects set title=?, data=? where id=?", (prod.get("title") or p["url"], db.jdump(data), pid))

    _status(pid, "writing", f"Writing {p['count']} reel scripts…")
    scripts, who = writer.write_scripts(data, p["count"], p["lang"])
    # reels already made from the same script (a free try that became the full set) are kept
    keep = {r["n"]: r for r in db.q("select id, n, script from reels where project_id=? and status='done'", (pid,))}
    now = time.time()
    kept = set()
    for s in scripts:
        old = keep.get(s["n"])
        if old and db.jload(old["script"], {}).get("scenes") == s.get("scenes"):
            kept.add(old["id"])
            continue
        if old:
            db.run("delete from reels where id=?", (old["id"],))
        db.run("delete from reels where project_id=? and n=? and status!='done'", (pid, s["n"]))
        db.run("insert into reels(project_id,n,script,status,created) values(?,?,?,?,?)",
               (pid, s["n"], db.jdump(s), "waiting", now))
    db.run(f"delete from reels where project_id=? and n>?", (pid, len(scripts)))
    db.run("update projects set writer=? where id=?", (who, pid))

    trial = db.one("select trial from projects where id=?", (pid,))["trial"]
    if muse.enabled() and (not trial or db.get_setting("muse_for_trials") == "1"):
        try:
            make_clips(pid, data, scripts)
        except muse.MuseError as e:
            db.run("update projects set message=? where id=?", (f"MetaMuse: {e} Using the product photos.", pid))
    db.run("update reels set status='queued' where project_id=? and status='waiting'", (pid,))
    _status(pid, "rendering", "Making the videos…")


def make_clips(pid, data, scripts):
    c = muse.config()
    prod = data["product"]
    out = os.path.join(project_dir(pid), "ai")
    os.makedirs(out, exist_ok=True)
    angles = []
    for s in scripts:
        if s["angle"] not in [a["angle"] for a in angles]:
            angles.append(s)
    made = 0
    for k in range(c["clips"]):
        path = os.path.join(out, f"clip-{k:02d}.mp4")
        if os.path.exists(path) and os.path.getsize(path) > 10000:
            made += 1
            continue
        s = angles[k % len(angles)] if angles else scripts[0]
        img = prod["images"][k % len(prod["images"])]
        _status(pid, "ai_clips", f"MetaMuse clip {k + 1} of {c['clips']}…")
        muse.generate(s["prompt"], img, path, aspect=db.one("select aspect from projects where id=?", (pid,))["aspect"],
                      progress=lambda m, k=k: _status(pid, "ai_clips", f"Clip {k + 1} of {c['clips']}: {m}"))
        made += 1
    return made


def clips_for(pid, script):
    """Which scenes of this reel use a MetaMuse clip."""
    d = os.path.join(project_dir(pid), "ai")
    if not os.path.isdir(d):
        return {}
    files = sorted(os.path.join(d, f) for f in os.listdir(d) if f.endswith(".mp4"))
    if not files:
        return {}
    mode = muse.config()["mode"]
    n = int(script.get("n", 1))
    if mode == "all":
        return {i: files[(n + i) % len(files)] for i, _ in enumerate(script["scenes"])}
    return {0: files[n % len(files)]}


# ---------------- reels ----------------
def _claim():
    with db._lock:
        r = db.one("select r.*, p.aspect, p.data from reels r join projects p on p.id=r.project_id "
                   "where r.status='queued' order by r.project_id, r.n limit 1")
        if r:
            db.run("update reels set status='rendering' where id=?", (r["id"],))
        return r


def _render_loop():
    while True:
        r = _claim()
        if not r:
            _wake.wait(5)
            _wake.clear()
            continue
        try:
            render_reel(r)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            db.run("update reels set status='error', error=? where id=?", (str(e)[:500], r["id"]))
        _finish_project(r["project_id"])


def render_reel(r):
    data = db.jload(r["data"], {})
    script = db.jload(r["script"], {})
    imgs = [p for p in data["product"].get("images_local", []) if os.path.exists(p)]
    if not imgs:
        raise RuntimeError("The product photos are missing; press Retry on the project.")
    paths = reel_paths(r["project_id"], r["n"])
    for k in paths.values():
        os.makedirs(os.path.dirname(k), exist_ok=True)
    clips = clips_for(r["project_id"], script)
    brand = data.get("product", {}).get("brand") or data.get("store", {}).get("name") or ""
    work = os.path.join(project_dir(r["project_id"]), "work")
    total = compose.render(script, imgs, paths["full"], r["aspect"], brand, clips, work, threads=2)
    compose.preview(paths["full"], paths["preview"], r["aspect"], db.get_setting("watermark") or "PREVIEW")
    compose.poster(paths["full"], paths["poster"], min(1.0, total / 3), paths["poster_blur"])
    db.run("update reels set status='done', error='', duration=?, provider=?, done=? where id=?",
           (round(total, 2), "metamuse" if clips else "photos", time.time(), r["id"]))


def _finish_project(pid):
    left = db.one("select count(*) c from reels where project_id=? and status in ('queued','rendering','waiting')", (pid,))
    if left and left["c"] == 0:
        p = db.one("select status from projects where id=?", (pid,))
        if p and p["status"] == "rendering":
            bad = db.one("select count(*) c from reels where project_id=? and status='error'", (pid,))["c"]
            _status(pid, "done", f"{bad} reels failed; press Retry on them." if bad else "")


def rerender(reel_id, new_script=None):
    if new_script is not None:
        db.run("update reels set script=? where id=?", (db.jdump(new_script), reel_id))
    db.run("update reels set status='queued', error='' where id=?", (reel_id,))
    r = db.one("select project_id from reels where id=?", (reel_id,))
    db.run("update projects set status='rendering' where id=? and status='done'", (r["project_id"],))
    _wake.set()


def delete_project(pid):
    db.run("delete from reels where project_id=?", (pid,))
    db.run("delete from projects where id=?", (pid,))
    shutil.rmtree(project_dir(pid), ignore_errors=True)
