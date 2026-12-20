"""Private viewing bookings: a public page where a customer books a visit to the store, and a pipeline the store
works through (requested, confirmed, visited, purchased). The point is to show the owner real visits, and which
channel brought them: every booking link carries a source tag (Instagram bio, Google profile, a wedding lead...).

Nothing is sent to the customer automatically. Staff confirm by phone or by WhatsApp, which they open and send
themselves from the dashboard."""
import json
import re
import secrets
from datetime import date, datetime, timedelta, timezone

from . import db

IST = timezone(timedelta(hours=5, minutes=30))
STATUSES = ["requested", "confirmed", "visited", "purchased", "no-show", "cancelled"]
OCCASIONS = ["Wedding", "Engagement", "Reception", "Anniversary", "Gift", "For myself"]
INTERESTS = ["Bridal sets", "Necklaces", "Earrings & jhumkas", "Bangles", "Rings", "Diamonds", "Polki & kundan",
             "Temple jewellery", "Old gold exchange"]
BUDGETS = ["Under ₹2L", "₹2L – ₹5L", "₹5L – ₹15L", "₹15L – ₹50L", "₹50L+", "Prefer to discuss"]
# Where a booking came from. A link's src is free text, but these get friendly names in the dashboard.
SOURCES = {"instagram": "Instagram", "google": "Google profile", "whatsapp": "WhatsApp", "website": "Website",
           "planner": "Wedding planner", "lead": "Wedding lead", "elite": "The Elite hamper", "counter": "In store (QR)",
           "phone": "Phone call", "walk-in": "Walk-in", "direct": "Direct link", "exchange": "Old gold estimator",
           "event": "Event invite", "reminder": "Reminder message"}
DEFAULTS = {"enabled": False, "slots": ["11:00", "12:30", "14:30", "16:00", "17:30", "19:00"], "capacity": 2,
            "closed_weekdays": [], "days_ahead": 45, "min_notice_hours": 3,
            "intro": "A private appointment with our bridal team: a quiet room, the full collection and time to try every piece."}


def today() -> date:
    return datetime.now(IST).date()


def settings(cid: str) -> dict:
    s = dict(DEFAULTS)
    s.update(db.get_setting(f"booking:{cid}", {}) or {})
    return s


def save_settings(cid: str, body: dict) -> dict:
    s = settings(cid)
    if "enabled" in body:
        s["enabled"] = bool(body["enabled"])
    if "slots" in body:
        slots = sorted({t for t in body["slots"] if re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(t))})
        if not slots:
            raise ValueError("Add at least one time slot, like 11:00")
        s["slots"] = slots
    if "capacity" in body:
        s["capacity"] = max(1, min(20, int(body["capacity"])))
    if "closed_weekdays" in body:
        s["closed_weekdays"] = sorted({int(d) for d in body["closed_weekdays"] if 0 <= int(d) <= 6})
    if "days_ahead" in body:
        s["days_ahead"] = max(7, min(120, int(body["days_ahead"])))
    if "intro" in body:
        s["intro"] = str(body["intro"])[:400]
    db.set_setting(f"booking:{cid}", s)
    return s


def store_info(cid: str) -> dict | None:
    b = db.q1("SELECT id, name, full_name FROM brands WHERE id=? AND is_client=1 AND is_sample=0", (cid,))
    if not b:
        return None
    st = db.q1("SELECT address, locality, city FROM stores WHERE brand_id=? ORDER BY id LIMIT 1", (cid,)) or {}
    return {"id": b["id"], "name": b["name"], "full_name": b["full_name"] or b["name"], "address": st.get("address") or "",
            "locality": st.get("locality") or "", "city": st.get("city") or ""}


def _taken(cid: str, start: str, end: str) -> dict:
    rows = db.q("""SELECT visit_date, slot, COUNT(*) n FROM bookings WHERE client_id=? AND visit_date>=? AND visit_date<=?
                   AND status NOT IN ('cancelled','no-show') AND event_id IS NULL GROUP BY visit_date, slot""", (cid, start, end))
    return {(r["visit_date"], r["slot"]): r["n"] for r in rows}


def availability(cid: str) -> list[dict]:
    s = settings(cid)
    now = datetime.now(IST)
    first, last = today(), today() + timedelta(days=s["days_ahead"])
    taken = _taken(cid, first.isoformat(), last.isoformat())
    days = []
    d = first
    while d <= last:
        if d.weekday() not in s["closed_weekdays"]:
            free = []
            for t in s["slots"]:
                hh, mm = map(int, t.split(":"))
                at = datetime(d.year, d.month, d.day, hh, mm, tzinfo=IST)
                if at - now >= timedelta(hours=s["min_notice_hours"]) and taken.get((d.isoformat(), t), 0) < s["capacity"]:
                    free.append(t)
            days.append({"date": d.isoformat(), "slots": free})
        d += timedelta(days=1)
    return days


