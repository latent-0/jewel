"""Data collectors. Each one uses an official API or a plain public-page fetch, stores raw values as
metric snapshots with source + capture time, and reports ok / skipped / error to the run log.
Nothing scrapes behind a login."""
import json
import math
import time
import re
import secrets
from datetime import datetime, timedelta, timezone

import httpx
from bs4 import BeautifulSoup

from . import ai, config, db

UA = {"User-Agent": "KYU-Audit/0.2 (jewellery business audit; contact via KYU)"}
FESTIVE_WORDS = re.compile(r"diwali|deepavali|dhanteras|akshaya|tritiya|navratri|dussehra|dasara|ugadi|gudi padwa|rakhi|raksha|"
                           r"karwa|pongal|sankranti|onam|varamahalakshmi|festive|festival|muhurat|wedding season", re.I)
CTA_WORDS = re.compile(r"call|whatsapp|visit|dm\b|direct message|book|shop now|link in bio|enquire|inquire|walk in|store", re.I)
NON_LATIN = re.compile(r"[ऀ-ॿಀ-೿]")  # Devanagari, Kannada


class Run:
    """Collects log lines and cost for one refresh run; enforces the per-run cost cap."""

    def __init__(self, run_id: int, deadline: float | None = None):
        self.id, self.log, self.cost, self.deadline = run_id, [], 0.0, deadline

    def check_time(self) -> None:
        """On serverless hosts a run must end before the function time limit; stop cleanly instead."""
        if self.deadline and time.monotonic() > self.deadline:
            raise TimeUp("Time limit for one run reached; finished steps are saved and the next refresh continues")

    def add(self, step: str, status: str, detail: str = "", brand: str = "") -> None:
        self.log.append({"at": db.now(), "brand": brand, "step": step, "status": status, "detail": detail})
        db.x("UPDATE runs SET log=?, cost_usd=? WHERE id=?", (json.dumps(self.log), round(self.cost, 4), self.id))

    def spend(self, usd: float) -> None:
        self.cost += usd
        if self.cost > config.RUN_COST_CAP_USD:
            raise CostCapReached(f"Cost cap ${config.RUN_COST_CAP_USD} reached")


class CostCapReached(Exception):
    pass


class TimeUp(CostCapReached):
    """Raised through the same paths as the cost cap: the run stops and keeps what it has."""


def haversine_km(a_lat, a_lng, b_lat, b_lng) -> float:
    p = math.pi / 180
    h = (math.sin((b_lat - a_lat) * p / 2) ** 2 +
         math.cos(a_lat * p) * math.cos(b_lat * p) * math.sin((b_lng - a_lng) * p / 2) ** 2)
    return round(12742 * math.asin(math.sqrt(h)), 2)


def names_for(brand: dict) -> list[str]:
    names = [brand["name"]] + (json.loads(brand.get("aliases") or "[]"))
    if brand.get("full_name"):
        names.append(brand["full_name"])
    return [n for n in dict.fromkeys(names) if n and len(n) >= 3]


def _digits(s: str) -> str:
    d = re.sub(r"\D", "", s or "")
    return d[-10:]


# ---------------- website (keyless) ----------------
def _page_phones(soup) -> set[str]:
    """Indian mobile and landline numbers (080 4092 4995, +91 80 4092 4995) shown or linked on a page."""
    text = soup.get_text(" ") + " " + " ".join(a.get("href", "") for a in soup.find_all("a", href=re.compile(r"^(tel:|https://wa\.me)")))
    mobiles = re.findall(r"(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)", text)
    landlines = re.findall(r"(?<!\d)((?:\+91[\s-]?|0)[1-9]\d{1,3}[\s-]?\d{3,4}[\s-]?\d{3,4})(?!\d)", text)
    return {_digits(m) for m in mobiles + [n for n in landlines if len(re.sub(r"\D", "", n)) == (12 if n.startswith("+") else 11)]}


def website(brand: dict, run: Run) -> None:
    url = brand.get("website")
    if not url:
        return run.add("website", "skipped", "No website on file", brand["id"])
    if not url.startswith("http"):
        url = "https://" + url
    src = f"Website fetch ({url})"
    with httpx.Client(follow_redirects=True, timeout=20, headers=UA) as c:
        r = c.get(url)
        r.raise_for_status()
        soup = BeautifulSoup(r.text, "html.parser")
        types = set()

        def walk(o):
            if isinstance(o, dict):
                t = o.get("@type")
                types.update(t if isinstance(t, list) else [t] if t else [])
                for v in o.values():
                    walk(v)
            elif isinstance(o, list):
                for v in o:
                    walk(v)

        for s in soup.find_all("script", type="application/ld+json"):
            try:
                walk(json.loads(s.string or ""))
            except Exception:
                pass
        origin = f"{r.url.scheme}://{r.url.host}"
        sitemap = False
        for path in ("/sitemap.xml", "/sitemap_index.xml", "/wp-sitemap.xml"):
            try:
                sr = c.get(origin + path)
                if sr.status_code == 200 and "<" in sr.text[:200]:
                    sitemap = True
                    break
            except httpx.HTTPError:
                pass
        phones = _page_phones(soup)
        # the store number is often only on the contact page
        contact = next((u for a in soup.find_all("a", href=re.compile("contact", re.I))
                        if (u := r.url.join(a["href"].strip())).scheme in ("http", "https") and u.host == r.url.host), None)
        if contact:
            try:
                cr = c.get(contact)
                if cr.status_code == 200:
                    phones |= _page_phones(BeautifulSoup(cr.text, "html.parser"))
            except httpx.HTTPError:
                pass
    phones = sorted(phones)
    checks = {
        "siteHttps": r.url.scheme == "https",
        "siteTitle": bool(soup.title and (soup.title.string or "").strip()),
        "siteH1": len(soup.find_all("h1")) > 0,
        "siteMetaDescription": bool(soup.find("meta", attrs={"name": "description"})),
        "siteSchemaLocal": bool(types & {"LocalBusiness", "JewelryStore", "Store", "Organization"}),
        "siteSchemaProduct": "Product" in types,
        "siteFaq": "FAQPage" in types,
        "siteSitemap": sitemap,
    }
    for k, v in checks.items():
        db.snapshot(brand["id"], k, v, src, run.id)
    db.snapshot(brand["id"], "schema", checks["siteSchemaLocal"] or checks["siteSchemaProduct"], src, run.id)
    db.snapshot(brand["id"], "sitePhones", phones, src, run.id)
    passed = sum(1 for v in checks.values() if v)
    db.snapshot(brand["id"], "siteHealth", round(passed / len(checks) * 100), src, run.id)
    run.add("website", "ok", f"{passed}/{len(checks)} checks passed; schema types: {', '.join(sorted(t for t in types if t)) or 'none'}", brand["id"])


