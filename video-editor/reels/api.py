"""HTTP API of the reels app (/api/r/…): sign-in, clients, plans, subscriptions, projects, reels, settings."""
from __future__ import annotations

import os
import re
import tempfile
import time
import zipfile

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

from . import compose, db, muse, pipeline, writer

COOKIE = "rs_session"
router = APIRouter(prefix="/api/r")
_fails: dict[str, list[float]] = {}


# ---------------- who is asking ----------------
def current(request: Request):
    return db.session_user(request.cookies.get(COOKIE))


def user(request: Request):
    u = current(request)
    if not u:
        raise HTTPException(401, "Please sign in.")
    return u


def admin(u=Depends(user)):
    if u["role"] != "admin":
        raise HTTPException(403, "Only the Super Admin can do that.")
    return u


def _set_cookie(resp: Response, token, request: Request):
    secure = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    resp.set_cookie(COOKIE, token, max_age=db.SESSION_DAYS * 86400, httponly=True, samesite="lax", secure=secure)


def _public(u):
    if not u:
        return None
    u = {k: u[k] for k in ("id", "email", "name", "role", "company", "phone")}
    if u["role"] == "client":
        s = db.active_subscription(u["id"])
        u["subscription"] = s and {"plan": s["plan_name"], "ends": s["ends"], "reels": s["plan_reels"]}
    return u


EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _check_new(email, password):
    if not EMAIL.match(email or ""):
        raise HTTPException(400, "Type a real e-mail address.")
    if len(password or "") < 8:
        raise HTTPException(400, "The password needs at least 8 characters.")
    if db.one("select 1 from users where lower(email)=lower(?)", (email,)):
        raise HTTPException(400, "There is already an account with that e-mail.")


# ---------------- sign-in ----------------
class SetupReq(BaseModel):
    email: str
    name: str = ""
    password: str


class LoginReq(BaseModel):
    email: str
    password: str


@router.get("/me")
def me(request: Request):
    has_admin = db.one("select 1 from users where role='admin' limit 1")
    return {"user": _public(current(request)), "setup_needed": not has_admin,
            "brand": db.get_setting("brand"), "pay_note": db.get_setting("pay_note")}


@router.post("/setup")
def setup(req: SetupReq, request: Request, response: Response):
    with db._lock:
        if db.one("select 1 from users where role='admin' limit 1"):
            raise HTTPException(400, "The Super Admin is already set up. Sign in instead.")
        _check_new(req.email, req.password)
        uid = db.run("insert into users(email,name,role,pw,created) values(?,?,?,?,?)",
                     (req.email.strip().lower(), req.name.strip() or "Admin", "admin", db.hash_pw(req.password), time.time()))
    _set_cookie(response, db.new_session(uid), request)
    return {"ok": True}


@router.post("/login")
def login(req: LoginReq, request: Request, response: Response):
    ip = request.client.host if request.client else "?"
    recent = [t for t in _fails.get(ip, []) if t > time.time() - 600]
    if len(recent) >= 10:
        raise HTTPException(429, "Too many tries. Wait 10 minutes.")
    u = db.one("select * from users where lower(email)=lower(?)", (req.email.strip(),))
    if not u or not db.check_pw(req.password, u["pw"]):
        _fails[ip] = recent + [time.time()]
        raise HTTPException(400, "Wrong e-mail or password.")
    _fails.pop(ip, None)
    _set_cookie(response, db.new_session(u["id"]), request)
    return {"ok": True}


@router.post("/logout")
def logout(request: Request, response: Response):
    db.end_session(request.cookies.get(COOKIE, ""))
    response.delete_cookie(COOKIE)
    return {"ok": True}


class PasswordReq(BaseModel):
    old: str
    new: str


@router.post("/password")
def change_password(req: PasswordReq, u=Depends(user)):
    row = db.one("select pw from users where id=?", (u["id"],))
    if not db.check_pw(req.old, row["pw"]):
        raise HTTPException(400, "The current password is wrong.")
    if len(req.new) < 8:
        raise HTTPException(400, "The new password needs at least 8 characters.")
    db.run("update users set pw=? where id=?", (db.hash_pw(req.new), u["id"]))
    return {"ok": True}


# ---------------- clients ----------------
class ClientReq(BaseModel):
    email: str
    name: str = ""
    company: str = ""
    phone: str = ""
    password: str


class ClientEdit(BaseModel):
    name: str | None = None
    company: str | None = None
    phone: str | None = None
    password: str | None = None


def _client_rows():
    rows = db.q("select id,email,name,company,phone,created from users where role='client' order by created desc")
    for r in rows:
        s = db.active_subscription(r["id"])
        r["subscription"] = s and {"plan": s["plan_name"], "ends": s["ends"]}
        c = db.one("select count(*) n, (select count(*) from reels x join projects y on y.id=x.project_id "
                   "where y.client_id=? and x.status='done') reels from projects where client_id=?", (r["id"], r["id"]))
        r["projects"], r["reels"] = c["n"], c["reels"]
    return rows


