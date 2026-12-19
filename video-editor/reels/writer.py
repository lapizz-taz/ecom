"""Write the reel scripts for one product: 50 different hooks, angles and looks.

With a Claude key (Super Admin → Settings, or ANTHROPIC_API_KEY / `ant auth login`), Claude writes
every script from the product and the shop. Without one, a built-in writer combines 10 selling angles
with 5 hooks each, the product's own features, price and photos, so there are always 50 that differ.
"""
from __future__ import annotations

import json
import os
import random
import re

LOOKS = ["bold", "luxe", "fast", "price", "list", "ugc", "story", "clean"]
MUSIC = {"bold": ("hype", 124), "luxe": ("cinematic", 84), "fast": ("hype", 140), "price": ("pulse", 118),
         "list": ("pulse", 110), "ugc": ("lofi", 92), "story": ("ambient", 80), "clean": ("lofi", 96)}

MODEL = os.environ.get("VE_CLAUDE_MODEL", "claude-opus-5-5")


def money(v, cur="BDT"):
    if v is None:
        return ""
    s = f"{v:,.0f}" if float(v).is_integer() else f"{v:,.2f}"
    return f"৳{s}" if cur in (None, "BDT") else f"{cur} {s}"


def short_name(p):
    """'Heavyweight Cream Hoodie' → 'hoodie': the kind of thing it is."""
    t = (p.get("type") or "").strip()
    if t and len(t.split()) <= 2:
        w = t.lower()
        return w[:-1] if w.endswith("s") and not w.endswith("ss") else w
    words = re.findall(r"[A-Za-z]+", p.get("title", ""))
    return words[-1].lower() if words else "product"


def _ctx(data):
    p, st = data["product"], data["store"]
    cur = p.get("currency") or "BDT"
    feats = [f for f in p.get("features", []) if len(f) < 70] or [
        "Premium quality you can feel", "Made to last", "Loved by our customers"]
    save = None
    if p.get("compare_at") and p.get("price") and p["compare_at"] > p["price"]:
        save = p["compare_at"] - p["price"]
    return {
        "title": p["title"], "short": short_name(p), "brand": st.get("name") or p.get("brand") or "",
        "price": money(p.get("price"), cur), "old": money(p.get("compare_at"), cur) if save else "",
        "save": money(save, cur) if save else "", "pct": round(100 * save / p["compare_at"]) if save else 0,
        "f": feats, "audience": st.get("audience", ""), "sizes": next((o["values"] for o in p.get("options", [])
                                                                        if o.get("name", "").lower() in ("size", "sizes")), []),
    }


