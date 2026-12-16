"""KYU Audit for Jewellery Brands: API + static web app.

Run:  python -m uvicorn backend.app:app --port 5173
"""
import json
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from itsdangerous import BadSignature, URLSafeTimedSerializer
from pydantic import BaseModel

from . import collectors, config, db, jobs, leads, shoots

app = FastAPI(title="KYU Audit for Jewellery Brands")


@app.middleware("http")
async def no_stale_assets(request, call_next):
    """Make browsers re-check the page and its scripts each load (cheap 304s), so updates show up at once."""
    if request.url.path.startswith("/api/"):
        db.ensure()  # serverless instances may skip the startup event; this is a no-op once done
    resp = await call_next(request)
    if not request.url.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp
signer = URLSafeTimedSerializer(config.SECRET_KEY, salt="kyu-session")
WEB = config.ROOT / "web"


@app.on_event("startup")
def startup() -> None:
    db.ensure()
    jobs.start_scheduler()


# ---------------- auth ----------------
def is_admin(request: Request) -> bool:
    if not config.ADMIN_PASSWORD:
        return True  # local dev mode
    tok = request.cookies.get("kyu_session")
    if not tok:
        return False
    try:
        signer.loads(tok, max_age=7 * 86400)
        return True
    except BadSignature:
        return False


def admin(request: Request) -> None:
    if not is_admin(request):
        raise HTTPException(401, "Login required")


class Login(BaseModel):
    password: str


@app.post("/api/login")
def login(body: Login, response: Response):
    if not config.ADMIN_PASSWORD or not secrets.compare_digest(body.password, config.ADMIN_PASSWORD):
        raise HTTPException(401, "Wrong password")
    response.set_cookie("kyu_session", signer.dumps("admin"), httponly=True, samesite="lax", secure=config.ON_VERCEL, max_age=7 * 86400)
    return {"ok": True}


@app.post("/api/logout")
def logout(response: Response):
    response.delete_cookie("kyu_session")
    return {"ok": True}


@app.get("/api/me")
def me(request: Request):
    return {"admin": is_admin(request), "auth_enabled": bool(config.ADMIN_PASSWORD)}


# ---------------- payload builders ----------------
def brand_payload(b: dict, distance_km=None) -> dict:
    m, src = db.latest_metrics(b["id"])
    store = collectors.store_of(b["id"])
    out = {k: b[k] for k in ("id", "name", "full_name", "handle", "website", "facebook", "gbp_place_id", "since", "notes")}
    out.update(is_client=bool(b["is_client"]), is_sample=bool(b["is_sample"]),
               aliases=json.loads(b["aliases"] or "[]"), categories=json.loads(b["categories"] or "[]"),
               store=store, distance_km=distance_km, m=m, src=src)
    if "gridTiles" in m:
        for t in m["gridTiles"]:
            p = db.q1("SELECT permalink, media_url, thumb_url, media_type FROM posts WHERE external_id=?", (t["post_id"],))
            if p:
                t.update(permalink=p["permalink"], img=p["thumb_url"] if p["media_type"] == "VIDEO" else p["media_url"], video=p["media_type"] == "VIDEO")
    return out


def audit_payload(client_id: str) -> dict:
    b = db.q1("SELECT * FROM brands WHERE id=?", (client_id,))
    if not b:
        raise HTTPException(404, "Jeweller not found")
    links = db.q("""SELECT b.*, l.distance_km AS link_distance FROM competitor_links l JOIN brands b ON b.id=l.competitor_id
                    WHERE l.client_id=? AND l.active=1 ORDER BY l.distance_km""", (client_id,))
    store = collectors.store_of(client_id)
    region = jobs.STATE_REGION.get(((store or {}).get("state") or "").lower(), "IN")
    trend = db.q("SELECT month, value, captured_at FROM trend_series WHERE region=? ORDER BY month", (region,))
    footfall = db.q("SELECT week_start, count, source FROM footfall WHERE brand_id=? ORDER BY week_start DESC LIMIT 12", (client_id,))
    return {
        "client": {**brand_payload(b, 0), "stores": db.q("SELECT id, address, locality, pincode, lat, lng, approx_location FROM stores WHERE brand_id=? ORDER BY id", (client_id,))},
        "competitors": [brand_payload(c, c["link_distance"]) for c in links],
        "season_events": [dict(e, themes=json.loads(e["themes"])) for e in db.q("SELECT * FROM season_events ORDER BY date")],
        "trend": {"real": bool(trend), "region": region,
                  "series": [{"month": t["month"], "value": t["value"]} for t in trend] or
                            [{"month": mth, "value": v} for mth, v in db.DEFAULT_TREND_INDEX],
                  "captured_at": trend[0]["captured_at"][:10] if trend else None},
        "footfall": footfall,
        "weights": db.get_setting("weights", {"seo": 33, "aeo": 33, "social": 34}),
        "aeo_prompts": db.q("SELECT grp, text FROM aeo_prompts WHERE active=1 ORDER BY id"),
        "last_run": jobs.last_run(client_id),
        "connectors": config.connector_status(),
    }