# ---------------- PageSpeed Insights ----------------
def pagespeed_fetch(brand: dict) -> tuple[int | None, str, str]:
    """Network only (safe to run in a thread): (score, status, detail)."""
    url = brand.get("website")
    if not url:
        return None, "skipped", "No website on file"
    params = {"url": url if url.startswith("http") else "https://" + url, "strategy": "mobile", "category": "performance"}
    if config.PAGESPEED_API_KEY:
        params["key"] = config.PAGESPEED_API_KEY
    try:  # an error page loads fast, so its score would mean nothing
        status = httpx.get(params["url"], headers=UA, follow_redirects=True, timeout=15).status_code
        if status in (402, 404, 410) or status >= 500:
            return None, "error", f"Website returns an error page ({status}), so its speed was not scored"
    except httpx.HTTPError:
        pass
    try:
        r = httpx.get("https://www.googleapis.com/pagespeedonline/v5/runPagespeed", params=params, timeout=120)
        if r.status_code == 429:
            return None, "error", "Rate limited: add PAGESPEED_API_KEY"
        r.raise_for_status()
        score = round(r.json()["lighthouseResult"]["categories"]["performance"]["score"] * 100)
    except Exception as e:  # noqa: BLE001
        return None, "error", re.sub(r"([?&]key=)[^&'\s]+", r"\1***", f"{type(e).__name__}: {e}")[:200]
    return score, "ok", f"Mobile performance {score}/100"


def pagespeed_record(brand: dict, result: tuple, run: Run) -> None:
    score, status, detail = result
    if score is not None:
        db.snapshot(brand["id"], "pagespeed", score, "PageSpeed Insights API (mobile)", run.id)
    run.add("pagespeed", status, detail, brand["id"])


def pagespeed(brand: dict, run: Run) -> None:
    pagespeed_record(brand, pagespeed_fetch(brand), run)


# ---------------- Google Places ----------------
PLACES = "https://places.googleapis.com/v1"
DETAIL_FIELDS = "id,displayName,formattedAddress,location,rating,userRatingCount,photos,regularOpeningHours,types,websiteUri,nationalPhoneNumber,businessStatus,googleMapsUri"


def _places_headers(fields: str) -> dict:
    return {"X-Goog-Api-Key": config.GOOGLE_PLACES_API_KEY, "X-Goog-FieldMask": fields, "Content-Type": "application/json"}


def store_of(brand_id: str):
    return db.q1("SELECT * FROM stores WHERE brand_id=? ORDER BY id LIMIT 1", (brand_id,))


def find_place(brand: dict, store) -> dict | None:
    query = " ".join(filter(None, [brand["name"], store and store["locality"], store and store["city"]]))
    body = {"textQuery": query, "maxResultCount": 5}
    if store and store["lat"]:
        body["locationBias"] = {"circle": {"center": {"latitude": store["lat"], "longitude": store["lng"]}, "radius": 5000.0}}
    r = httpx.post(f"{PLACES}/places:searchText", headers=_places_headers("places." + DETAIL_FIELDS.replace(",", ",places.")), json=body, timeout=20)
    r.raise_for_status()
    places = r.json().get("places", [])
    keys = [n.lower() for n in names_for(brand)]
    for p in places:
        name = p.get("displayName", {}).get("text", "").lower()
        if any(k in name or name in k for k in keys):
            return p
    return None


