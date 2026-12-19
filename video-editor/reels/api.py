"""HTTP API (/api/r/…) for the three parts of the product:

- the home page: anyone pastes a store link and gets a few reels, blurred until they have Pro (/try);
- the client dashboard: clients open an account, pay for Pro, make and download their reels;
- the Super Admin: our own team, who sees and manages every client, video, payment and setting.
"""
from __future__ import annotations

import os
import re
import secrets
import tempfile
import time
import zipfile

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

from . import billing, compose, db, muse, pipeline, writer

COOKIE = "rs_session"
GUEST = "rs_guest"
router = APIRouter(prefix="/api/r")
_fails: dict[str, list[float]] = {}
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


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


def _ip(request: Request):
    return (request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            or (request.client.host if request.client else "?"))


def _secure(request):
    return request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"


def _set_cookie(resp: Response, token, request: Request):
    resp.set_cookie(COOKIE, token, max_age=db.SESSION_DAYS * 86400, httponly=True, samesite="lax", secure=_secure(request))


def _base_url(request: Request):
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host}"


def _plan():
    return db.one("select * from plans where active=1 order by price limit 1")


def _period_used(uid, sub):
    """Reels made in the current paid period (free tries do not count)."""
    since = sub["starts"] if sub else time.time() - 30 * 86400
    return db.one("select count(*) n from reels r join projects p on p.id=r.project_id where p.client_id=? and "
                  "p.trial=0 and r.created>=? and r.status!='error'", (uid, since))["n"]


def _public(u):
    if not u:
        return None
    out = {k: u[k] for k in ("id", "email", "name", "role", "company", "phone")}
    if u["role"] == "client":
        s = db.active_subscription(u["id"])
        out["subscription"] = s and {"plan": s["plan_name"], "ends": s["ends"], "reels": s["plan_reels"],
                                     "used": _period_used(u["id"], s)}
    return out


def _claim_guest(request: Request, uid):
    g = request.cookies.get(GUEST)
    if g:
        db.run("update projects set client_id=?, guest=null where guest=? and client_id is null", (uid, g))


def _check_new(email, password):
    if not EMAIL.match(email or ""):
        raise HTTPException(400, "Type a real e-mail address.")
    if len(password or "") < 8:
        raise HTTPException(400, "The password needs at least 8 characters.")
    if db.one("select 1 from users where lower(email)=lower(?)", (email,)):
        raise HTTPException(400, "There is already an account with that e-mail. Sign in instead.")


# ---------------- accounts ----------------
class SignupReq(BaseModel):
    email: str
    name: str = ""
    password: str
    company: str = ""


class LoginReq(BaseModel):
    email: str
    password: str


@router.get("/me")
def me(request: Request):
    p = _plan()
    return {"user": _public(current(request)),
            "setup_needed": not db.one("select 1 from users where role='admin' limit 1"),
            "brand": db.get_setting("brand"), "signup_open": db.get_setting("signup_open") == "1",
            "card": billing.enabled(), "pay_note": db.get_setting("pay_note"),
            "plan": p and {k: p[k] for k in ("id", "name", "price", "currency", "days", "reels")},
            "try_count": int(db.get_setting("try_count") or 6)}


@router.post("/setup")
def setup(req: SignupReq, request: Request, response: Response):
    with db._lock:
        if db.one("select 1 from users where role='admin' limit 1"):
            raise HTTPException(400, "The Super Admin is already set up. Sign in instead.")
        _check_new(req.email, req.password)
        uid = db.run("insert into users(email,name,role,pw,created) values(?,?,?,?,?)",
                     (req.email.strip().lower(), req.name.strip() or "Admin", "admin", db.hash_pw(req.password), time.time()))
    _set_cookie(response, db.new_session(uid), request)
    return {"ok": True}


@router.post("/signup")
def signup(req: SignupReq, request: Request, response: Response):
    if db.get_setting("signup_open") != "1":
        raise HTTPException(403, "New accounts are closed for now.")
    _check_new(req.email, req.password)
    uid = db.run("insert into users(email,name,company,role,pw,created) values(?,?,?,?,?,?)",
                 (req.email.strip().lower(), req.name.strip(), req.company.strip(), "client", db.hash_pw(req.password),
                  time.time()))
    _claim_guest(request, uid)
    _set_cookie(response, db.new_session(uid), request)
    return {"ok": True}


