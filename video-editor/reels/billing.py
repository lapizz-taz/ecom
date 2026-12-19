"""Card payments for the Pro plan through Stripe Checkout (Super Admin → Settings → Stripe keys).

No Stripe library: three plain HTTPS calls. A payment is recorded once, by its Checkout session id, whether
it arrives through the webhook or when the buyer comes back to the dashboard (so it works without a public
webhook address too). Without a Stripe key, the Super Admin switches Pro on by hand.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import time
import urllib.error
import urllib.parse
import urllib.request

from . import db

API = "https://api.stripe.com/v1"


class BillingError(Exception):
    pass


def enabled():
    return bool(db.get_setting("stripe_secret_key"))


def _call(method, path, data=None):
    key = db.get_setting("stripe_secret_key")
    if not key:
        raise BillingError("Card payments are not set up yet.")
    body = urllib.parse.urlencode(data or {}, doseq=True).encode() if data is not None else None
    req = urllib.request.Request(API + path, data=body, method=method,
                                 headers={"Authorization": f"Bearer {key}",
                                          "Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read())["error"]["message"]
        except Exception:  # noqa: BLE001
            msg = f"HTTP {e.code}"
        raise BillingError(f"Stripe: {msg}") from None
    except urllib.error.URLError as e:
        raise BillingError(f"Could not reach Stripe: {e.reason}") from None


def checkout(user, plan, base_url):
    """A Stripe Checkout page for this plan: a monthly subscription in the plan's own currency."""
    cents = int(round(float(plan["price"]) * 100))
    data = {
        "mode": "subscription",
        "customer_email": user["email"],
        "client_reference_id": str(user["id"]),
        "metadata[user_id]": str(user["id"]),
        "metadata[plan_id]": str(plan["id"]),
        "subscription_data[metadata][user_id]": str(user["id"]),
        "subscription_data[metadata][plan_id]": str(plan["id"]),
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": (plan.get("currency") or "USD").lower(),
        "line_items[0][price_data][unit_amount]": str(cents),
        "line_items[0][price_data][recurring][interval]": "day" if plan["days"] < 28 else "month",
        "line_items[0][price_data][recurring][interval_count]": str(plan["days"] if plan["days"] < 28 else max(1, round(plan["days"] / 30))),
        "line_items[0][price_data][product_data][name]": f"{db.get_setting('brand')} {plan['name']}",
        "success_url": base_url + "/app#billing?session={CHECKOUT_SESSION_ID}",
        "cancel_url": base_url + "/app#billing",
        "allow_promotion_codes": "true",
    }
    return _call("POST", "/checkout/sessions", data)["url"]


def record(user_id, plan_id, ref, amount, currency, method="Card (Stripe)", note=""):
    """Add one paid period. The same ref twice changes nothing."""
    with db._lock:
        if db.one("select 1 from subscriptions where ref=?", (ref,)):
            return False
        plan = db.one("select * from plans where id=?", (plan_id,)) or db.one("select * from plans where active=1 order by price limit 1")
        cur = db.active_subscription(user_id)
        start = cur["ends"] if cur else time.time()
        db.run("insert into subscriptions(user_id,plan_id,starts,ends,amount,currency,method,note,ref,created) "
               "values(?,?,?,?,?,?,?,?,?,?)", (user_id, plan["id"], start, start + plan["days"] * 86400, amount,
                                              (currency or "USD").upper(), method, note, ref, time.time()))
        return True


def confirm_session(session_id, user_id):
    s = _call("GET", f"/checkout/sessions/{urllib.parse.quote(session_id)}")
    if str(s.get("client_reference_id")) != str(user_id):
        raise BillingError("That payment belongs to another account.")
    if s.get("payment_status") not in ("paid", "no_payment_required"):
        return False
    meta = s.get("metadata") or {}
    record(user_id, int(meta.get("plan_id") or 0), "cs:" + s["id"], (s.get("amount_total") or 0) / 100,
           s.get("currency"), note=s.get("subscription") or "")
    return True


def verify_webhook(payload: bytes, header: str):
    secret = db.get_setting("stripe_webhook_secret")
    if not secret:
        raise BillingError("No webhook secret saved.")
    parts = dict(p.split("=", 1) for p in header.split(",") if "=" in p)
    t, sig = parts.get("t", ""), [v for k, v in (p.split("=", 1) for p in header.split(",") if "=" in p) if k == "v1"]
    if not t or not sig or abs(time.time() - int(t)) > 600:
        raise BillingError("Bad signature.")
    want = hmac.new(secret.encode(), f"{t}.".encode() + payload, hashlib.sha256).hexdigest()
    if not any(hmac.compare_digest(want, s) for s in sig):
        raise BillingError("Bad signature.")
    return json.loads(payload)


def handle_event(ev):
    obj = ev.get("data", {}).get("object", {})
    kind = ev.get("type")
    if kind == "checkout.session.completed" and obj.get("payment_status") in ("paid", "no_payment_required"):
        meta = obj.get("metadata") or {}
        uid = int(meta.get("user_id") or obj.get("client_reference_id") or 0)
        if uid:
            record(uid, int(meta.get("plan_id") or 0), "cs:" + obj["id"], (obj.get("amount_total") or 0) / 100,
                   obj.get("currency"), note=obj.get("subscription") or "")
    elif kind == "invoice.paid" and obj.get("billing_reason") == "subscription_cycle":
        meta = ((obj.get("subscription_details") or {}).get("metadata")) or \
               (((obj.get("parent") or {}).get("subscription_details") or {}).get("metadata")) or {}
        uid = int(meta.get("user_id") or 0)
        if uid:   # a monthly renewal
            record(uid, int(meta.get("plan_id") or 0), "in:" + obj["id"], (obj.get("amount_paid") or 0) / 100,
                   obj.get("currency"))
