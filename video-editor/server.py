"""AI Video Editor: the web app. Run `./run.sh`, then open http://localhost:8765"""
from __future__ import annotations

import os
import shutil
import uuid

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from editor import project as P
from editor import styles

ROOT = os.path.dirname(os.path.abspath(__file__))
MAX_UPLOAD = int(os.environ.get("VE_MAX_UPLOAD_MB", "4000")) * 1024 * 1024
VIDEO_EXT = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mts", ".3gp"}

app = FastAPI(title="AI Video Editor")

# The home page is at /, the client dashboard at /app, the Super Admin at /admin, and the video editor
# (a side tool, Super Admin only, with its own /api/ routes) at /editor.
from reels import api as reels_api, db as reels_db, pipeline as reels_pipeline

app.include_router(reels_api.router)
reels_db.init()


@app.on_event("startup")
def _start_reels():
    reels_pipeline.start()


@app.middleware("http")
async def _editor_is_admin_only(request, call_next):
    path = request.url.path
    if (path.startswith("/editor") or path.startswith("/api/")) and not path.startswith("/api/r/") \
            and path != "/api/health":
        u = reels_db.session_user(request.cookies.get(reels_api.COOKIE))
        if not u or u["role"] != "admin":
            if path.startswith("/editor") and request.method == "GET":
                from fastapi.responses import RedirectResponse
                return RedirectResponse("/admin/#login")
            return JSONResponse({"detail": "Sign in as the Super Admin."}, status_code=401)
    return await call_next(request)
os.makedirs(P.TMP, exist_ok=True)


async def _save_upload(f: UploadFile) -> str:
    ext = os.path.splitext(f.filename or "")[1].lower()
    if ext not in VIDEO_EXT:
        raise HTTPException(400, f"{f.filename}: upload a video file ({', '.join(sorted(VIDEO_EXT))}).")
    dst = os.path.join(P.TMP, uuid.uuid4().hex + ext)
    size = 0
    with open(dst, "wb") as out:
        while chunk := await f.read(1 << 20):
            size += len(chunk)
            if size > MAX_UPLOAD:
                out.close()
                os.remove(dst)
                raise HTTPException(413, "That file is too large.")
            out.write(chunk)
    return dst


def _job_view(j):
    if not j:
        raise HTTPException(404, "No such job")
    return {k: j[k] for k in ("id", "kind", "status", "progress", "message", "result", "error")}


def _project(pid):
    try:
        return P.load(pid)
    except (KeyError, FileNotFoundError):
        raise HTTPException(404, "No such project")


# ---------- projects ----------
@app.post("/api/projects")
async def create_project(files: list[UploadFile] = File(...), language: str = Form("auto")):
    if not files:
        raise HTTPException(400, "Upload at least one clip.")
    saved = [(f.filename or "clip.mp4", await _save_upload(f)) for f in files]
    try:
        p, j = P.create(saved, language if language in ("auto", "en", "bn") else "auto")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"project": P.public(p), "job": _job_view(j)}


@app.get("/api/projects/{pid}")
def get_project(pid: str):
    return P.public(_project(pid))


class RenderReq(BaseModel):
    style_id: str | None = None
    style: dict | None = None
    aspect: str = "9:16"


@app.post("/api/projects/{pid}/render")
def render(pid: str, req: RenderReq):
    _project(pid)
    if req.style:
        st = styles.complete(req.style)
    elif req.style_id:
        try:
            st = styles.get_style(req.style_id)
        except KeyError:
            raise HTTPException(404, "No such style")
    else:
        raise HTTPException(400, "Pick a style.")
    return _job_view(P.job("render", P.do_render, pid, st, req.aspect, f"Edited in {st['name']}"))


class CommandReq(BaseModel):
    text: str
    playhead: float | None = None


@app.post("/api/projects/{pid}/command")
def command(pid: str, req: CommandReq):
    _project(pid)
    if not req.text.strip():
        raise HTTPException(400, "Say what to change.")
    return _job_view(P.job("command", P.apply_command, pid, req.text.strip()[:500], req.playhead))