@router.post("/login")
def login(req: LoginReq, request: Request, response: Response):
    ip = _ip(request)
    recent = [t for t in _fails.get(ip, []) if t > time.time() - 600]
    if len(recent) >= 10:
        raise HTTPException(429, "Too many tries. Wait 10 minutes.")
    u = db.one("select * from users where lower(email)=lower(?)", (req.email.strip(),))
    if not u or not db.check_pw(req.password, u["pw"]):
        _fails[ip] = recent + [time.time()]
        raise HTTPException(400, "Wrong e-mail or password.")
    if u["disabled"]:
        raise HTTPException(403, "This account is switched off. Contact us.")
    _fails.pop(ip, None)
    if u["role"] == "client":
        _claim_guest(request, u["id"])
    _set_cookie(response, db.new_session(u["id"]), request)
    return {"ok": True, "role": u["role"]}


@router.post("/logout")
def logout(request: Request, response: Response):
    db.end_session(request.cookies.get(COOKIE, ""))
    response.delete_cookie(COOKIE)
    return {"ok": True}


class ProfileReq(BaseModel):
    name: str | None = None
    company: str | None = None
    phone: str | None = None


@router.patch("/me")
def edit_me(req: ProfileReq, u=Depends(user)):
    for k in ("name", "company", "phone"):
        v = getattr(req, k)
        if v is not None:
            db.run(f"update users set {k}=? where id=?", (v.strip()[:120], u["id"]))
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


# ---------------- projects (a product link and its reels) ----------------
def _norm_url(url):
    url = (url or "").strip()
    if not url:
        raise HTTPException(400, "Paste a product link.")
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    if not re.match(r"^https?://[^\s/]+\.[^\s/]+", url):
        raise HTTPException(400, "That does not look like a web address.")
    return url


def _start(url, client_id, count, lang="en", aspect="9:16", trial=False, guest=None, ip=None):
    pid = db.run("insert into projects(client_id,url,lang,count,aspect,status,created,trial,guest,ip) "
                 "values(?,?,?,?,?,?,?,?,?,?)", (client_id, url, lang, count, aspect, "new", time.time(),
                                                  int(trial), guest, ip))
    pipeline.submit(pid)
    return pid


class TryReq(BaseModel):
    url: str


@router.post("/try")
def try_link(req: TryReq, request: Request, response: Response):
    """The home page's box: a few reels from a pasted link, before paying."""
    url = _norm_url(req.url)
    u = current(request)
    if u and u["role"] == "client" and db.active_subscription(u["id"]):
        return {"id": _start(url, u["id"], 50), "full": True}
    ip = _ip(request)
    per_day = int(db.get_setting("try_per_day") or 3)
    n = db.one("select count(*) n from projects where trial=1 and ip=? and created>?", (ip, time.time() - 86400))["n"]
    if n >= per_day and not (u and u["role"] == "admin"):
        raise HTTPException(429, f"You have used today's {per_day} free tries. Get Pro to make all the reels you need.")
    guest = request.cookies.get(GUEST) or secrets.token_urlsafe(24)
    response.set_cookie(GUEST, guest, max_age=30 * 86400, httponly=True, samesite="lax", secure=_secure(request))
    owner = u["id"] if u and u["role"] == "client" else None
    pid = _start(url, owner, int(db.get_setting("try_count") or 6), trial=True,
                 guest=None if owner else guest, ip=ip)
    return {"id": pid, "full": False}


def _viewer(request: Request):
    return current(request), request.cookies.get(GUEST)


def _can_see(p, u, guest):
    if u and u["role"] == "admin":
        return True
    if u and p["client_id"] == u["id"]:
        return True
    return bool(guest and p.get("guest") and secrets.compare_digest(p["guest"], guest))


def _paid(u):
    return bool(u and (u["role"] == "admin" or db.active_subscription(u["id"])))


def _project(pid, request):
    u, g = _viewer(request)
    p = db.one("select p.*, u.name client_name, u.company client_company, u.email client_email from projects p "
               "left join users u on u.id=p.client_id where p.id=?", (pid,))
    if not p or not _can_see(p, u, g):
        raise HTTPException(404, "No such project")
    return p, u


def _summary(p):
    data = db.jload(p.pop("data", None), {}) or {}
    p.pop("guest", None)
    prod = data.get("product", {})
    p["product"] = {k: prod.get(k) for k in ("title", "price", "compare_at", "currency", "brand", "features", "images")}
    p["store"] = {k: (data.get("store") or {}).get(k) for k in ("name", "domain", "audience", "sells")}
    c = db.q("select status, count(*) n from reels where project_id=? group by status", (p["id"],))
    p["counts"] = {r["status"]: r["n"] for r in c}
    first = db.one("select id from reels where project_id=? and status='done' order by n limit 1", (p["id"],))
    p["poster"] = first and f"/api/r/reels/{first['id']}/poster"
    return p