@router.get("/clients")
def clients(_=Depends(admin)):
    return _client_rows()


@router.post("/clients")
def add_client(req: ClientReq, _=Depends(admin)):
    _check_new(req.email, req.password)
    uid = db.run("insert into users(email,name,company,phone,role,pw,created) values(?,?,?,?,?,?,?)",
                 (req.email.strip().lower(), req.name.strip(), req.company.strip(), req.phone.strip(), "client",
                  db.hash_pw(req.password), time.time()))
    return {"id": uid}


@router.patch("/clients/{cid}")
def edit_client(cid: int, req: ClientEdit, _=Depends(admin)):
    if not db.one("select 1 from users where id=? and role='client'", (cid,)):
        raise HTTPException(404, "No such client")
    for k in ("name", "company", "phone"):
        v = getattr(req, k)
        if v is not None:
            db.run(f"update users set {k}=? where id=?", (v.strip(), cid))
    if req.password:
        if len(req.password) < 8:
            raise HTTPException(400, "The password needs at least 8 characters.")
        db.run("update users set pw=? where id=?", (db.hash_pw(req.password), cid))
        db.run("delete from sessions where user_id=?", (cid,))
    return {"ok": True}


@router.delete("/clients/{cid}")
def delete_client(cid: int, _=Depends(admin)):
    for p in db.q("select id from projects where client_id=?", (cid,)):
        pipeline.delete_project(p["id"])
    db.run("delete from subscriptions where user_id=?", (cid,))
    db.run("delete from sessions where user_id=?", (cid,))
    db.run("delete from users where id=? and role='client'", (cid,))
    return {"ok": True}


# ---------------- plans and subscriptions ----------------
class PlanReq(BaseModel):
    name: str
    price: float
    days: int = 30
    reels: int = 0
    active: bool = True


@router.get("/plans")
def plans(u=Depends(user)):
    sql = "select * from plans" + ("" if u["role"] == "admin" else " where active=1") + " order by price"
    return db.q(sql)


@router.post("/plans")
def add_plan(req: PlanReq, _=Depends(admin)):
    return {"id": db.run("insert into plans(name,price,days,reels,active) values(?,?,?,?,?)",
                         (req.name.strip(), req.price, max(1, req.days), max(0, req.reels), int(req.active)))}


@router.patch("/plans/{pid}")
def edit_plan(pid: int, req: PlanReq, _=Depends(admin)):
    db.run("update plans set name=?,price=?,days=?,reels=?,active=? where id=?",
           (req.name.strip(), req.price, max(1, req.days), max(0, req.reels), int(req.active), pid))
    return {"ok": True}


@router.delete("/plans/{pid}")
def delete_plan(pid: int, _=Depends(admin)):
    db.run("update plans set active=0 where id=?", (pid,))
    return {"ok": True}


class SubReq(BaseModel):
    plan_id: int
    days: int | None = None
    amount: float | None = None
    method: str = ""
    note: str = ""


@router.get("/clients/{cid}/subscriptions")
def subs(cid: int, _=Depends(admin)):
    return db.q("select s.*, p.name plan_name from subscriptions s left join plans p on p.id=s.plan_id "
                "where s.user_id=? order by s.created desc", (cid,))


@router.post("/clients/{cid}/subscriptions")
def add_sub(cid: int, req: SubReq, _=Depends(admin)):
    plan = db.one("select * from plans where id=?", (req.plan_id,))
    if not plan or not db.one("select 1 from users where id=? and role='client'", (cid,)):
        raise HTTPException(404, "No such plan or client")
    cur = db.active_subscription(cid)
    start = cur["ends"] if cur else time.time()          # paying early adds the time after the current period
    days = req.days or plan["days"]
    return {"id": db.run("insert into subscriptions(user_id,plan_id,starts,ends,amount,method,note,created) "
                         "values(?,?,?,?,?,?,?,?)", (cid, plan["id"], start, start + days * 86400,
                                                       plan["price"] if req.amount is None else req.amount,
                                                       req.method.strip(), req.note.strip(), time.time()))}


@router.delete("/subscriptions/{sid}")
def delete_sub(sid: int, _=Depends(admin)):
    db.run("delete from subscriptions where id=?", (sid,))
    return {"ok": True}


# ---------------- projects ----------------
class ProjectReq(BaseModel):
    url: str
    client_id: int | None = None
    lang: str = "en"
    count: int = 50
    aspect: str = "9:16"


def _project_row(pid, u):
    p = db.one("select p.*, u.name client_name, u.company client_company from projects p "
               "left join users u on u.id=p.client_id where p.id=?", (pid,))
    if not p or (u["role"] != "admin" and p["client_id"] != u["id"]):
        raise HTTPException(404, "No such project")
    return p