# 10 angles × 5 hooks. {short}, {title}, {f0}, {price}, {old}, {save}, {pct}, {brand} are filled in.
ANGLES_EN = {
    "problem": ["Tired of a {short} that lets you down?", "Stop settling for a cheap {short}.",
                "Your {short} shouldn't look old after one wash.", "The {short} problem nobody talks about",
                "If your {short} keeps disappointing you, watch this"],
    "feature": ["{f0}. Here's why it matters.", "This is what makes our {short} different",
                "3 reasons people love this {short}", "Look at the details on this {short}",
                "Made different. Feel the difference."],
    "offer": ["{old} → {price} today", "Save {save} on the {title}", "{pct}% off. Not for long.",
              "The price drop you were waiting for", "Only {price}, cash on delivery"],
    "proof": ["Our best seller. Again.", "Why everyone is ordering this {short}",
              "Sold out twice. Back now.", "The {short} our customers keep reordering", "You've seen it everywhere. Here it is."],
    "gift": ["The gift they'll actually use", "Looking for a gift? Stop scrolling.",
             "Gift idea: the {title}", "Make someone's day with this {short}", "Last-minute gift, sorted"],
    "style": ["3 ways to wear this {short}", "One {short}, every outfit", "How to style the {title}",
              "Dress it up or keep it easy", "The {short} that goes with everything"],
    "detail": ["Look closer.", "Quality you can see", "Every detail, done right", "Zoom in on this {short}",
               "Feel this {short}"],
    "urgency": ["Restocked. It won't last.", "Last few pieces left", "Order before it's gone again",
                "Limited stock alert", "This drop is moving fast"],
    "pov": ["POV: you finally found the perfect {short}", "POV: your {short} just arrived",
            "Me after finding this {short}", "When the {short} is better than the photos", "POV: everyone asks where it's from"],
    "value": ["Why pay more?", "Premium {short}, fair price", "{price} for this? Yes.",
              "Same quality as big brands, half the price", "Worth every taka"],
}
ANGLES_BANGLISH = {
    "problem": ["Ekta bhalo {short} khujchen?", "Cheap {short} kine ar thokben na", "Ek wash ei {short} noshto? Ar na.",
                "{short} kinte giye thokechen?", "Ei {short} ta dekhe nin age"],
    "feature": ["{f0}. Eta keno important?", "Ei {short} ta keno alada", "3 ta karon ei {short} sobai pochondo kore",
                "Details gula dekhun", "Hate nilei bujhben"],
    "offer": ["{old} na, ekhon matro {price}", "{save} save korun aj", "{pct}% off, olpo somoyer jonno",
              "Dam komeche!", "Matro {price}, cash on delivery"],
    "proof": ["Amader best seller", "Sobai keno ei {short} order korche?", "2 bar sold out, abar esheche",
              "Customer ra bar bar order kore", "Shob jaygay dekhechen, ekhane paben"],
    "gift": ["Gift er jonno perfect", "Gift khujchen? Ekhane thamun", "Priyo manush ke dite paren {title}",
             "Ei {short} diye kauke surprise din", "Last minute gift? Solved"],
    "style": ["Ei {short} 3 bhabe porun", "Ek {short}, shob outfit", "{title} kibhabe style korben",
              "Casual ba party, dui jaygay chole", "Shob kichur sathe match kore"],
    "detail": ["Kache theke dekhun", "Quality dekhei bujhben", "Prottek ta detail perfect", "Zoom kore dekhun",
               "Feel ta e alada"],
    "urgency": ["Abar stock e esheche", "Ar olpo kichu ache", "Shesh hoyar age order korun", "Limited stock",
                "Druto shesh hocche"],
    "pov": ["POV: perfect {short} ta peye gelen", "POV: apnar {short} delivery hoye geche",
            "Ei {short} peye ami", "Chobir cheyeo shundor", "POV: sobai jiggesh kore kotha theke kinechen"],
    "value": ["Beshi dam keno diben?", "Premium {short}, fair dam", "{price} e eta? Ji!", "Big brand er quality, ordhek dame",
              "Prottek taka worth"],
}
CTA = {"en": ["Order now. Cash on delivery.", "Tap Shop Now to order", "Inbox us to order", "Order today, pay on delivery",
              "Get yours now"],
       "banglish": ["Ekhoni order korun, cash on delivery", "Order korte Shop Now e tap korun", "Order korte inbox korun",
                    "Aj order korun, delivery te pay korun", "Apnar ta niye nin"]}
LINES = {"en": {"price": "Now {price}", "was": "Was {old}", "sizes": "Sizes {sizes}", "cod": "Cash on delivery",
                "delivery": "Delivery all over Bangladesh"},
         "banglish": {"price": "Ekhon {price}", "was": "Ager dam {old}", "sizes": "Size {sizes}", "cod": "Cash on delivery",
                      "delivery": "Shara Bangladesh e delivery"}}


def _fill(t, c):
    out = t
    for k, v in {"short": c["short"], "title": c["title"], "f0": c["f"][0], "price": c["price"], "old": c["old"],
                 "save": c["save"], "pct": str(c["pct"]), "brand": c["brand"]}.items():
        out = out.replace("{" + k + "}", str(v))
    return out