def _detail(p, u):
    p = _summary(p)
    rows = db.q("select id,n,status,error,duration,provider,script from reels where project_id=? order by n", (p["id"],))
    admin_view = bool(u and u["role"] == "admin")
    paid = _paid(u)
    for r in rows:
        s = db.jload(r.pop("script"), {})
        r.update({"hook": s.get("hook"), "look": s.get("look"), "angle": s.get("angle"),
                  "caption": s.get("caption") if paid else None, "hashtags": s.get("hashtags") if paid else None,
                  "scenes": s.get("scenes") if (paid and u) else None})
        if not admin_view:
            r["error"] = "" if r["status"] != "error" else "Could not make this one."
    p["reels"] = rows
    p["can_download"] = paid
    return p


@router.get("/try/{pid}")
def try_status(pid: int, request: Request):
    p, u = _project(pid, request)
    return _detail(p, u)


@router.get("/projects")
def projects(u=Depends(user)):
    sql = "select p.*, u.name client_name, u.company client_company, u.email client_email from projects p left join users u on u.id=p.client_id"
    if u["role"] == "admin":
        rows = db.q(sql + " order by p.created desc limit 500")
    else:
        rows = db.q(sql + " where p.client_id=? order by p.created desc", (u["id"],))
    return [_summary(p) for p in rows]


class ProjectReq(BaseModel):
    url: str
    client_id: int | None = None
    lang: str = "en"
    count: int = 50
    aspect: str = "9:16"


def _quota(u, count):
    if u["role"] == "admin":
        return count
    s = db.active_subscription(u["id"])
    if not s:
        raise HTTPException(402, "Get Pro to make reels.")
    if s["plan_reels"]:
        left = s["plan_reels"] - _period_used(u["id"], s)
        if left <= 0:
            raise HTTPException(402, f"You have made all {s['plan_reels']} reels of this month. More open on your next payment.")
        count = min(count, left)
    return count


@router.post("/projects")
def new_project(req: ProjectReq, request: Request, u=Depends(user)):
    url = _norm_url(req.url)
    if req.aspect not in compose.SIZES:
        raise HTTPException(400, "Choose 9:16, 1:1, 4:5 or 16:9.")
    lang = req.lang if req.lang in ("en", "banglish", "bn") else "en"
    count = _quota(u, max(1, min(100, req.count)))
    owner = u["id"]
    if u["role"] == "admin":
        if req.client_id and not db.one("select 1 from users where id=? and role='client'", (req.client_id,)):
            raise HTTPException(400, "No such client")
        owner = req.client_id
    return {"id": _start(url, owner, count, lang, req.aspect, ip=_ip(request)), "count": count}


@router.get("/projects/{pid}")
def project(pid: int, request: Request):
    p, u = _project(pid, request)
    return _detail(p, u)


@router.post("/projects/{pid}/full")
def make_full(pid: int, request: Request, u=Depends(user)):
    """A free try (a few blurred reels) becomes the full set once the client has Pro."""
    p, _ = _project(pid, request)
    if not p["trial"]:
        return {"ok": True}
    count = _quota(u, 50)
    db.run("update projects set trial=0, count=?, status='new', message='', client_id=coalesce(client_id, ?) where id=?",
           (count, u["id"] if u["role"] == "client" else None, pid))
    pipeline.submit(pid)
    return {"ok": True}


@router.post("/projects/{pid}/retry")
def retry(pid: int, request: Request):
    p, u = _project(pid, request)
    if not u or not (u["role"] == "admin" or p["client_id"] == u["id"]):
        raise HTTPException(403, "Sign in to retry.")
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
    db.run("update projects set client_id=?, guest=null where id=?", (req.client_id, pid))
    return {"ok": True}


@router.delete("/projects/{pid}")
def delete_project(pid: int, request: Request, u=Depends(user)):
    p, _ = _project(pid, request)
    if u["role"] != "admin" and p["client_id"] != u["id"]:
        raise HTTPException(403, "Not yours")
    pipeline.delete_project(pid)
    return {"ok": True}


class SceneEdit(BaseModel):
    scenes: list[dict] | None = None
    look: str | None = None


