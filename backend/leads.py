"""Wedding leads for a client jeweller (admin only, never in shared audits).

A lead is a public Instagram post announcing an engagement, roka, pre-wedding shoot or wedding in Bangalore,
made by (or tagging) a wedding vendor with at least MIN_VENDOR_FOLLOWERS followers. The team reviews each lead,
then comments and sends the DM by hand from the jeweller's own account; nothing here posts or messages anyone.

Refresh uses only the official Instagram Graph API (Business Discovery for the vendor watch list, Hashtag Search
for the Bangalore wedding tags), so it needs IG_ACCESS_TOKEN + IG_BUSINESS_ID. Without them, leads are added by
the operator through /api/leads/import (read by hand from public posts) and the refresh reports that it was skipped.
Couples' names and handles live only in the database, never in this repository."""
import json
import re
from datetime import datetime, timedelta, timezone

import httpx

from . import config, db

MIN_VENDOR_FOLLOWERS = 50_000
LOOKBACK_DAYS = 21
HASHTAGS = ["bangaloreengagement", "bangaloreengagementshoot", "bangaloreprewedding", "bangalorewedding"]

# Bangalore wedding vendors with 50k+ followers, checked on Instagram on 15 Dec 2026 (public business accounts).
VENDORS = [
    ("thehouseontheclouds", "photographer", 268_000),
    ("makeupbyvinutha", "makeup artist", 146_000),
    ("makeoverwithlakshmi_shetty", "makeup artist", 145_000),
    ("mjgorgeousmakeup", "makeup artist", 115_000),
    ("dejavumakeupbyvinni", "makeup artist", 113_000),
    ("makeupbydivyanagaraj", "makeup artist", 96_000),
    ("zerogravityphotobangalore", "photographer", 89_000),
    ("celebrides_weddings_and_events", "decor and events", 85_000),
    ("vivekkrishnanphotography", "photographer", 77_000),
    ("monalisamandalmakeup", "makeup artist", 59_000),
    ("nageshmakeover09", "makeup artist", 58_000),
    ("meragi.celebrations", "wedding planner", 413_000),
]

EVENT_WORDS = [
    ("engagement", r"\bengage(d|ment)\b|ring ceremony|nischitartha|nishchay|said yes|\byes is official|\bmangni\b"),
    ("roka", r"\broka\b|\bsagai\b"),
    ("save the date", r"save the date|countdown|\bdays to go\b|months to go"),
    ("pre-wedding", r"pre-?wedding|couple shoot|engagement shoot"),
    ("wedding", r"\bwedding\b|muhurtham|\bshaadi\b|\bnikah\b|\bvivah\b|\bpheras?\b|haldi|mehendi|sangeet|\broce\b"),
]
PREMIUM_VENUES = ["tamarind tree", "taj", "leela", "itc gardenia", "itc windsor", "jw marriott", "ritz", "four seasons",
                  "oberoi", "shangri-la", "sheraton", "amitarasa", "bangalore palace", "palace grounds", "clarks exotica",
                  "conrad", "st. regis", "udaipur", "jaipur", "goa", "bali", "thailand", "dubai", "abroad", "destination"]
NOT_A_COUPLE = {"the", "our", "bride", "groom", "love", "team", "and", "with", "for", "in", "at", "by", "mua", "venue"}
STATUSES = ["new", "commented", "dm sent", "replied", "visit booked", "not a fit"]

# Tables: lead_vendors and leads (see db.SCHEMA).



def seed_vendors() -> None:
    if db.q1("SELECT 1 FROM settings WHERE key='lead_vendors_v1'"):
        return
    for h, cat, f in VENDORS:
        db.x("""INSERT INTO lead_vendors(handle,category,followers,source,checked_at,active) VALUES(?,?,?,?,?,1)
                ON CONFLICT(handle) DO NOTHING""", (h, cat, f, "Instagram profile, read by hand 2026-12-15", "2026-12-15T10:00:00+00:00"))
    db.set_setting("lead_vendors_v1", db.now())


# ---------------- text helpers ----------------
def event_of(caption: str) -> str | None:
    low = (caption or "").lower()
    for name, rx in EVENT_WORDS:
        if re.search(rx, low):
            return name
    return None


def couple_of(caption: str) -> str:
    for a, b in re.findall(r"\b([A-Z][a-z]{2,})\s*(?:&|\band\b|\bweds\b|♥️?|❤️?|🤍|\bx\b|×)\s*([A-Z][a-z]{2,})\b", caption or ""):
        if a.lower() not in NOT_A_COUPLE and b.lower() not in NOT_A_COUPLE:
            return f"{a} & {b}"
    m = re.search(r"\b([A-Z][a-z]{2,})[’']s (?:engagement|roka|wedding|pre-?wedding|muhurtham|sangeet|haldi|mehendi)", caption or "")
    return m.group(1) if m else ""


