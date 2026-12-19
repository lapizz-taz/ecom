"""The reels app's data: users (super admin and clients), plans, subscriptions, projects, reels, settings.

One SQLite file at $VE_DATA/app.db. Passwords are scrypt hashes; sessions are random tokens.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import threading
import time

DATA = os.environ.get("VE_DATA") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
os.makedirs(DATA, exist_ok=True)
PATH = os.path.join(DATA, "app.db")
REELS_DIR = os.path.join(DATA, "reels")
_lock = threading.RLock()
_local = threading.local()

SCHEMA = """
create table if not exists users (
  id integer primary key, email text unique not null, name text not null default '',
  role text not null check (role in ('admin','client')), pw text not null,
  company text not null default '', phone text not null default '', created real not null);
create table if not exists sessions (token text primary key, user_id integer not null, expires real not null);
create table if not exists settings (key text primary key, value text not null);
create table if not exists plans (
  id integer primary key, name text not null, price real not null, days integer not null,
  reels integer not null default 0, active integer not null default 1);
create table if not exists subscriptions (
  id integer primary key, user_id integer not null, plan_id integer, starts real not null, ends real not null,
  amount real not null default 0, method text not null default '', note text not null default '', created real not null);
create table if not exists projects (
  id integer primary key, client_id integer, url text not null, title text not null default '',
  lang text not null default 'en', count integer not null default 50, aspect text not null default '9:16',
  status text not null default 'new', message text not null default '', data text, writer text not null default '',
  created real not null);
create table if not exists reels (
  id integer primary key, project_id integer not null, n integer not null, script text not null,
  status text not null default 'queued', error text not null default '', duration real not null default 0,
  provider text not null default '', created real not null, done real);
create index if not exists reels_project on reels(project_id, n);
create index if not exists reels_status on reels(status);
"""


def conn():
    c = getattr(_local, "c", None)
    if c is None:
        c = sqlite3.connect(PATH, timeout=30, check_same_thread=False)
        c.row_factory = sqlite3.Row
        c.execute("pragma journal_mode=wal")
        c.execute("pragma foreign_keys=on")
        _local.c = c
    return c


def init():
    with _lock:
        conn().executescript(SCHEMA)
        conn().commit()
        for table, col, decl in MIGRATIONS:
            cols = {r[1] for r in conn().execute(f"pragma table_info({table})")}
            if col not in cols:
                conn().execute(f"alter table {table} add column {col} {decl}")
        conn().execute("create unique index if not exists subscriptions_ref on subscriptions(ref) where ref is not null")
        conn().execute("create index if not exists projects_guest on projects(guest)")
        # the first version's three taka plans, never used: replaced by Pro at $25
        old = [r[0] for r in conn().execute("select name from plans order by id")]
        if old == ["Starter", "Growth", "Pro"] and not conn().execute("select 1 from subscriptions").fetchone():
            conn().execute("delete from plans")
        if not conn().execute("select 1 from plans limit 1").fetchone():
            conn().execute("insert into plans(name,price,days,reels,currency) values('Pro',25,30,100,'USD')")
        conn().commit()


MIGRATIONS = [
    ("users", "disabled", "integer not null default 0"),
    ("users", "last_seen", "real"),
    ("plans", "currency", "text not null default 'USD'"),
    ("subscriptions", "ref", "text"),
    ("subscriptions", "currency", "text not null default 'USD'"),
    ("projects", "guest", "text"),
    ("projects", "trial", "integer not null default 0"),
    ("projects", "ip", "text"),
]


def q(sql, args=()):
    return [dict(r) for r in conn().execute(sql, args).fetchall()]


def one(sql, args=()):
    r = conn().execute(sql, args).fetchone()
    return dict(r) if r else None


def run(sql, args=()):
    with _lock:
        cur = conn().execute(sql, args)
        conn().commit()
        return cur.lastrowid


# ---------- passwords and sessions ----------
def hash_pw(pw: str) -> str:
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 14, r=8, p=1)
    return "scrypt$" + salt.hex() + "$" + h.hex()


def check_pw(pw: str, stored: str) -> bool:
    try:
        _, salt, h = stored.split("$")
        got = hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=2 ** 14, r=8, p=1)
        return hmac.compare_digest(got.hex(), h)
    except Exception:
        return False


SESSION_DAYS = 30


def new_session(user_id):
    t = secrets.token_urlsafe(32)
    run("insert into sessions values(?,?,?)", (t, user_id, time.time() + SESSION_DAYS * 86400))
    return t


def session_user(token):
    if not token:
        return None
    u = one("select u.* from sessions s join users u on u.id=s.user_id where s.token=? and s.expires>? and u.disabled=0",
            (token, time.time()))
    if u:
        u.pop("pw", None)
    return u


def end_session(token):
    run("delete from sessions where token=?", (token,))


# ---------- settings (API keys and the like) ----------
SECRET_KEYS = {"anthropic_api_key", "muse_api_key", "stripe_secret_key", "stripe_webhook_secret"}
DEFAULTS = {
    "brand": "Reel Studio",
    "muse_base_url": "https://api.meta.ai/v1",
    "muse_model": "muse-video-2.0",
    "muse_mode": "off",            # off | hook (one AI clip opens each reel) | all
    "muse_clips": "10",            # AI clips made per product, shared across its reels (cost control)
    "muse_seconds": "5",
    "pay_note": "Pay by card. If card payment is not open yet, message us and we switch Pro on for you.",
    "watermark": "PREVIEW",
    "signup_open": "1",            # clients may open accounts themselves
    "try_count": "6",              # reels made for a pasted link before paying (shown blurred)
    "try_per_day": "3",            # free tries per visitor (IP) per day
    "muse_for_trials": "0",        # MetaMuse costs money: off for free tries by default
}


def get_setting(key, default=None):
    r = one("select value from settings where key=?", (key,))
    if r:
        return r["value"]
    return DEFAULTS.get(key, default)


def set_setting(key, value):
    run("insert into settings(key,value) values(?,?) on conflict(key) do update set value=excluded.value",
        (key, "" if value is None else str(value)))


def settings_view():
    out = {}
    for k in sorted(set(DEFAULTS) | SECRET_KEYS):
        v = get_setting(k, "")
        if k in SECRET_KEYS:
            out[k] = {"set": bool(v), "hint": (v[:4] + "…" + v[-4:]) if v and len(v) > 12 else ("set" if v else "")}
        else:
            out[k] = v
    return out


# ---------- subscriptions ----------
def active_subscription(user_id):
    s = one("select s.*, p.name plan_name, p.reels plan_reels from subscriptions s left join plans p on p.id=s.plan_id "
            "where s.user_id=? and s.starts<=? and s.ends>? order by s.ends desc limit 1",
            (user_id, time.time(), time.time()))
    return s


def jdump(x):
    return json.dumps(x, ensure_ascii=False)


def jload(x, default=None):
    try:
        return json.loads(x) if x else default
    except ValueError:
        return default
