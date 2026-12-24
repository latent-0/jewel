"""Client sign-off: each look, concept, proposal or event the team posts can be marked Approved or Let's discuss.

Only the jeweller's own login answers; the team reads the answers. Every answer is kept, and the newest one counts.
An answer remembers what the item looked like, so an item edited afterwards shows as changed, not still approved."""
import hashlib
import json

from . import db

FEATURE = {"look": "shoots", "concept": "shoots", "proposal": "proposal", "event": "footfall"}
STATUSES = ("approved", "discuss", "waiting")
NOTE_MAX = 1000


def _hash(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, ensure_ascii=False, default=str).encode()).hexdigest()[:24]


def items(client_id: str, kinds) -> dict:
    """Everything posted for this client now: {"look:12": {"title", "hash"}}."""
    out = {}
    if "look" in kinds:
        for r in db.q("SELECT id, title, concept, image, source_url, plan, days FROM looks WHERE client_id=?", (client_id,)):
            out[f"look:{r['id']}"] = {"title": r["title"] or "Untitled look",
                                      "hash": _hash(r["title"], r["concept"], r["image"], r["source_url"], r["plan"], r["days"])}
    if "concept" in kinds:
        for c in db.get_setting(f"concepts_{client_id}", []) or []:
            out[f"concept:{db.slug(c['name'])}"] = {"title": c["name"], "hash": _hash(c["name"], c.get("description"))}
    if "proposal" in kinds:
        for r in db.q("SELECT id, title, updated_at FROM proposals WHERE client_id=?", (client_id,)):
            out[f"proposal:{r['id']}"] = {"title": r["title"] or "Proposal", "hash": _hash(r["title"], r["updated_at"])}
    if "event" in kinds:
        for r in db.q("SELECT * FROM store_events WHERE client_id=? AND active=1", (client_id,)):
            out[f"event:{r['id']}"] = {"title": r["title"], "hash": _hash(*(r[k] for k in (
                "title", "kind", "date", "start_time", "end_time", "capacity", "venue", "description", "public")))}
    return out


def state(client_id: str, kinds) -> dict:
    now = items(client_id, kinds)
    out = {k: {"title": v["title"], "status": "waiting", "note": "", "by": None, "at": None, "changed": False}
           for k, v in now.items()}
    for r in db.q("SELECT * FROM approvals WHERE client_id=? ORDER BY id", (client_id,)):   # newest last, so it wins
        k = f"{r['kind']}:{r['item_id']}"
        if k in out:
            out[k].update(status=r["status"], note=r["note"] or "", by=r["by_user"], at=r["created_at"],
                          changed=r["status"] != "waiting" and r["item_hash"] != now[k]["hash"])
    return out


def answer(client_id: str, key: str, status: str, note: str, user: str) -> None:
    if status not in STATUSES:
        raise ValueError("Choose Approved or Let's discuss")
    kind, _, item_id = key.partition(":")
    it = items(client_id, (kind,)).get(key) if kind in FEATURE else None
    if not it:
        raise KeyError(key)
    db.x("INSERT INTO approvals(client_id,kind,item_id,title,item_hash,status,note,by_user,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
         (client_id, kind, item_id, it["title"], it["hash"], status, (note or "").strip()[:NOTE_MAX] if status == "discuss" else "", user, db.now()))
