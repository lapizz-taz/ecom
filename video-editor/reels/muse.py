"""AI video clips from Meta's Muse video model (MetaMuse), set up in Super Admin → Settings.

The request shape is kept configurable because the API's documentation could not be checked from where
this was written: by default it sends POST {base}/videos with the model, a prompt, the product photo's link,
9:16 and the seconds; reads the job id; polls GET {base}/videos/{id} until it is done; downloads the video.
Field names in the answer are looked for in the usual places (id / video.id, status / state, url /
video_url / output[0].url / data[0].url). "Test connection" in Super Admin makes one clip to prove it.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request

from . import db


class MuseError(Exception):
    pass


def config():
    return {
        "base": (db.get_setting("muse_base_url") or "").rstrip("/"),
        "key": db.get_setting("muse_api_key") or "",
        "model": db.get_setting("muse_model") or "muse-video-2.0",
        "mode": db.get_setting("muse_mode") or "off",
        "clips": max(0, min(50, int(db.get_setting("muse_clips") or 10))),
        "seconds": max(2, min(10, int(db.get_setting("muse_seconds") or 5))),
    }


def enabled():
    c = config()
    return bool(c["key"] and c["base"] and c["mode"] != "off" and c["clips"] > 0)


def _req(method, url, key, body=None, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as e:
        msg = e.read()[:400].decode("utf-8", "replace")
        raise MuseError(f"MetaMuse answered HTTP {e.code}: {msg}") from None
    except urllib.error.URLError as e:
        raise MuseError(f"Could not reach MetaMuse at {url}: {e.reason}") from None
    try:
        return json.loads(raw)
    except ValueError:
        raise MuseError("MetaMuse did not answer with JSON.") from None


def _dig(d, *paths):
    for p in paths:
        cur = d
        for k in p.split("."):
            if isinstance(cur, list):
                cur = cur[int(k)] if k.isdigit() and len(cur) > int(k) else None
            elif isinstance(cur, dict):
                cur = cur.get(k)
            else:
                cur = None
            if cur is None:
                break
        if cur not in (None, ""):
            return cur
    return None


def generate(prompt, image_url, out_path, aspect="9:16", progress=lambda m: None, max_wait=900):
    c = config()
    if not c["key"]:
        raise MuseError("No MetaMuse API key (Super Admin → Settings).")
    body = {"model": c["model"], "prompt": prompt, "aspect_ratio": aspect, "duration": c["seconds"]}
    if image_url:
        body["image_url"] = image_url
    job = _req("POST", c["base"] + "/videos", c["key"], body)
    url = _dig(job, "video_url", "url", "output.0.url", "data.0.url", "video.url")
    jid = _dig(job, "id", "video.id", "data.id", "job_id")
    t0 = time.time()
    while not url:
        if not jid:
            raise MuseError(f"MetaMuse gave no job id: {json.dumps(job)[:300]}")
        if time.time() - t0 > max_wait:
            raise MuseError("MetaMuse took too long (15 minutes).")
        time.sleep(5)
        job = _req("GET", f"{c['base']}/videos/{jid}", c["key"])
        st = str(_dig(job, "status", "state", "video.status") or "").lower()
        if st in ("failed", "error", "cancelled", "canceled", "rejected"):
            raise MuseError(f"MetaMuse could not make the clip: {_dig(job, 'error.message', 'error', 'message') or st}")
        url = _dig(job, "video_url", "url", "output.0.url", "data.0.url", "video.url", "result.url")
        progress(f"MetaMuse: {st or 'working'}")
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {c['key']}"} if c["base"] in url else {})
    with urllib.request.urlopen(req, timeout=300) as r, open(out_path, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    return out_path