# ---------------- public share links ----------------
@app.get("/api/share/{token}")
def get_share(token: str):
    s = db.q1("SELECT * FROM shares WHERE token=?", (token,))
    if not s:
        raise HTTPException(404, "Link not found")
    if datetime.fromisoformat(s["expires_at"]) < datetime.now(timezone.utc):
        raise HTTPException(410, "This link has expired")
    data = audit_payload(s["brand_id"])
    data.pop("connectors", None)
    data.pop("last_run", None)
    data["share"] = {"anon": bool(s["anon"]), "period": s["period"], "radius": s["radius"], "expires_at": s["expires_at"]}
    return data


class ShareIn(BaseModel):
    brand_id: str
    anon: bool = False
    period: int = 6
    radius: float = 10
    days: int = config.SHARE_LINK_DAYS


@app.post("/api/share", dependencies=[Depends(admin)])
def create_share(body: ShareIn):
    token = secrets.token_urlsafe(18)
    exp = (datetime.now(timezone.utc) + timedelta(days=max(1, min(body.days, 90)))).isoformat(timespec="seconds")
    db.x("INSERT INTO shares(token,brand_id,anon,period,radius,created_at,expires_at) VALUES(?,?,?,?,?,?,?)",
         (token, body.brand_id, int(body.anon), body.period, body.radius, db.now(), exp))
    return {"token": token, "expires_at": exp}


# ---------------- brands ----------------
@app.get("/api/status", dependencies=[Depends(admin)])
def status():
    return {"connectors": config.connector_status(), "model": config.CLAUDE_MODEL,
            "runs": db.q("SELECT id, brand_id, kind, status, started_at, finished_at, cost_usd, error FROM runs ORDER BY id DESC LIMIT 20")}


@app.get("/api/brands", dependencies=[Depends(admin)])
def list_brands(q: str = "", clients_only: bool = False):
    sql = "SELECT * FROM brands WHERE 1=1"
    args: list = []
    if q:
        sql += " AND (LOWER(name) LIKE ? OR LOWER(COALESCE(full_name,'')) LIKE ? OR LOWER(COALESCE(handle,'')) LIKE ? OR LOWER(aliases) LIKE ?)"
        like = f"%{q.lower().lstrip('@')}%"
        args += [like, like, like, like]
    if clients_only:
        sql += " AND is_client=1"
    rows = db.q(sql + """ ORDER BY is_client DESC, is_sample,
                 CASE id WHEN 'pkb' THEN 0 WHEN 'dhanalakshmi-swarna-mahal' THEN 1 ELSE 2 END,
                 name LIMIT 50""", args)
    out = []
    for b in rows:
        s = collectors.store_of(b["id"])
        n = db.q1("SELECT COUNT(*) n FROM competitor_links WHERE client_id=? AND active=1", (b["id"],))["n"]
        out.append({"id": b["id"], "name": b["name"], "handle": b["handle"], "is_client": bool(b["is_client"]),
                    "is_sample": bool(b["is_sample"]), "locality": s and s["locality"], "city": s and s["city"],
                    "competitors": n, "last_run": jobs.last_run(b["id"]) or jobs.last_run(b["id"], "partial")})
    return out


class BrandIn(BaseModel):
    name: str
    full_name: str | None = None
    handle: str | None = None
    website: str | None = None
    facebook: str | None = None
    gbp_place_id: str | None = None
    aliases: list[str] = []
    categories: list[str] = []
    since: int | None = None
    notes: str | None = None
    is_client: bool = True
    address: str | None = None
    locality: str | None = None
    city: str | None = None
    state: str | None = None
    lat: float | None = None
    lng: float | None = None


