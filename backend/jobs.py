"""Refresh runs: pull every configured source for a client and its competitor set, in a background thread.
A weekly scheduler refreshes client jewellers automatically."""
import json
import threading
import time
import traceback
from datetime import datetime, timedelta, timezone

from . import collectors, config, db

STATE_REGION = {"karnataka": "IN-KA", "telangana": "IN-TG", "andhra pradesh": "IN-AP", "tamil nadu": "IN-TN", "kerala": "IN-KL",
                "maharashtra": "IN-MH", "gujarat": "IN-GJ", "delhi": "IN-DL", "west bengal": "IN-WB", "rajasthan": "IN-RJ",
                "uttar pradesh": "IN-UP", "punjab": "IN-PB", "madhya pradesh": "IN-MP"}

_running: set[str] = set()
_guard = threading.Lock()


def competitor_set(client_id: str) -> list[dict]:
    return db.q("""SELECT b.* FROM competitor_links l JOIN brands b ON b.id=l.competitor_id
                   WHERE l.client_id=? AND l.active=1""", (client_id,))


def last_run(brand_id: str, kind: str = "refresh"):
    return db.q1("SELECT * FROM runs WHERE brand_id=? AND kind=? ORDER BY id DESC LIMIT 1", (brand_id, kind))


def can_refresh(brand_id: str) -> tuple[bool, str]:
    if brand_id in _running:
        return False, "A refresh is already running"
    r = db.q1("SELECT started_at FROM runs WHERE brand_id=? AND kind='refresh' AND status!='error' ORDER BY id DESC LIMIT 1", (brand_id,))
    if r and datetime.fromisoformat(r["started_at"]) > datetime.now(timezone.utc) - timedelta(hours=24):
        return False, "Manual refresh is limited to once a day per jeweller"
    return True, ""


def start_refresh(client_id: str, steps: list[str] | None = None) -> int:
    with _guard:
        if client_id in _running:
            raise RuntimeError("A refresh is already running for this jeweller")
        _running.add(client_id)
    run_id = db.x("INSERT INTO runs(brand_id,kind,status,started_at) VALUES(?,?,?,?)", (client_id, "refresh", "running", db.now()))
    threading.Thread(target=_refresh, args=(client_id, run_id, steps), daemon=True).start()
    return run_id


def _refresh(client_id: str, run_id: int, steps: list[str] | None) -> None:
    run = collectors.Run(run_id)
    want = lambda s: steps is None or s in steps
    status, error = "done", None
    try:
        client = db.q1("SELECT * FROM brands WHERE id=?", (client_id,))
        rivals = [b for b in competitor_set(client_id) if not b["is_sample"]]
        brands = [client] + rivals
        per_brand = [("website", collectors.website), ("pagespeed", collectors.pagespeed), ("places", collectors.places),
                     ("instagram", collectors.instagram), ("vision", collectors.vision)]
        for b in brands:
            for name, fn in per_brand:
                if not want(name):
                    continue
                try:
                    fn(b, run)
                except collectors.CostCapReached:
                    raise
                except Exception as e:  # noqa: BLE001 - a failed source must not break the run
                    run.add(name, "error", f"{type(e).__name__}: {e}", b["id"])
            b.update(db.q1("SELECT * FROM brands WHERE id=?", (b["id"],)))  # pick up place ids found this run
        for name, fn in (("serp", collectors.serp), ("aeo", collectors.aeo)):
            if want(name):
                try:
                    fn(client, brands, run)
                except collectors.CostCapReached:
                    raise
                except Exception as e:  # noqa: BLE001
                    run.add(name, "error", f"{type(e).__name__}: {e}", client_id)
        store = collectors.store_of(client_id)
        region = STATE_REGION.get(((store or {}).get("state") or "").lower(), "IN")
        fresh = db.q1("SELECT captured_at FROM trend_series WHERE region=? ORDER BY captured_at DESC LIMIT 1", (region,))
        if want("trends") and (not fresh or datetime.fromisoformat(fresh["captured_at"]) < datetime.now(timezone.utc) - timedelta(days=30)):
            try:
                collectors.trends(region, run)
            except Exception as e:  # noqa: BLE001
                run.add("trends", "error", f"{type(e).__name__}: {e}")
        # distances from the client store
        cs = collectors.store_of(client_id)
        if cs and cs["lat"]:
            for b in rivals:
                s = collectors.store_of(b["id"])
                if s and s["lat"]:
                    db.x("UPDATE competitor_links SET distance_km=? WHERE client_id=? AND competitor_id=?",
                         (collectors.haversine_km(cs["lat"], cs["lng"], s["lat"], s["lng"]), client_id, b["id"]))
    except collectors.CostCapReached as e:
        status, error = "stopped", str(e)
        run.add("cost-cap", "error", str(e))
    except Exception as e:  # noqa: BLE001
        status, error = "error", f"{type(e).__name__}: {e}"
        run.add("run", "error", traceback.format_exc()[-800:])
    finally:
        db.x("UPDATE runs SET status=?, finished_at=?, error=?, log=?, cost_usd=? WHERE id=?",
             (status, db.now(), error, json.dumps(run.log), round(run.cost, 4), run_id))
        _running.discard(client_id)


def scheduler() -> None:
    """Weekly full refresh for client jewellers (runs inside the web process)."""
    time.sleep(600)  # give the server a quiet start; first automatic check after 10 minutes
    while True:
        try:
            for b in db.q("SELECT id FROM brands WHERE is_client=1"):
                r = last_run(b["id"])
                if not r or datetime.fromisoformat(r["started_at"]) < datetime.now(timezone.utc) - timedelta(days=7):
                    if b["id"] not in _running:
                        start_refresh(b["id"])
        except Exception:  # noqa: BLE001
            traceback.print_exc()
        time.sleep(3600)


def start_scheduler() -> None:
    if config.WEEKLY_REFRESH:
        threading.Thread(target=scheduler, daemon=True).start()