class WordsReq(BaseModel):
    removed: list[int] = []
    restored: list[int] = []
    text: dict[str, str] = {}


@app.patch("/api/projects/{pid}/words")
def words(pid: str, req: WordsReq):
    _project(pid)
    return P.public(P.update_words(pid, req.removed, req.restored, req.text))


@app.get("/api/projects/{pid}/renders/{name}")
def get_render(pid: str, name: str, download: int = 0):
    p = _project(pid)
    if not any(r["file"] == name or r["file"][:-4] + ".jpg" == name for r in p["renders"]):
        raise HTTPException(404, "No such file")
    path = os.path.join(P.pdir(pid), "renders", name)
    if not os.path.exists(path):
        raise HTTPException(404, "No such file")
    if download:
        return FileResponse(path, filename=f"edit_{pid}_{name}", media_type="video/mp4")
    return FileResponse(path)


@app.get("/api/projects/{pid}/source")
def source(pid: str):
    p = _project(pid)
    return FileResponse(p["clips"][0]["path"])


@app.get("/api/jobs/{jid}")
def get_job(jid: str):
    return _job_view(P.get_job(jid))


# ---------- styles ----------
@app.get("/api/styles")
def list_styles():
    return styles.list_styles()


class SaveStyleReq(BaseModel):
    style: dict
    name: str


@app.post("/api/styles")
def save_style(req: SaveStyleReq):
    return styles.save_style(req.style, req.name)


@app.delete("/api/styles/{sid}")
def delete_style(sid: str):
    if not styles.delete_style(sid):
        raise HTTPException(404, "Only your own saved styles can be deleted.")
    return {"ok": True}


# ---------- references ----------
@app.post("/api/references/upload")
async def reference_upload(file: UploadFile = File(...), name: str = Form("")):
    path = await _save_upload(file)
    nm = name.strip() or f"Like {os.path.splitext(file.filename or 'reference')[0][:40]}"
    return _job_view(P.job("reference", P.analyze_reference, path, nm))


class YoutubeReq(BaseModel):
    url: str
    taps: list[float] = []
    answers: dict = {}
    name: str | None = None


@app.post("/api/references/youtube")
def reference_youtube(req: YoutubeReq):
    from editor import youtube
    if not youtube.video_id(req.url):
        raise HTTPException(400, "That does not look like a YouTube link.")
    return _job_view(P.job("youtube", P.youtube_style, req.url, req.taps, req.answers, req.name))


@app.get("/api/youtube/id")
def youtube_id(url: str):
    from editor import youtube
    vid = youtube.video_id(url)
    if not vid:
        raise HTTPException(400, "That does not look like a YouTube link.")
    return {"id": vid, "embed": f"https://www.youtube-nocookie.com/embed/{vid}?enablejsapi=1&playsinline=1",
            "is_short": "/shorts/" in url}


@app.get("/api/health")
def health():
    from editor import llm, transcribe
    d, size = transcribe._whisper_dir()
    return {"whisper": size, "parakeet": bool(transcribe._parakeet_dir()), "claude": llm.available(),
            "ffmpeg": bool(shutil.which("ffmpeg"))}


@app.get("/app", include_in_schema=False)
def _app_slash():
    from fastapi.responses import RedirectResponse
    return RedirectResponse("/app/")


@app.get("/admin", include_in_schema=False)
def _admin_slash():
    from fastapi.responses import RedirectResponse
    return RedirectResponse("/admin/")


@app.get("/editor", include_in_schema=False)
def _editor_slash():
    from fastapi.responses import RedirectResponse
    return RedirectResponse("/editor/")


app.mount("/fonts", StaticFiles(directory=os.path.join(ROOT, "fonts")), name="fonts")
app.mount("/editor", StaticFiles(directory=os.path.join(ROOT, "web"), html=True), name="editor")
app.mount("/app", StaticFiles(directory=os.path.join(ROOT, "studio"), html=True), name="app")
app.mount("/admin", StaticFiles(directory=os.path.join(ROOT, "studio"), html=True), name="admin")
app.mount("/", StaticFiles(directory=os.path.join(ROOT, "site"), html=True), name="site")