def _clean_handle(h):
    if not h:
        return None
    h = h.strip().rstrip("/").split("/")[-1].lstrip("@")
    return "@" + h if h else None


def _save_store(brand_id: str, body: BrandIn) -> None:
    s = collectors.store_of(brand_id)
    vals = (body.address, body.locality, body.city, body.state, body.lat, body.lng, int(body.lat is None), db.pincode_of(body.address))
    if s:
        db.x("UPDATE stores SET address=?, locality=?, city=?, state=?, lat=COALESCE(?, lat), lng=COALESCE(?, lng), approx_location=?, pincode=? WHERE id=?",
             (*vals, s["id"]))
    elif any(vals[:6]):
        db.x("INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode) VALUES(?,?,?,?,?,?,?,?,?)", (brand_id, *vals))


@app.post("/api/brands", dependencies=[Depends(admin)])
def create_brand(body: BrandIn):
    bid = db.slug(body.name)
    if db.q1("SELECT id FROM brands WHERE id=?", (bid,)):
        bid = f"{bid}-{secrets.token_hex(2)}"
    db.x("""INSERT INTO brands(id,name,full_name,handle,website,facebook,gbp_place_id,aliases,categories,since,notes,is_client,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
         (bid, body.name.strip(), body.full_name, _clean_handle(body.handle), body.website, body.facebook, body.gbp_place_id,
          json.dumps(body.aliases), json.dumps(body.categories), body.since, body.notes, int(body.is_client), db.now()))
    _save_store(bid, body)
    return {"id": bid}


@app.get("/api/brands/{bid}", dependencies=[Depends(admin)])
def get_brand(bid: str):
    b = db.q1("SELECT * FROM brands WHERE id=?", (bid,))
    if not b:
        raise HTTPException(404, "Jeweller not found")
    links = db.q("""SELECT b.id, b.name, b.handle, b.is_sample, l.distance_km, l.source,
                    (SELECT s.pincode FROM stores s WHERE s.brand_id=b.id ORDER BY s.id LIMIT 1) AS pincode FROM competitor_links l
                    JOIN brands b ON b.id=l.competitor_id WHERE l.client_id=? AND l.active=1 ORDER BY l.distance_km""", (bid,))
    return {**brand_payload(b), "competitors": links,
            "runs": db.q("SELECT * FROM runs WHERE brand_id=? ORDER BY id DESC LIMIT 10", (bid,)),
            "footfall": db.q("SELECT * FROM footfall WHERE brand_id=? ORDER BY week_start DESC", (bid,)),
            "can_refresh": jobs.can_refresh(bid)}


@app.put("/api/brands/{bid}", dependencies=[Depends(admin)])
def update_brand(bid: str, body: BrandIn):
    if not db.q1("SELECT id FROM brands WHERE id=?", (bid,)):
        raise HTTPException(404, "Jeweller not found")
    db.x("""UPDATE brands SET name=?, full_name=?, handle=?, website=?, facebook=?, gbp_place_id=?, aliases=?, categories=?,
            since=?, notes=?, is_client=? WHERE id=?""",
         (body.name.strip(), body.full_name, _clean_handle(body.handle), body.website, body.facebook, body.gbp_place_id or None,
          json.dumps(body.aliases), json.dumps(body.categories), body.since, body.notes, int(body.is_client), bid))
    _save_store(bid, body)
    return {"ok": True}


@app.delete("/api/brands/{bid}", dependencies=[Depends(admin)])
def delete_brand(bid: str):
    db.x("DELETE FROM competitor_links WHERE client_id=? OR competitor_id=?", (bid, bid))
    db.x("DELETE FROM metric_snapshots WHERE brand_id=?", (bid,))
    db.x("DELETE FROM brands WHERE id=?", (bid,))
    return {"ok": True}


@app.get("/api/audit/{bid}", dependencies=[Depends(admin)])
def audit(bid: str):
    return audit_payload(bid)


# ---------------- competitor set ----------------
class CompetitorIn(BaseModel):
    competitor_id: str | None = None
    place_id: str | None = None
    name: str | None = None
    address: str | None = None
    website: str | None = None
    lat: float | None = None
    lng: float | None = None
    handle: str | None = None
    distance_km: float | None = None


@app.post("/api/brands/{bid}/competitors", dependencies=[Depends(admin)])
def add_competitor(bid: str, body: CompetitorIn):
    cid = body.competitor_id
    if not cid and body.place_id:
        existing = db.q1("SELECT id FROM brands WHERE gbp_place_id=?", (body.place_id,))
        cid = existing and existing["id"]
    if not cid:
        if not body.name:
            raise HTTPException(400, "Give a competitor id, a place, or a name")
        cid = db.slug(body.name)
        if db.q1("SELECT id FROM brands WHERE id=?", (cid,)):
            cid = f"{cid}-{secrets.token_hex(2)}"
        db.x("INSERT INTO brands(id,name,handle,website,gbp_place_id,is_client,created_at) VALUES(?,?,?,?,?,0,?)",
             (cid, body.name, _clean_handle(body.handle), body.website, body.place_id, db.now()))
        cs = collectors.store_of(bid) or {}
        db.x("INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode) VALUES(?,?,?,?,?,?,?,?,?)",
             (cid, body.address, cs.get("locality"), cs.get("city"), cs.get("state"), body.lat, body.lng, int(body.lat is None),
              db.pincode_of(body.address)))
    dist = body.distance_km
    cs, s = collectors.store_of(bid), collectors.store_of(cid)
    if dist is None and cs and s and cs["lat"] and s["lat"]:
        dist = collectors.haversine_km(cs["lat"], cs["lng"], s["lat"], s["lng"])
    db.x("""INSERT INTO competitor_links(client_id,competitor_id,distance_km,source,active) VALUES(?,?,?,?,1)
            ON CONFLICT(client_id,competitor_id) DO UPDATE SET active=1, distance_km=COALESCE(excluded.distance_km, competitor_links.distance_km)""",
         (bid, cid, dist, "places" if body.place_id else "manual"))
    return {"id": cid}


@app.post("/api/brands/{bid}/competitors/auto", dependencies=[Depends(admin)])
def auto_competitors(bid: str):
    """Link 3-4 jewellers from the client's own PIN code."""
    if not db.q1("SELECT id FROM brands WHERE id=? AND is_client=1", (bid,)):
        raise HTTPException(404, "Client jeweller not found")
    try:
        return collectors.area_pick(bid)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"{type(e).__name__}: {e}")


