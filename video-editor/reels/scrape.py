"""Read a product link: what the product is, its price and photos, and what the shop sells and to whom.

Shopify first (every Shopify product page has a JSON twin at <product url>.js, and the shop's catalog at
/products.json), then any website through its structured data (JSON-LD Product, Open Graph, meta tags)
and, last, the page's own text and pictures.
"""
from __future__ import annotations

import html
import json
import os
import re
import urllib.parse
import urllib.request

from bs4 import BeautifulSoup

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0 Safari/537.36")
TIMEOUT = 20
MAX_IMAGES = 10


class ScrapeError(Exception):
    pass


def fetch(url: str, accept: str = "text/html,application/json;q=0.9,*/*;q=0.8", limit=8_000_000) -> tuple[bytes, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept, "Accept-Language": "en,bn;q=0.8"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return r.read(limit), r.headers.get("Content-Type", "")
    except Exception as e:  # noqa: BLE001
        raise ScrapeError(f"Could not open {url}: {e}") from e


def _json(url):
    try:
        b, _ = fetch(url, accept="application/json")
        return json.loads(b.decode("utf-8", "replace"))
    except Exception:  # noqa: BLE001
        return None


def text_of(html_text: str) -> str:
    if not html_text:
        return ""
    soup = BeautifulSoup(html_text, "html.parser")
    for li in soup.find_all("li"):
        li.insert_before("\n• ")
        li.insert_after("\n")
    for br in soup.find_all(["br", "p", "div", "h1", "h2", "h3", "h4", "tr"]):
        br.insert_before("\n")
        br.insert_after("\n")
    t = html.unescape(soup.get_text(" "))
    t = re.sub(r"[ \t\u00a0]+", " ", t)
    t = re.sub(r"\s*\n\s*", "\n", t)
    return t.strip()


def features_from(text: str, title: str = "") -> list[str]:
    """Short selling points from a description: its bullet lines, else its shortest clear sentences."""
    out = []
    for line in text.split("\n"):
        line = line.strip(" •-*–·\t")
        if re.match(r"(?i)(size|care|wash|shipping|delivery|return|note)\b[^:]{0,20}:", line):
            continue
        if 3 <= len(line.split()) <= 16 and not line.endswith(":") and line.lower() != title.lower():
            out.append(line)
    if len(out) < 3:
        for s in re.split(r"(?<=[.!?।])\s+", text.replace("\n", " ")):
            s = s.strip(" •-*")
            if 4 <= len(s.split()) <= 18 and s not in out:
                out.append(s.rstrip("."))
    seen, res = set(), []
    for f in out:
        k = f.lower()[:40]
        if k not in seen:
            seen.add(k)
            res.append(f)
    return res[:8]


def _money(v):
    if v is None or v == "":
        return None
    try:
        return round(float(str(v).replace(",", "")), 2)
    except ValueError:
        m = re.search(r"[\d,]+(?:\.\d+)?", str(v))
        return round(float(m.group().replace(",", "")), 2) if m else None


# ---------------- Shopify ----------------
def _shopify_product(url: str):
    u = urllib.parse.urlsplit(url)
    m = re.search(r"/products/([^/?#]+)", u.path)
    if not m:
        return None
    base = f"{u.scheme}://{u.netloc}"
    data = _json(f"{base}/products/{m.group(1)}.js")
    if not data or "title" not in data:
        return None
    variants = data.get("variants") or []
    price = (data.get("price") or (variants[0]["price"] if variants else 0)) / 100
    cmp_ = data.get("compare_at_price") or (variants[0].get("compare_at_price") if variants else None)
    imgs = []
    for im in data.get("images") or []:
        s = im if isinstance(im, str) else im.get("src", "")
        if s.startswith("//"):
            s = u.scheme + ":" + s
        imgs.append(s)
    desc = text_of(data.get("description") or "")
    return {
        "platform": "shopify",
        "title": data["title"],
        "brand": data.get("vendor") or "",
        "type": data.get("type") or "",
        "tags": data.get("tags") or [],
        "description": desc,
        "price": round(price, 2),
        "compare_at": round(cmp_ / 100, 2) if cmp_ and cmp_ > (data.get("price") or 0) else None,
        "currency": None,
        "images": imgs,
        "variants": [{"title": v.get("title"), "price": v.get("price", 0) / 100, "available": v.get("available", True)}
                     for v in variants][:30],
        "options": [{"name": o.get("name"), "values": o.get("values")} for o in data.get("options") or []
                    if isinstance(o, dict)],
        "available": data.get("available", True),
    }


def _shopify_catalog(base: str):
    data = _json(f"{base}/products.json?limit=60")
    if not data or "products" not in data:
        return None
    prods = data["products"]
    types, words = {}, {}
    for p in prods:
        t = (p.get("product_type") or "").strip()
        if t:
            types[t] = types.get(t, 0) + 1
        for w in re.findall(r"[A-Za-z]{4,}", p.get("title", "")):
            w = w.lower()
            words[w] = words.get(w, 0) + 1
    return {"count": len(prods), "types": sorted(types, key=types.get, reverse=True)[:8],
            "titles": [p.get("title") for p in prods[:20]],
            "words": sorted(words, key=words.get, reverse=True)[:15]}


# ---------------- any website ----------------
def _ld_products(soup):
    out = []
    for s in soup.find_all("script", type=lambda t: t and "ld+json" in t):
        try:
            data = json.loads(s.string or s.get_text() or "")
        except Exception:  # noqa: BLE001
            continue
        stack = [data]
        while stack:
            d = stack.pop()
            if isinstance(d, list):
                stack.extend(d)
            elif isinstance(d, dict):
                t = d.get("@type")
                ts = t if isinstance(t, list) else [t]
                if "Product" in ts or "ProductGroup" in ts:
                    out.append(d)
                for k in ("@graph", "mainEntity", "itemListElement", "hasVariant"):
                    if k in d:
                        stack.append(d[k])
    return out


def _meta(soup, *names):
    for n in names:
        tag = soup.find("meta", attrs={"property": n}) or soup.find("meta", attrs={"name": n}) \
            or soup.find("meta", attrs={"itemprop": n})
        if tag and tag.get("content"):
            return html.unescape(tag["content"]).strip()
    return ""


def _abs(base, u):
    if not u:
        return ""
    if isinstance(u, dict):
        u = u.get("url") or u.get("contentUrl") or ""
    return urllib.parse.urljoin(base, u.strip())


def _generic_product(url: str, page: str):
    soup = BeautifulSoup(page, "html.parser")
    lds = _ld_products(soup)
    ld = lds[0] if lds else {}
    title = ld.get("name") or _meta(soup, "og:title", "twitter:title") or (soup.title.string if soup.title else "") or ""
    title = re.sub(r"\s+", " ", html.unescape(title)).strip()
    desc = ld.get("description") or ""
    if not desc:
        for sel in ("[itemprop=description]", ".product-description", ".product__description", "#description",
                    ".woocommerce-product-details__short-description", "#tab-description", ".description"):
            el = soup.select_one(sel)
            if el and len(el.get_text(strip=True)) > 40:
                desc = str(el)
                break
    desc = text_of(desc) if "<" in desc else html.unescape(desc)
    if not desc:
        desc = _meta(soup, "og:description", "description", "twitter:description")
    offers = ld.get("offers") or {}
    if isinstance(offers, list):
        offers = offers[0] if offers else {}
    price = _money(offers.get("price") or offers.get("lowPrice")) or _money(
        _meta(soup, "product:price:amount", "og:price:amount", "price"))
    currency = offers.get("priceCurrency") or _meta(soup, "product:price:currency", "og:price:currency") or None
    if price is None:  # WooCommerce and many themes print it
        el = soup.select_one(".price ins .amount, .price .amount, [itemprop=price], .product-price, .price")
        if el:
            price = _money(el.get("content") or el.get_text())
    imgs = []
    li = ld.get("image")
    for im in (li if isinstance(li, list) else [li] if li else []):
        imgs.append(_abs(url, im))
    for n in ("og:image", "og:image:secure_url", "twitter:image"):
        v = _meta(soup, n)
        if v:
            imgs.append(_abs(url, v))
    for im in soup.select(".woocommerce-product-gallery img, .product img, [class*=product] img, main img"):
        src = im.get("data-large_image") or im.get("data-src") or im.get("src") or ""
        if src and not src.startswith("data:") and not re.search(r"logo|icon|sprite|placeholder|badge", src, re.I):
            imgs.append(_abs(url, src))
    brand = ld.get("brand")
    if isinstance(brand, dict):
        brand = brand.get("name")
    return {
        "platform": "website",
        "title": title,
        "brand": brand or _meta(soup, "og:site_name") or "",
        "type": ld.get("category") or "",
        "tags": [],
        "description": desc.strip(),
        "price": price,
        "compare_at": None,
        "currency": currency,
        "images": imgs,
        "variants": [],
        "options": [],
        "available": "OutOfStock" not in json.dumps(offers),
    }


def _site_info(base: str, home_html: str | None):
    info = {"name": "", "description": ""}
    if home_html:
        soup = BeautifulSoup(home_html, "html.parser")
        info["name"] = _meta(soup, "og:site_name") or (soup.title.string.strip() if soup.title and soup.title.string else "")
        info["description"] = _meta(soup, "og:description", "description")
        nav = [a.get_text(" ", strip=True) for a in soup.select("nav a, header a")][:40]
        info["menu"] = [n for n in dict.fromkeys(nav) if 2 < len(n) < 30][:15]
    return info


AUDIENCES = [
    (r"\bwomen|\bher\b|ladies|girls|bridal|jewel|earring|necklace|bracelet|ring\b|saree|kurti|lipstick|makeup|cosmetic|skincare|hijab|abaya",
     "Women 18–40 who follow fashion and beauty pages and buy gifts and accessories online"),
    (r"\bmen\b|\bhis\b|panjabi|beard|wallet|watch|sneaker|polo|denim|jersey|shirt",
     "Men 18–40 who care about style and shop on Facebook and Instagram"),
    (r"baby|kids|toddler|toy|school", "Parents of young children looking for safe, useful products"),
    (r"kitchen|home|decor|bedsheet|cushion|curtain|storage|organizer|cookware",
     "Home makers and families who want a neat, comfortable home"),
    (r"phone|gadget|earbud|headphone|charger|smart|bluetooth|usb|speaker|power bank",
     "Tech-savvy young people 16–35 who want good gadgets at a fair price"),
    (r"food|honey|tea|coffee|snack|organic|spice|ghee|dates",
     "Health-conscious families who want pure, tasty food delivered"),
    (r"gym|fitness|protein|yoga|sport", "Active people who work out and want to stay fit"),
]


def guess_audience(text: str) -> str:
    t = text.lower()
    for pat, who in AUDIENCES:
        if re.search(pat, t):
            return who
    return "Online shoppers who buy from Facebook and Instagram pages and want good value"


def download_images(urls, dest, limit=MAX_IMAGES):
    """Save the product's photos (the biggest version Shopify offers), skipping tiny and repeated ones."""
    os.makedirs(dest, exist_ok=True)
    saved, seen = [], set()
    for u in urls:
        if len(saved) >= limit:
            break
        key = re.sub(r"(_\d+x\d*|\?.*)$", "", u.split("/")[-1].split("?")[0])
        if not u or key in seen:
            continue
        seen.add(key)
        full = u
        if "cdn.shopify.com" in u or "/cdn/shop/" in u:
            full = re.sub(r"([?&])width=\d+", r"\1", u)
            full = full + ("&" if "?" in full else "?") + "width=1600"
        try:
            b, ct = fetch(full, accept="image/*", limit=15_000_000)
        except ScrapeError:
            continue
        if len(b) < 8000 or ("image" not in ct and not re.search(rb"^(\xff\xd8|\x89PNG|RIFF|GIF8)", b[:4])):
            continue
        ext = ".png" if b[:4] == b"\x89PNG" else ".webp" if b[:4] == b"RIFF" else ".jpg"
        p = os.path.join(dest, f"img{len(saved) + 1:02d}{ext}")
        with open(p, "wb") as f:
            f.write(b)
        saved.append(p)
    return saved


def scrape(url: str) -> dict:
    url = url.strip()
    if not re.match(r"^https?://", url):
        url = "https://" + url
    u = urllib.parse.urlsplit(url)
    if not u.netloc:
        raise ScrapeError("That doesn't look like a link.")
    base = f"{u.scheme}://{u.netloc}"
    prod = _shopify_product(url)
    page = None
    if not prod:
        b, ct = fetch(url)
        page = b.decode("utf-8", "replace")
        prod = _generic_product(url, page)
        if "cdn.shopify.com" in page or "Shopify.theme" in page:
            prod["platform"] = "shopify"
    if not prod.get("title"):
        raise ScrapeError("No product found on that page. Paste the link of one product's page.")
    home = None
    try:
        home = fetch(base + "/")[0].decode("utf-8", "replace")
    except ScrapeError:
        pass
    site = _site_info(base, home)
    catalog = _shopify_catalog(base) if prod["platform"] == "shopify" else None
    if not prod["currency"]:
        h = (page or home or "")
        prod["currency"] = "BDT" if re.search(r"৳|\bBDT\b|\bTk\b|Taka", h) or u.netloc.endswith(".bd") else \
            (re.search(r'"currency"\s*:\s*"([A-Z]{3})"', h).group(1) if re.search(r'"currency"\s*:\s*"([A-Z]{3})"', h) else "BDT")
    prod["images"] = list(dict.fromkeys(i for i in prod["images"] if i))
    prod["features"] = features_from(prod["description"], prod["title"])
    sells = (catalog or {}).get("types") or site.get("menu", [])[:8]
    blob = " ".join([prod["title"], prod["type"], " ".join(prod["tags"] if isinstance(prod["tags"], list) else []),
                     prod["description"][:600], site.get("description", ""), " ".join(sells)])
    store = {
        "name": site.get("name") or prod.get("brand") or u.netloc,
        "domain": u.netloc,
        "description": site.get("description", ""),
        "sells": sells,
        "catalog_size": (catalog or {}).get("count"),
        "other_products": (catalog or {}).get("titles", [])[:12],
        "audience": guess_audience(blob),
    }
    return {"url": url, "product": prod, "store": store}
