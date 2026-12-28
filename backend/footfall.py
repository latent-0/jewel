"""Two Google Places checks for the footfall tools.

Near-me ranking: for each pincode around the store, ask Places Text Search for "jewellery shop" biased to that pincode
and note where the store, and each competitor, comes in the top 20. Only place ids are requested (the cheapest
Text Search tier); ids are matched to the brands we already track. This is Google's search ranking for that query and
area, the closest official stand-in for what a phone shows for "jewellery shop near me". It is not the Maps app itself.

Reviews: the store's latest Google reviews (Places returns up to five) with reply drafts the store edits and posts
on Google itself, and review counts against competitors from the audit's own snapshots."""
from datetime import datetime, timedelta, timezone

import httpx

from . import config, db

PLACES = "https://places.googleapis.com/v1"
QUERIES = ["jewellery shop", "bridal jewellery", "gold jewellery shop", "diamond jewellery"]
MAX_CELLS = 16
COST_PER_SEARCH_USD = 0.0  # Text Search with ids only is in Google's no-charge tier; label as an estimate


def _headers(fields: str) -> dict:
    return {"X-Goog-Api-Key": config.GOOGLE_PLACES_API_KEY, "X-Goog-FieldMask": fields, "Content-Type": "application/json"}


def _place_ids(cid: str) -> dict:
    """Map every known Google place id to the brand it belongs to: the client and its competitors."""
    ids = {}
    brands = db.q("""SELECT id, name, gbp_place_id FROM brands WHERE id=? OR id IN
                     (SELECT l.competitor_id FROM competitor_links l JOIN brands r ON r.id=l.competitor_id WHERE l.client_id=? AND l.active=1 AND r.is_client=0)""", (cid, cid))
    names = {b["id"]: b["name"] for b in brands}
    for b in brands:
        if b["gbp_place_id"]:
            ids[b["gbp_place_id"]] = b["id"]
    for s in db.q(f"SELECT brand_id, gbp_place_id FROM stores WHERE gbp_place_id IS NOT NULL AND brand_id IN ({','.join('?' * len(names)) or "''"})",
                  tuple(names)):
        ids[s["gbp_place_id"]] = s["brand_id"]
    return ids, names


def cells(cid: str) -> list[dict]:
    """One search point per pincode: the middle of the tracked stores in it. The store's own pincode comes first."""
    rows = db.q("""SELECT s.pincode, s.locality, s.lat, s.lng, s.brand_id FROM stores s WHERE s.lat IS NOT NULL AND s.pincode!='' AND
                   (s.brand_id=? OR s.brand_id IN (SELECT l.competitor_id FROM competitor_links l JOIN brands r ON r.id=l.competitor_id WHERE l.client_id=? AND l.active=1 AND r.is_client=0))""", (cid, cid))
    by = {}
    for r in rows:
        c = by.setdefault(r["pincode"], {"pincode": r["pincode"], "locality": r["locality"] or "", "lats": [], "lngs": [], "own": False})
        c["lats"].append(r["lat"]); c["lngs"].append(r["lng"])
        c["own"] = c["own"] or r["brand_id"] == cid
        if r["brand_id"] == cid and r["locality"]:
            c["locality"] = r["locality"]
    out = [{"pincode": c["pincode"], "locality": c["locality"], "lat": sum(c["lats"]) / len(c["lats"]),
            "lng": sum(c["lngs"]) / len(c["lngs"]), "own": c["own"], "stores": len(c["lats"])} for c in by.values()]
    out.sort(key=lambda c: (not c["own"], -c["stores"]))
    return out[:MAX_CELLS]


def run_nearme(cid: str, query: str) -> dict:
    if not config.GOOGLE_PLACES_API_KEY:
        raise RuntimeError("GOOGLE_PLACES_API_KEY is not set, so rankings cannot be checked")
    query = query if query in QUERIES else QUERIES[0]
    ids, names = _place_ids(cid)
    grid = cells(cid)
    if not grid:
        raise RuntimeError("No store locations with pincodes yet. Add the store address in Admin first")
    out = []
    for c in grid:
        body = {"textQuery": query, "maxResultCount": 20, "rankPreference": "RELEVANCE",
                "locationBias": {"circle": {"center": {"latitude": c["lat"], "longitude": c["lng"]}, "radius": 2500.0}}}
        r = httpx.post(f"{PLACES}/places:searchText", headers=_headers("places.id"), json=body, timeout=20)
        r.raise_for_status()
        found = [p["id"] for p in r.json().get("places", [])]
        ranks = {}
        for i, pid in enumerate(found, 1):
            b = ids.get(pid)
            if b and b not in ranks:
                ranks[b] = i
        out.append({**c, "rank": ranks.get(cid), "ranks": ranks, "results": len(found)})
    res = {"at": db.now(), "query": query, "cells": out, "names": names, "searches": len(out),
           "source": "Google Places API Text Search (ids only), biased to each pincode"}
    db.set_setting(f"nearme:{cid}", res)
    hist = db.get_setting(f"nearme_hist:{cid}", []) or []
    seen = [c["rank"] for c in out if c["rank"]]
    hist.append({"at": res["at"], "query": query, "found_in": len(seen), "cells": len(out),
                 "avg_rank": round(sum(seen) / len(seen), 1) if seen else None})
    db.set_setting(f"nearme_hist:{cid}", hist[-60:])
    return res


