"""KYU Audit for Jewellery Brands: API + static web app.

Run:  python -m uvicorn backend.app:app --port 5173
"""
import os
import hashlib
import json
import re
import secrets
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from itsdangerous import BadSignature, URLSafeTimedSerializer
from pydantic import BaseModel

from . import calendar_files, approvals, bookings, collectors, config, db, footfall, jobs, leads, shoots

app = FastAPI(title="KYU Audit for Jewellery Brands", docs_url=None, redoc_url=None, openapi_url=None)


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


# ---------------- auth: roles ----------------
# kyu_admin signs in with the admin password from the environment and sees everything. Each client user belongs to one
# jeweller and sees Search and Methodology; the admin switches on more, per user, from FEATURES. Every gated endpoint
# checks the feature and the jeweller on the server.
ADMIN_USER = "kyu_admin"
FEATURES = {"audit": "Their own audit", "leads": "Wedding leads", "shoots": "Shoot planner and Pinterest looks",
            "proposal": "Their proposal", "footfall": "Footfall tools: bookings, events, gold rate, rankings, reviews, reminders"}
FEATURES.update({"files_" + slug: title + " file uploads and downloads"
                 for slug, (_, title) in calendar_files.LIBRARIES.items()})
SESSION_AGE = 7 * 86400