@app.delete("/api/brands/{bid}/competitors/{cid}", dependencies=[Depends(admin)])
def remove_competitor(bid: str, cid: str):
    db.x("UPDATE competitor_links SET active=0 WHERE client_id=? AND competitor_id=?", (bid, cid))
    sample = db.q1("SELECT is_sample FROM brands WHERE id=?", (cid,))
    if sample and sample["is_sample"] and not db.q1("SELECT 1 FROM competitor_links WHERE competitor_id=? AND active=1", (cid,)):
        delete_brand(cid)
    return {"ok": True}


@app.get("/api/brands/{bid}/suggest", dependencies=[Depends(admin)])
def suggest(bid: str, radius: float = 10):
    try:
        return collectors.suggest_competitors(bid, radius)
    except RuntimeError as e:
        raise HTTPException(400, str(e))


# ---------------- refresh runs ----------------
@app.post("/api/brands/{bid}/refresh", dependencies=[Depends(admin)])
def refresh(bid: str, force: bool = False, steps: str = ""):
    ok, why = jobs.can_refresh(bid)
    if not ok and not (force and "already running" not in why):
        raise HTTPException(429, why)
    try:
        run_id = jobs.start_refresh(bid, [s for s in steps.split(",") if s] or None)
    except RuntimeError as e:
        raise HTTPException(409, str(e))
    return {"run_id": run_id}


@app.get("/api/health")
def health():
    """Liveness and seed state, nothing private."""
    return {"ok": True, "db": "postgres" if config.DATABASE_URL else "sqlite",
            "locality_seeded": bool(db.q1("SELECT 1 FROM settings WHERE key='client_stores_v1'")),
            "local_set_seeded": bool(db.q1("SELECT 1 FROM settings WHERE key='area_seed_v6'")),
            "instagram_seeded": bool(db.q1("SELECT 1 FROM settings WHERE key='ig_manual_v3'")),
            "aeo_seeded": bool(db.q1("SELECT 1 FROM settings WHERE key='aeo_manual_v3'"))}