def mentions(caption: str) -> list[str]:
    return list(dict.fromkeys(h.rstrip(".").lower() for h in re.findall(r"@([A-Za-z0-9._]{2,30})", caption or "")))


def signals_of(caption: str, vendors: list[dict]) -> list[str]:
    out = []
    top = max((v.get("followers") or 0 for v in vendors), default=0)
    if top >= 100_000:
        out.append(f"vendor with {top // 1000}K followers")
    elif top >= MIN_VENDOR_FOLLOWERS:
        out.append(f"vendor with {top // 1000}K followers")
    low = (caption or "").lower()
    for v in PREMIUM_VENUES:
        if v in low:
            out.append(f"mentions {v}")
    if re.search(r"\b(\d+|three|four|five)[- ]day\b", low):
        out.append("multi-day celebration")
    return out


def drafts(couple: str, event: str, brand_name: str) -> tuple[str, str]:
    first = couple.split(" & ")[0] if couple else ""
    partner = couple.split(" & ")[1] if " & " in couple else ""
    hello = f"Hi {first}," if first else "Hello,"
    what = {"engagement": "your engagement", "roka": "your roka", "save the date": "your upcoming wedding",
            "pre-wedding": "your upcoming wedding", "wedding": "your wedding celebrations"}.get(event, "your special news")
    with_p = f" to {partner}" if partner and event in ("engagement", "roka") else ""
    comment = f"Congratulations{', ' + couple if couple else ''}! 💛 Wishing you a beautiful journey ahead. Please check your DM ✨"
    dm = (f"{hello} many congratulations on {what}{with_p}! At {brand_name} we would be honoured to host you and your family "
          f"for a private viewing of our bridal collection, by appointment only. We will send a chauffeur-driven car to bring "
          f"you to the store and welcome you personally. Just reply with a day that suits you and we will arrange everything. "
          f"Warm regards, Team {brand_name}")
    return comment, dm


# ---------------- storage ----------------
def save_lead(client_id: str, d: dict, source: str) -> bool:
    """Insert one lead (d: post_id, permalink, posted_at, caption, vendors[{handle,followers,category}], optional
    couple, couple_handles, event, signals, dm_to). Returns True if new."""
    if db.q1("SELECT 1 FROM leads WHERE client_id=? AND post_id=?", (client_id, d["post_id"])):
        return False
    brand = db.q1("SELECT name FROM brands WHERE id=?", (client_id,))
    name = brand["name"] if brand else client_id
    cap = d.get("caption") or ""
    event = d.get("event") or event_of(cap) or "wedding"
    couple = d.get("couple") or couple_of(cap)
    vendors = d.get("vendors") or []
    sig = d.get("signals") or signals_of(cap, vendors)
    handles = d.get("couple_handles") or []
    comment, dm = drafts(couple, event, name)
    db.x("""INSERT INTO leads(client_id,post_id,permalink,posted_at,event,couple,couple_handles,vendors,signals,caption,
            comment_draft,dm_draft,dm_to,status,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'new',?,?,?)""",
         (client_id, d["post_id"], d.get("permalink"), d.get("posted_at"), event, couple, json.dumps(handles), json.dumps(vendors),
          json.dumps(sig), cap[:1500], d.get("comment_draft") or comment, d.get("dm_draft") or dm,
          d.get("dm_to") or (handles[0] if handles else ""), source, db.now(), db.now()))
    return True


def list_leads(client_id: str) -> dict:
    rows = db.q("SELECT * FROM leads WHERE client_id=? ORDER BY posted_at DESC, id DESC", (client_id,))
    for r in rows:
        for k in ("couple_handles", "vendors", "signals"):
            r[k] = json.loads(r[k] or "[]")
    vendors = db.q("SELECT * FROM lead_vendors WHERE active=1 ORDER BY followers DESC")
    last = db.get_setting(f"leads_refresh_{client_id}")
    return {"leads": rows, "vendors": vendors, "statuses": STATUSES, "min_vendor_followers": MIN_VENDOR_FOLLOWERS,
            "hashtags": HASHTAGS, "last_refresh": json.loads(last) if last else None,
            "api_ready": bool(config.IG_ACCESS_TOKEN and config.IG_BUSINESS_ID)}


def update_lead(lead_id: int, status: str | None, notes: str | None) -> None:
    if status is not None and status not in STATUSES:
        raise ValueError("Unknown status")
    if status is not None:
        db.x("UPDATE leads SET status=?, updated_at=? WHERE id=?", (status, db.now(), lead_id))
    if notes is not None:
        db.x("UPDATE leads SET notes=?, updated_at=? WHERE id=?", (notes[:2000], db.now(), lead_id))