def _hash(pw: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    return f"pbkdf2${salt}${hashlib.pbkdf2_hmac('sha256', pw.encode(), salt.encode(), 200_000).hex()}"


def _pw_ok(pw: str, stored: str) -> bool:
    try:
        _, salt, _h = stored.split("$")
    except ValueError:
        return False
    return secrets.compare_digest(_hash(pw, salt), stored)


def current(request: Request) -> dict | None:
    if not config.ADMIN_PASSWORD:
        return {"username": ADMIN_USER, "role": "admin"}  # local dev mode
    tok = request.cookies.get("kyu_session")
    if not tok:
        return None
    try:
        data = signer.loads(tok, max_age=SESSION_AGE)
    except BadSignature:
        return None
    u = data.get("u") if isinstance(data, dict) else None  # sessions from before roles carry no user: log in again
    if u == ADMIN_USER:
        return {"username": ADMIN_USER, "role": "admin"}
    row = db.q1("SELECT * FROM users WHERE username=? AND active=1", (u,)) if u else None
    if not row:
        return None
    return {"username": row["username"], "role": "client", "client_id": row["client_id"], "features": json.loads(row["features"] or "[]")}


def is_admin(request: Request) -> bool:
    u = current(request)
    return bool(u and u["role"] == "admin")


def admin(request: Request) -> None:
    if not is_admin(request):
        raise HTTPException(401, "Login required")


def _operator(request: Request) -> bool:
    return bool(config.CRON_SECRET) and secrets.compare_digest(request.headers.get("authorization", ""), f"Bearer {config.CRON_SECRET}")


def admin_or_operator(request: Request) -> None:
    if not (_operator(request) or is_admin(request)):
        raise HTTPException(401, "Login required")


def allow(request: Request, feature: str, client_id: str | None = None) -> dict:
    """Admin, or a client user with this feature switched on, for their own jeweller."""
    u = current(request)
    if not u:
        raise HTTPException(401, "Login required")
    if u["role"] == "admin":
        return u
    if feature not in u["features"] or (client_id is not None and client_id != u["client_id"]):
        raise HTTPException(403, "Not available on this login")
    return u


class Login(BaseModel):
    username: str = ""
    password: str


@app.post("/api/login")
def login(body: Login, response: Response):
    name = body.username.strip().lower()
    ok = False
    if name == ADMIN_USER:
        ok = bool(config.ADMIN_PASSWORD) and secrets.compare_digest(body.password, config.ADMIN_PASSWORD)
    elif name:
        row = db.q1("SELECT pw_hash FROM users WHERE username=? AND active=1", (name,))
        ok = bool(row) and _pw_ok(body.password, row["pw_hash"])
        if ok:
            db.x("UPDATE users SET last_login=? WHERE username=?", (db.now(), name))
    if not ok:
        raise HTTPException(401, "Wrong username or password")
    response.set_cookie("kyu_session", signer.dumps({"u": name}), httponly=True, samesite="lax", secure=config.ON_VERCEL, max_age=SESSION_AGE)
    return {"ok": True}


@app.post("/api/logout")
def logout(response: Response):
    response.delete_cookie("kyu_session")
    return {"ok": True}


@app.get("/api/me")
def me(request: Request):
    u = current(request)
    out = {"libraries": calendar_files.libraries(u), "admin": bool(u and u["role"] == "admin"), "auth_enabled": bool(config.ADMIN_PASSWORD), "user": u and u["username"],
           "features": list(FEATURES) if u and u["role"] == "admin" else (u or {}).get("features", []), "client_id": None, "client_name": None}
    if u and u["role"] == "client":
        b = db.q1("SELECT name FROM brands WHERE id=?", (u["client_id"],))
        out.update(client_id=u["client_id"], client_name=b["name"] if b else u["client_id"])
    return out


# ---------------- users (admin) ----------------
class UserIn(BaseModel):
    username: str | None = None
    password: str | None = None
    client_id: str | None = None
    features: list[str] | None = None
    active: bool | None = None


def _user_out(r: dict) -> dict:
    b = db.q1("SELECT name FROM brands WHERE id=?", (r["client_id"],))
    return {"username": r["username"], "client_id": r["client_id"], "client_name": b["name"] if b else r["client_id"],
            "features": json.loads(r["features"] or "[]"), "active": bool(r["active"]), "created_at": r["created_at"], "last_login": r["last_login"]}


@app.get("/api/users", dependencies=[Depends(admin_or_operator)])
def get_users():
    return {"users": [_user_out(r) for r in db.q("SELECT * FROM users ORDER BY username")],
            "features": [{"id": k, "label": v} for k, v in FEATURES.items()],
            "clients": db.q("SELECT id, name FROM brands WHERE is_client=1 AND is_sample=0 ORDER BY name")}


@app.post("/api/users", dependencies=[Depends(admin_or_operator)])
def post_user(body: UserIn):
    name = (body.username or "").strip().lower()
    if not re.fullmatch(r"[a-z0-9_.-]{3,40}", name) or name == ADMIN_USER:
        raise HTTPException(400, "Username: 3–40 letters, digits, dot, dash or underscore")
    if db.q1("SELECT 1 FROM users WHERE username=?", (name,)):
        raise HTTPException(409, "That username is taken")
    if not body.client_id or not db.q1("SELECT 1 FROM brands WHERE id=? AND is_client=1", (body.client_id,)):
        raise HTTPException(400, "Pick a client jeweller")
    pw = body.password or secrets.token_urlsafe(9)
    if len(pw) < 8:
        raise HTTPException(400, "Password: at least 8 characters")
    feats = [f for f in (body.features or []) if f in FEATURES]
    db.x("INSERT INTO users(username,pw_hash,client_id,features,active,created_at) VALUES(?,?,?,?,1,?)",
         (name, _hash(pw), body.client_id, json.dumps(feats), db.now()))
    return {"username": name, "password": pw}


@app.put("/api/users/{name}", dependencies=[Depends(admin_or_operator)])
def put_user(name: str, body: UserIn):
    if not db.q1("SELECT 1 FROM users WHERE username=?", (name,)):
        raise HTTPException(404, "No such user")
    out = {"ok": True}
    if body.features is not None:
        db.x("UPDATE users SET features=? WHERE username=?", (json.dumps([f for f in body.features if f in FEATURES]), name))
    if body.active is not None:
        db.x("UPDATE users SET active=? WHERE username=?", (int(body.active), name))
    if body.client_id and db.q1("SELECT 1 FROM brands WHERE id=? AND is_client=1", (body.client_id,)):
        db.x("UPDATE users SET client_id=? WHERE username=?", (body.client_id, name))
    if body.password is not None:
        pw = body.password or secrets.token_urlsafe(9)
        if len(pw) < 8:
            raise HTTPException(400, "Password: at least 8 characters")
        db.x("UPDATE users SET pw_hash=? WHERE username=?", (_hash(pw), name))
        out["password"] = pw
    return out


@app.delete("/api/users/{name}", dependencies=[Depends(admin)])
def delete_user(name: str):
    db.x("DELETE FROM users WHERE username=?", (name,))
    return {"ok": True}


# ---------------- proposals: stored in the database (the repository is public), images served one by one ----------------
PRESENT = """<style>.kyu-hud{position:fixed;right:18px;bottom:16px;z-index:2147483647;font:12px/1 ui-monospace,Menlo,monospace;
color:#fff;background:rgba(0,0,0,.5);padding:8px 12px;border-radius:999px;opacity:0;transition:opacity .3s;pointer-events:none}
html.kyu-present .kyu-hud{opacity:1}html.kyu-present{scroll-behavior:smooth}html.kyu-present ::-webkit-scrollbar{display:none}
.kyu-veil{position:fixed;inset:0;z-index:2147483646;pointer-events:none;opacity:0;background:radial-gradient(circle at 50% 45%,#3a1018,#120807)}
.kyu-bar{position:fixed;left:0;top:0;height:3px;width:0;z-index:2147483647;background:linear-gradient(90deg,#b98a4e,#f1d2a3);transition:width .7s cubic-bezier(.2,.7,.2,1);opacity:0}
html.kyu-present .kyu-bar{opacity:1}</style>
<div class=kyu-hud></div><div class=kyu-veil></div><div class=kyu-bar></div><script>(()=>{const H=document.documentElement,hud=document.querySelector('.kyu-hud'),veil=document.querySelector('.kyu-veil'),bar=document.querySelector('.kyu-bar'),calm=matchMedia('(prefers-reduced-motion: reduce)').matches;let busy=false;
const S=()=>[...document.querySelectorAll('.opening,section,footer')].filter(e=>!e.parentElement.closest('section,.opening,footer'));
const top=e=>e.getBoundingClientRect().top+scrollY;const cur=()=>{const L=S();let i=0;L.forEach((e,k)=>{if(top(e)<=scrollY+innerHeight*.4)i=k});return i};
const show=()=>{const L=S().length,i=cur();hud.textContent=(i+1)+' / '+L+'   \u2190 \u2192';bar.style.width=((i+1)/L*100)+'%'};
const slide=(n,d)=>{if(calm){scrollTo({top:top(n),behavior:'instant'});return}if(busy)return;busy=true;
veil.animate([{opacity:0},{opacity:.92}],{duration:260,easing:'ease-in',fill:'forwards'}).finished.then(()=>{scrollTo({top:top(n),behavior:'instant'});n.classList.add('kin');show();
veil.animate([{opacity:.92},{opacity:0}],{duration:620,easing:'ease-out',fill:'forwards'});
n.animate([{opacity:.2,transform:'translateY('+(d>0?48:-48)+'px) scale(.985)',filter:'blur(5px)'},{opacity:1,transform:'none',filter:'none'}],{duration:900,easing:'cubic-bezier(.2,.7,.2,1)'}).finished.then(()=>busy=false,()=>busy=false)})};
const go=d=>{const L=S(),i=cur(),e=L[i];if(d>0&&e&&top(e)+e.offsetHeight>scrollY+innerHeight+40)return scrollBy({top:innerHeight*.85,behavior:'smooth'});
if(d<0&&e&&top(e)<scrollY-40)return scrollTo({top:Math.max(top(e),scrollY-innerHeight*.85),behavior:'smooth'});
const j=Math.max(0,Math.min(L.length-1,i+d));if(j!==i)slide(L[j],d)};
addEventListener('message',e=>{if(e.origin!==location.origin)return;const m=e.data||{};if(m.kyu==='present'){H.classList.toggle('kyu-present',!!m.on);show()}if(m.kyu==='go')go(m.d)});
addEventListener('keydown',e=>{if(!H.classList.contains('kyu-present'))return;const k=e.key;
if(['ArrowRight','PageDown',' ','Enter'].includes(k)){e.preventDefault();go(1)}else if(['ArrowLeft','PageUp'].includes(k)){e.preventDefault();go(-1)}
else if(k==='Escape')parent.postMessage({kyu:'exit'},location.origin)});addEventListener('scroll',()=>H.classList.contains('kyu-present')&&show(),{passive:true})})()</script>"""


class ProposalIn(BaseModel):
    client_id: str | None = None
    title: str | None = None
    html: str | None = None


class AssetIn(BaseModel):
    mime: str
    data: str  # base64


def _proposal(pid: int) -> dict:
    p = db.q1("SELECT id, client_id, title, assets, created_at, updated_at FROM proposals WHERE id=?", (pid,))
    if not p:
        raise HTTPException(404, "Proposal not found")
    return p


@app.get("/api/proposals")
def list_proposals(request: Request):
    u = allow(request, "proposal")
    rows = db.q("SELECT p.id, p.client_id, p.title, p.assets, p.updated_at, b.name AS client_name FROM proposals p LEFT JOIN brands b ON b.id=p.client_id ORDER BY p.updated_at DESC")
    if u["role"] != "admin":
        rows = [r for r in rows if r["client_id"] == u["client_id"]]
    return [{**r, "assets": json.loads(r["assets"] or "[]"), "exportable": r["client_id"] == "pkb"} for r in rows]


@app.post("/api/proposals", dependencies=[Depends(admin_or_operator)])
def post_proposal(body: ProposalIn):
    if not body.client_id or not db.q1("SELECT 1 FROM brands WHERE id=? AND is_client=1", (body.client_id,)):
        raise HTTPException(400, "Pick a client jeweller")
    t = db.now()
    return {"id": db.x("INSERT INTO proposals(client_id,title,html,assets,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                       (body.client_id, body.title or "Proposal", body.html or "", "[]", t, t))}


@app.post("/api/proposals/{pid}/assets", dependencies=[Depends(admin_or_operator)])
def post_asset(pid: int, body: AssetIn):
    import base64
    p = _proposal(pid)
    raw = base64.b64decode(body.data)
    h = hashlib.sha256(raw).hexdigest()[:24]
    if not db.q1("SELECT 1 FROM proposal_assets WHERE proposal_id=? AND hash=?", (pid, h)):
        db.x("INSERT INTO proposal_assets(proposal_id,hash,mime,data) VALUES(?,?,?,?)", (pid, h, body.mime, body.data))
        assets = json.loads(p["assets"] or "[]") + [{"hash": h, "mime": body.mime, "size": len(raw)}]
        db.x("UPDATE proposals SET assets=?, updated_at=? WHERE id=?", (json.dumps(assets), db.now(), pid))
    return {"hash": h, "url": f"/api/proposals/{pid}/a/{h}"}


@app.put("/api/proposals/{pid}", dependencies=[Depends(admin_or_operator)])
def put_proposal(pid: int, body: ProposalIn):
    _proposal(pid)
    if body.html is not None:
        db.x("UPDATE proposals SET html=?, updated_at=? WHERE id=?", (body.html, db.now(), pid))
    if body.title:
        db.x("UPDATE proposals SET title=? WHERE id=?", (body.title, pid))
    return {"ok": True}


@app.delete("/api/proposals/{pid}", dependencies=[Depends(admin)])
def delete_proposal(pid: int):
    db.x("DELETE FROM proposal_assets WHERE proposal_id=?", (pid,))
    db.x("DELETE FROM proposals WHERE id=?", (pid,))
    return {"ok": True}


@app.get("/api/proposals/{pid}/view")
def view_proposal(pid: int, request: Request):
    p = _proposal(pid)
    allow(request, "proposal", p["client_id"])
    html = db.q1("SELECT html FROM proposals WHERE id=?", (pid,))["html"] or "<p>Empty proposal</p>"
    html = html.replace("</body>", PRESENT + "</body>") if "</body>" in html else html + PRESENT
    return Response(html, media_type="text/html; charset=utf-8",
                    headers={"Cache-Control": "private, no-cache", "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "no-referrer"})


@app.get("/api/proposals/{pid}/a/{h}")
def proposal_asset(pid: int, h: str, request: Request):
    p = _proposal(pid)
    allow(request, "proposal", p["client_id"])
    return _proposal_asset_response(pid, h)


def _proposal_asset_response(pid: int, h: str, shared: bool = False):
    import base64
    a = db.q1("SELECT mime, data FROM proposal_assets WHERE proposal_id=? AND hash=?", (pid, h))
    if not a:
        raise HTTPException(404, "Not found")
    return Response(base64.b64decode(a["data"]), media_type=a["mime"],   # content-addressed: safe to keep for a year
                    headers={"Cache-Control": "private, no-store" if shared else "private, max-age=31536000, immutable",
                             "ETag": f'"{h}"'})


PROPOSAL_SHARE_DAYS = 14
proposal_share_signer = URLSafeTimedSerializer(config.SECRET_KEY, salt="kyu-proposal-share")
PROPOSAL_SHARE_HEADERS = {"Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
                          "X-Frame-Options": "SAMEORIGIN", "X-Robots-Tag": "noindex, nofollow"}


@app.post("/api/proposals/{pid}/share")
def create_proposal_share(pid: int, request: Request):
    p = _proposal(pid)
    allow(request, "proposal", p["client_id"])
    token = proposal_share_signer.dumps(pid)
    return {"path": f"/api/proposal-share/{token}", "expires_in_days": PROPOSAL_SHARE_DAYS}


def _shared_proposal_id(token: str) -> int:
    try:
        pid = proposal_share_signer.loads(token, max_age=PROPOSAL_SHARE_DAYS * 86400)
    except BadSignature:
        raise HTTPException(404, "This proposal link is invalid or has expired") from None
    if type(pid) is not int:
        raise HTTPException(404, "Proposal not found")
    _proposal(pid)
    return pid


@app.get("/api/proposal-share/{token}")
def shared_proposal_page(token: str):
    from html import escape
    pid = _shared_proposal_id(token)
    p = db.q1("SELECT p.title, b.name FROM proposals p LEFT JOIN brands b ON b.id=p.client_id WHERE p.id=?", (pid,))
    title = escape(p["title"] or p["name"] or "Proposal")
    html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>KYU proposal</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;background:#180b0e;color:#f9efe2;font:14px system-ui;display:flex;flex-direction:column;height:100dvh}}
header{{display:flex;align-items:center;justify-content:space-between;padding:8px 16px;gap:12px}}
button{{font:inherit;color:inherit;background:transparent;border:1px solid #c9a984;border-radius:5px;padding:8px 12px;cursor:pointer}}
iframe{{border:0;display:block;width:100%;flex:1;min-height:0}}iframe:fullscreen{{height:100%;width:100%}}
</style></head><body><header><strong>{title} · KYU</strong><button id="expand" type="button">Full screen</button></header>
<iframe id="deck" src="/api/proposal-share/{token}/view" title="{title}" allowfullscreen></iframe>
<script>
const deck=document.getElementById("deck"), expand=document.getElementById("expand");
expand.onclick=async()=>{{try{{await deck.requestFullscreen();deck.focus()}}catch{{expand.textContent="Full screen unavailable"}}}};
document.addEventListener("fullscreenchange",()=>deck.contentWindow.postMessage({{kyu:"present",on:!!document.fullscreenElement}},location.origin));
addEventListener("message",e=>{{if(e.origin===location.origin&&e.source===deck.contentWindow&&e.data?.kyu==="exit"&&document.fullscreenElement)document.exitFullscreen()}});
</script></body></html>"""
    return Response(html, media_type="text/html", headers=PROPOSAL_SHARE_HEADERS)


@app.get("/api/proposal-share/{token}/view")
def shared_proposal_view(token: str):
    pid = _shared_proposal_id(token)
    html = db.q1("SELECT html FROM proposals WHERE id=?", (pid,))["html"] or "<p>Empty proposal</p>"
    html = html.replace(f"/api/proposals/{pid}/a/", f"/api/proposal-share/{token}/a/")
    html = html.replace("</body>", PRESENT + "</body>") if "</body>" in html else html + PRESENT
    return Response(html, media_type="text/html", headers=PROPOSAL_SHARE_HEADERS)


@app.get("/api/proposal-share/{token}/a/{h}")
def shared_proposal_asset(token: str, h: str):
    return _proposal_asset_response(_shared_proposal_id(token), h, shared=True)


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


def client_view(data: dict) -> dict:
    """What leaves the team: no internal notes, run logs, costs or connector setup."""
    for b in (data["client"], *data["competitors"]):
        b.pop("notes", None)
        b["src"] = {k: {**v, "src": re.sub(r"^.*?\bAI panel", "AI panel", v.get("src") or "")} for k, v in b["src"].items()}  # panels are named after the client they were read for
    data.pop("connectors", None)
    r = data.pop("last_run", None)
    data["last_run"] = r and {k: r[k] for k in ("status", "started_at", "finished_at")}
    return data


def audit_payload(client_id: str) -> dict:
    b = db.q1("SELECT * FROM brands WHERE id=?", (client_id,))
    if not b:
        raise HTTPException(404, "Jeweller not found")
    links = db.q("""SELECT b.*, l.distance_km AS link_distance, l.source AS link_source FROM competitor_links l JOIN brands b ON b.id=l.competitor_id
                    WHERE l.client_id=? AND l.active=1 AND b.is_client=0 ORDER BY l.distance_km""", (client_id,))  # one client never sees another
    store = collectors.store_of(client_id)
    region = jobs.STATE_REGION.get(((store or {}).get("state") or "").lower(), "IN")
    trend = db.q("SELECT month, value, captured_at FROM trend_series WHERE region=? ORDER BY month", (region,))
    footfall = db.q("SELECT week_start, count, source FROM footfall WHERE brand_id=? ORDER BY week_start DESC LIMIT 12", (client_id,))
    return {
        "client": {**brand_payload(b, 0), "stores": db.q("SELECT id, address, locality, pincode, lat, lng, approx_location FROM stores WHERE brand_id=? ORDER BY id", (client_id,))},
        "competitors": [{**brand_payload(c, c["link_distance"]), "area": db.area_of(c["link_source"])} for c in links],
        "areas": db.areas_of(client_id),
        "season_events": [dict(e, themes=json.loads(e["themes"])) for e in db.q("SELECT * FROM season_events ORDER BY date")],
        "trend": {"real": bool(trend), "region": region,
                  "series": [{"month": t["month"], "value": t["value"]} for t in trend] or
                            [{"month": mth, "value": v} for mth, v in db.DEFAULT_TREND_INDEX],
                  "captured_at": trend[0]["captured_at"][:10] if trend else None},
        "footfall": footfall,
        "weights": db.get_setting("weights", {"seo": 33, "aeo": 33, "social": 34}),
        "aeo_prompts": db.q("SELECT grp, text FROM aeo_prompts WHERE active=1 ORDER BY id"),
        "last_run": jobs.last_run(client_id) or jobs.last_run(client_id, "partial"),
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
    data = client_view(audit_payload(s["brand_id"]))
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
        n = db.q1("SELECT COUNT(*) n FROM competitor_links l WHERE l.client_id=? AND l.active=1 AND substr(COALESCE(l.source,''),1,5)<>'area:'", (b["id"],))["n"]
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


@app.get("/api/audit/{bid}")
def audit(bid: str, request: Request):
    u = allow(request, "audit", bid)
    payload = audit_payload(bid)
    if u["role"] != "admin":
        client_view(payload)
    if bid == "madanji-meghraj-mg-road":
        data = config.ROOT / "backend" / "data"
        payload["exhibition_communities"] = json.loads((data / "madanji_exhibitions.json").read_text(encoding="utf-8"))
        payload["bridal_references"] = json.loads((data / "madanji_bridal.json").read_text(encoding="utf-8"))
    payload["searchcheck"] = bid in SEARCHCHECK
    return payload


# Full website, Google and AI-answer check (SEO, AEO, GEO), one file per client and date.
SEARCHCHECK = {"dhanalakshmi-swarna-mahal": "searchcheck_dsm_2026-12-21.json",
               db.PRAVEEN: "searchcheck_praveen_2026-12-28.json"}


@app.get("/api/brands/{bid}/searchcheck")
def searchcheck(bid: str, request: Request):
    allow(request, "audit", bid)
    if bid not in SEARCHCHECK:
        raise HTTPException(404, "No search check for this jeweller yet")
    return json.loads((config.ROOT / "backend" / "data" / SEARCHCHECK[bid]).read_text(encoding="utf-8"))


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
    if not steps:  # weekly near-me ranking, for stores where someone has run it once
        for c in db.q("SELECT id FROM brands WHERE is_client=1 AND is_sample=0"):
            last = db.get_setting(f"nearme:{c['id']}")
            if last and datetime.fromisoformat(last["at"]) < datetime.now(timezone.utc) - timedelta(days=7):
                try:
                    footfall.run_nearme(c["id"], last["query"])
                except Exception:  # noqa: BLE001
                    pass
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


@app.get("/api/brands/{bid}/aeo", dependencies=[Depends(admin)])   # shows spend across every client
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


@app.get("/api/brands/{bid}/leads")
def get_leads(bid: str, request: Request):
    allow(request, "leads", bid)
    if not db.q1("SELECT id FROM brands WHERE id=? AND is_client=1", (bid,)):
        raise HTTPException(404, "Client jeweller not found")
    d = leads.list_leads(bid)
    d["planner"] = shoots.partners_for_leads(sorted({v.get("handle") for l in d["leads"] for v in l["vendors"] if v.get("handle")}))
    return d


@app.put("/api/leads/{lead_id}")
def put_lead(lead_id: int, body: LeadUpdate, request: Request):
    allow(request, "leads", (db.q1("SELECT client_id FROM leads WHERE id=?", (lead_id,)) or {}).get("client_id", ""))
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


@app.get("/api/shoot/partners")
def get_partners(request: Request):
    allow(request, "shoots", None)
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


@app.get("/api/shoot/partners/{pid}/photo")
def partner_photo(pid: str, request: Request):
    allow(request, "shoots", None)
    try:
        url = shoots.photo_url(pid)
    except Exception:  # noqa: BLE001 - Places refused or timed out: the card shows no photo
        url = None
    if not url:
        raise HTTPException(404, "No photo")
    return RedirectResponse(url, headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/brands/{bid}/looks")
def get_looks(bid: str, request: Request):
    allow(request, "shoots", bid)
    _client(bid)
    return shoots.looks(bid)


@app.post("/api/brands/{bid}/looks")
def post_look(bid: str, body: LookIn, request: Request):
    allow(request, "shoots", bid)
    _client(bid)
    try:
        return {"id": shoots.add_look(bid, body.model_dump())}
    except ValueError as e:
        raise HTTPException(400, str(e))


# ---------------- client sign-off: Approved / Let's discuss on whatever the team posts ----------------
class AnswerIn(BaseModel):
    item: str
    status: str
    note: str = ""


@app.get("/api/approvals", dependencies=[Depends(admin)])
def all_approvals():
    """Every client reply, newest first, for the team."""
    out = []
    for c in db.q("SELECT id, name FROM brands WHERE is_client=1 AND id IN (SELECT DISTINCT client_id FROM approvals)"):
        out += [{**v, "item": k, "client_id": c["id"], "client_name": c["name"]}
                for k, v in approvals.state(c["id"], approvals.FEATURE).items() if v["status"] != "waiting"]
    return sorted(out, key=lambda r: r["at"], reverse=True)


@app.get("/api/brands/{bid}/approvals")
def get_approvals(bid: str, request: Request):
    u = current(request)
    if not u:
        raise HTTPException(401, "Login required")
    if u["role"] != "admin" and u["client_id"] != bid:
        raise HTTPException(403, "Not available on this login")
    return approvals.state(bid, [k for k, f in approvals.FEATURE.items() if u["role"] == "admin" or f in u["features"]])


@app.put("/api/brands/{bid}/approvals")
def put_approval(bid: str, body: AnswerIn, request: Request):
    feature = approvals.FEATURE.get(body.item.partition(":")[0])
    if not feature:
        raise HTTPException(400, "Unknown item")
    u = allow(request, feature, bid)
    if u["role"] == "admin":
        raise HTTPException(403, "Only the jeweller's own login can approve")
    try:
        approvals.answer(bid, body.item, body.status, body.note, u["username"])
    except KeyError:
        raise HTTPException(404, "That item is no longer posted")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return approvals.state(bid, (body.item.partition(":")[0],))[body.item]


@app.put("/api/brands/{bid}/concepts")
def put_concepts(bid: str, body: list[ConceptIn], request: Request):
    allow(request, "shoots", bid)
    _client(bid)
    db.set_setting(f"concepts_{bid}", [c.model_dump() for c in body if c.name.strip()])
    return {"ok": True}


@app.put("/api/looks/{look_id}")
def put_look(look_id: int, body: LookIn, request: Request):
    allow(request, "shoots", (db.q1("SELECT client_id FROM looks WHERE id=?", (look_id,)) or {}).get("client_id", ""))
    try:
        shoots.update_look(look_id, body.model_dump(exclude_unset=True))
    except KeyError:
        raise HTTPException(404, "Look not found")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.delete("/api/looks/{look_id}")
def delete_look(look_id: int, request: Request):
    allow(request, "shoots", (db.q1("SELECT client_id FROM looks WHERE id=?", (look_id,)) or {}).get("client_id", ""))
    db.x("DELETE FROM looks WHERE id=?", (look_id,))
    return {"ok": True}


@app.get("/api/looks/{look_id}/image")
def look_image(look_id: int, request: Request):
    allow(request, "shoots", (db.q1("SELECT client_id FROM looks WHERE id=?", (look_id,)) or {}).get("client_id", ""))
    import base64
    img = shoots.image_of(look_id)
    if not img:
        raise HTTPException(404, "No image")
    if img.startswith("http"):
        return RedirectResponse(img)
    head, _, data = img.partition(",")
    mime = head[5:].split(";")[0] or "image/jpeg"
    return Response(base64.b64decode(data), media_type=mime, headers={"Cache-Control": "private, max-age=86400"})


# ---------------- footfall tools: private viewing bookings, events, gold rate, rankings, reviews ----------------
class BookIn(BaseModel):
    name: str = ""
    phone: str = ""
    email: str = ""
    occasion: str = ""
    event_date: str = ""
    visit_date: str = ""
    slot: str = ""
    party_size: int = 2
    interests: list[str] = []
    budget: str = ""
    message: str = ""
    source: str = ""
    ref: str = ""
    consent: bool = False
    event: int | None = None
    token: str = ""
    website: str = ""  # left empty by people; bots fill every field


def _client(cid: str) -> dict:
    info = bookings.store_info(cid)
    if not info:
        raise HTTPException(404, "Store not found")
    return info


@app.get("/api/public/{cid}/book")
def public_book(cid: str, event: int | None = None, t: str = ""):
    d = bookings.public_page(cid)
    if not d:
        raise HTTPException(404, "Store not found")
    if event:
        d["invite"] = bookings.event_for_invite(cid, event, t)
    return d


@app.post("/api/public/{cid}/book")
def public_book_post(cid: str, body: BookIn):
    _client(cid)
    if body.website:
        return {"ok": True, "code": "V000000"}  # quietly drop bots
    try:
        r = bookings.create(cid, body.model_dump())
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True, **r}


@app.get("/api/brands/{cid}/footfall")
def footfall_dash(cid: str, request: Request):
    allow(request, "footfall", cid)
    _client(cid)
    d = bookings.dashboard(cid)
    d["nearme"] = footfall.nearme(cid)
    d["reviews"] = footfall.reviews(cid)
    return d


@app.post("/api/brands/{cid}/bookings")
def staff_booking(cid: str, body: BookIn, request: Request):
    u = allow(request, "footfall", cid)
    _client(cid)
    try:
        r = bookings.create(cid, body.model_dump(), by=u["username"])
    except ValueError as e:
        raise HTTPException(400, str(e))
    return r


@app.put("/api/bookings/{bid}")
def put_booking(bid: int, body: dict, request: Request):
    row = db.q1("SELECT client_id FROM bookings WHERE id=?", (bid,))
    allow(request, "footfall", (row or {}).get("client_id", ""))
    if not row:
        raise HTTPException(404, "Booking not found")
    try:
        bookings.update(bid, body)
    except (ValueError, TypeError) as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.put("/api/brands/{cid}/booking-settings")
def put_booking_settings(cid: str, body: dict, request: Request):
    allow(request, "footfall", cid)
    _client(cid)
    try:
        return bookings.save_settings(cid, body)
    except (ValueError, TypeError) as e:
        raise HTTPException(400, str(e))


@app.post("/api/brands/{cid}/events")
def post_event(cid: str, body: dict, request: Request):
    allow(request, "footfall", cid)
    _client(cid)
    try:
        return {"id": bookings.save_event(cid, body)}
    except (ValueError, TypeError) as e:
        raise HTTPException(400, str(e))


@app.put("/api/events/{eid}")
def put_event(eid: int, body: dict, request: Request):
    row = db.q1("SELECT client_id FROM store_events WHERE id=?", (eid,))
    allow(request, "footfall", (row or {}).get("client_id", ""))
    if not row:
        raise HTTPException(404, "Event not found")
    if body.get("active") is False:
        db.x("UPDATE store_events SET active=0, updated_at=? WHERE id=?", (db.now(), eid))
        return {"ok": True}
    try:
        bookings.save_event(row["client_id"], body, eid)
    except (ValueError, TypeError) as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.put("/api/brands/{cid}/gold")
def put_gold(cid: str, body: dict, request: Request):
    u = allow(request, "footfall", cid)
    _client(cid)
    try:
        return bookings.save_gold(cid, body, u["username"])
    except (ValueError, TypeError) as e:
        raise HTTPException(400, str(e))


@app.post("/api/brands/{cid}/nearme")
def post_nearme(cid: str, body: dict, request: Request):
    allow(request, "footfall", cid)
    _client(cid)
    try:
        return footfall.run_nearme(cid, str(body.get("query") or ""))
    except (RuntimeError, httpx.HTTPError) as e:
        raise HTTPException(400, str(e))


@app.post("/api/brands/{cid}/reviews/refresh")
def post_reviews(cid: str, request: Request):
    allow(request, "footfall", cid)
    _client(cid)
    try:
        return footfall.fetch_reviews(cid)
    except (RuntimeError, httpx.HTTPError) as e:
        raise HTTPException(400, str(e))


@app.get("/book/{cid}")
@app.get("/exchange/{cid}")
@app.get("/event/{cid}/{eid}")
def book_page(cid: str, eid: int | None = None):
    return FileResponse(WEB / "book.html", headers={"Cache-Control": "no-cache"})


@app.get("/api/brand-kit/{name}")
async def brand_kit(request: Request, name: str):
    user = current(request)
    if not user or (user["role"] != "admin" and user.get("client_id") != "dhanalakshmi-swarna-mahal"):
        raise HTTPException(403)
    headers = {"Cache-Control": "private, no-store"}
    if name != "DSM-Merged-Kit.zip":
        path = config.ROOT / "backend" / "dsm" / name
        if not re.fullmatch(r"[A-Za-z0-9-]+[.](png|webp|ttf|mp4)", name) or not path.is_file():
            raise HTTPException(404)
        return FileResponse(path, headers=headers)

    token = os.getenv("BLOB_READ_WRITE_TOKEN")
    if not token:
        raise HTTPException(503, "Storage unavailable")
    source = {"Authorization": "Bearer " + token}
    if "range" in request.headers:
        source["Range"] = request.headers["range"]
    url = "https://qjdas21vwn946tmk.private.blob.vercel-storage.com/" + name
    client = httpx.AsyncClient(timeout=60)
    try:
        res = await client.send(client.build_request("GET", url, headers=source), stream=True)
        if res.status_code not in (200, 206):
            await res.aclose()
            raise HTTPException(416 if res.status_code == 416 else 502)
    except Exception:
        await client.aclose()
        raise

    async def chunks():
        try:
            async for chunk in res.aiter_bytes(256 * 1024):
                yield chunk
        finally:
            await res.aclose()
            await client.aclose()

    headers["Content-Disposition"] = f'attachment; filename="{name}"'
    for key in ("content-length", "content-range", "accept-ranges"):
        if key in res.headers:
            headers[key] = res.headers[key]
    return StreamingResponse(chunks(), status_code=res.status_code, headers=headers, media_type="application/zip")


app.include_router(calendar_files.routes(current))
for library in calendar_files.LIBRARIES:
    app.include_router(calendar_files.library_routes(current, library))

# ---------------- web app ----------------
@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


app.mount("/", StaticFiles(directory=WEB), name="web")