@router.post("/reels/{rid}/rerender")
def rerender(rid: int, req: SceneEdit, request: Request, u=Depends(user)):
    r = _reel(rid, request)
    if not _paid(u):
        raise HTTPException(402, "Editing reels opens with Pro.")
    s = db.jload(r["script"], {})
    if req.scenes:
        s["scenes"] = [{k: sc.get(k) for k in ("text", "sub", "role", "image") if sc.get(k) is not None}
                       for sc in req.scenes if (str(sc.get("text") or "")).strip()]
        if not s["scenes"]:
            raise HTTPException(400, "A reel needs at least one scene with words.")
        s["hook"] = s["scenes"][0]["text"]
    if req.look in compose.LOOKS:
        s["look"] = req.look
        s["music"] = dict(zip(("genre", "bpm"), writer.MUSIC[req.look]))
    pipeline.rerender(rid, s)
    return {"ok": True}


# ---------------- files ----------------
def _reel(rid, request):
    r = db.one("select r.*, p.client_id, p.guest, p.title from reels r join projects p on p.id=r.project_id where r.id=?", (rid,))
    u, g = _viewer(request)
    if not r or not _can_see(r, u, g):
        raise HTTPException(404, "No such reel")
    return r


def _file(path, media, name=None):
    if not os.path.exists(path):
        raise HTTPException(404, "Not made yet")
    return FileResponse(path, media_type=media, filename=name, headers={"Cache-Control": "private, max-age=300"})


@router.get("/reels/{rid}/preview")
def preview(rid: int, request: Request):
    r = _reel(rid, request)
    paths = pipeline.reel_paths(r["project_id"], r["n"])
    # Pro clients and the admin watch the real file; everyone else a blurred, marked preview
    return _file(paths["full"] if _paid(current(request)) else paths["preview"], "video/mp4")


@router.get("/reels/{rid}/poster")
def poster(rid: int, request: Request):
    r = _reel(rid, request)
    paths = pipeline.reel_paths(r["project_id"], r["n"])
    blur = paths["poster_blur"]
    use = paths["poster"] if _paid(current(request)) or not os.path.exists(blur) else blur
    return _file(use, "image/jpeg")


def _slug(s):
    return re.sub(r"[^a-z0-9]+", "-", (s or "reel").lower()).strip("-")[:40] or "reel"


@router.get("/reels/{rid}/download")
def download(rid: int, request: Request, u=Depends(user)):
    r = _reel(rid, request)
    if not _paid(u):
        raise HTTPException(402, "Downloads open with Pro.")
    return _file(pipeline.reel_paths(r["project_id"], r["n"])["full"], "video/mp4",
                 f"{_slug(r['title'])}-reel-{r['n']:02d}.mp4")


@router.get("/projects/{pid}/zip")
def download_all(pid: int, request: Request, u=Depends(user)):
    p, _ = _project(pid, request)
    if not _paid(u):
        raise HTTPException(402, "Downloads open with Pro.")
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


# ---------------- billing ----------------
@router.get("/billing")
def my_billing(u=Depends(user)):
    s = db.active_subscription(u["id"])
    return {"plan": _plan(), "card": billing.enabled(), "pay_note": db.get_setting("pay_note"),
            "subscription": s and {"plan": s["plan_name"], "ends": s["ends"], "reels": s["plan_reels"],
                                   "used": _period_used(u["id"], s)},
            "history": db.q("select s.starts, s.ends, s.amount, s.currency, s.method, p.name plan from subscriptions s "
                            "left join plans p on p.id=s.plan_id where s.user_id=? order by s.created desc", (u["id"],))}


@router.post("/billing/checkout")
def checkout(request: Request, u=Depends(user)):
    plan = _plan()
    if not plan:
        raise HTTPException(400, "No plan is on sale.")
    try:
        return {"url": billing.checkout(u, plan, _base_url(request))}
    except billing.BillingError as e:
        raise HTTPException(400, str(e))


class ConfirmReq(BaseModel):
    session_id: str


@router.post("/billing/confirm")
def confirm(req: ConfirmReq, u=Depends(user)):
    try:
        return {"paid": billing.confirm_session(req.session_id, u["id"])}
    except billing.BillingError as e:
        raise HTTPException(400, str(e))


@router.post("/billing/webhook")
async def webhook(request: Request):
    payload = await request.body()
    try:
        ev = billing.verify_webhook(payload, request.headers.get("stripe-signature", ""))
    except billing.BillingError as e:
        raise HTTPException(400, str(e))
    billing.handle_event(ev)
    return {"ok": True}


