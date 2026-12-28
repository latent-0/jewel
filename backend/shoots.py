"""Shoot planner (admin only): the people and places a jeweller can book for a campaign or bridal shoot, on a map.

Eight circles: outdoor locations, studios (podcasts too), influencers, photographers and videographers, wedding
stylists, hair stylists, saree drapers, makeup artists. Places come from the Google Places API; Instagram-only people
carry their handle and follower count as checked on the date in `source`. Costs are planning estimates, not quotes:
each one says so, and the team overwrites it with the real quote (cost_source then reads "Quote").

A look is an inspiration image (uploaded, or a Pinterest pin) for one client, with a concept, tags and a plan: the
partners picked for it, each with the cost frozen at the moment it was picked."""
import json
import os
from datetime import datetime, timedelta, timezone

import httpx

from . import config, db

CIRCLES = [
    ("location", "Outdoor locations", "#2f6f4e"),
    ("studio", "Studios and podcast rooms", "#4a5a8c"),
    ("influencer", "Influencers 25K–1M", "#b0487a"),
    ("photographer", "Photographers and videographers", "#a06a1c"),
    ("stylist", "Wedding stylists", "#7a4fa0"),
    ("hair", "Hair stylists", "#3d8a8a"),
    ("draper", "Saree drapers", "#c0563a"),
    ("makeup", "Makeup artists", "#8a3d3d"),
]
CIRCLE_IDS = [c[0] for c in CIRCLES]
DATA_FILE = "shoot_partners_blr_2026-12-16.json"
ESTIMATE = "Planning estimate (typical Bangalore rate, Dec 2026)"
PHOTO_DAYS = 7
MAX_IMAGE = 1_500_000  # characters of a data: URL, about 1.1 MB of JPEG

# DSM's Pinterest mood board (shared by the team on 16 Dec 2026) and the two concepts shortlisted from it.
DSM = "dhanalakshmi-swarna-mahal"
CONCEPTS = {
    DSM: [
        {"name": "Indian with a Twist: Royal & Vintage",
         "description": "Royal looks, heritage weddings and vintage styling: a rich, timeless Indian feel with the jewellery as the highlight."},
        {"name": "Boho Indo-Western: Young & Contemporary",
         "description": "A fresh, youthful mix of Indian and Western styling that shows the jewellery in a fun, unconventional way."},
    ],
}
# Laxmi Diamonds: a board read from Pinterest search on 17 Dec 2026, around its closed-setting speciality.
LAXMI = "laxmi-diamonds-malleshwaram"
CONCEPTS[LAXMI] = [
    {"name": "Heirloom Bride: Closed-Setting Heritage",
     "description": "South Indian brides, Kanjeevaram silk and temple or heritage backdrops, with the closed-setting diamond haram and jhumkis as the hero."},
    {"name": "Modern Heirloom: Light Editorial Diamonds",
     "description": "Clean, moody editorial portraits of lighter closed- and open-setting pieces for a younger buyer: everyday and reception wear."},
]
# Praveen Jewels: a board read from Pinterest search on 29 Dec 2026, around what its own feed and site sell.
CONCEPTS[db.PRAVEEN] = [
    {"name": "Temple Heritage Bride: Antique Gold",
     "description": "South Indian brides in silk with layered antique and temple pieces, shot at stone temples or against dark, warm backdrops."},
    {"name": "Everyday Gold: Light Pieces, Real Sarees",
     "description": "One light necklace or a pair of jhumkis on a simple saree, in natural light: for buyers who want gold they can wear often."},
    {"name": "Silver for the Home: Pooja & Gifting",
     "description": "Silver thalis, lamps and bowls styled with flowers and lamps, for housewarmings, festivals and wedding gifts."},
]
PIN_FILE = {DSM: "pinterest_dsm_2026-12-16.json", LAXMI: "pinterest_laxmi_2026-12-17.json", db.PRAVEEN: "pinterest_praveen_2026-12-29.json"}


def _path(name: str) -> str:
    return os.path.join(os.path.dirname(__file__), "data", name)