# ---------------- daily refresh (official Graph API only) ----------------
def _graph(path: str, params: dict) -> dict:
    r = httpx.get(f"https://graph.facebook.com/{config.IG_GRAPH_VERSION}/{path}",
                  params={**params, "access_token": config.IG_ACCESS_TOKEN}, timeout=30)
    if r.status_code != 200:
        raise RuntimeError(r.json().get("error", {}).get("message", r.text[:200]))
    return r.json()


def _vendor(handle: str) -> dict | None:
    """Followers for a vendor, cached for 14 days. Business Discovery only sees business/creator accounts."""
    row = db.q1("SELECT * FROM lead_vendors WHERE handle=?", (handle,))
    fresh = row and row["checked_at"] and datetime.fromisoformat(row["checked_at"]) > datetime.now(timezone.utc) - timedelta(days=14)
    if fresh:
        return row
    try:
        bd = _graph(config.IG_BUSINESS_ID, {"fields": f"business_discovery.username({handle}){{followers_count}}"})["business_discovery"]
        f = bd.get("followers_count") or 0
    except Exception:  # noqa: BLE001 - personal accounts are not visible: treat as not a vendor
        f = 0
    db.x("""INSERT INTO lead_vendors(handle,category,followers,source,checked_at,active) VALUES(?,?,?,?,?,?)
            ON CONFLICT(handle) DO UPDATE SET followers=excluded.followers, checked_at=excluded.checked_at""",
         (handle, (row or {}).get("category") or "", f, "Instagram Graph API (Business Discovery)", db.now(), int(f >= MIN_VENDOR_FOLLOWERS)))
    return db.q1("SELECT * FROM lead_vendors WHERE handle=?", (handle,))


def refresh(client_id: str) -> dict:
    """Look for new leads. Safe to call daily; does nothing twice on the same day."""
    today = datetime.now(timezone.utc).date().isoformat()
    last = json.loads(db.get_setting(f"leads_refresh_{client_id}") or "null")
    if last and last.get("date") == today:
        return last
    log, added = [], 0
    if not (config.IG_ACCESS_TOKEN and config.IG_BUSINESS_ID):
        result = {"date": today, "at": db.now(), "added": 0, "status": "skipped",
                  "log": ["Instagram connector not set (IG_ACCESS_TOKEN + IG_BUSINESS_ID); leads are added by hand until then"]}
        db.set_setting(f"leads_refresh_{client_id}", json.dumps(result))
        return result
    horizon = datetime.now(timezone.utc) - timedelta(days=LOOKBACK_DAYS)
    fields = "id,caption,permalink,timestamp"
    candidates = []  # (media, author or None)
    for v in db.q("SELECT * FROM lead_vendors WHERE active=1 AND followers>=?", (MIN_VENDOR_FOLLOWERS,)):
        try:
            bd = _graph(config.IG_BUSINESS_ID, {"fields": f"business_discovery.username({v['handle']}){{followers_count,media.limit(25){{{fields}}}}}"})["business_discovery"]
            candidates += [(m, v["handle"]) for m in bd.get("media", {}).get("data", [])]
        except Exception as e:  # noqa: BLE001
            log.append(f"@{v['handle']}: {e}")
    for tag in HASHTAGS:
        try:
            hid = _graph("ig_hashtag_search", {"user_id": config.IG_BUSINESS_ID, "q": tag})["data"][0]["id"]
            media = _graph(f"{hid}/recent_media", {"user_id": config.IG_BUSINESS_ID, "fields": fields, "limit": 50})
            candidates += [(m, None) for m in media.get("data", [])]
        except Exception as e:  # noqa: BLE001
            log.append(f"#{tag}: {e}")
    seen = set()
    for m, author in candidates:
        if m["id"] in seen:
            continue
        seen.add(m["id"])
        at = datetime.fromisoformat(m["timestamp"].replace("+0000", "+00:00"))
        cap = m.get("caption") or ""
        if at < horizon or not event_of(cap):
            continue
        handles = ([author] if author else []) + mentions(cap)
        vendors = []
        for h in handles[:8]:
            row = _vendor(h)
            if row and (row["followers"] or 0) >= MIN_VENDOR_FOLLOWERS:
                vendors.append({"handle": h, "followers": row["followers"], "category": row["category"]})
        if not vendors:
            continue
        couple_handles = [h for h in mentions(cap) if h not in {v["handle"] for v in vendors}
                          and not (_vendor(h) or {}).get("followers")]
        if save_lead(client_id, {"post_id": m["id"], "permalink": m.get("permalink"), "posted_at": at.isoformat(),
                                 "caption": cap, "vendors": vendors, "couple_handles": couple_handles[:2]},
                     "Instagram Graph API"):
            added += 1
    result = {"date": today, "at": db.now(), "added": added, "status": "done", "checked": len(seen), "log": log[:20]}
    db.set_setting(f"leads_refresh_{client_id}", json.dumps(result))
    return result