def nearme(cid: str) -> dict:
    last = db.get_setting(f"nearme:{cid}")
    if last:   # rankings saved before a rival became a client still hold its name
        others = {b["id"] for b in db.q("SELECT id FROM brands WHERE is_client=1 AND id<>?", (cid,))}
        last["names"] = {k: v for k, v in (last.get("names") or {}).items() if k not in others}
        for c in last.get("cells") or []:
            c["ranks"] = {k: v for k, v in (c.get("ranks") or {}).items() if k not in others}
    return {"last": last, "history": db.get_setting(f"nearme_hist:{cid}", []) or [],
            "cells": cells(cid), "queries": QUERIES, "api_ready": bool(config.GOOGLE_PLACES_API_KEY)}


# ---------------- reviews ----------------
def _draft(rv: dict, store: str) -> str:
    who = (rv.get("author") or "").split(" ")[0] or "there"
    stars = rv.get("rating") or 0
    text = (rv.get("text") or "").lower()
    if stars >= 4:
        thing = "bridal set" if "bridal" in text or "wedding" in text else "piece" if any(w in text for w in ("necklace", "earring", "ring", "bangle")) else "visit"
        return (f"Thank you, {who}, for these kind words. It was a pleasure helping you with your {thing}, and we hope it brings "
                f"you joy for years to come. We look forward to welcoming you back at {store}.")
    if stars == 3:
        return (f"Thank you for your feedback, {who}. We are glad you visited {store}, and we would like to understand how we "
                f"could have made it better. Please message us or ask for the store manager on your next visit.")
    return (f"{who}, we are sorry your experience at {store} fell short. This is not the standard we hold ourselves to. "
            f"Please call the store and ask for the manager, so we can understand what happened and put it right.")


def fetch_reviews(cid: str) -> dict:
    if not config.GOOGLE_PLACES_API_KEY:
        raise RuntimeError("GOOGLE_PLACES_API_KEY is not set, so reviews cannot be read")
    b = db.q1("SELECT name, gbp_place_id FROM brands WHERE id=?", (cid,))
    pid = (b or {}).get("gbp_place_id") or (db.q1("SELECT gbp_place_id FROM stores WHERE brand_id=? AND gbp_place_id IS NOT NULL ORDER BY id LIMIT 1", (cid,)) or {}).get("gbp_place_id")
    if not pid:
        raise RuntimeError("This store's Google Business Profile is not linked yet. Run a refresh on the audit first")
    r = httpx.get(f"{PLACES}/places/{pid}", headers=_headers("rating,userRatingCount,reviews,googleMapsUri"), timeout=20)
    r.raise_for_status()
    p = r.json()
    reviews = []
    for rv in p.get("reviews", []):
        a = rv.get("authorAttribution", {})
        item = {"rating": rv.get("rating"), "text": (rv.get("text") or rv.get("originalText") or {}).get("text", ""),
                "when": rv.get("relativePublishTimeDescription", ""), "published": rv.get("publishTime", ""),
                "author": a.get("displayName", ""), "author_uri": a.get("uri", ""), "review_uri": rv.get("googleMapsUri", "")}
        item["draft"] = _draft(item, b["name"])
        reviews.append(item)
    res = {"at": db.now(), "rating": p.get("rating"), "count": p.get("userRatingCount"), "maps": p.get("googleMapsUri"),
           "reviews": reviews, "source": "Google Places API (up to 5 reviews, chosen by Google)"}
    db.set_setting(f"reviews:{cid}", res)
    return res


def reviews(cid: str) -> dict:
    brands = db.q("""SELECT id, name, is_client FROM brands WHERE id=? OR id IN
                     (SELECT l.competitor_id FROM competitor_links l JOIN brands r ON r.id=l.competitor_id WHERE l.client_id=? AND l.active=1 AND substr(COALESCE(l.source,''),1,5)<>'area:' AND r.is_client=0)""", (cid, cid))
    board = []
    for b in brands:
        m, src = db.latest_metrics(b["id"])
        if m.get("gbpReviews") is None:
            continue
        board.append({"id": b["id"], "name": b["name"], "own": b["id"] == cid, "rating": m.get("gbpRating"),
                      "reviews": m.get("gbpReviews"), "growth": m.get("gbpReviewGrowth"),
                      "checked": (src.get("gbpReviews") or {}).get("date")})
    board.sort(key=lambda x: -(x["reviews"] or 0))
    return {"latest": db.get_setting(f"reviews:{cid}"), "board": board, "api_ready": bool(config.GOOGLE_PLACES_API_KEY)}
