"""Refresh runs: pull every configured source for a client and its competitor set.

Locally a run goes to a background thread and a weekly scheduler thread refreshes client jewellers.
On Vercel (SYNC_JOBS) a run happens inside the request, under a time budget, and Vercel Cron calls
/api/cron daily to refresh whichever client is due."""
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
    return db.q("""SELECT b.*, l.source AS link_source FROM competitor_links l JOIN brands b ON b.id=l.competitor_id
                   WHERE l.client_id=? AND l.active=1""", (client_id,))


def last_run(brand_id: str, kind: str = "refresh"):
    return db.q1("SELECT * FROM runs WHERE brand_id=? AND kind=? ORDER BY id DESC LIMIT 1", (brand_id, kind))


STALE_MIN = 15  # a run still marked "running" after this long died with its process


def is_running(brand_id: str) -> bool:
    if brand_id in _running:
        return True
    r = db.q1("SELECT started_at FROM runs WHERE brand_id=? AND status='running' ORDER BY id DESC LIMIT 1", (brand_id,))
    return bool(r and datetime.fromisoformat(r["started_at"]) > datetime.now(timezone.utc) - timedelta(minutes=STALE_MIN))


def can_refresh(brand_id: str) -> tuple[bool, str]:
    if is_running(brand_id):
        return False, "A refresh is already running"
    r = db.q1("SELECT started_at FROM runs WHERE brand_id=? AND kind='refresh' AND status!='error' ORDER BY id DESC LIMIT 1", (brand_id,))
    if r and datetime.fromisoformat(r["started_at"]) > datetime.now(timezone.utc) - timedelta(hours=24):
        return False, "Manual refresh is limited to once a day per jeweller"
    return True, ""


def aeo_due(client_id: str) -> tuple[bool, str]:
    """AEO is the expensive step, so a normal refresh only runs it once every AEO_EVERY_DAYS."""
    last = collectors.aeo_last(client_id)
    if not last:
        return True, ""
    due = datetime.fromisoformat(last) + timedelta(days=config.AEO_EVERY_DAYS)
    if due <= datetime.now(timezone.utc):
        return True, ""
    return False, (f"AI answers checked {last[:10]}; next automatic check {due.date().isoformat()}. "
                   "Use 'Run AEO now' on the jeweller's admin page to check earlier.")


def aeo_estimate(client_id: str, fresh: bool = False) -> dict:
    client = db.q1("SELECT * FROM brands WHERE id=?", (client_id,))
    brands = [client] + [b for b in competitor_set(client_id) if not b["is_sample"] and not db.area_of(b["link_source"])]
    return {**collectors.aeo_estimate(client, brands, fresh), "running": is_running(client_id)}


def start_refresh(client_id: str, steps: list[str] | None = None, kind: str = "refresh", fresh: bool = False) -> int:
    with _guard:
        if is_running(client_id):
            raise RuntimeError("A refresh is already running for this jeweller")
        _running.add(client_id)
    run_id = db.x("INSERT INTO runs(brand_id,kind,status,started_at) VALUES(?,?,?,?)", (client_id, kind, "running", db.now()))
    if config.SYNC_JOBS:
        _refresh(client_id, run_id, steps, fresh, deadline=time.monotonic() + config.JOB_TIME_BUDGET_S)
    else:
        threading.Thread(target=_refresh, args=(client_id, run_id, steps, fresh), daemon=True).start()
    return run_id


def due_client():
    """The client jeweller whose last full refresh is oldest and more than a week old (for Vercel Cron)."""
    for b in db.q("SELECT id FROM brands WHERE is_client=1 ORDER BY id"):
        r = last_run(b["id"])
        if (not r or datetime.fromisoformat(r["started_at"]) < datetime.now(timezone.utc) - timedelta(days=7)) and not is_running(b["id"]):
            return b["id"]
    return None