@app.get("/api/cron")
def cron(request: Request, client: str = "", steps: str = "", force: bool = False):
    """Vercel Cron (daily): refresh one client jeweller whose last full refresh is over a week old.
    AEO inside it still only runs when due and within the monthly budget.
    With the same secret, an operator can also run chosen steps for one client now (client=, steps=, force=1)."""
    if not config.CRON_SECRET or not secrets.compare_digest(request.headers.get("authorization", ""), f"Bearer {config.CRON_SECRET}"):
        raise HTTPException(401, "Unauthorized")
    lead_runs = {}
    if not steps or "leads" in steps.split(","):  # daily, once per client per day
        for c in db.q("SELECT id FROM brands WHERE is_client=1 AND is_sample=0"):
            try:
                lead_runs[c["id"]] = leads.refresh(c["id"]).get("added", 0)
            except Exception as e:  # noqa: BLE001
                lead_runs[c["id"]] = f"{type(e).__name__}: {e}"[:160]
        if steps == "leads":
            return {"refreshed": None, "leads": lead_runs}
    bid = client if (force and client) else jobs.due_client()
    if not bid:
        return {"refreshed": None}
    if not db.q1("SELECT id FROM brands WHERE id=? AND is_client=1", (bid,)):
        raise HTTPException(404, "Client jeweller not found")
    want = [s for s in steps.split(",") if s] or None
    try:
        run_id = jobs.start_refresh(bid, want, kind="refresh" if want is None else "partial")
    except RuntimeError as e:
        return {"refreshed": None, "note": str(e)}
    r = db.q1("SELECT status, cost_usd, log FROM runs WHERE id=?", (run_id,))
    log = json.loads(r["log"] or "[]")
    return {"refreshed": bid, "run_id": run_id, "status": r["status"], "cost_usd": r["cost_usd"],
            "log": [f'{l["brand"] or "-"} | {l["step"]} | {l["status"]} | {l["detail"][:140]}' for l in log]}


@app.get("/api/brands/{bid}/aeo", dependencies=[Depends(admin)])
def aeo_status(bid: str, fresh: bool = False):
    if not db.q1("SELECT id FROM brands WHERE id=? AND is_client=1", (bid,)):
        raise HTTPException(404, "Client jeweller not found")
    return jobs.aeo_estimate(bid, fresh)


@app.post("/api/brands/{bid}/aeo", dependencies=[Depends(admin)])
def aeo_run(bid: str, fresh: bool = False):
    """Run only the AEO step now (on demand). Saved answers are reused unless fresh=true."""
    est = aeo_status(bid, fresh)
    if not est["configured"]:
        raise HTTPException(400, "ANTHROPIC_API_KEY is not set")
    if not est["fits_budget"]:
        raise HTTPException(429, f"Monthly AEO budget: ${est['month_spent_usd']:.2f} of ${est['month_budget_usd']:.2f} spent; "
                                 f"this run needs about ${est['est_usd']:.2f}")
    try:
        run_id = jobs.start_refresh(bid, ["aeo"], kind="aeo", fresh=fresh)
    except RuntimeError as e:
        raise HTTPException(409, str(e))
    return {"run_id": run_id}


@app.get("/api/runs/{run_id}", dependencies=[Depends(admin)])
def get_run(run_id: int):
    r = db.q1("SELECT * FROM runs WHERE id=?", (run_id,))
    if not r:
        raise HTTPException(404, "Run not found")
    r["log"] = json.loads(r["log"] or "[]")
    return r


# ---------------- footfall, posts, settings ----------------
class FootfallIn(BaseModel):
    week_start: str
    count: int


@app.post("/api/brands/{bid}/footfall", dependencies=[Depends(admin)])
def add_footfall(bid: str, body: FootfallIn):
    if body.count < 0:
        raise HTTPException(400, "Count must be zero or more")
    db.x("""INSERT INTO footfall(brand_id,week_start,count,source,created_at) VALUES(?,?,?,?,?)
            ON CONFLICT(brand_id,week_start) DO UPDATE SET count=excluded.count, created_at=excluded.created_at""",
         (bid, body.week_start, body.count, "manual", db.now()))
    return {"ok": True}