def places(brand: dict, run: Run) -> None:
    if not config.GOOGLE_PLACES_API_KEY:
        return run.add("places", "skipped", "GOOGLE_PLACES_API_KEY not set", brand["id"])
    store = store_of(brand["id"])
    pid = (store or {}).get("gbp_place_id") or brand.get("gbp_place_id")
    if pid:
        r = httpx.get(f"{PLACES}/places/{pid}", headers=_places_headers(DETAIL_FIELDS), timeout=20)
        r.raise_for_status()
        p = r.json()
    else:
        p = find_place(brand, store)
        if not p:
            return run.add("places", "error", "No matching Google Business Profile found; set the place id manually", brand["id"])
        db.x("UPDATE brands SET gbp_place_id=? WHERE id=?", (p["id"], brand["id"]))
    status = p.get("businessStatus")
    if status and status != "OPERATIONAL":
        db.snapshot(brand["id"], "gbpStatus", status, "Google Places API", run.id)
        if status == "CLOSED_PERMANENTLY":  # a closed shop is not a competitor: drop it, and never auto-add it again
            db.x("UPDATE competitor_links SET active=0 WHERE competitor_id=?", (brand["id"],))
            return run.add("places", "warning", f"Google lists this business as permanently closed; removed from competitor sets", brand["id"])
    loc = p.get("location")
    if store and loc and (store["approx_location"] or not store["lat"]):
        db.x("UPDATE stores SET lat=?, lng=?, approx_location=0, address=COALESCE(address, ?) WHERE id=?",
             (loc["latitude"], loc["longitude"], p.get("formattedAddress"), store["id"]))
    src = "Google Places API"
    fields = ["rating", "userRatingCount", "photos", "regularOpeningHours", "types", "websiteUri", "nationalPhoneNumber", "formattedAddress"]
    complete = round(sum(1 for f in fields if p.get(f)) / len(fields) * 100)
    vals = {
        "gbpRating": p.get("rating"), "gbpReviews": p.get("userRatingCount"),
        "gbpPhotos": len(p.get("photos", [])),  # Places returns at most 10 photo refs: a floor, not a total
        "gbpComplete": complete, "gbpPhone": p.get("nationalPhoneNumber"), "gbpMapsUrl": p.get("googleMapsUri"),
    }
    for k, v in vals.items():
        if v is not None:
            db.snapshot(brand["id"], k, v, src, run.id)
    hist = db.metric_history(brand["id"], "gbpReviews")
    cutoff = datetime.now(timezone.utc) - timedelta(days=80)
    old = [h for h in hist if datetime.fromisoformat(h["at"]) <= cutoff]
    if old and vals["gbpReviews"] is not None:
        db.snapshot(brand["id"], "gbpReviewGrowth", vals["gbpReviews"] - old[-1]["value"], "KYU review-count snapshots", run.id)
    site_phones, _ = db.latest_metrics(brand["id"])
    phones = site_phones.get("sitePhones") or []
    if vals["gbpPhone"] and phones:
        db.snapshot(brand["id"], "napConsistent", _digits(vals["gbpPhone"]) in phones, "Website vs Google Business Profile phone", run.id)
    rated = f"{vals['gbpRating']}★ from {vals['gbpReviews']} reviews" if vals["gbpReviews"] else "no Google reviews yet"
    run.add("places", "ok", f"{p.get('displayName', {}).get('text')}: {rated}", brand["id"])
    _store_profiles(brand, store, p, run)


def _store_profiles(brand: dict, main, main_place: dict, run: Run) -> None:
    """Capture Google profiles for the branches that have a Places ID."""
    stores = db.q("SELECT * FROM stores WHERE brand_id=? ORDER BY id", (brand["id"],))
    if len(stores) < 2:
        return
    metrics, _ = db.latest_metrics(brand["id"])
    previous = {item["store_id"]: item for item in metrics.get("storesGbp", [])}
    out = []
    fields = ["rating", "userRatingCount", "photos", "regularOpeningHours", "types", "websiteUri", "nationalPhoneNumber", "formattedAddress"]
    for st in stores:
        try:
            if main and st["id"] == main["id"]:
                p = main_place
            elif st["gbp_place_id"]:
                r = httpx.get(f"{PLACES}/places/{st['gbp_place_id']}", headers=_places_headers(DETAIL_FIELDS), timeout=20)
                r.raise_for_status()
                p = r.json()
            else:
                continue
        except httpx.HTTPError as e:
            run.add("places", "warning", f"Google Places request failed for store {st['pincode']}: {e}", brand["id"])
            if st["id"] in previous:
                out.append(previous[st["id"]])
            continue
        out.append({"store_id": st["id"], "pincode": st["pincode"], "locality": st["locality"], "address": st["address"],
                    "name": p.get("displayName", {}).get("text"), "rating": p.get("rating"), "reviews": p.get("userRatingCount"),
                    "photos": len(p.get("photos", [])), "complete": round(sum(bool(p.get(f)) for f in fields) / len(fields) * 100),
                    "status": p.get("businessStatus"), "maps_url": p.get("googleMapsUri"), "place_id": p.get("id"),
                    "captured_at": db.now()})
    if out:
        db.snapshot(brand["id"], "storesGbp", out, "Google Places API, one profile per store", run.id)
        run.add("places", "ok", "Store profiles: " + ", ".join(o["pincode"] for o in out), brand["id"])


def suggest_competitors(client_id: str, radius_km: float) -> list[dict]:
    if not config.GOOGLE_PLACES_API_KEY:
        raise RuntimeError("GOOGLE_PLACES_API_KEY not set")
    store = store_of(client_id)
    if not store or not store["lat"]:
        raise RuntimeError("Client store has no map location")
    body = {"includedTypes": ["jewelry_store"], "maxResultCount": 20, "rankPreference": "POPULARITY",
            "locationRestriction": {"circle": {"center": {"latitude": store["lat"], "longitude": store["lng"]}, "radius": min(radius_km, 50) * 1000.0}}}
    r = httpx.post(f"{PLACES}/places:searchNearby", headers=_places_headers("places." + DETAIL_FIELDS.replace(",", ",places.")), json=body, timeout=20)
    r.raise_for_status()
    client = db.q1("SELECT gbp_place_id FROM brands WHERE id=?", (client_id,))
    linked = {r["gbp_place_id"] for r in db.q("""SELECT b.gbp_place_id FROM competitor_links l JOIN brands b ON b.id=l.competitor_id
                                                 WHERE l.client_id=? AND l.active=1""", (client_id,))}
    out = []
    for p in r.json().get("places", []):
        if p["id"] == (client or {}).get("gbp_place_id") or p.get("businessStatus", "OPERATIONAL") != "OPERATIONAL":
            continue
        loc = p.get("location", {})
        out.append({
            "place_id": p["id"], "name": p.get("displayName", {}).get("text"), "address": p.get("formattedAddress"),
            "lat": loc.get("latitude"), "lng": loc.get("longitude"), "rating": p.get("rating"), "reviews": p.get("userRatingCount"),
            "website": p.get("websiteUri"), "distance_km": haversine_km(store["lat"], store["lng"], loc.get("latitude", 0), loc.get("longitude", 0)),
            "already_linked": p["id"] in linked, "pincode": db.pincode_of(p.get("formattedAddress")),
            "same_pin": bool(store.get("pincode")) and db.pincode_of(p.get("formattedAddress")) == store.get("pincode"),
        })
    return sorted(out, key=lambda o: (not o["same_pin"], o["distance_km"]))