def _refresh(client_id: str, run_id: int, steps: list[str] | None, fresh: bool = False, deadline: float | None = None) -> None:
    run = collectors.Run(run_id, deadline)
    want = lambda s: steps is None or s in steps
    status, error = "done", None
    try:
        if want("area"):  # a full refresh keeps the same-PIN and nearby-PIN set filled
            try:
                pick = collectors.area_pick(client_id)
                run.add("area", "ok" if pick["added"] else "skipped", pick["note"], client_id)
            except Exception as e:  # noqa: BLE001
                run.add("area", "error", f"{type(e).__name__}: {e}", client_id)
        client = db.q1("SELECT * FROM brands WHERE id=?", (client_id,))
        rivals = sorted((b for b in competitor_set(client_id) if not b["is_sample"]),
                        key=lambda b: bool(db.area_of(b["link_source"])))  # the client's own local set first, if time runs short
        brands = [client] + rivals
        home = [client] + [b for b in rivals if not db.area_of(b["link_source"])]
        per_brand = [("website", collectors.website), ("pagespeed", collectors.pagespeed), ("places", collectors.places),
                     ("instagram", collectors.instagram), ("vision", collectors.vision)]
        if want("pagespeed"):  # PageSpeed takes 10-40 s a site: fetch them side by side, then save in order
            from concurrent.futures import ThreadPoolExecutor
            run.check_time()
            with ThreadPoolExecutor(max_workers=16) as ex:
                results = list(ex.map(collectors.pagespeed_fetch, brands))
            for b, res in zip(brands, results):
                collectors.pagespeed_record(b, res, run)
        if want("serp"):
            run.check_time()
            try:
                collectors.serp(client, home, run)
                for a in db.areas_of(client_id):  # an extra area gets its own searches and its own rivals
                    run.check_time()
                    collectors.serp(client, [client] + [b for b in rivals if db.area_of(b["link_source"]) == a["id"]], run, area=a)
            except collectors.CostCapReached:
                raise
            except Exception as e:  # noqa: BLE001
                run.add("serp", "error", f"{type(e).__name__}: {e}", client_id)
        for b in brands:
            for name, fn in per_brand:
                if not want(name) or name == "pagespeed":
                    continue
                run.check_time()
                try:
                    fn(b, run)
                except collectors.CostCapReached:
                    raise
                except Exception as e:  # noqa: BLE001 - a failed source must not break the run
                    run.add(name, "error", f"{type(e).__name__}: {e}", b["id"])
            b.update(db.q1("SELECT * FROM brands WHERE id=?", (b["id"],)))  # pick up place ids found this run
        # AEO: explicit request (steps names it) always runs; a general refresh runs it only when due
        due, why = aeo_due(client_id)
        if want("aeo") and steps is None and not due:
            run.add("aeo", "skipped", why, client_id)
        elif want("aeo"):
            try:
                collectors.aeo(client, home, run, fresh=fresh)
            except collectors.CostCapReached:
                raise
            except Exception as e:  # noqa: BLE001
                run.add("aeo", "error", f"{type(e).__name__}: {e}", client_id)
        store = collectors.store_of(client_id)
        region = STATE_REGION.get(((store or {}).get("state") or "").lower(), "IN")
        fresh = db.q1("SELECT captured_at FROM trend_series WHERE region=? ORDER BY captured_at DESC LIMIT 1", (region,))
        if want("trends") and (not fresh or datetime.fromisoformat(fresh["captured_at"]) < datetime.now(timezone.utc) - timedelta(days=30)):
            try:
                collectors.trends(region, run)
            except Exception as e:  # noqa: BLE001
                run.add("trends", "error", f"{type(e).__name__}: {e}")
        # distances from the client store, or from the middle of the extra area a rival belongs to
        store, centres = collectors.store_of(client_id), {a["id"]: a for a in db.areas_of(client_id)}
        for b in rivals:
            cs = centres.get(db.area_of(b["link_source"])) or store
            if cs and cs["lat"]:
                s = collectors.store_of(b["id"])
                if s and s["lat"]:
                    db.x("UPDATE competitor_links SET distance_km=? WHERE client_id=? AND competitor_id=?",
                         (collectors.haversine_km(cs["lat"], cs["lng"], s["lat"], s["lng"]), client_id, b["id"]))
    except collectors.CostCapReached as e:
        status, error = "stopped", str(e)
        run.add("time-limit" if isinstance(e, collectors.TimeUp) else "cost-cap", "error", str(e))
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
                    if not is_running(b["id"]):
                        start_refresh(b["id"])
        except Exception:  # noqa: BLE001
            traceback.print_exc()
        time.sleep(3600)


def start_scheduler() -> None:
    if config.WEEKLY_REFRESH and not config.SYNC_JOBS:
        threading.Thread(target=scheduler, daemon=True).start()