def seed() -> None:
    """Loads the partner list and the Pinterest boards once (settings flags)."""
    if not db.q1("SELECT 1 FROM settings WHERE key='shoot_partners_v1'") and os.path.exists(_path(DATA_FILE)):
        t = db.now()
        for p in json.load(open(_path(DATA_FILE), encoding="utf-8")):
            db.x("""INSERT INTO shoot_partners(id,circle,sub,name,address,lat,lng,place_id,photo_ref,rating,reviews,website,instagram,
                    followers,cost_low,cost_high,cost_unit,cost_note,cost_source,source,active,updated_at)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?) ON CONFLICT(id) DO NOTHING""",
                 (p["id"], p["circle"], p.get("sub"), p["name"], p.get("address"), p.get("lat"), p.get("lng"), p.get("place_id"),
                  p.get("photo_ref"), p.get("rating"), p.get("reviews"), p.get("website"), p.get("instagram"), p.get("followers"),
                  p["cost_low"], p["cost_high"], p["cost_unit"], p["cost_note"], ESTIMATE, p["source"], t))
        db.set_setting("shoot_partners_v1", t)
    for client, concepts in CONCEPTS.items():
        flag = f"shoot_board_{client}_v1"
        if db.q1("SELECT 1 FROM settings WHERE key=?", (flag,)) or not db.q1("SELECT id FROM brands WHERE id=?", (client,)):
            continue
        if db.get_setting(f"concepts_{client}") is None:
            db.set_setting(f"concepts_{client}", concepts)
        fname = PIN_FILE.get(client)
        if fname and os.path.exists(_path(fname)):
            t = db.now()
            for pin in json.load(open(_path(fname), encoding="utf-8")):
                if db.q1("SELECT id FROM looks WHERE client_id=? AND source_url=?", (client, pin["link"])):
                    continue
                db.x("""INSERT INTO looks(client_id,title,concept,image,source_url,tags,notes,plan,days,created_at,updated_at)
                        VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                     (client, pin["title"] or "Pinterest pin", pin.get("concept", ""), pin["image"], pin["link"], json.dumps(["pinterest"]),
                      "From Pinterest (mood board, " + fname[-15:-5] + "). Pick a concept and plan the shoot.", "[]", 1, t, t))
        db.set_setting(flag, db.now())


# ---------------- partners ----------------
def _partner(r: dict) -> dict:
    r = dict(r)
    r["has_photo"] = bool(r.pop("photo_ref", None) and config.GOOGLE_PLACES_API_KEY)
    r.pop("photo_url", None), r.pop("photo_at", None)
    return r


def partners() -> dict:
    rows = db.q("SELECT * FROM shoot_partners WHERE active=1 ORDER BY circle, COALESCE(followers,0) DESC, COALESCE(reviews,0) DESC, name")
    return {"circles": [{"id": i, "label": l, "color": c} for i, l, c in CIRCLES], "partners": [_partner(r) for r in rows]}


def add_partner(d: dict) -> str:
    if d.get("circle") not in CIRCLE_IDS:
        raise ValueError("Unknown circle")
    if not (d.get("name") or "").strip():
        raise ValueError("Give a name")
    pid = f"{d['circle']}-{db.slug(d['name'])}"
    if db.q1("SELECT id FROM shoot_partners WHERE id=?", (pid,)):
        pid = f"{pid}-{os.urandom(2).hex()}"
    lo, hi = d.get("cost_low"), d.get("cost_high")
    db.x("""INSERT INTO shoot_partners(id,circle,sub,name,address,lat,lng,instagram,followers,website,cost_low,cost_high,cost_unit,cost_note,
            cost_source,source,active,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)""",
         (pid, d["circle"], d.get("sub"), d["name"].strip(), d.get("address"), d.get("lat"), d.get("lng"),
          (d.get("instagram") or "").lstrip("@").strip() or None, d.get("followers"), d.get("website"), lo, hi,
          d.get("cost_unit") or "per shoot day", d.get("cost_note") or "", "Quote" if lo else ESTIMATE, "Added by the team", db.now()))
    return pid


def update_partner(pid: str, d: dict) -> None:
    if not db.q1("SELECT id FROM shoot_partners WHERE id=?", (pid,)):
        raise KeyError(pid)
    sets, args = [], []
    for k in ("cost_low", "cost_high", "cost_unit", "cost_note", "active", "instagram", "followers", "sub"):
        if k in d and d[k] is not None:
            sets.append(f"{k}=?"), args.append(int(d[k]) if k == "active" else d[k])
    if "cost_low" in d or "cost_high" in d:
        sets.append("cost_source=?"), args.append(d.get("cost_source") or "Quote")
    if sets:
        db.x(f"UPDATE shoot_partners SET {', '.join(sets)}, updated_at=? WHERE id=?", (*args, db.now(), pid))


def photo_url(pid: str) -> str | None:
    """A short-lived Google photo URL (no key in it), fetched through Places Photos and kept for a week."""
    r = db.q1("SELECT photo_ref, photo_url, photo_at FROM shoot_partners WHERE id=?", (pid,))
    if not r or not r["photo_ref"] or not config.GOOGLE_PLACES_API_KEY:
        return None
    fresh = r["photo_at"] and datetime.fromisoformat(r["photo_at"]) > datetime.now(timezone.utc) - timedelta(days=PHOTO_DAYS)
    if r["photo_url"] and fresh:
        return r["photo_url"]
    res = httpx.get(f"https://places.googleapis.com/v1/{r['photo_ref']}/media",
                    params={"maxWidthPx": 480, "skipHttpRedirect": "true", "key": config.GOOGLE_PLACES_API_KEY}, timeout=20)
    res.raise_for_status()
    url = res.json().get("photoUri")
    if url:
        db.x("UPDATE shoot_partners SET photo_url=?, photo_at=? WHERE id=?", (url, db.now(), pid))
    return url


# ---------------- looks ----------------
def _look(r: dict) -> dict:
    r = dict(r)
    img = r.pop("image") or ""
    r["image_url"] = img if img.startswith("http") else (f"/api/looks/{r['id']}/image" if img else None)
    r["tags"] = json.loads(r.get("tags") or "[]")
    r["plan"] = json.loads(r.get("plan") or "[]")
    return r


def looks(client_id: str) -> dict:
    rows = db.q("SELECT * FROM looks WHERE client_id=? ORDER BY updated_at DESC, id DESC", (client_id,))
    return {"looks": [_look(r) for r in rows], "concepts": db.get_setting(f"concepts_{client_id}", []) or []}


def _clean_plan(plan) -> str:
    ids = {r["id"] for r in db.q("SELECT id FROM shoot_partners")}
    out = []
    for it in plan or []:
        if it.get("partner_id") in ids:
            out.append({"partner_id": it["partner_id"], "cost": max(0, int(it.get("cost") or 0)), "qty": max(1, int(it.get("qty") or 1))})
    return json.dumps(out)


def _check_image(img):
    if img and not (img.startswith("https://") or img.startswith("data:image/")):
        raise ValueError("The image must be an upload or an https link")
    if img and len(img) > MAX_IMAGE:
        raise ValueError("That image is too large; use one under 1 MB")


def add_look(client_id: str, d: dict) -> int:
    _check_image(d.get("image"))
    t = db.now()
    return db.x("""INSERT INTO looks(client_id,title,concept,image,source_url,tags,notes,plan,days,created_at,updated_at)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                (client_id, (d.get("title") or "Untitled look").strip(), d.get("concept") or "", d.get("image"), d.get("source_url"),
                 json.dumps(d.get("tags") or []), d.get("notes") or "", _clean_plan(d.get("plan")), int(d.get("days") or 1), t, t))