AREA_MIN, AREA_MAX = 3, 4  # jewellers from the client's own PIN code
NEAR_MAX, NEAR_KM = 4, 5.0  # plus up to this many from neighbouring PIN codes within this distance


def area_pick(client_id: str) -> dict:
    """Keep the local set filled: 3-4 jewellers from the client's PIN code, plus up to 4 from nearby PIN codes.

    With a Places key: nearby jewellery stores, sorted into same-PIN and other-PIN by their address, most-reviewed first.
    Without one: jewellers already in the database, nearest first.
    A jeweller a person removed is never re-added. Returns what was added and why."""
    store = store_of(client_id)
    pin = (store or {}).get("pincode") or db.pincode_of((store or {}).get("address"))
    if not pin:
        return {"added": [], "note": "The client's store address has no PIN code"}
    linked = db.q("""SELECT b.id, b.gbp_place_id, s.pincode, l.source FROM competitor_links l JOIN brands b ON b.id=l.competitor_id
                     LEFT JOIN stores s ON s.brand_id=b.id WHERE l.client_id=? AND l.active=1 AND b.is_sample=0""", (client_id,))
    removed = db.q("""SELECT b.id, b.gbp_place_id FROM competitor_links l JOIN brands b ON b.id=l.competitor_id
                      WHERE l.client_id=? AND l.active=0""", (client_id,))
    skip_ids = {r["id"] for r in linked} | {r["id"] for r in removed}
    skip_places = {r["gbp_place_id"] for r in linked + removed if r["gbp_place_id"]}
    same = sum(1 for r in linked if r["pincode"] == pin and not db.area_of(r["source"]))
    near = sum(1 for r in linked if r["pincode"] and r["pincode"] != pin and not db.area_of(r["source"]))
    need_same = AREA_MAX - same if same < AREA_MIN else 0
    need_near = max(0, NEAR_MAX - near)
    added = []
    if need_same or need_near:
        if config.GOOGLE_PLACES_API_KEY and store.get("lat"):
            found = [p for p in suggest_competitors(client_id, NEAR_KM) if p["place_id"] not in skip_places and p.get("pincode")]
            found.sort(key=lambda o: -(o.get("reviews") or 0))
            for tier, want, match in (("same-pin", need_same, lambda p: p["pincode"] == pin), ("nearby-pin", need_near, lambda p: p["pincode"] != pin)):
                for p in [p for p in found if match(p)][:want]:
                    added.append(_link_new(client_id, p["name"], p.get("address"), p.get("website"), p["place_id"],
                                           p.get("lat"), p.get("lng"), p.get("distance_km"), tier, approx=False))
        else:
            rows = db.q("""SELECT b.id, s.lat, s.lng, s.pincode FROM brands b JOIN stores s ON s.brand_id=b.id
                           WHERE b.is_client=0 AND b.is_sample=0 AND COALESCE(s.pincode,'')<>'' AND b.id<>?""", (client_id,))
            def dist(r):
                return haversine_km(store["lat"], store["lng"], r["lat"], r["lng"]) if store.get("lat") and r["lat"] else None
            rows = [dict(r, d=dist(r)) for r in rows if r["id"] not in skip_ids]
            rows.sort(key=lambda r: r["d"] if r["d"] is not None else 99)
            pools = (("same-pin", need_same, [r for r in rows if r["pincode"] == pin]),
                     ("nearby-pin", need_near, [r for r in rows if r["pincode"] != pin and r["d"] is not None and r["d"] <= NEAR_KM]))
            for tier, want, pool in pools:
                for r in pool[:want]:
                    db.x("""INSERT INTO competitor_links(client_id,competitor_id,distance_km,source,active) VALUES(?,?,?,?,1)
                            ON CONFLICT(client_id,competitor_id) DO UPDATE SET active=1, source=excluded.source""", (client_id, r["id"], r["d"], tier))
                    added.append(r["id"])
    db.retire_placeholders(client_id)
    now_same = db.q1("""SELECT COUNT(*) AS n FROM competitor_links l JOIN stores s ON s.brand_id=l.competitor_id
                        WHERE l.client_id=? AND l.active=1 AND substr(COALESCE(l.source,''),1,5)<>'area:' AND s.pincode=?""", (client_id, pin))["n"]
    now_near = db.q1("""SELECT COUNT(*) AS n FROM competitor_links l JOIN stores s ON s.brand_id=l.competitor_id JOIN brands b ON b.id=l.competitor_id
                        WHERE l.client_id=? AND l.active=1 AND substr(COALESCE(l.source,''),1,5)<>'area:' AND b.is_sample=0 AND COALESCE(s.pincode,'')<>'' AND s.pincode<>?""", (client_id, pin))["n"]
    names = [r["name"] for r in db.q(f"SELECT name FROM brands WHERE id IN ({','.join('?' * len(added))})", tuple(added))] if added else []
    note = f"{now_same} from {pin}, {now_near} from nearby PIN codes" + (f"; added {', '.join(names)}" if names else "")
    if now_same < AREA_MIN or now_near < NEAR_MAX:
        note += ("; Google Places found no more" if config.GOOGLE_PLACES_API_KEY
                 else "; add GOOGLE_PLACES_API_KEY to find more automatically, or add them by hand")
    return {"added": added, "pin": pin, "same_pin": now_same, "nearby": now_near, "note": note}