class OverrideIn(BaseModel):
    shoot_type: str | None = None


@app.put("/api/posts/{post_id}/override", dependencies=[Depends(admin)])
def override_post(post_id: str, body: OverrideIn):
    db.x("UPDATE post_analysis SET manual_override=? WHERE post_id=?", (body.shoot_type, post_id))
    p = db.q1("SELECT brand_id FROM posts WHERE external_id=?", (post_id,))
    if p:
        collectors.aggregate_content(p["brand_id"], None)
    return {"ok": True}


@app.get("/api/settings", dependencies=[Depends(admin)])
def get_settings():
    return {"weights": db.get_setting("weights"),
            "season_events": [dict(e, themes=json.loads(e["themes"])) for e in db.q("SELECT * FROM season_events ORDER BY date")],
            "aeo_prompts": db.q("SELECT * FROM aeo_prompts ORDER BY id"),
            "connectors": config.connector_status(), "model": config.CLAUDE_MODEL,
            "limits": {"aeo_runs_per_prompt": config.AEO_RUNS_PER_PROMPT, "aeo_max_prompts": config.AEO_MAX_PROMPTS,
                       "vision_max_posts": config.VISION_MAX_POSTS, "run_cost_cap_usd": config.RUN_COST_CAP_USD}}


class Weights(BaseModel):
    seo: int
    aeo: int
    social: int


@app.put("/api/settings/weights", dependencies=[Depends(admin)])
def put_weights(w: Weights):
    if min(w.seo, w.aeo, w.social) < 0 or w.seo + w.aeo + w.social == 0:
        raise HTTPException(400, "Weights must be positive")
    db.set_setting("weights", w.model_dump())
    return {"ok": True}


class EventIn(BaseModel):
    id: int | None = None
    name: str
    date: str
    end_date: str | None = None
    level: str = "Medium"
    lead_weeks: int = 4
    themes: list[str] = []
    verified: bool = False


@app.put("/api/settings/events", dependencies=[Depends(admin)])
def put_events(events: list[EventIn]):
    db.x("DELETE FROM season_events")
    for e in events:
        db.x("INSERT INTO season_events(name,date,end_date,level,lead_weeks,themes,verified) VALUES(?,?,?,?,?,?,?)",
             (e.name, e.date, e.end_date or None, e.level, e.lead_weeks, json.dumps([t for t in e.themes if t]), int(e.verified)))
    return {"ok": True}


class PromptIn(BaseModel):
    grp: str
    text: str
    active: bool = True


@app.put("/api/settings/prompts", dependencies=[Depends(admin)])
def put_prompts(prompts: list[PromptIn]):
    db.x("DELETE FROM aeo_prompts")
    for p in prompts:
        if p.text.strip():
            db.x("INSERT INTO aeo_prompts(grp,text,active) VALUES(?,?,?)", (p.grp, p.text.strip(), int(p.active)))
    return {"ok": True}


# ---------------- wedding leads (admin only; never part of shares) ----------------
class LeadUpdate(BaseModel):
    status: str | None = None
    notes: str | None = None


class LeadImport(BaseModel):
    client_id: str
    leads: list[dict]
    source: str = "Instagram, read by hand"


@app.get("/api/brands/{bid}/leads", dependencies=[Depends(admin)])
def get_leads(bid: str):
    if not db.q1("SELECT id FROM brands WHERE id=? AND is_client=1", (bid,)):
        raise HTTPException(404, "Client jeweller not found")
    d = leads.list_leads(bid)
    d["planner"] = shoots.partners_for_leads(sorted({v.get("handle") for l in d["leads"] for v in l["vendors"] if v.get("handle")}))
    return d


@app.put("/api/leads/{lead_id}", dependencies=[Depends(admin)])
def put_lead(lead_id: int, body: LeadUpdate):
    if not db.q1("SELECT id FROM leads WHERE id=?", (lead_id,)):
        raise HTTPException(404, "Lead not found")
    try:
        leads.update_lead(lead_id, body.status, body.notes)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.post("/api/leads/import")