# ---------------- Super Admin ----------------
def _client_row(r):
    s = db.active_subscription(r["id"])
    r["subscription"] = s and {"plan": s["plan_name"], "ends": s["ends"], "used": _period_used(r["id"], s),
                               "reels": s["plan_reels"]}
    c = db.one("select count(*) n, (select count(*) from reels x join projects y on y.id=x.project_id "
               "where y.client_id=? and x.status='done') reels, (select coalesce(sum(amount),0) from subscriptions "
               "where user_id=?) paid from projects where client_id=?", (r["id"], r["id"], r["id"]))
    r.update(projects=c["n"], reels=c["reels"], paid=c["paid"])
    return r


@router.get("/admin/overview")
def overview(_=Depends(admin)):
    now = time.time()
    day = 86400
    income = db.q("select currency, coalesce(sum(amount),0) s from subscriptions where created>? group by currency",
                  (now - 30 * day,))
    signups = [db.one("select count(*) n from users where role='client' and created>=? and created<?",
                      (now - (i + 1) * day, now - i * day))["n"] for i in range(13, -1, -1)]
    return {
        "clients": db.one("select count(*) n from users where role='client'")["n"],
        "new_7d": sum(signups[-7:]), "signups": signups,
        "paying": db.one("select count(distinct user_id) n from subscriptions where starts<=? and ends>?", (now, now))["n"],
        "income": income,
        "reels": db.one("select count(*) n from reels where status='done'")["n"],
        "reels_30d": db.one("select count(*) n from reels where status='done' and done>?", (now - 30 * day,))["n"],
        "tries_today": db.one("select count(*) n from projects where trial=1 and created>?", (now - day,))["n"],
        "queued": db.one("select count(*) n from reels where status in ('queued','rendering')")["n"],
        "failed": db.one("select count(*) n from reels where status='error'")["n"],
        "muse": muse.enabled(), "claude": writer.claude_available(), "card": billing.enabled(),
        "recent": [_client_row(r) for r in db.q("select id,email,name,company,phone,created,disabled from users "
                                               "where role='client' order by created desc limit 6")],
    }


@router.get("/admin/clients")
def clients(_=Depends(admin)):
    return [_client_row(r) for r in db.q("select id,email,name,company,phone,created,disabled from users "
                                         "where role='client' order by created desc")]


class ClientReq(BaseModel):
    email: str
    name: str = ""
    company: str = ""
    phone: str = ""
    password: str


@router.post("/admin/clients")
def add_client(req: ClientReq, _=Depends(admin)):
    _check_new(req.email, req.password)
    return {"id": db.run("insert into users(email,name,company,phone,role,pw,created) values(?,?,?,?,?,?,?)",
                         (req.email.strip().lower(), req.name.strip(), req.company.strip(), req.phone.strip(), "client",
                          db.hash_pw(req.password), time.time()))}


@router.get("/admin/clients/{cid}")
def client(cid: int, _=Depends(admin)):
    r = db.one("select id,email,name,company,phone,created,disabled from users where id=? and role='client'", (cid,))
    if not r:
        raise HTTPException(404, "No such client")
    r = _client_row(r)
    r["payments"] = db.q("select s.*, p.name plan_name from subscriptions s left join plans p on p.id=s.plan_id "
                         "where s.user_id=? order by s.created desc", (cid,))
    r["projects_list"] = [_summary(p) for p in db.q("select * from projects where client_id=? order by created desc", (cid,))]
    return r


class ClientEdit(BaseModel):
    name: str | None = None
    company: str | None = None
    phone: str | None = None
    password: str | None = None
    disabled: bool | None = None


@router.patch("/admin/clients/{cid}")
def edit_client(cid: int, req: ClientEdit, _=Depends(admin)):
    if not db.one("select 1 from users where id=? and role='client'", (cid,)):
        raise HTTPException(404, "No such client")
    for k in ("name", "company", "phone"):
        v = getattr(req, k)
        if v is not None:
            db.run(f"update users set {k}=? where id=?", (v.strip(), cid))
    if req.disabled is not None:
        db.run("update users set disabled=? where id=?", (int(req.disabled), cid))
        if req.disabled:
            db.run("delete from sessions where user_id=?", (cid,))
    if req.password:
        if len(req.password) < 8:
            raise HTTPException(400, "The password needs at least 8 characters.")
        db.run("update users set pw=? where id=?", (db.hash_pw(req.password), cid))
        db.run("delete from sessions where user_id=?", (cid,))
    return {"ok": True}