def _link_new(client_id, name, address, website, place_id, lat, lng, dist, source, approx=True) -> str:
    cid = db.slug(name or "jeweller")
    if db.q1("SELECT id FROM brands WHERE id=?", (cid,)):
        cid = f"{cid}-{secrets.token_hex(2)}"
    cs = store_of(client_id) or {}
    db.x("INSERT INTO brands(id,name,website,gbp_place_id,is_client,created_at) VALUES(?,?,?,?,0,?)",
         (cid, name, website, place_id, db.now()))
    db.x("""INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode) VALUES(?,?,?,?,?,?,?,?,?)""",
         (cid, address, cs.get("locality"), cs.get("city"), cs.get("state"), lat, lng, int(approx or lat is None), db.pincode_of(address)))
    db.x("""INSERT INTO competitor_links(client_id,competitor_id,distance_km,source,active) VALUES(?,?,?,?,1)
            ON CONFLICT(client_id,competitor_id) DO UPDATE SET active=1""", (client_id, cid, dist, source))
    return cid


# ---------------- Instagram Graph API (Business Discovery) ----------------
def instagram(brand: dict, run: Run) -> None:
    if not (config.IG_ACCESS_TOKEN and config.IG_BUSINESS_ID):
        return run.add("instagram", "skipped", "IG_ACCESS_TOKEN / IG_BUSINESS_ID not set", brand["id"])
    username = (brand.get("handle") or "").lstrip("@")
    if not username or brand.get("is_sample"):
        return run.add("instagram", "skipped", "No Instagram handle", brand["id"])
    base = f"https://graph.facebook.com/{config.IG_GRAPH_VERSION}/{config.IG_BUSINESS_ID}"
    media_fields = "id,caption,like_count,comments_count,media_type,media_product_type,timestamp,permalink,media_url,thumbnail_url"
    posts, after, profile = [], None, None
    horizon = datetime.now(timezone.utc) - timedelta(days=183)
    for _ in range(5):
        media = f"media.limit(50){{{media_fields}}}" if not after else f"media.after({after}).limit(50){{{media_fields}}}"
        fields = f"business_discovery.username({username}){{followers_count,media_count,name,{media}}}"
        r = httpx.get(base, params={"fields": fields, "access_token": config.IG_ACCESS_TOKEN}, timeout=30)
        if r.status_code != 200:
            msg = r.json().get("error", {}).get("message", r.text[:200])
            return run.add("instagram", "error", f"Graph API: {msg} (only business/creator accounts are visible)", brand["id"])
        bd = r.json()["business_discovery"]
        profile = profile or bd
        page = bd.get("media", {})
        posts += page.get("data", [])
        after = page.get("paging", {}).get("cursors", {}).get("after")
        if not after or not posts or datetime.fromisoformat(posts[-1]["timestamp"].replace("+0000", "+00:00")) < horizon:
            break
    src = "Instagram Graph API (Business Discovery)"
    for p in posts:
        db.x("""INSERT INTO posts(external_id,brand_id,posted_at,media_type,product_type,permalink,like_count,comment_count,caption,media_url,thumb_url,fetched_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(external_id) DO UPDATE SET like_count=excluded.like_count,
                comment_count=excluded.comment_count, media_url=excluded.media_url, thumb_url=excluded.thumb_url, fetched_at=excluded.fetched_at""",
             (p["id"], brand["id"], p["timestamp"].replace("+0000", "+00:00"), p.get("media_type"), p.get("media_product_type"), p.get("permalink"),
              p.get("like_count"), p.get("comments_count"), p.get("caption"), p.get("media_url"), p.get("thumbnail_url"), db.now()))
    followers = profile.get("followers_count")
    db.snapshot(brand["id"], "followers", followers, src, run.id)
    db.snapshot(brand["id"], "totalPosts", profile.get("media_count"), src, run.id)
    compute_post_metrics(brand["id"], followers, run.id, src)
    hist = db.metric_history(brand["id"], "followers")
    cutoff = datetime.now(timezone.utc) - timedelta(days=80)
    old = [h for h in hist if datetime.fromisoformat(h["at"]) <= cutoff]
    if old and old[-1]["value"]:
        db.snapshot(brand["id"], "followerGrowth90", round((followers - old[-1]["value"]) / old[-1]["value"] * 100, 1), "KYU follower snapshots", run.id)
    run.add("instagram", "ok", f"{followers:,} followers, {len(posts)} recent posts fetched", brand["id"])