def import_leads(request: Request, body: LeadImport):
    """Operator import of leads read by hand from public posts (same secret as the cron), so couples' details
    go straight to the database and never into the repository."""
    if not config.CRON_SECRET or not secrets.compare_digest(request.headers.get("authorization", ""), f"Bearer {config.CRON_SECRET}"):
        raise HTTPException(401, "Unauthorized")
    if not db.q1("SELECT id FROM brands WHERE id=? AND is_client=1", (body.client_id,)):
        raise HTTPException(404, "Client jeweller not found")
    added = sum(leads.save_lead(body.client_id, d, body.source) for d in body.leads if d.get("post_id"))
    return {"added": added, "total": len(body.leads)}


# ---------------- shoot planner (admin only) ----------------
class PartnerIn(BaseModel):
    circle: str | None = None
    name: str | None = None
    sub: str | None = None
    address: str | None = None
    lat: float | None = None
    lng: float | None = None
    instagram: str | None = None
    followers: int | None = None
    website: str | None = None
    cost_low: int | None = None
    cost_high: int | None = None
    cost_unit: str | None = None
    cost_note: str | None = None
    active: bool | None = None


class LookIn(BaseModel):
    title: str | None = None
    concept: str | None = None
    image: str | None = None
    source_url: str | None = None
    tags: list[str] | None = None
    notes: str | None = None
    plan: list[dict] | None = None
    days: int | None = None


class ConceptIn(BaseModel):
    name: str
    description: str = ""


def _client(bid: str) -> None:
    if not db.q1("SELECT id FROM brands WHERE id=? AND is_client=1", (bid,)):
        raise HTTPException(404, "Client jeweller not found")


@app.get("/api/shoot/partners", dependencies=[Depends(admin)])
def get_partners():
    return shoots.partners()


@app.post("/api/shoot/partners", dependencies=[Depends(admin)])
def post_partner(body: PartnerIn):
    try:
        return {"id": shoots.add_partner(body.model_dump())}
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.put("/api/shoot/partners/{pid}", dependencies=[Depends(admin)])
def put_partner(pid: str, body: PartnerIn):
    try:
        shoots.update_partner(pid, body.model_dump(exclude_unset=True))
    except KeyError:
        raise HTTPException(404, "Not found")
    return {"ok": True}


@app.get("/api/shoot/partners/{pid}/photo", dependencies=[Depends(admin)])
def partner_photo(pid: str):
    try:
        url = shoots.photo_url(pid)
    except Exception:  # noqa: BLE001 - Places refused or timed out: the card shows no photo
        url = None
    if not url:
        raise HTTPException(404, "No photo")
    return RedirectResponse(url, headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/brands/{bid}/looks", dependencies=[Depends(admin)])
def get_looks(bid: str):
    _client(bid)
    return shoots.looks(bid)


@app.post("/api/brands/{bid}/looks", dependencies=[Depends(admin)])
def post_look(bid: str, body: LookIn):
    _client(bid)
    try:
        return {"id": shoots.add_look(bid, body.model_dump())}
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.put("/api/brands/{bid}/concepts", dependencies=[Depends(admin)])
def put_concepts(bid: str, body: list[ConceptIn]):
    _client(bid)
    db.set_setting(f"concepts_{bid}", [c.model_dump() for c in body if c.name.strip()])
    return {"ok": True}


@app.put("/api/looks/{look_id}", dependencies=[Depends(admin)])
def put_look(look_id: int, body: LookIn):
    try:
        shoots.update_look(look_id, body.model_dump(exclude_unset=True))
    except KeyError:
        raise HTTPException(404, "Look not found")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.delete("/api/looks/{look_id}", dependencies=[Depends(admin)])
def delete_look(look_id: int):
    db.x("DELETE FROM looks WHERE id=?", (look_id,))
    return {"ok": True}


@app.get("/api/looks/{look_id}/image", dependencies=[Depends(admin)])
def look_image(look_id: int):
    import base64
    img = shoots.image_of(look_id)
    if not img:
        raise HTTPException(404, "No image")
    if img.startswith("http"):
        return RedirectResponse(img)
    head, _, data = img.partition(",")
    mime = head[5:].split(";")[0] or "image/jpeg"
    return Response(base64.b64decode(data), media_type=mime, headers={"Cache-Control": "private, max-age=86400"})

# ---------------- web app ----------------
@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


app.mount("/", StaticFiles(directory=WEB), name="web")