def update_look(look_id: int, d: dict) -> None:
    if not db.q1("SELECT id FROM looks WHERE id=?", (look_id,)):
        raise KeyError(look_id)
    sets, args = [], []
    for k in ("title", "concept", "source_url", "notes", "days"):
        if k in d and d[k] is not None:
            sets.append(f"{k}=?"), args.append(d[k])
    if d.get("image") is not None:
        _check_image(d["image"]), sets.append("image=?"), args.append(d["image"])
    if d.get("tags") is not None:
        sets.append("tags=?"), args.append(json.dumps(d["tags"]))
    if d.get("plan") is not None:
        sets.append("plan=?"), args.append(_clean_plan(d["plan"]))
    if sets:
        db.x(f"UPDATE looks SET {', '.join(sets)}, updated_at=? WHERE id=?", (*args, db.now(), look_id))


def image_of(look_id: int):
    r = db.q1("SELECT image FROM looks WHERE id=?", (look_id,))
    return r and r["image"]


def partners_for_leads(handles: list[str]) -> dict:
    """Which of a lead's vendors are already in the planner, by Instagram handle."""
    hs = [h.lower() for h in handles if h]
    if not hs:
        return {}
    rows = db.q(f"SELECT id, circle, name, instagram FROM shoot_partners WHERE active=1 AND LOWER(instagram) IN ({','.join('?' * len(hs))})", hs)
    return {r["instagram"].lower(): {"id": r["id"], "circle": r["circle"], "name": r["name"]} for r in rows}