def _summary(p):
    data = db.jload(p.pop("data", None), {}) or {}
    prod = data.get("product", {})
    p["product"] = {k: prod.get(k) for k in ("title", "price", "compare_at", "currency", "brand", "features", "images")}
    p["store"] = {k: (data.get("store") or {}).get(k) for k in ("name", "domain", "audience", "sells")}
    c = db.q("select status, count(*) n from reels where project_id=? group by status", (p["id"],))
    p["counts"] = {r["status"]: r["n"] for r in c}
    first = db.one("select id from reels where project_id=? and status='done' order by n limit 1", (p["id"],))
    p["poster"] = first and f"/api/r/reels/{first['id']}/poster"
    return p


@router.get("/projects")
def projects(u=Depends(user)):
    sql = ("select p.*, u.name client_name, u.company client_company from projects p left join users u on u.id=p.client_id")
    rows = db.q(sql + " order by p.created desc") if u["role"] == "admin" else \
        db.q(sql + " where p.client_id=? order by p.created desc", (u["id"],))
    return [_summary(p) for p in rows]


@router.post("/projects")
def new_project(req: ProjectReq, _=Depends(admin)):
    url = req.url.strip()
    if not re.match(r"^https?://", url):
        url = "https://" + url
    if req.client_id and not db.one("select 1 from users where id=? and role='client'", (req.client_id,)):
        raise HTTPException(400, "No such client")
    if req.aspect not in compose.SIZES:
        raise HTTPException(400, "Choose 9:16, 1:1, 4:5 or 16:9.")
    lang = req.lang if req.lang in ("en", "banglish", "bn") else "en"
    pid = db.run("insert into projects(client_id,url,lang,count,aspect,status,created) values(?,?,?,?,?,?,?)",
                 (req.client_id, url, lang, max(1, min(100, req.count)), req.aspect, "new", time.time()))
    pipeline.submit(pid)
    return {"id": pid}


@router.get("/projects/{pid}")
def project(pid: int, u=Depends(user)):
    p = _summary(_project_row(pid, u))
    reels = db.q("select id,n,status,error,duration,provider,script from reels where project_id=? order by n", (pid,))
    for r in reels:
        s = db.jload(r.pop("script"), {})
        r.update({"hook": s.get("hook"), "look": s.get("look"), "angle": s.get("angle"), "caption": s.get("caption"),
                  "hashtags": s.get("hashtags"), "scenes": s.get("scenes") if u["role"] == "admin" else None})
    p["reels"] = reels
    p["can_download"] = _can_download(u)
    return p


@router.post("/projects/{pid}/retry")
def retry(pid: int, _=Depends(admin)):
    p = db.one("select status from projects where id=?", (pid,))
    if not p:
        raise HTTPException(404, "No such project")
    if p["status"] == "error" or not db.one("select 1 from reels where project_id=?", (pid,)):
        db.run("update projects set status='new', message='' where id=?", (pid,))
        pipeline.submit(pid)
    else:
        for r in db.q("select id from reels where project_id=? and status='error'", (pid,)):
            pipeline.rerender(r["id"])
    return {"ok": True}


class AssignReq(BaseModel):
    client_id: int | None


@router.patch("/projects/{pid}")
def assign(pid: int, req: AssignReq, _=Depends(admin)):
    db.run("update projects set client_id=? where id=?", (req.client_id, pid))
    return {"ok": True}


@router.delete("/projects/{pid}")
def delete_project(pid: int, _=Depends(admin)):
    pipeline.delete_project(pid)
    return {"ok": True}


class SceneEdit(BaseModel):
    scenes: list[dict] | None = None
    look: str | None = None


@router.post("/reels/{rid}/rerender")
def rerender(rid: int, req: SceneEdit, _=Depends(admin)):
    r = db.one("select script from reels where id=?", (rid,))
    if not r:
        raise HTTPException(404, "No such reel")
    s = db.jload(r["script"], {})
    if req.scenes:
        s["scenes"] = [{k: sc.get(k) for k in ("text", "sub", "role", "image") if sc.get(k) is not None}
                       for sc in req.scenes if (sc.get("text") or "").strip()]
        if not s["scenes"]:
            raise HTTPException(400, "A reel needs at least one scene with words.")
        s["hook"] = s["scenes"][0]["text"]
    if req.look in compose.LOOKS:
        s["look"] = req.look
        s["music"] = dict(zip(("genre", "bpm"), writer.MUSIC[req.look]))
    pipeline.rerender(rid, s)
    return {"ok": True}


# ---------------- files ----------------
def _can_download(u):
    if u["role"] == "admin":
        return True
    return bool(db.active_subscription(u["id"]))