@router.delete("/admin/clients/{cid}")
def delete_client(cid: int, _=Depends(admin)):
    for p in db.q("select id from projects where client_id=?", (cid,)):
        pipeline.delete_project(p["id"])
    db.run("delete from subscriptions where user_id=?", (cid,))
    db.run("delete from sessions where user_id=?", (cid,))
    db.run("delete from users where id=? and role='client'", (cid,))
    return {"ok": True}


class SubReq(BaseModel):
    plan_id: int | None = None
    days: int | None = None
    amount: float | None = None
    method: str = ""
    note: str = ""


@router.post("/admin/clients/{cid}/subscriptions")
def add_sub(cid: int, req: SubReq, _=Depends(admin)):
    plan = db.one("select * from plans where id=?", (req.plan_id,)) if req.plan_id else _plan()
    if not plan or not db.one("select 1 from users where id=? and role='client'", (cid,)):
        raise HTTPException(404, "No such plan or client")
    cur = db.active_subscription(cid)
    start = cur["ends"] if cur else time.time()
    days = req.days or plan["days"]
    return {"id": db.run("insert into subscriptions(user_id,plan_id,starts,ends,amount,currency,method,note,created) "
                         "values(?,?,?,?,?,?,?,?,?)", (cid, plan["id"], start, start + days * 86400,
                                                       plan["price"] if req.amount is None else req.amount,
                                                       plan["currency"], req.method.strip() or "Manual",
                                                       req.note.strip(), time.time()))}


@router.delete("/admin/subscriptions/{sid}")
def delete_sub(sid: int, _=Depends(admin)):
    db.run("delete from subscriptions where id=?", (sid,))
    return {"ok": True}


@router.get("/admin/payments")
def payments(_=Depends(admin)):
    return db.q("select s.*, p.name plan_name, u.email, u.name, u.company from subscriptions s left join plans p on "
                "p.id=s.plan_id left join users u on u.id=s.user_id order by s.created desc limit 500")


# plans
class PlanReq(BaseModel):
    name: str
    price: float
    currency: str = "USD"
    days: int = 30
    reels: int = 0
    active: bool = True


@router.get("/plans")
def plans():
    return db.q("select * from plans where active=1 order by price")


@router.get("/admin/plans")
def all_plans(_=Depends(admin)):
    return db.q("select * from plans order by active desc, price")


@router.post("/admin/plans")
def add_plan(req: PlanReq, _=Depends(admin)):
    return {"id": db.run("insert into plans(name,price,currency,days,reels,active) values(?,?,?,?,?,?)",
                         (req.name.strip(), req.price, req.currency.upper()[:3], max(1, req.days), max(0, req.reels),
                          int(req.active)))}


@router.patch("/admin/plans/{pid}")
def edit_plan(pid: int, req: PlanReq, _=Depends(admin)):
    db.run("update plans set name=?,price=?,currency=?,days=?,reels=?,active=? where id=?",
           (req.name.strip(), req.price, req.currency.upper()[:3], max(1, req.days), max(0, req.reels),
            int(req.active), pid))
    return {"ok": True}


# settings
class SettingsReq(BaseModel):
    values: dict


@router.get("/admin/settings")
def settings(_=Depends(admin)):
    v = db.settings_view()
    v["_claude"] = writer.claude_available()
    v["_card"] = billing.enabled()
    return v


@router.patch("/admin/settings")
def save_settings(req: SettingsReq, _=Depends(admin)):
    allowed = set(db.DEFAULTS) | db.SECRET_KEYS
    for k, v in req.values.items():
        if k not in allowed or (k in db.SECRET_KEYS and v is None):
            continue
        if k == "muse_mode" and v not in ("off", "hook", "all"):
            raise HTTPException(400, "MetaMuse mode is off, hook or all.")
        db.set_setting(k, str(v).strip())
    return settings(_)


@router.post("/admin/settings/test-muse")
def test_muse(_=Depends(admin)):
    if not muse.config()["key"]:
        raise HTTPException(400, "Save a MetaMuse API key first.")
    out = os.path.join(db.DATA, "muse-test.mp4")
    try:
        muse.generate("A slow cinematic turn around a cream cotton hoodie on a plain studio background.", None, out,
                      max_wait=600)
    except muse.MuseError as e:
        raise HTTPException(400, str(e))
    return {"ok": True, "bytes": os.path.getsize(out)}