def public_page(cid: str) -> dict | None:
    info = store_info(cid)
    if not info:
        return None
    s = settings(cid)
    g = gold(cid)
    fresh = g.get("date") and (today() - date.fromisoformat(g["date"])).days <= 3
    return {"store": info, "open": s["enabled"], "intro": s["intro"], "days": availability(cid) if s["enabled"] else [],
            "occasions": OCCASIONS, "interests": INTERESTS, "budgets": BUDGETS, "events": public_events(cid),
            "gold": {k: g.get(k) for k in ("date", "rate24", "rate22", "rate18", "deduction_pct", "exchange_on")} if fresh else None}


def _clean_phone(p: str) -> str:
    digits = re.sub(r"\D", "", p or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if not re.fullmatch(r"[6-9]\d{9}", digits):
        raise ValueError("Please give a 10-digit Indian mobile number")
    return "+91" + digits


def _tag(v: str, n: int = 40) -> str:
    return re.sub(r"[^a-z0-9_.-]", "", (v or "").lower())[:n]


def create(cid: str, b: dict, by: str = "customer") -> dict:
    """Validate and store a booking. Raises ValueError with a message fit to show the customer."""
    s = settings(cid)
    if by == "customer" and not s["enabled"] and not b.get("event"):
        raise ValueError("Bookings are not open for this store yet")
    if by == "customer" and not b.get("consent"):
        raise ValueError("Please agree to be contacted about this visit")
    name = re.sub(r"\s+", " ", str(b.get("name") or "")).strip()
    if not (2 <= len(name) <= 80):
        raise ValueError("Please tell us your name")
    phone = _clean_phone(str(b.get("phone") or ""))
    email = str(b.get("email") or "").strip()[:120]
    if email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise ValueError("That email address does not look right")
    visit_date, slot = str(b.get("visit_date") or ""), str(b.get("slot") or "")
    event = None
    if b.get("event"):
        event = db.q1("SELECT * FROM store_events WHERE id=? AND client_id=? AND active=1", (int(b["event"]), cid))
        if not event or event["date"] < today().isoformat():
            raise ValueError("This event is no longer taking RSVPs")
        if by == "customer" and not event["public"] and b.get("token") != event["token"]:
            raise ValueError("This event is by invitation. Please use the link from your invitation")
        going = db.q1("SELECT COALESCE(SUM(party_size),0) n FROM bookings WHERE event_id=? AND status NOT IN ('cancelled','no-show')", (event["id"],))["n"]
        if going + max(1, min(8, int(b.get("party_size") or 2))) > event["capacity"]:
            raise ValueError("This event is full. Please book a private visit instead")
        visit_date, slot = event["date"], event["start_time"]
    if by == "customer" and not event:
        day = next((d for d in availability(cid) if d["date"] == visit_date), None)
        if not day or slot not in day["slots"]:
            raise ValueError("That time has just been taken. Please pick another")
        recent = db.q1("SELECT COUNT(*) n FROM bookings WHERE client_id=? AND phone=? AND created_at>=?",
                       (cid, phone, (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(timespec="seconds")))["n"]
        if recent >= 3:
            raise ValueError("You already have bookings with us today. The store will call you to confirm")
    elif not event:
        try:
            date.fromisoformat(visit_date)
        except ValueError:
            raise ValueError("Pick a visit date")
        if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", slot):
            raise ValueError("Pick a time, like 16:00")
    event_date = str(b.get("event_date") or "")
    if event_date:
        try:
            date.fromisoformat(event_date)
        except ValueError:
            event_date = ""
    occasion = b.get("occasion") if b.get("occasion") in OCCASIONS else ""
    interests = [i for i in (b.get("interests") or []) if i in INTERESTS]
    budget = b.get("budget") if b.get("budget") in BUDGETS else ""
    party = max(1, min(8, int(b.get("party_size") or 2)))
    source = _tag(b.get("source") or ("event" if event else "direct" if by == "customer" else "phone"), 30) or "direct"
    ref = _tag(b.get("ref") or "", 60)
    lead_id = None
    if source == "lead" and ref.isdigit():
        lead = db.q1("SELECT id FROM leads WHERE id=? AND client_id=?", (int(ref), cid))
        lead_id = lead["id"] if lead else None
    code = "V" + secrets.token_hex(3).upper()
    t = db.now()
    bid = db.x("""INSERT INTO bookings(client_id,code,name,phone,email,occasion,event_date,visit_date,slot,party_size,interests,
                  budget,message,source,ref,lead_id,status,consent,created_by,created_at,updated_at,event_id)
                  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
               (cid, code, name, phone, email, occasion, event_date, visit_date, slot, party, json.dumps(interests), budget,
                str(b.get("message") or "")[:600], source, ref, lead_id, "requested" if by == "customer" else "confirmed",
                1 if b.get("consent") else 0, by, t, t, event["id"] if event else None))
    if by != "customer":
        db.x("UPDATE bookings SET confirmed_at=? WHERE id=?", (t, bid))
    if lead_id:
        db.x("UPDATE leads SET status='visit booked', updated_at=? WHERE id=?", (t, lead_id))
    return {"id": bid, "code": code, "visit_date": visit_date, "slot": slot, "event": event and event["title"]}


def update(bid: int, body: dict) -> None:
    row = db.q1("SELECT * FROM bookings WHERE id=?", (bid,))
    t = db.now()
    if body.get("status") is not None:
        st = body["status"]
        if st not in STATUSES:
            raise ValueError("Unknown status")
        stamp = {"confirmed": "confirmed_at", "visited": "visited_at", "purchased": "purchased_at"}.get(st)
        db.x("UPDATE bookings SET status=?, updated_at=? WHERE id=?", (st, t, bid))
        if stamp and not row[stamp]:
            db.x(f"UPDATE bookings SET {stamp}=? WHERE id=?", (t, bid))
        if st == "purchased" and not row["visited_at"]:  # a purchase means they came in
            db.x("UPDATE bookings SET visited_at=? WHERE id=?", (t, bid))
    if "purchase_value" in body:
        v = body["purchase_value"]
        db.x("UPDATE bookings SET purchase_value=?, updated_at=? WHERE id=?", (None if v in (None, "") else max(0, int(v)), t, bid))
    if body.get("notes") is not None:
        db.x("UPDATE bookings SET notes=?, updated_at=? WHERE id=?", (str(body["notes"])[:2000], t, bid))
    if body.get("visit_date") and body.get("slot"):
        date.fromisoformat(body["visit_date"])
        if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", body["slot"]):
            raise ValueError("Pick a time, like 16:00")
        db.x("UPDATE bookings SET visit_date=?, slot=?, updated_at=? WHERE id=?", (body["visit_date"], body["slot"], t, bid))


def dashboard(cid: str) -> dict:
    rows = db.q("SELECT * FROM bookings WHERE client_id=? ORDER BY visit_date DESC, slot DESC", (cid,))
    for r in rows:
        r["interests"] = json.loads(r["interests"] or "[]")
        r["source_label"] = SOURCES.get(r["source"], r["source"])
    live = [r for r in rows if r["status"] != "cancelled"]
    came = [r for r in live if r["status"] in ("visited", "purchased")]
    bought = [r for r in live if r["status"] == "purchased"]
    due = [r for r in live if r["status"] in ("requested", "confirmed") and r["visit_date"] < today().isoformat()]
    funnel = {"booked": len(live), "confirmed": len([r for r in live if r["confirmed_at"]]), "visited": len(came),
              "purchased": len(bought), "value": sum(r["purchase_value"] or 0 for r in bought),
              "no_show": len([r for r in live if r["status"] == "no-show"]), "to_update": len(due)}
    by = {}
    for r in live:
        k = r["source"]
        e = by.setdefault(k, {"source": k, "label": SOURCES.get(k, k), "booked": 0, "visited": 0, "purchased": 0, "value": 0})
        e["booked"] += 1
        e["visited"] += r["status"] in ("visited", "purchased")
        e["purchased"] += r["status"] == "purchased"
        e["value"] += (r["purchase_value"] or 0) if r["status"] == "purchased" else 0
    info = store_info(cid) or {"name": cid}
    events = [_event_row(e) for e in db.q("SELECT * FROM store_events WHERE client_id=? AND active=1 ORDER BY date DESC", (cid,))]
    return {"bookings": rows, "funnel": funnel, "by_source": sorted(by.values(), key=lambda e: -e["booked"]),
            "settings": settings(cid), "statuses": STATUSES, "sources": SOURCES, "today": today().isoformat(),
            "occasions": OCCASIONS, "interests": INTERESTS, "budgets": BUDGETS, "store": info, "events": events,
            "event_kinds": EVENT_KINDS, "gold": gold(cid), "gold_history": db.get_setting(f"gold_hist:{cid}", []) or [],
            "reminders": reminders(cid, info["name"]), "calendar": calendar(cid)}


# ---------------- events: trunk shows, bridal preview evenings ----------------
EVENT_KINDS = ["Trunk show", "Bridal preview evening", "Collection launch", "Festive preview", "Private client evening", "Workshop"]


def _event_row(e: dict) -> dict:
    going = db.q("SELECT status, party_size, purchase_value FROM bookings WHERE event_id=?", (e["id"],))
    live = [g for g in going if g["status"] not in ("cancelled",)]
    e = dict(e)
    e["rsvps"] = len(live)
    e["guests"] = sum(g["party_size"] or 1 for g in live if g["status"] != "no-show")
    e["came"] = len([g for g in live if g["status"] in ("visited", "purchased")])
    e["bought"] = len([g for g in live if g["status"] == "purchased"])
    e["value"] = sum(g["purchase_value"] or 0 for g in live if g["status"] == "purchased")
    return e


def public_events(cid: str) -> list[dict]:
    rows = db.q("""SELECT id, title, kind, date, start_time, end_time, venue, description, capacity FROM store_events
                   WHERE client_id=? AND active=1 AND public=1 AND date>=? ORDER BY date, start_time""", (cid, today().isoformat()))
    out = []
    for e in rows:
        going = db.q1("SELECT COALESCE(SUM(party_size),0) n FROM bookings WHERE event_id=? AND status NOT IN ('cancelled','no-show')", (e["id"],))["n"]
        out.append({**e, "full": going >= e["capacity"]})
    return out


def event_for_invite(cid: str, eid: int, token: str) -> dict | None:
    e = db.q1("""SELECT id, title, kind, date, start_time, end_time, venue, description, capacity, public, token FROM store_events
                 WHERE id=? AND client_id=? AND active=1""", (eid, cid))
    if not e or (not e["public"] and token != e["token"]) or e["date"] < today().isoformat():
        return None
    e.pop("token")
    return e


def save_event(cid: str, body: dict, eid: int | None = None) -> int:
    title = str(body.get("title") or "").strip()[:120]
    if not title:
        raise ValueError("Give the event a title")
    date.fromisoformat(str(body.get("date") or ""))
    for k in ("start_time", "end_time"):
        v = str(body.get(k) or "")
        if v and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v):
            raise ValueError("Times look like 18:30")
    if not body.get("start_time"):
        raise ValueError("Add a start time")
    vals = (title, body.get("kind") if body.get("kind") in EVENT_KINDS else "Trunk show", body["date"], body["start_time"],
            body.get("end_time") or "", max(1, min(500, int(body.get("capacity") or 30))), str(body.get("venue") or "")[:200],
            str(body.get("description") or "")[:1200], 1 if body.get("public", True) else 0, db.now())
    if eid:
        db.x("""UPDATE store_events SET title=?, kind=?, date=?, start_time=?, end_time=?, capacity=?, venue=?, description=?,
                public=?, updated_at=? WHERE id=? AND client_id=?""", (*vals, eid, cid))
        return eid
    return db.x("""INSERT INTO store_events(title,kind,date,start_time,end_time,capacity,venue,description,public,updated_at,
                   client_id,token,created_at,active) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)""",
                (*vals, cid, secrets.token_urlsafe(9), db.now()))


# ---------------- gold rate card and old-gold exchange ----------------
PURITY = {"24K": 0.995, "22K": 0.916, "18K": 0.75, "14K": 0.585}


def gold(cid: str) -> dict:
    return db.get_setting(f"gold:{cid}", {}) or {}


def save_gold(cid: str, body: dict, by: str) -> dict:
    def rate(k):
        v = body.get(k)
        if v in (None, ""):
            return None
        v = int(float(v))
        if not 1000 <= v <= 100000:
            raise ValueError("Enter the rate per gram in rupees, like 7850")
        return v
    g = {"date": today().isoformat(), "rate24": rate("rate24"), "rate22": rate("rate22"), "rate18": rate("rate18"),
         "deduction_pct": max(0.0, min(30.0, float(body.get("deduction_pct") or 0))), "exchange_on": bool(body.get("exchange_on", True)),
         "note": str(body.get("note") or "")[:200], "by": by, "at": db.now()}
    if not g["rate24"] and not g["rate22"]:
        raise ValueError("Enter at least the 22K or 24K rate")
    if not g["rate24"]:
        g["rate24"] = round(g["rate22"] / PURITY["22K"] * PURITY["24K"])
    if not g["rate22"]:
        g["rate22"] = round(g["rate24"] / PURITY["24K"] * PURITY["22K"])
    if not g["rate18"]:
        g["rate18"] = round(g["rate24"] / PURITY["24K"] * PURITY["18K"])
    hist = db.get_setting(f"gold_hist:{cid}", []) or []
    hist = [h for h in hist if h["date"] != g["date"]] + [{"date": g["date"], "rate22": g["rate22"], "rate24": g["rate24"]}]
    db.set_setting(f"gold_hist:{cid}", hist[-120:])
    db.set_setting(f"gold:{cid}", g)
    return g


# ---------------- reminders: drafts the store sends itself ----------------
def _next_anniversary(d: date, ref: date) -> date | None:
    try:
        n = d.replace(year=ref.year)
    except ValueError:  # 29 February
        n = date(ref.year, 3, 1)
    if n < ref:
        try:
            n = d.replace(year=ref.year + 1)
        except ValueError:
            n = date(ref.year + 1, 3, 1)
    return n if n.year > d.year else None


def reminders(cid: str, store_name: str) -> list[dict]:
    """Only customers who agreed to be contacted, or bookings staff took themselves. Nothing is sent from here."""
    t = today()
    rows = db.q("""SELECT * FROM bookings WHERE client_id=? AND status!='cancelled' AND (consent=1 OR created_by!='customer')
                   ORDER BY visit_date""", (cid,))
    out = []
    first = lambda n: (n or "").split(" ")[0]
    for r in rows:
        vd = date.fromisoformat(r["visit_date"])
        if r["status"] in ("requested", "confirmed") and 0 <= (vd - t).days <= 1:
            out.append({"kind": "Visit reminder", "due": vd.isoformat(), "booking": r["id"], "name": r["name"], "phone": r["phone"],
                        "text": f"Hello {first(r['name'])}, this is {store_name}. We look forward to welcoming you on "
                                f"{vd.strftime('%A, %d %B')} at {r['slot']} for your private viewing. Reply here if you need to change the time."})
        if not r["event_date"]:
            continue
        ed = date.fromisoformat(r["event_date"])
        if r["status"] in ("visited", "requested", "confirmed", "no-show") and 0 <= (ed - t).days <= 45 and r["status"] != "purchased":
            out.append({"kind": "Before the big day", "due": (ed - timedelta(days=30)).isoformat() if (ed - t).days > 30 else t.isoformat(),
                        "booking": r["id"], "name": r["name"], "phone": r["phone"],
                        "text": f"Hello {first(r['name'])}, warm wishes from {store_name} as your {(r['occasion'] or 'celebration').lower()} "
                                f"comes closer. If you would like another look at the pieces you liked, we would be happy to keep a private room for you."})
        nxt = _next_anniversary(ed, t)
        if nxt and (nxt - t).days <= 30 and r["status"] in ("visited", "purchased"):
            years = nxt.year - ed.year
            out.append({"kind": "Anniversary", "due": nxt.isoformat(), "booking": r["id"], "name": r["name"], "phone": r["phone"],
                        "text": f"Hello {first(r['name'])}, {store_name} wishes you a very happy {years}{'st' if years == 1 else 'nd' if years == 2 else 'rd' if years == 3 else 'th'} "
                                f"anniversary on {nxt.strftime('%d %B')}. If you are planning something special, our team would love to help."})
    return sorted(out, key=lambda x: x["due"])


# ---------------- calendar: festivals, wedding season and the store's own events ----------------
def calendar(cid: str) -> list[dict]:
    t = today()
    out = []
    for e in db.q("SELECT * FROM season_events WHERE date>=? ORDER BY date", ((t - timedelta(days=3)).isoformat(),)):
        start = date.fromisoformat(e["date"]) - timedelta(weeks=e["lead_weeks"] or 3)
        out.append({"kind": "festival", "name": e["name"], "date": e["date"], "end_date": e["end_date"], "level": e["level"],
                    "campaign_start": start.isoformat(), "start_now": start <= t, "themes": json.loads(e["themes"] or "[]"),
                    "verified": bool(e["verified"])})
    for e in db.q("SELECT * FROM store_events WHERE client_id=? AND active=1 AND date>=? ORDER BY date", (cid, t.isoformat())):
        out.append({"kind": "store", "name": e["title"], "date": e["date"], "end_date": None, "level": e["kind"],
                    "campaign_start": (date.fromisoformat(e["date"]) - timedelta(weeks=3)).isoformat(),
                    "start_now": date.fromisoformat(e["date"]) - timedelta(weeks=3) <= t, "themes": ["Send invitations", "Post a teaser a week before"],
                    "verified": True})
    return sorted(out, key=lambda x: x["date"])