def _reel(rid, u):
    r = db.one("select r.*, p.client_id from reels r join projects p on p.id=r.project_id where r.id=?", (rid,))
    if not r or (u["role"] != "admin" and r["client_id"] != u["id"]):
        raise HTTPException(404, "No such reel")
    return r


def _file(path, media, name=None):
    if not os.path.exists(path):
        raise HTTPException(404, "Not made yet")
    return FileResponse(path, media_type=media, filename=name,
                        headers={"Cache-Control": "private, max-age=300"})


@router.get("/reels/{rid}/preview")
def preview(rid: int, u=Depends(user)):
    r = _reel(rid, u)
    paths = pipeline.reel_paths(r["project_id"], r["n"])
    # paying clients and the admin watch the real file; everyone else the watermarked preview
    return _file(paths["full"] if _can_download(u) else paths["preview"], "video/mp4")


@router.get("/reels/{rid}/poster")
def poster(rid: int, u=Depends(user)):
    r = _reel(rid, u)
    return _file(pipeline.reel_paths(r["project_id"], r["n"])["poster"], "image/jpeg")


def _slug(s):
    return re.sub(r"[^a-z0-9]+", "-", (s or "reel").lower()).strip("-")[:40] or "reel"


@router.get("/reels/{rid}/download")
def download(rid: int, u=Depends(user)):
    r = _reel(rid, u)
    if not _can_download(u):
        raise HTTPException(402, "Downloads open with a subscription.")
    p = db.one("select title from projects where id=?", (r["project_id"],))
    return _file(pipeline.reel_paths(r["project_id"], r["n"])["full"], "video/mp4",
                 f"{_slug(p['title'])}-reel-{r['n']:02d}.mp4")


@router.get("/projects/{pid}/zip")
def download_all(pid: int, u=Depends(user)):
    p = _project_row(pid, u)
    if not _can_download(u):
        raise HTTPException(402, "Downloads open with a subscription.")
    reels = db.q("select n, script from reels where project_id=? and status='done' order by n", (pid,))
    if not reels:
        raise HTTPException(400, "No reels are ready yet.")
    fd, tmp = tempfile.mkstemp(suffix=".zip")
    os.close(fd)
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:
        captions = []
        for r in reels:
            f = pipeline.reel_paths(pid, r["n"])["full"]
            if os.path.exists(f):
                z.write(f, f"reel-{r['n']:02d}.mp4")
                s = db.jload(r["script"], {})
                captions.append(f"Reel {r['n']:02d}\n{s.get('caption', '')}\n{' '.join(s.get('hashtags') or [])}\n")
        z.writestr("captions.txt", "\n".join(captions))
    return FileResponse(tmp, media_type="application/zip", filename=f"{_slug(p['title'])}-reels.zip",
                        background=BackgroundTask(os.remove, tmp))


# ---------------- settings and overview ----------------
class SettingsReq(BaseModel):
    values: dict


@router.get("/settings")
def settings(_=Depends(admin)):
    v = db.settings_view()
    v["_claude"] = writer.claude_available()
    return v


@router.patch("/settings")
def save_settings(req: SettingsReq, _=Depends(admin)):
    allowed = set(db.DEFAULTS) | db.SECRET_KEYS
    for k, v in req.values.items():
        if k not in allowed:
            continue
        if k in db.SECRET_KEYS and v is None:
            continue
        if k == "muse_mode" and v not in ("off", "hook", "all"):
            raise HTTPException(400, "MetaMuse mode is off, hook or all.")
        db.set_setting(k, str(v).strip())
    return settings(_)


@router.post("/settings/test-muse")
def test_muse(_=Depends(admin)):
    c = muse.config()
    if not c["key"]:
        raise HTTPException(400, "Save a MetaMuse API key first.")
    out = os.path.join(db.DATA, "muse-test.mp4")
    try:
        muse.generate("A slow cinematic turn around a cream cotton hoodie on a plain studio background.", None, out,
                      max_wait=600)
    except muse.MuseError as e:
        raise HTTPException(400, str(e))
    return {"ok": True, "bytes": os.path.getsize(out)}


@router.get("/overview")
def overview(_=Depends(admin)):
    now = time.time()
    return {
        "clients": db.one("select count(*) n from users where role='client'")["n"],
        "paying": db.one("select count(distinct user_id) n from subscriptions where starts<=? and ends>?", (now, now))["n"],
        "projects": db.one("select count(*) n from projects")["n"],
        "reels": db.one("select count(*) n from reels where status='done'")["n"],
        "queued": db.one("select count(*) n from reels where status in ('queued','rendering')")["n"],
        "month_income": db.one("select coalesce(sum(amount),0) s from subscriptions where created>?", (now - 30 * 86400,))["s"],
        "muse": muse.enabled(),
        "claude": writer.claude_available(),
    }