def builtin_scripts(data, n=50, lang="en", seed=7):
    """n scripts from the built-in angles. Never needs a network."""
    c = _ctx(data)
    angles = ANGLES_BANGLISH if lang == "banglish" else ANGLES_EN
    lines = LINES["banglish" if lang == "banglish" else "en"]
    ctas = CTA["banglish" if lang == "banglish" else "en"]
    nimg = max(1, len(data["product"].get("images_local") or data["product"].get("images") or [1]))
    rnd = random.Random(seed)
    keys = list(angles)
    if not c["save"]:  # no discount: offer hooks that need one are swapped for value hooks
        angles = dict(angles)
        angles["offer"] = [h for h in angles["offer"] if "{old}" not in h and "{save}" not in h and "{pct}" not in h] + \
            angles["value"][:3]
    out = []
    for i in range(n):
        angle = keys[i % len(keys)]
        hook = _fill(angles[angle][(i // len(keys)) % len(angles[angle])], c)
        look = LOOKS[(i * 3 + i // len(keys)) % len(LOOKS)]
        feats = c["f"][:]
        rnd.shuffle(feats)
        k = 3 if look in ("fast", "list") else 2
        scenes = [{"text": hook, "role": "hook"}]
        scenes += [{"text": f, "role": "feature"} for f in feats[:k]]
        price = lines["price"].format(price=c["price"]) if c["price"] else ""
        sub = lines["was"].format(old=c["old"]) if c["old"] else lines["cod"]
        if price:
            scenes.append({"text": price, "sub": sub, "role": "price"})
        if c["sizes"] and i % 3 == 0:
            scenes.append({"text": lines["sizes"].format(sizes=" · ".join(c["sizes"][:6])), "role": "info"})
        cta = ctas[i % len(ctas)]
        scenes.append({"text": cta, "sub": c["brand"], "role": "cta"})
        start = (i * 2) % nimg
        for j, s in enumerate(scenes):
            s["image"] = (start + j) % nimg
        out.append(_finish({
            "angle": angle, "look": look, "hook": hook, "scenes": scenes, "cta": cta,
            "caption": f"{hook} {c['title']} — {price or ''}. {cta}".replace(" — .", "."),
            "hashtags": _tags(data, c),
            "voiceover": " ".join(s["text"] for s in scenes if s["role"] != "info"),
        }, i, data, lang))
    return out


def _tags(data, c):
    words = [c["short"], c["brand"]] + [t for t in (data["product"].get("tags") or []) if isinstance(t, str)][:4]
    tags = []
    for w in words:
        w = re.sub(r"[^A-Za-z0-9]", "", w or "")
        if w and w.lower() not in [t.lower() for t in tags]:
            tags.append(w)
    return ["#" + t for t in tags] + ["#bangladesh", "#onlineshopping"]


def _finish(s, i, data, lang):
    s["n"] = i + 1
    s["lang"] = lang
    genre, bpm = MUSIC.get(s["look"], ("pulse", 110))
    s["music"] = {"genre": genre, "bpm": bpm}
    p = data["product"]
    s["prompt"] = s.get("prompt") or (
        f"Vertical 9:16 product video of {p['title']}. {s['angle']} angle. Slow cinematic camera move around the "
        f"product, soft studio light, clean background, true colours, no text, no logos, no people's faces "
        f"changed. Keep the product exactly as in the photo.")
    return s


# ---------------- Claude ----------------
SCHEMA = {
    "type": "object",
    "properties": {"scripts": {"type": "array", "items": {
        "type": "object",
        "properties": {
            "angle": {"type": "string"},
            "look": {"type": "string", "enum": LOOKS},
            "hook": {"type": "string"},
            "scenes": {"type": "array", "items": {"type": "object", "properties": {
                "text": {"type": "string"}, "sub": {"type": "string"},
                "role": {"type": "string", "enum": ["hook", "feature", "price", "info", "cta"]},
                "image": {"type": "integer"}},
                "required": ["text", "sub", "role", "image"], "additionalProperties": False}},
            "cta": {"type": "string"},
            "caption": {"type": "string"},
            "hashtags": {"type": "array", "items": {"type": "string"}},
            "voiceover": {"type": "string"},
            "prompt": {"type": "string"},
        },
        "required": ["angle", "look", "hook", "scenes", "cta", "caption", "hashtags", "voiceover", "prompt"],
        "additionalProperties": False}}},
    "required": ["scripts"], "additionalProperties": False,
}

SYSTEM = """You write short vertical video ads (Reels, TikTok, Shorts) for online shops in Bangladesh.
You get one product (title, price, features, photos) and the shop (what it sells, who buys).
Write the number of scripts asked, each clearly different: a different selling angle (problem/solution,
feature, offer, social proof, gift, styling, detail, urgency, POV, value, comparison, unboxing…), a
different hook (the first 1–2 seconds, under 8 words, specific to this product), and a look from the list:
bold (big punchy text), luxe (calm, premium), fast (quick cuts), price (offer-led), list (features one by
one), ugc (casual, phone-style text), story (slow, emotional), clean (minimal).
Each script has 4 to 6 scenes, on-screen text under 9 words each; `sub` is a small second line or "".
Use only facts from the product data: never invent prices, discounts, sizes, materials or reviews.
`image` is the index of the product photo to show (0 to photo count − 1); vary them.
`price` scenes state the real price (and the old price only if given). The last scene is the call to
action (cash on delivery is normal in Bangladesh).
`caption`: the post text, 1–3 sentences. `hashtags`: 4–8. `voiceover`: what a voice would say, natural.
`prompt`: a prompt for an AI video model to animate the product photo: camera move, light, setting,
mood; the product must stay exactly as in the photo; no text in the video.
Language: write on-screen text, caption and voiceover in {lang}."""

LANG_NAMES = {"en": "English", "banglish": "Banglish (Bangla in English letters, as Bangladeshi shoppers write)",
              "bn": "Bangla (Bangla script)"}


def claude_key():
    from . import db
    return db.get_setting("anthropic_api_key") or os.environ.get("ANTHROPIC_API_KEY") or ""


def claude_available():
    return bool(claude_key()) or bool(os.environ.get("ANTHROPIC_AUTH_TOKEN")) or \
        os.path.isdir(os.path.expanduser("~/.config/anthropic"))


def claude_scripts(data, n=50, lang="en"):
    import anthropic

    key = claude_key()
    client = anthropic.Anthropic(api_key=key) if key else anthropic.Anthropic()
    p, st = data["product"], data["store"]
    nimg = max(1, len(p.get("images_local") or p.get("images") or [1]))
    brief = {
        "product": {k: p.get(k) for k in ("title", "brand", "type", "price", "compare_at", "currency", "features",
                                           "options", "available")} | {"description": p.get("description", "")[:1500],
                                                                      "photo_count": nimg},
        "shop": {k: st.get(k) for k in ("name", "description", "sells", "audience")},
    }
    out = []
    while len(out) < n:  # in batches, so one long answer can't fail all 50
        k = min(25, n - len(out))
        done = [s["hook"] for s in out]
        msg = (f"Write {k} scripts.\n{json.dumps(brief, ensure_ascii=False)}\n"
               + (f"Already written (do not repeat these hooks or angles' wording): {json.dumps(done, ensure_ascii=False)}"
                  if done else ""))
        with client.beta.messages.stream(
            model=MODEL, max_tokens=32000,
            betas=["server-side-fallback-2026-07-01"], fallbacks="default",
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
            system=SYSTEM.replace("{lang}", LANG_NAMES.get(lang, "English")),
            messages=[{"role": "user", "content": msg}],
        ) as stream:
            r = stream.get_final_message()
        if r.stop_reason != "end_turn":
            raise RuntimeError(f"Claude stopped early ({r.stop_reason}).")
        got = json.loads(next(b.text for b in r.content if b.type == "text"))["scripts"]
        if not got:
            break
        out += got[:k]
    res = []
    for i, s in enumerate(out[:n]):
        for sc in s["scenes"]:
            sc["image"] = max(0, min(nimg - 1, int(sc.get("image", 0))))
            if not sc.get("sub"):
                sc.pop("sub", None)
        res.append(_finish(s, i, data, lang))
    return res


def write_scripts(data, n=50, lang="en"):
    """(scripts, writer name). Claude when set up; the built-in writer otherwise or if Claude fails."""
    if claude_available():
        try:
            return claude_scripts(data, n, lang), "claude"
        except Exception as e:  # noqa: BLE001
            note = f"Claude failed ({type(e).__name__}: {str(e)[:120]}); used the built-in writer."
            s = builtin_scripts(data, n, "banglish" if lang == "bn" else lang)
            return s, note
    return builtin_scripts(data, n, "banglish" if lang == "bn" else lang), "builtin"