def compute_post_metrics(brand_id: str, followers: int, run_id, src: str) -> None:
    now = datetime.now(timezone.utc)
    rows = db.q("SELECT * FROM posts WHERE brand_id=? ORDER BY posted_at DESC", (brand_id,))
    for r in rows:
        r["dt"] = datetime.fromisoformat(r["posted_at"])
    in_days = lambda d: [r for r in rows if r["dt"] >= now - timedelta(days=d)]
    p3, p6 = in_days(91), in_days(182)
    weeks = [0] * 26
    for r in p6:
        w = 25 - min(25, (now - r["dt"]).days // 7)
        weeks[w] += 1
    recent = [r for r in rows[:30] if r["like_count"] is not None]
    eng = round(sum((r["like_count"] or 0) + (r["comment_count"] or 0) for r in recent) / len(recent) / followers * 100, 2) if recent and followers else None
    last50 = rows[:50] or [{}]
    fmt = {"reel": 0, "carousel": 0, "image": 0}
    for r in last50:
        if r.get("product_type") == "REELS" or r.get("media_type") == "VIDEO":
            fmt["reel"] += 1
        elif r.get("media_type") == "CAROUSEL_ALBUM":
            fmt["carousel"] += 1
        elif r:
            fmt["image"] += 1
    total = sum(fmt.values()) or 1
    caps = [r.get("caption") or "" for r in last50 if r]
    vals = {
        "posts3m": len(p3), "posts6m": len(p6), "activity": weeks,
        "formatMix": {k: v / total for k, v in fmt.items()},
        "ctaRate": round(sum(1 for c in caps if CTA_WORDS.search(c)) / max(1, len(caps)), 2),
        "captionNonEnglish": round(sum(1 for c in caps if NON_LATIN.search(c)) / max(1, len(caps)), 2),
        "festivePosts": sum(1 for r in p6 if FESTIVE_WORDS.search(r.get("caption") or "")),
    }
    if eng is not None:
        vals["engagement"] = eng
    for k, v in vals.items():
        db.snapshot(brand_id, k, v, src, run_id)
    top = sorted(rows[:50], key=lambda r: (r["like_count"] or 0) + (r["comment_count"] or 0), reverse=True)[:5]
    db.snapshot(brand_id, "topPosts", [{"permalink": r["permalink"], "likes": r["like_count"], "comments": r["comment_count"],
                                        "posted_at": r["posted_at"], "post_id": r["external_id"]} for r in top], src, run_id)


# ---------------- Vision content tagging (Claude) ----------------
def vision(brand: dict, run: Run) -> None:
    if not config.ANTHROPIC_ENABLED:
        return run.add("vision", "skipped", "ANTHROPIC_API_KEY not set", brand["id"])
    posts = db.q("SELECT * FROM posts WHERE brand_id=? ORDER BY posted_at DESC LIMIT ?", (brand["id"], config.VISION_MAX_POSTS))
    if not posts:
        return run.add("vision", "skipped", "No posts fetched yet", brand["id"])
    done = errors = 0
    for p in posts:
        if db.q1("SELECT post_id FROM post_analysis WHERE post_id=?", (p["external_id"],)):
            continue
        run.check_time()
        url = p["thumb_url"] if p["media_type"] == "VIDEO" else p["media_url"]
        if not url:
            continue
        try:
            tags, cost = ai.tag_image(url)
            run.spend(cost)
        except CostCapReached:
            raise
        except Exception as e:  # noqa: BLE001 - one bad image must not stop the run
            errors += 1
            run.add("vision", "warning", f"Post {p['permalink']}: {e}", brand["id"])
            continue
        db.x("""INSERT INTO post_analysis(post_id,shoot_type,synthetic_likelihood,palette,festive,has_product,model_version,analysed_at)
                VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(post_id) DO UPDATE SET shoot_type=excluded.shoot_type,
                synthetic_likelihood=excluded.synthetic_likelihood, palette=excluded.palette, festive=excluded.festive,
                has_product=excluded.has_product, model_version=excluded.model_version, analysed_at=excluded.analysed_at""",
             (p["external_id"], tags["shoot_type"], tags["synthetic_likelihood"], json.dumps(tags["palette"][:3]),
              int(tags["festive"]), int(tags["has_product"]), config.CLAUDE_MODEL, db.now()))
        done += 1
    aggregate_content(brand["id"], run.id)
    run.add("vision", "ok", f"{done} new posts tagged ({errors} failed); cached tags reused", brand["id"])


def _hex_rgb(h: str):
    h = h.lstrip("#")
    try:
        return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        return None


def aggregate_content(brand_id: str, run_id) -> None:
    rows = db.q("""SELECT a.*, p.posted_at FROM post_analysis a JOIN posts p ON p.external_id=a.post_id
                   WHERE p.brand_id=? ORDER BY p.posted_at DESC LIMIT ?""", (brand_id, config.VISION_MAX_POSTS))
    if not rows:
        return
    keys = ["studio", "instore", "flatlay", "ugc", "festive"]
    counts = {k: 0 for k in keys}
    for r in rows:
        st = r["manual_override"] or r["shoot_type"]
        if st in counts:
            counts[st] += 1
    total = sum(counts.values()) or 1
    by_hand = all(r["model_version"] == "manual review" for r in rows)
    src = f"Tagged by hand from the last {len(rows)} grid posts" if by_hand else f"Vision model ({config.CLAUDE_MODEL}) on last {len(rows)} posts"
    db.snapshot(brand_id, "contentMix", {k: v / total for k, v in counts.items()}, src, run_id)
    if not by_hand:
        db.snapshot(brand_id, "syntheticShare", round(sum(1 for r in rows if (r["synthetic_likelihood"] or 0) >= 0.6) / len(rows), 2), src, run_id)
    else:  # judged by eye where a reviewer marked each post; labelled as such
        judged = [r for r in rows if r["synthetic_likelihood"] is not None]
        if len(judged) >= 6:
            db.snapshot(brand_id, "syntheticShare", round(sum(1 for r in judged if r["synthetic_likelihood"] >= 0.6) / len(judged), 2),
                        f"Judged by eye on the last {len(judged)} grid posts (rendered or AI-generated look)", run_id)
    db.snapshot(brand_id, "gridTiles", [{"post_id": r["post_id"], "shoot_type": r["manual_override"] or r["shoot_type"],
                                         "synthetic": (r["synthetic_likelihood"] or 0) >= 0.6} for r in rows[:12]], src, run_id)
    # Grid cohesion: how close the dominant colours of the latest 12 posts are to each other (0-100).
    pals = [[c for c in (_hex_rgb(h) for h in json.loads(r["palette"] or "[]")) if c] for r in rows[:12]]
    pals = [p for p in pals if p]
    if len(pals) >= 3:
        dists = []
        for i in range(len(pals)):
            for j in range(i + 1, len(pals)):
                dists.append(min(math.dist(a, b) for a in pals[i] for b in pals[j]))
        avg = sum(dists) / len(dists)
        db.snapshot(brand_id, "gridCohesion", round(100 * (1 - min(1, avg / 180))), src + " · palette distance", run_id)


# ---------------- Local search rank (SerpAPI) ----------------
def serp(client: dict, brands: list[dict], run: Run, area: dict | None = None) -> None:
    if not config.SERPAPI_KEY:
        return run.add("serp", "skipped", "SERPAPI_KEY not set", client["id"])
    store = store_of(client["id"]) or {}
    loc, city = (area or {}).get("name") or store.get("locality") or "", store.get("city") or ""
    queries = [f"jewellery shop in {loc} {city}", f"gold jewellers near {loc} {city}", f"bridal jewellery {city}",
               f"diamond jewellery {loc} {city}", f"best jewellers in {loc}"][: config.SERP_MAX_QUERIES]
    ranks = {b["id"]: [] for b in brands}
    for qtext in queries:
        r = httpx.get("https://serpapi.com/search.json", params={
            "engine": "google", "q": qtext, "location": f"{city}, {store.get('state') or 'Karnataka'}, India",
            "gl": "in", "hl": "en", "api_key": config.SERPAPI_KEY}, timeout=60)
        r.raise_for_status()
        data = r.json()
        local = data.get("local_results")
        local = local.get("places", []) if isinstance(local, dict) else (local or [])
        organic = data.get("organic_results", [])
        for b in brands:
            keys = [n.lower() for n in names_for(b)]
            domain = re.sub(r"^https?://(www\.)?", "", (b.get("website") or "")).split("/")[0]
            pos = None
            for i, p in enumerate(local, 1):
                if any(k in (p.get("title") or "").lower() for k in keys):
                    pos = i
                    break
            if pos is None:
                for i, o in enumerate(organic, 1):
                    if (domain and domain in (o.get("link") or "")) or any(k in (o.get("title") or "").lower() for k in keys):
                        pos = len(local) + i
                        break
            ranks[b["id"]].append(pos or 21)  # 21 = not in the first page
    for b in brands:
        avg = round(sum(ranks[b["id"]]) / len(ranks[b["id"]]), 1)
        src = f"SerpAPI Google results, {len(queries)} local queries"
        if area and b["id"] == client["id"]:
            db.save_area_metrics(client["id"], area["id"], {"localRank": avg}, src)
        else:
            db.snapshot(b["id"], "localRank", avg, src, run.id)
    run.add("serp", "ok", f"{len(queries)} {loc} queries ranked for {len(brands)} brands", client["id"])


# ---------------- AEO prompt panel (Claude + web search) ----------------
def _since(days: int) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")


def aeo_month_spend() -> float:
    """AEO spend (USD) so far in the current calendar month, across all jewellers."""
    start = datetime.now(timezone.utc).replace(day=1, hour=0, minute=0, second=0, microsecond=0).isoformat(timespec="seconds")
    r = db.q1("SELECT COALESCE(SUM(cost_usd),0) AS s FROM aeo_results WHERE created_at>=?", (start,))
    return float(r["s"] or 0)


def aeo_cost_per_answer() -> float:
    r = db.q1("""SELECT AVG(cost_usd) AS a, COUNT(*) AS n FROM (SELECT cost_usd FROM aeo_results
                 WHERE cached=0 AND cost_usd>0 ORDER BY id DESC LIMIT 200) AS recent""")
    return float(r["a"]) if r and r["n"] else config.AEO_EST_PER_ANSWER_USD


def _cached_answer(text: str, city: str, run_index: int):
    """A real (not itself reused) answer to the same question, same city, inside the cache window."""
    return db.q1("""SELECT answer, cited, created_at FROM aeo_results WHERE prompt=? AND city=? AND run_index=? AND cached=0
                    AND answer!='' AND created_at>=? ORDER BY id DESC LIMIT 1""",
                 (text, city, run_index, _since(config.AEO_CACHE_DAYS)))


def aeo_plan(client: dict, brands: list[dict], fresh: bool = False) -> list[dict]:
    """The questions one AEO pass would ask, each marked with a reusable saved answer if there is one."""
    store = store_of(client["id"]) or {}
    area, city = store.get("locality") or "", store.get("city") or ""
    rivals = [b for b in brands if b["id"] != client["id"]]
    plan = []
    for p in db.q("SELECT * FROM aeo_prompts WHERE active=1 ORDER BY id LIMIT ?", (config.AEO_MAX_PROMPTS,)):
        text = p["text"].replace("[area]", area).replace("[city]", city).replace("[jeweller]", client["name"])
        if "[competitor]" in text:
            if not rivals:
                continue
            text = text.replace("[competitor]", rivals[0]["name"])
        for i in range(config.AEO_RUNS_PER_PROMPT):
            plan.append({"text": text, "run_index": i, "cached": None if fresh else _cached_answer(text, city, i)})
    return plan


def aeo_last(client_id: str):
    """When this jeweller's AI answers were last actually asked (reused answers, and answers read by hand, stored at
    run_index 100+, do not count: they must not hold back the first real pass)."""
    return db.q1("SELECT MAX(created_at) AS at FROM aeo_results WHERE client_id=? AND cached=0 AND run_index<100",
                 (client_id,))["at"]


def aeo_estimate(client: dict, brands: list[dict], fresh: bool = False) -> dict:
    plan = aeo_plan(client, brands, fresh)
    to_ask = sum(1 for p in plan if not p["cached"])
    per = aeo_cost_per_answer()
    last = aeo_last(client["id"])
    next_due = (datetime.fromisoformat(last) + timedelta(days=config.AEO_EVERY_DAYS)).isoformat(timespec="seconds") if last else None
    spent = aeo_month_spend()
    est = round(to_ask * per, 2)
    return {"configured": config.ANTHROPIC_ENABLED, "answers": len(plan), "reused": len(plan) - to_ask, "to_ask": to_ask,
            "est_usd": est, "per_answer_usd": round(per, 3), "month_spent_usd": round(spent, 2),
            "month_budget_usd": config.AEO_MONTHLY_BUDGET_USD, "fits_budget": spent + est <= config.AEO_MONTHLY_BUDGET_USD,
            "last_run_at": last, "next_due_at": next_due, "every_days": config.AEO_EVERY_DAYS, "cache_days": config.AEO_CACHE_DAYS}


def aeo(client: dict, brands: list[dict], run: Run, fresh: bool = False) -> None:
    if not config.ANTHROPIC_ENABLED:
        return run.add("aeo", "skipped", "ANTHROPIC_API_KEY not set", client["id"])
    store = store_of(client["id"]) or {}
    city, state = store.get("city") or "", store.get("state") or ""
    plan = aeo_plan(client, brands, fresh)
    to_ask = sum(1 for p in plan if not p["cached"])
    spent, per = aeo_month_spend(), aeo_cost_per_answer()
    budget = config.AEO_MONTHLY_BUDGET_USD
    if to_ask and spent + to_ask * per > budget:
        return run.add("aeo", "skipped", f"Monthly AEO budget: ${spent:.2f} of ${budget:.2f} spent; this pass needs about "
                       f"${to_ask * per:.2f} for {to_ask} new answers. Previous AEO results are kept.", client["id"])
    mention_count = {b["id"]: 0 for b in brands}
    positions = {b["id"]: [] for b in brands}
    answers = asked = 0
    for p in plan:
        if p["cached"]:
            answer, cited, cost = p["cached"]["answer"], json.loads(p["cached"]["cited"] or "[]"), 0.0
        else:
            if spent + per > budget:  # stop before going over; partial results would skew the shares
                return run.add("aeo", "skipped", f"Monthly AEO budget reached after {asked} new answers; shares not updated", client["id"])
            run.check_time()
            answer, cited, cost = ai.ask_with_search(p["text"], city, state)
            spent += cost
            asked += 1
            run.spend(cost)
        answers += 1
        found = []
        low = answer.lower()
        for b in brands:
            idx = [low.find(n.lower()) for n in names_for(b)]
            idx = [k for k in idx if k >= 0]
            if idx:
                found.append((min(idx), b["id"]))
        found.sort()
        mentions = [{"brand_id": bid, "position": pos + 1} for pos, (_, bid) in enumerate(found)]
        for m in mentions:
            mention_count[m["brand_id"]] += 1
            positions[m["brand_id"]].append(m["position"])
        db.x("""INSERT INTO aeo_results(run_id,client_id,prompt,engine,run_index,answer,mentions,cited,created_at,city,cost_usd,cached)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
             (run.id, client["id"], p["text"], config.CLAUDE_MODEL, p["run_index"], answer, json.dumps(mentions), json.dumps(cited),
              db.now(), city, round(cost, 5), 0 if not p["cached"] else 1))
    total = sum(mention_count.values())
    src = f"AEO panel: {answers} answers from {config.CLAUDE_MODEL} with web search"
    for b in brands:
        db.snapshot(b["id"], "aeoShare", round(mention_count[b["id"]] / total * 100, 1) if total else 0.0, src, run.id)
        db.snapshot(b["id"], "aeoMentionRate", round(mention_count[b["id"]] / max(1, answers) * 100, 1), src, run.id)
        if positions[b["id"]]:
            db.snapshot(b["id"], "aeoPosition", round(sum(positions[b["id"]]) / len(positions[b["id"]]), 1), src, run.id)
    run.add("aeo", "ok", f"{answers} answers ({asked} asked new, {answers - asked} reused from the last {config.AEO_CACHE_DAYS} days); "
            f"{total} brand mentions across the set; AEO spend this month ${spent:.2f} of ${budget:.2f}", client["id"])


# ---------------- Seasonality (Google Trends via pytrends, optional) ----------------
def trends(region: str, run: Run) -> None:
    try:
        from pytrends.request import TrendReq
    except ImportError:
        return run.add("trends", "skipped", "pytrends not installed; demand index stays illustrative")
    py = TrendReq(hl="en-IN", tz=330)
    py.build_payload(["gold jewellery", "bridal jewellery", "diamond ring", "gold coin"], timeframe="today 5-y", geo=region)
    df = py.interest_over_time()
    if df.empty:
        return run.add("trends", "error", "Google Trends returned no data")
    series = df.drop(columns=[c for c in df.columns if c == "isPartial"]).sum(axis=1)
    by_month = series.groupby(series.index.month).mean()
    mean = by_month.mean()
    start = datetime.now()
    for i in range(12):
        m = (start.month - 1 + i) % 12 + 1
        y = start.year + (start.month - 1 + i) // 12
        db.x("""INSERT INTO trend_series(region,month,value,captured_at) VALUES(?,?,?,?)
                ON CONFLICT(region,month) DO UPDATE SET value=excluded.value, captured_at=excluded.captured_at""",
             (region, f"{y}-{m:02d}", round(float(by_month[m] / mean), 2), db.now()))
    run.add("trends", "ok", f"5-year seasonality index for {region}")
