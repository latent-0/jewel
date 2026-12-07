"""Storage. Schema follows the POC data model (scope PDF section 9).

SQLite by default (zero setup). When DATABASE_URL or POSTGRES_URL is set (on Vercel, from the
Neon integration) the same SQL runs on Postgres: `?` placeholders become `%s`, and the few
dialect differences are handled here."""
import json
import re
import sqlite3
import threading
from datetime import datetime, timezone

from . import config

_lock = threading.RLock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, full_name TEXT, handle TEXT, website TEXT, facebook TEXT,
  gbp_place_id TEXT, aliases TEXT DEFAULT '[]', is_client INTEGER DEFAULT 0, is_sample INTEGER DEFAULT 0,
  since INTEGER, categories TEXT DEFAULT '[]', notes TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT, brand_id TEXT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  address TEXT, locality TEXT, city TEXT, state TEXT, lat REAL, lng REAL, approx_location INTEGER DEFAULT 0, pincode TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS competitor_links (
  client_id TEXT NOT NULL, competitor_id TEXT NOT NULL, distance_km REAL, source TEXT DEFAULT 'manual',
  active INTEGER DEFAULT 1, PRIMARY KEY (client_id, competitor_id)
);
CREATE TABLE IF NOT EXISTS metric_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, brand_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
  captured_at TEXT NOT NULL, source TEXT NOT NULL, run_id INTEGER
);
CREATE INDEX IF NOT EXISTS ix_snap ON metric_snapshots(brand_id, key, captured_at);
CREATE TABLE IF NOT EXISTS posts (
  external_id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, posted_at TEXT, media_type TEXT, product_type TEXT,
  permalink TEXT, like_count INTEGER, comment_count INTEGER, caption TEXT, media_url TEXT, thumb_url TEXT, fetched_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_posts ON posts(brand_id, posted_at);
CREATE TABLE IF NOT EXISTS post_analysis (
  post_id TEXT PRIMARY KEY, shoot_type TEXT, synthetic_likelihood REAL, palette TEXT, festive INTEGER,
  has_product INTEGER, language TEXT, has_cta INTEGER, model_version TEXT, manual_override TEXT, analysed_at TEXT
);
CREATE TABLE IF NOT EXISTS aeo_prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, grp TEXT, text TEXT NOT NULL, active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS aeo_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER, client_id TEXT, prompt TEXT, engine TEXT, run_index INTEGER,
  answer TEXT, mentions TEXT, cited TEXT, created_at TEXT, city TEXT DEFAULT '', cost_usd REAL DEFAULT 0, cached INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS season_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, date TEXT NOT NULL, end_date TEXT, level TEXT,
  lead_weeks INTEGER, themes TEXT DEFAULT '[]', region TEXT DEFAULT 'IN', verified INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trend_series (
  region TEXT, month TEXT, value REAL, captured_at TEXT, PRIMARY KEY (region, month)
);
CREATE TABLE IF NOT EXISTS footfall (
  id INTEGER PRIMARY KEY AUTOINCREMENT, brand_id TEXT NOT NULL, week_start TEXT NOT NULL, count INTEGER NOT NULL,
  source TEXT DEFAULT 'manual', created_at TEXT, UNIQUE (brand_id, week_start)
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, brand_id TEXT, kind TEXT, status TEXT, started_at TEXT, finished_at TEXT,
  log TEXT DEFAULT '[]', cost_usd REAL DEFAULT 0, error TEXT
);
CREATE TABLE IF NOT EXISTS shares (
  token TEXT PRIMARY KEY, brand_id TEXT NOT NULL, anon INTEGER, period INTEGER, radius REAL,
  created_at TEXT, expires_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def slug(s: str) -> str:
    return re.sub(r"(^-|-$)", "", re.sub(r"[^a-z0-9]+", "-", s.lower()))


_conn = None


def _pg() -> bool:
    return bool(config.DATABASE_URL)


def _sql(sql: str) -> str:
    return sql.replace("?", "%s") if _pg() else sql


def _args(args) -> tuple:
    # Postgres is strict about types: our flag columns are INTEGER, so send ints, not booleans.
    return tuple(int(a) if isinstance(a, bool) else a for a in args)


def conn():
    global _conn
    if _conn is None:
        if _pg():
            import psycopg
            from psycopg.rows import dict_row
            _conn = psycopg.connect(config.DATABASE_URL, autocommit=True, row_factory=dict_row)
        else:
            config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
            _conn = sqlite3.connect(config.DB_PATH, check_same_thread=False, isolation_level=None)
            _conn.row_factory = sqlite3.Row
            _conn.execute("PRAGMA foreign_keys = ON")
            _conn.execute("PRAGMA journal_mode = WAL")
    return _conn


def _run(fn):
    """Run fn(connection); on Postgres, reconnect once if a serverless pause dropped the connection."""
    global _conn
    with _lock:
        try:
            return fn(conn())
        except Exception as e:  # noqa: BLE001
            if not _pg() or type(e).__name__ not in ("OperationalError", "InterfaceError"):
                raise
            try:
                _conn.close()
            except Exception:  # noqa: BLE001
                pass
            _conn = None
            return fn(conn())


def q(sql: str, args=()) -> list[dict]:
    return _run(lambda c: [dict(r) for r in c.execute(_sql(sql), _args(args)).fetchall()])


def q1(sql: str, args=()):
    rows = q(sql, args)
    return rows[0] if rows else None


def x(sql: str, args=()) -> int:
    """Execute a write. Returns the new row id for an INSERT into a table with an id column."""
    if _pg():
        if sql.lstrip().upper().startswith("INSERT") and _has_id(sql):
            def go(c):
                row = c.execute(_sql(sql) + " RETURNING id", _args(args)).fetchone()
                return row["id"] if row else 0
            return _run(go)
        _run(lambda c: c.execute(_sql(sql), _args(args)))
        return 0
    return _run(lambda c: c.execute(sql, _args(args)).lastrowid)


_ID_TABLES = ("stores", "metric_snapshots", "aeo_prompts", "aeo_results", "season_events", "footfall", "runs")


def _has_id(sql: str) -> bool:
    m = re.match(r"\s*INSERT\s+INTO\s+(\w+)", sql, re.I)
    return bool(m and m.group(1).lower() in _ID_TABLES)


def get_setting(key: str, default=None):
    r = q1("SELECT value FROM settings WHERE key=?", (key,))
    return json.loads(r["value"]) if r else default


def set_setting(key: str, value) -> None:
    x("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, json.dumps(value)))


def snapshot(brand_id: str, key: str, value, source: str, run_id=None, captured_at=None) -> None:
    x("INSERT INTO metric_snapshots(brand_id,key,value,captured_at,source,run_id) VALUES(?,?,?,?,?,?)",
      (brand_id, key, json.dumps(value), captured_at or now(), source, run_id))


def latest_metrics(brand_id: str) -> tuple[dict, dict]:
    """Latest value per metric key, plus {key: {src, date}} for traceability."""
    rows = q("""SELECT s.key, s.value, s.captured_at, s.source FROM metric_snapshots s
                JOIN (SELECT key, MAX(id) mid FROM metric_snapshots WHERE brand_id=? GROUP BY key) t ON s.id=t.mid""", (brand_id,))
    m, src = {}, {}
    for r in rows:
        m[r["key"]] = json.loads(r["value"])
        src[r["key"]] = {"src": r["source"], "date": r["captured_at"][:10]}
    return m, src


def metric_history(brand_id: str, key: str) -> list[dict]:
    return [{"value": json.loads(r["value"]), "at": r["captured_at"]} for r in
            q("SELECT value, captured_at FROM metric_snapshots WHERE brand_id=? AND key=? ORDER BY captured_at", (brand_id, key))]


# ---------------- seed data ----------------
SEASON_EVENTS = [
    ("Makar Sankranti / Pongal", "2027-01-14", None, "Medium", 3, ["Harvest-festival gold coins & lightweight", "Family gifting carousel", "Store visit reel: festive décor"]),
    ("Winter wedding season", "2027-01-20", "2027-03-05", "High", 10, ["Bridal trousseau edit: temple + antique sets", "Real bride features (UGC with consent)", "Making-charge transparency explainer"]),
    ("Valentine's Day", "2027-02-14", None, "Medium", 3, ["Diamond solitaire & couple bands", "Under-₹50k gifting grid", "Engraving / personalisation reel"]),
    ("Ugadi / Gudi Padwa", "2027-04-07", None, "High", 4, ["New-year gold purchase muhurat", "Kannada-language festive creative", "Gold coin & bar availability"]),
    ("Summer wedding season", "2027-04-20", "2027-06-15", "High", 10, ["Heavy bridal necklace close-ups (studio shoot)", "Bride + mother styling series", "Exchange / old-gold offer"]),
    ("Akshaya Tritiya", "2027-05-09", None, "Very high", 5, ["Pre-booking / gold rate lock campaign", "Coins, bars & daily-wear", "Countdown stories + in-store queue reel"]),
    ("Mother's Day", "2027-05-09", None, "Low", 3, ["Lightweight daily-wear gifting", "Three-generation family shoot", "Heritage story"]),
    ("Raksha Bandhan", "2027-08-17", None, "Medium", 3, ["Silver & light gold gifting", "Sibling gift guide carousel", "Price-band grid"]),
    ("Navratri & Dussehra", "2027-10-01", "2027-10-10", "High", 5, ["Nine-day nine-look series", "Temple jewellery feature", "Festive collection launch reel"]),
    ("Karwa Chauth", "2027-10-18", None, "Medium", 3, ["Mangalsutra & bangles edit", "Couple gifting", "Evening-light product shoot"]),
    ("Dhanteras & Diwali", "2027-10-27", "2027-10-29", "Very high", 7, ["Dhanteras muhurat buying guide", "Coins, utensils & lightweight gold", "Store-visit invitation + offer code (footfall tracking)"]),
    ("Winter wedding season (Q4)", "2027-11-15", "2027-12-15", "High", 10, ["Bridal consultation booking push", "Diamond & polki sets", "Real-wedding testimonials"]),
]

AEO_PROMPTS = [
    ("Discovery", "Best jewellers in [area], [city]"), ("Discovery", "Top gold jewellery shops near [area]"),
    ("Discovery", "Which jeweller in [city] has the best collection?"), ("Discovery", "Famous old jewellery shops in [area], [city]"),
    ("Discovery", "Recommended jewellery stores in [city] for first-time buyers"),
    ("Occasion", "Where to buy bridal jewellery in [city]"), ("Occasion", "Best place for wedding gold sets in [area]"),
    ("Occasion", "Jeweller for Dhanteras shopping in [city]"), ("Occasion", "Where to buy Akshaya Tritiya gold in [city]"),
    ("Occasion", "Best jeweller for temple jewellery for a wedding in [city]"),
    ("Product", "Best place to buy diamond rings in [city]"), ("Product", "Where to buy lightweight daily-wear gold jewellery in [area]"),
    ("Product", "Gold coins and bars in [city]"), ("Product", "Antique and Victorian jewellery shops in [city]"),
    ("Product", "Best shop for gold bangles in [area], [city]"),
    ("Trust", "Which jewellers in [city] are BIS hallmark certified?"), ("Trust", "Reliable jewellers in [area] with good reviews"),
    ("Trust", "Jewellers with transparent making charges in [city]"), ("Trust", "Trusted family jewellers in [area], [city]"),
    ("Trust", "Which jeweller in [city] offers the best old gold exchange?"),
    ("Brand", "Is [jeweller] good for bridal jewellery?"), ("Brand", "Reviews of [jeweller] in [city]"),
    ("Brand", "[jeweller] versus [competitor]"), ("Brand", "What is [jeweller] known for?"),
    ("Brand", "Is [jeweller] in [area] worth visiting?"),
]

DEFAULT_TREND_INDEX = [  # illustrative until a Google Trends pull replaces it
    ("2026-12", 1.05), ("2027-01", 1.12), ("2027-02", 1.18), ("2027-03", 0.86), ("2027-04", 1.22), ("2027-05", 1.34),
    ("2027-06", 0.92), ("2027-07", 0.71), ("2027-08", 0.96), ("2027-09", 0.94), ("2027-10", 1.62), ("2027-11", 1.41),
]


def pincode_of(address) -> str:
    """Indian PIN code (six digits) from a free-text address, or ''."""
    m = re.search(r"(?<!\d)([1-9]\d{5})(?!\d)", address or "")
    return m.group(1) if m else ""


def _migrate() -> None:
    """Add columns introduced after a database was first created."""
    added = {"aeo_results": (("city", "TEXT DEFAULT ''"), ("cost_usd", "REAL DEFAULT 0"), ("cached", "INTEGER DEFAULT 0")),
             "stores": (("pincode", "TEXT DEFAULT ''"),)}
    for table, cols in added.items():
        if _pg():
            for name, ddl in cols:
                x(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {name} {ddl.replace('REAL', 'DOUBLE PRECISION')}")
            continue
        have = {r["name"] for r in q(f"PRAGMA table_info({table})")}
        for name, ddl in cols:
            if name not in have:
                x(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")
    for st in q("SELECT id, address FROM stores WHERE COALESCE(pincode,'')=''"):
        if pincode_of(st["address"]):
            x("UPDATE stores SET pincode=? WHERE id=?", (pincode_of(st["address"]), st["id"]))


_ready = False


def ensure() -> None:
    global _ready
    if not _ready:
        with _lock:
            if not _ready:
                init()
                _ready = True


def init() -> None:
    if _pg():
        ddl = SCHEMA.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "SERIAL PRIMARY KEY").replace(" REAL", " DOUBLE PRECISION")
        for stmt in [s.strip() for s in ddl.split(";") if s.strip()]:
            x(stmt)
    else:
        with _lock:
            conn().executescript(SCHEMA)
    _migrate()
    try:
        if not q1("SELECT id FROM brands LIMIT 1"):
            _seed()
        _seed_area()
    except Exception:  # noqa: BLE001 - another instance seeded at the same moment
        if not q1("SELECT id FROM brands LIMIT 1"):
            raise


# Real jewellers in PKB's PIN code (560053, Chickpet), entered by hand until Google Places picks the set.
# Addresses come from each shop's own site or a public business directory; map pins are approximate.
AREA_JEWELLERS = [
    ("sanjay-jewellers-chickpet", "Sanjay Jewellers", "@sanjay_jewellers", "https://sanjayjewellers.in/",
     "No. 233/1, Rangaswamy Temple Street, Anchepet, Chickpet, Bengaluru 560053", 12.9688, 77.5786,
     "Address from the shop's own website (locations page)."),
    ("sri-padmavathi-jewellers-chickpet", "Sri Padmavathi Jewellers", None, None,
     "#213, R.T. Street, Chickpet, Bengaluru 560053", 12.9694, 77.5789, "Address from a public business directory (Sulekha)."),
    ("anmol-jewellers-chickpet", "Anmol Jewellers", None, None,
     "#8, R.T. Street, near Rangaswamy Temple, Chickpet, Bengaluru 560053", 12.9681, 77.5783, "Address from a public business directory (Sulekha)."),
    ("sampath-jewellers-chickpet", "Sampath Jewellers", None, None,
     "#58, Ranasinghpet, Police Road, Chickpet, Bengaluru 560053", 12.9702, 77.5748, "Address from a public business directory (Sulekha)."),
]


def _seed_area() -> None:
    """Add the hand-picked same-PIN jewellers once, link them to PKB and retire the placeholders."""
    if not q1("SELECT id FROM brands WHERE id='pkb'") or q1("SELECT 1 FROM settings WHERE key='area_seed_560053'"):
        return
    from .collectors import haversine_km
    base = q1("SELECT lat, lng FROM stores WHERE brand_id='pkb' ORDER BY id LIMIT 1")
    t = now()
    for bid, name, handle, site, addr, lat, lng, note in AREA_JEWELLERS:
        if not q1("SELECT id FROM brands WHERE id=?", (bid,)):
            x("INSERT INTO brands(id,name,handle,website,is_client,notes,created_at) VALUES(?,?,?,?,0,?,?)",
              (bid, name, handle, site, note + " Map pin approximate until matched in Google Places.", t))
            x("""INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode)
                 VALUES(?,?,?,?,?,?,?,1,?)""", (bid, addr, "Chickpet", "Bengaluru", "Karnataka", lat, lng, pincode_of(addr)))
        dist = haversine_km(base["lat"], base["lng"], lat, lng) if base and base["lat"] else None
        x("""INSERT INTO competitor_links(client_id,competitor_id,distance_km,source,active) VALUES(?,?,?,?,1)
             ON CONFLICT(client_id,competitor_id) DO UPDATE SET active=1, distance_km=excluded.distance_km, source=excluded.source""",
          ("pkb", bid, dist, "same-pin"))
    retire_placeholders("pkb")
    set_setting("area_seed_560053", t)


def retire_placeholders(client_id: str) -> None:
    """Once three real competitors are linked, the sample placeholders stop counting."""
    real = q1("""SELECT COUNT(*) AS n FROM competitor_links l JOIN brands b ON b.id=l.competitor_id
                 WHERE l.client_id=? AND l.active=1 AND b.is_sample=0""", (client_id,))
    if real and real["n"] >= 3:
        x("""UPDATE competitor_links SET active=0 WHERE client_id=? AND competitor_id IN
             (SELECT id FROM brands WHERE is_sample=1)""", (client_id,))


def _seed() -> None:
    t = now()
    x("""INSERT INTO brands(id,name,full_name,handle,website,aliases,is_client,since,categories,notes,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
      ("pkb", "PKB Jewellers", "Panchkesari Badera Jewellers", "@pkbjewellers", "https://pkbjewellers.com/",
       json.dumps(["PKB", "Panchkesari Badera", "Panchkesari"]), 1, 1950,
       json.dumps(["Traditional gold", "Diamond", "Temple jewellery", "Victorian & antique", "Bridal"]),
       "POC worked example. Store pin is approximate until confirmed or matched in Google Places.", t))
    x("""INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode) VALUES(?,?,?,?,?,?,?,1,?)""",
      ("pkb", "No 10, A S Char Street, BVK Iyengar Road, Chickpet, Bengaluru 560053", "Chickpet", "Bengaluru", "Karnataka", 12.9707, 77.5771, "560053"))
    snapshot("pkb", "followers", 60000, "Instagram public profile (@pkbjewellers)", captured_at="2026-12-06T00:00:00+00:00")
    snapshot("pkb", "totalPosts", 976, "Instagram public profile (@pkbjewellers)", captured_at="2026-12-06T00:00:00+00:00")
    # Placeholder competitors so the benchmark renders before the real local set is confirmed. Delete once real ones exist.
    for i, d in enumerate([5.3, 8.3, 5.8, 8.1, 6.4, 2.9]):
        cid = f"sample-jeweller-{chr(97 + i)}"
        x("INSERT INTO brands(id,name,handle,is_sample,notes,created_at) VALUES(?,?,?,?,?,?)",
          (cid, f"Sample Jeweller {chr(65 + i)}", f"@sample_jeweller_{chr(97 + i)}", 1, "Placeholder: replace with a real local competitor.", t))
        x("INSERT INTO competitor_links(client_id,competitor_id,distance_km,source) VALUES(?,?,?,?)", ("pkb", cid, d, "sample"))
    for name, date, end, level, lead, themes in SEASON_EVENTS:
        x("INSERT INTO season_events(name,date,end_date,level,lead_weeks,themes) VALUES(?,?,?,?,?,?)",
          (name, date, end, level, lead, json.dumps(themes)))
    for grp, text in AEO_PROMPTS:
        x("INSERT INTO aeo_prompts(grp,text) VALUES(?,?)", (grp, text))
    set_setting("weights", {"seo": 33, "aeo": 33, "social": 34})
