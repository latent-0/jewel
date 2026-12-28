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
CREATE TABLE IF NOT EXISTS lead_vendors (
  handle TEXT PRIMARY KEY, category TEXT, followers INTEGER, source TEXT, checked_at TEXT, active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, post_id TEXT NOT NULL, permalink TEXT, posted_at TEXT,
  event TEXT, couple TEXT, couple_handles TEXT DEFAULT '[]', vendors TEXT DEFAULT '[]', signals TEXT DEFAULT '[]',
  caption TEXT, comment_draft TEXT, dm_draft TEXT, dm_to TEXT, status TEXT DEFAULT 'new', notes TEXT DEFAULT '',
  source TEXT, created_at TEXT, updated_at TEXT, UNIQUE (client_id, post_id)
);
CREATE TABLE IF NOT EXISTS shoot_partners (
  id TEXT PRIMARY KEY, circle TEXT NOT NULL, sub TEXT, name TEXT NOT NULL, address TEXT, lat REAL, lng REAL, place_id TEXT,
  photo_ref TEXT, photo_url TEXT, photo_at TEXT, rating REAL, reviews INTEGER, website TEXT, instagram TEXT, followers INTEGER,
  cost_low INTEGER, cost_high INTEGER, cost_unit TEXT, cost_note TEXT, cost_source TEXT, source TEXT, active INTEGER DEFAULT 1, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS looks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, title TEXT, concept TEXT DEFAULT '', image TEXT, source_url TEXT,
  tags TEXT DEFAULT '[]', notes TEXT DEFAULT '', plan TEXT DEFAULT '[]', days INTEGER DEFAULT 1, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS calendar_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, event_key TEXT UNIQUE NOT NULL,
  author TEXT NOT NULL, from_client INTEGER NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
  created_at TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS client_files (
  file_key TEXT PRIMARY KEY, client_id TEXT NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL,
  size INTEGER NOT NULL, received INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY, pw_hash TEXT NOT NULL, client_id TEXT, features TEXT DEFAULT '[]', active INTEGER DEFAULT 1,
  created_at TEXT, last_login TEXT
);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL,
  email TEXT DEFAULT '', occasion TEXT DEFAULT '', event_date TEXT DEFAULT '', visit_date TEXT NOT NULL, slot TEXT NOT NULL,
  party_size INTEGER DEFAULT 2, interests TEXT DEFAULT '[]', budget TEXT DEFAULT '', message TEXT DEFAULT '',
  source TEXT DEFAULT 'direct', ref TEXT DEFAULT '', lead_id INTEGER, status TEXT DEFAULT 'requested', purchase_value INTEGER,
  notes TEXT DEFAULT '', consent INTEGER DEFAULT 0, created_by TEXT DEFAULT 'customer', created_at TEXT, updated_at TEXT,
  confirmed_at TEXT, visited_at TEXT, purchased_at TEXT, event_id INTEGER
);
CREATE TABLE IF NOT EXISTS store_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT DEFAULT 'Trunk show',
  date TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT DEFAULT '', capacity INTEGER DEFAULT 30, venue TEXT DEFAULT '',
  description TEXT DEFAULT '', public INTEGER DEFAULT 1, token TEXT NOT NULL, active INTEGER DEFAULT 1, created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, title TEXT, html TEXT DEFAULT '', assets TEXT DEFAULT '[]',
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL, title TEXT,
  item_hash TEXT, status TEXT NOT NULL, note TEXT DEFAULT '', by_user TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS proposal_assets (
  proposal_id INTEGER NOT NULL, hash TEXT NOT NULL, mime TEXT, data TEXT, PRIMARY KEY (proposal_id, hash)
);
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


_ID_TABLES = ("stores", "metric_snapshots", "aeo_prompts", "aeo_results", "season_events", "footfall", "runs", "looks", "proposals", "bookings", "store_events")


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


def area_of(link_source) -> str:
    """The extra area a rival is linked for ('area:hsr-layout' gives 'hsr-layout'), or '' for the client's own local set."""
    return (link_source or "")[5:] if (link_source or "").startswith("area:") else ""


def save_area_metrics(client_id: str, area: str, values: dict, source: str, captured_at=None) -> None:
    """The client's own rank and AI shares in an extra area, kept apart from its home figures."""
    have = latest_metrics(client_id)[0].get("areaMetrics") or {}
    snapshot(client_id, "areaMetrics", {**have, area: {**(have.get(area) or {}), **values}}, source, captured_at=captured_at)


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
             "stores": (("pincode", "TEXT DEFAULT ''"), ("gbp_place_id", "TEXT"))}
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
        _seed_area_v3()
        _seed_area_add("area_seed_v4")
        _seed_area_add("area_seed_v5")
        _seed_area_add("area_seed_v6")
        _seed_client_stores()
        _seed_instagram_manual()
        _seed_instagram_manual(IG_MANUAL_FILE_2, "ig_manual_v2")
        _seed_instagram_manual(IG_MANUAL_FILE_3, "ig_manual_v3")
        _seed_aeo_manual()
        from . import leads, shoots
        leads.seed_vendors()
        _seed_laxmi()
        shoots.seed()
        _seed_new_clients()
        _seed_instagram_manual("instagram_clients_2026-12-17.json", "ig_manual_clients_v2")  # v2 adds the tagged grid tiles
        _seed_new_clients_aeo()
        if q1("SELECT id FROM brands WHERE id='dhanalakshmi-swarna-mahal'"):
            _seed_instagram_manual("instagram_dsm_2026-12-09.json", "ig_manual_dsm_v1")
            _seed_instagram_manual("instagram_dsm_benchmark_2026-12-09.json", "ig_manual_dsm_benchmark_v1")
            _seed_instagram_manual("instagram_dsm_2026-12-10.json", "ig_manual_dsm_v2")  # full grid read, all seven handles
            _seed_aeo_manual("dhanalakshmi-swarna-mahal", "aeo_google_ai_mode_dsm_2026-12-10.json",
                             "aeo_manual_dsm_v2", "DSM AI panel")
            _seed_dsm_pagespeed()
            _seed_instagram_api("instagram_api_dsm_2026-12-21.json", "ig_api_dsm_2026_12_21")
            _seed_aeo_manual("dhanalakshmi-swarna-mahal", "aeo_google_ai_mode_dsm_2026-12-21.json",
                             "aeo_manual_dsm_v3", "DSM AI panel")
            _seed_instagram_api("instagram_api_dsm_2026-12-21b.json", "ig_api_dsm_2026_12_21b")  # six months for daily posters
            _seed_gapfill("dsm_gapfill_2026-12-21.json", "gapfill_dsm_2026_12_21")
            _seed_gapfill("dsm_gapfill_2026-12-21b.json", "gapfill_dsm_2026_12_21b")  # Laxmi grid, Regal speed
            _seed_dsm_local_set("dsm_local_set_2026-12-21.json", "dsm_local_set_2026_12_21")  # nearby rivals, not HSR
            _seed_instagram_api("instagram_dsm_local_2026-12-21b.json", "ig_dsm_local_srishti")  # Srishti, read after the swap
            _seed_gapfill("dsm_local_set_2026-12-21b.json", "gapfill_dsm_local_srishti")
        _seed_area_sets()  # Praveen Jewels Vijayanagar, and HSR Layout as a second area for DSM
        _seed_instagram_manual(PRAVEEN_FILL_FILE, "praveen_fill_2026_12_29_ig")  # GIVA, Tanishq and Bhima grids
        _seed_gapfill(PRAVEEN_FILL_FILE, "praveen_fill_2026_12_29")
        shoots.seed()  # again: Praveen's board needs the client to exist
    except Exception:  # noqa: BLE001 - another instance seeded at the same moment
        import traceback
        traceback.print_exc()  # visible in the host's logs
        if not q1("SELECT id FROM brands LIMIT 1"):
            raise


# The local set for PKB, entered by hand until Google Places can pick it. Each one was checked against the
# shop's own website or, where it has none, two or more public directories that agree on the address.
# Coordinates are the street's position on OpenStreetMap, so pins are approximate (street, not door).
# (id, name, instagram, website, address, lat, lng, tier, evidence)
AREA_JEWELLERS = [
    ("sanjay-jewellers-chickpet", "Sanjay Jewellers", "@sanjay_jewellers", "https://sanjayjewellers.in/",
     "No. 233/1, Rangaswamy Temple Street, Anchepet, Chickpet, Bengaluru 560053", 12.97089, 77.57813, "same-pin",
     "Address and Instagram from the shop's own website (sanjayjewellers.in, locations page)."),
    ("sudarshan-jewellers-chickpet", "Sudarshan Jewellers", None, None,
     "No. 231, 1st Floor, Chickpet Main Road, opposite Syndicate Bank, Chickpet, Bengaluru 560053", 12.97041, 77.57827, "same-pin",
     "No website found. Address agrees across Justdial, Sulekha (as Sudarshan Jewellers & Silks, 231-232 Chikpet Main Road) "
     "and todaygoldrateinchennai.com; established 2008 per directory listing."),
    ("sunrise-jewellers-avenue-road", "Sunrise Jewellers", "@sunrise_jewellers", "https://www.sunrisejewellers.com/",
     "No. 511, Avenue Road, Kumbarpet, Chickpet, Bengaluru 560053", 12.96835, 77.57880, "same-pin",
     "Google Business Profile (511 Avenue Rd, 560053, operational, 376 reviews) links to the shop's own website, which "
     "names Avenue Road; WeddingWire lists the same door number (511, Main Avenue Road, Chickpet) under PIN 560002."),
    ("m-goutham-jewellers-rt-street", "M Goutham Jewellers", "@mgouthamjewellers", None,
     "No. 246, Rangaswamy Temple Street, Anchepet, Chickpet, Bengaluru 560053", 12.97056, 77.57867, "same-pin",
     "Google Business Profile (No 246 Rangaswamy Temple St, 560053, operational, 177 reviews); the shop's own Instagram bio "
     "gives the same door number (No 246, RT Street, Bengaluru 560053) and 'since 1986'. Named by Google AI Mode for Chickpet gold questions."),
    ("praveen-jewellers-avenue-road", "Praveen Jewellers", "@praveenjewellers_bangalore", "https://praveenjewellersblr.com/",
     "Avenue Road, Ballapurpet, Nagarathpete, Bengaluru 560053", 12.97095, 77.58021, "same-pin",
     "Google Business Profile (Avenue Rd, Nagarathpete 560053, operational, 441 reviews); the shop's own website lists the "
     "Avenue Road store under 560053 and says it started there in 1975 (flagship now in Jayanagar); Instagram bio names both stores."),
    ("v-anand-jewels-rt-street", "V Anand Jewels", "@vanandajewel", None,
     "Shop No. 24, Jawhar Complex, Rangaswamy Temple Street, Anchepet, Chickpet, Bengaluru 560053", 12.97024, 77.57900, "same-pin",
     "Google Business Profile as 'V ANANDJewels (Gewerchand Jasraj Jewellers)' (Shop 24 Jawhar Complex, RT Street, 560053, operational, "
     "578 reviews, listed as a wholesaler); its Instagram @vanandajewel gives the same phone number (9448918888) and the same "
     "address in captions. Most-named Chickpet jeweller in Google AI Mode."),
    ("rishabh-gold-palace-nagarathpet", "Rishabh Gold Palace", "@rishabh.gold", "https://www.rishabgold.com/",
     "No. 914, Nagarathpet Main Road, Nagarathpete, Bengaluru 560002", 12.96644, 77.58148, "nearby-pin",
     "Google Business Profile (914 Nagarathpet Main Rd, 560002, operational, 1,114 reviews) links to rishabgold.com; its Instagram "
     "@rishabh.gold gives the same door number and PIN. Named by Google AI Mode for Chickpet gold questions."),
    ("sundeep-jewellers-avenue-road", "Sundeep Jewellers", None, "https://www.sundeepjewellers.com/",
     "Ground Floor, Shop No. 10, Ranganatha Mansion, Avenue Road, Bengaluru 560002", 12.96983, 77.57971, "nearby-pin",
     "Address from the shop's own website (contact page); founded 2001 by Praveen and Sandeep Jain per its about page."),
    ("tvc-jewel-gandhinagar", "T. V. Chandrashekara Setty & Son (TVC Jewel)", None, "https://tvcjewel.in/",
     "Ground Floor, No. 27, Chandrashekara Complex, 1st Main Road, Gandhinagar, Bengaluru 560009", 12.97642, 77.57801, "nearby-pin",
     "Address from the shop's own website (contact page)."),
    ("revaz-jewellery-basavanagudi", "Revaz Jewellery", "@revaz_diamonds", "https://revazdiamonds.com/",
     "1st Floor, 81/2, Govindappa Road, Basavanagudi, Bengaluru 560004", 12.94659, 77.57178, "nearby-pin",
     "Address and Instagram from the shop's own website; founded 2004 per its about page."),
    ("c-krishniah-chetty-commercial-street", "C. Krishniah Chetty & Sons", "@ckcsons", "https://www.ckcjewellers.com/",
     "The Heritage Showroom, 35 & 36, Commercial Street, Bengaluru 560001", 12.98222, 77.60825, "nearby-pin",
     "Showroom address and Instagram from the brand's own website; in business since 1869."),
    # Localities Kim added on 2026-12-09: PKB's other two stores sit in 560002 (JM Road) and 560011 (Jayanagar).
    ("sri-ganapathi-jewellers-jayanagar", "Sri Ganapathi Jewellers", "@ganapathi_jewellers", "https://sriganapathi.com/",
     "No. 1 (old No. 17), 11th Main Road, 4th T Block East, Jayanagar, Bengaluru 560011", 12.92601, 77.58614, "pin-560011",
     "Google Business Profile (same address, 560011, operational, 2,988 reviews) links to sriganapathi.com; the shop's Instagram bio "
     "gives the same door number and PIN."),
    ("prince-jewellery-jayanagar", "Prince Jewellery", "@princejewelleryindia", "https://princejewellery.com/",
     "No. 393-394, 11th Main Road, Jayanagar 3rd Block, Bengaluru 560011", 12.93226, 77.58592, "pin-560011",
     "Google Business Profile (393-394 11th Main Rd, 560011, operational, 2,669 reviews) links to princejewellery.com, which links "
     "@princejewelleryindia."),
    ("bnr-gold-diamonds-jayanagar", "BNR Gold & Diamonds", "@bnr_goldanddiamonds", "https://www.bnrgoldanddiamonds.in/",
     "No. 526, 33rd Cross Road, 4th T Block East, Jayanagar, Bengaluru 560011", 12.92645, 77.58527, "pin-560011",
     "Google Business Profile (526 33rd Cross Rd, 560011, operational, 1,990 reviews) links to bnrgoldanddiamonds.in, which links "
     "@bnr_goldanddiamonds."),
    ("raj-diamonds-jayanagar", "Raj Diamonds", "@rajdiamonds", "https://rajdiamonds.com/",
     "No. 701, 11th Main Road, 4th T Block East, Jayanagar, Bengaluru 560011", 12.92621, 77.58562, "pin-560011",
     "Google Business Profile (701 11th Main Rd, 560011, operational, 1,094 reviews); the brand's own contact page lists the same "
     "Jayanagar address and phone (080 2244 5570). Also has an MG Road store."),
    ("saptosi-jewellers-cubbonpet", "Saptosi Jewellers", "@saptosijewellers", "https://www.saptosijewellers.com/",
     "No. 216, 4th Floor, 4th Cross, Cubbonpet Main Road, Nagarathpete, Bengaluru 560002", 12.96764, 77.58665, "pin-560002",
     "Google Business Profile (216 Cubbonpet Main Rd, 560002, operational, 101 reviews) links to saptosijewellers.com, which links "
     "@saptosijewellers."),
    ("hjr-jewels-diamonds-ct-street", "HJR Jewels & Diamonds", "@official.hjr", None,
     "No. 98/99, Chowdeshwari Temple Street, Nagarathpete, Bengaluru 560002", 12.96812, 77.57937, "pin-560002",
     "No website. Google Business Profile (98/99 CT St, 560002, operational, 402 reviews); its Instagram @official.hjr says 'Visit us at "
     "C.T street, Bangalore'."),
    ("sreevaari-jewellers-avenue-road", "Sreevaari Jewellers", "@sreevaarijewellers", None,
     "No. 46, Shiva Plaza, Avenue Road, opp. Rice Memorial Church, Bengaluru 560002", 12.97123, 77.58044, "pin-560002",
     "No website. Google Business Profile (46 Shiva Plaza, Avenue Rd, 560002, operational, 145 reviews, phone 70190 56003); its "
     "Instagram captions give the same address and phone."),
]
# Seeded in the first pass but dropped after checking: one is listed as closed down, two have conflicting
# or single-source addresses.
AREA_DROPPED = ["sri-padmavathi-jewellers-chickpet", "anmol-jewellers-chickpet", "sampath-jewellers-chickpet",
                "sri-kamadhenu-jewellers-chickpet"]  # Google Places: CLOSED_PERMANENTLY (checked 2026-12-07)
# Google Business Profiles matched by hand where the name search missed; each address agrees with the shop's own site.
AREA_PLACE_IDS = {"c-krishniah-chetty-commercial-street": "ChIJNYxx0okWrjsRXv4sNR7eVI8",
                  "revaz-jewellery-basavanagudi": "ChIJX-z7Ce0VrjsRxEdgUqfAJ18",
                  "tvc-jewel-gandhinagar": "ChIJKyC4RO8XrjsRAGzBMCCTWZg",
                  # the name search matched a Rajajinagar shop; this is the Avenue Road one (10, 145 Avenue Rd, 560002)
                  "sundeep-jewellers-avenue-road": "ChIJzSDjuLcXrjsRGDZ2uyo9bUo",
                  "sunrise-jewellers-avenue-road": "ChIJlUegjgkWrjsRh7FYCGfkrCI",
                  "m-goutham-jewellers-rt-street": "ChIJMxNu0AsWrjsR69dv4pqwRRI",
                  "praveen-jewellers-avenue-road": "ChIJcckk6QsWrjsRTSBwk5yCJbQ",
                  "v-anand-jewels-rt-street": "ChIJNybOUokXrjsREiucSZ-hZ3Q",
                  "rishabh-gold-palace-nagarathpet": "ChIJn0wm1uEVrjsRZsePdA7YJF8",
                  "sri-ganapathi-jewellers-jayanagar": "ChIJXcuvr5AVrjsRzEy2r_aHn2I",
                  "prince-jewellery-jayanagar": "ChIJbRLZtqIVrjsRfMgteRdO2vg",
                  "bnr-gold-diamonds-jayanagar": "ChIJFdipOSIVrjsRaPebTIcFCEE",
                  "raj-diamonds-jayanagar": "ChIJf22QjqIVrjsRWn-5qFh4mk8",
                  "saptosi-jewellers-cubbonpet": "ChIJJ3tWM6UXrjsRgelha3SOuTM",
                  "hjr-jewels-diamonds-ct-street": "ChIJOeGcOTgXrjsRku7xSqFHbBY",
                  "sreevaari-jewellers-avenue-road": "ChIJYzoi6gsWrjsRO5EQ6aIoCcU"}
# PKB's other stores. The Instagram bio names all three ("BVK Iyengar Road - Jayanagar - JM Road"); each Google profile links to
# pkbjewellers.com. (address, locality, lat, lng, pincode, place id)
CLIENT_STORES = {"pkb": [
    ("No. 34, Jumma Masjid Road, near Indian Bank, Nagarathpete, Bengaluru 560002", "JM Road", 12.96892, 77.58077, "560002",
     "ChIJCUlZQcUXrjsRWPVfh-rhwBI"),
    ("No. 54, 33rd A Cross Road, 4th Block, Jayanagar, Bengaluru 560011", "Jayanagar", 12.92623, 77.58428, "560011",
     "ChIJL86ORJ8VrjsRZnvlPyD7XAs")]}
CLIENT_MAIN_PLACE = {"pkb": "ChIJjVPR--IVrjsRo4saic4aSdY"}


def _seed_client_stores() -> None:
    """Adds the client's other stores, each with its own Google profile, so each locality gets its own comparison."""
    if q1("SELECT 1 FROM settings WHERE key='client_stores_v1'") or not q1("SELECT id FROM brands WHERE id='pkb'"):
        return
    for bid, rows in CLIENT_STORES.items():
        if not q1("SELECT id FROM brands WHERE id=?", (bid,)):
            continue
        main = q1("SELECT id FROM stores WHERE brand_id=? ORDER BY id LIMIT 1", (bid,))
        if main and bid in CLIENT_MAIN_PLACE:
            x("UPDATE stores SET gbp_place_id=? WHERE id=?", (CLIENT_MAIN_PLACE[bid], main["id"]))
        for addr, loc, lat, lng, pin, pid in rows:
            if not q1("SELECT id FROM stores WHERE brand_id=? AND gbp_place_id=?", (bid, pid)):
                x("""INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode,gbp_place_id)
                     VALUES(?,?,?,?,?,?,?,0,?,?)""", (bid, addr, loc, "Bengaluru", "Karnataka", lat, lng, pin, pid))
    set_setting("client_stores_v1", now())


def _seed_area() -> None:
    """Install the checked local set for PKB once (and undo the unverified first pass)."""
    if not q1("SELECT id FROM brands WHERE id='pkb'") or q1("SELECT 1 FROM settings WHERE key='area_seed_v2'"):
        return
    for bid in AREA_DROPPED:
        delete_brand_data(bid)
    # PKB's own pin: B.V.K. Iyengar Road on OpenStreetMap (A.S. Char Street runs off it)
    x("UPDATE stores SET lat=?, lng=?, pincode='560053' WHERE brand_id='pkb' AND approx_location=1", (12.96961, 77.57550))
    base = q1("SELECT lat, lng FROM stores WHERE brand_id='pkb' ORDER BY id LIMIT 1")
    t = now()
    for row in AREA_JEWELLERS:
        _upsert_area_jeweller(row, base, t)
    for bid, key, value, source, at in AREA_SNAPSHOTS:
        if q1("SELECT id FROM brands WHERE id=?", (bid,)) and not q1("SELECT 1 FROM metric_snapshots WHERE brand_id=? AND key=?", (bid, key)):
            snapshot(bid, key, value, source, captured_at=at)
    if not q1("SELECT 1 FROM trend_series WHERE region='IN-KA'"):
        for month, value, at in AREA_TREND:
            x("INSERT INTO trend_series(region,month,value,captured_at) VALUES(?,?,?,?)", ("IN-KA", month, value, at))
    retire_placeholders("pkb")
    set_setting("area_seed_v2", t)


def _upsert_area_jeweller(row, base, t) -> None:
    from .collectors import haversine_km
    bid, name, handle, site, addr, lat, lng, tier, note = row
    if not q1("SELECT id FROM brands WHERE id=?", (bid,)):
        x("INSERT INTO brands(id,name,handle,website,is_client,notes,created_at) VALUES(?,?,?,?,0,?,?)",
          (bid, name, handle, site, note + " Pin placed on the street, not the door.", t))
        x("""INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode)
             VALUES(?,?,?,?,?,?,?,1,?)""", (bid, addr, None, "Bengaluru", "Karnataka", lat, lng, pincode_of(addr)))
    else:  # carried over from an earlier pass: bring its record up to the checked version
        x("UPDATE brands SET name=?, handle=?, website=?, notes=? WHERE id=?", (name, handle, site, note + " Pin placed on the street, not the door.", bid))
        x("UPDATE stores SET address=?, locality=NULL, lat=?, lng=?, approx_location=1, pincode=? WHERE brand_id=?", (addr, lat, lng, pincode_of(addr), bid))
    dist = haversine_km(base["lat"], base["lng"], lat, lng) if base and base["lat"] else None
    x("""INSERT INTO competitor_links(client_id,competitor_id,distance_km,source,active) VALUES(?,?,?,?,1)
         ON CONFLICT(client_id,competitor_id) DO UPDATE SET active=1, distance_km=excluded.distance_km, source=excluded.source""",
      ("pkb", bid, dist, tier))


IG_MANUAL_FILE = "instagram_2026-12-09.json"
IG_MANUAL_FILE_2 = "instagram_2026-12-09b.json"  # V Anand and Rishabh, added after the first file was loaded
IG_MANUAL_FILE_3 = "instagram_2026-12-09c.json"  # the 560011 and 560002 shops


def _seed_dsm_pagespeed() -> None:
    # The production batch stopped before Chemmanur. This score came from a direct API request.
    bid = "chemmanur-jewellers"
    if q1("SELECT id FROM brands WHERE id=?", (bid,)) and not q1(
        "SELECT 1 FROM metric_snapshots WHERE brand_id=? AND key='pagespeed' LIMIT 1", (bid,)
    ):
        snapshot(bid, "pagespeed", 87, "PageSpeed Insights API (mobile)", captured_at="2026-12-09T14:24:00+00:00")


def _seed_instagram_manual(fname: str = IG_MANUAL_FILE, flag: str = "ig_manual_v1") -> None:
    """Instagram data read by hand from each public profile (no Graph API access yet). Loaded once; the API replaces it
    when IG_ACCESS_TOKEN is set. Shoot types are tagged by eye, so they are stored as manual overrides."""
    import os
    if q1("SELECT 1 FROM settings WHERE key=?", (flag,)):
        return
    path = os.path.join(os.path.dirname(__file__), "data", fname)
    if not os.path.exists(path):
        return
    doc = json.load(open(path, encoding="utf-8"))
    at, src = doc["captured_at"], f"Instagram profile, read by hand ({doc['captured_at'][:10]})"
    for b in doc["brands"]:
        bid = b["bid"]
        if not q1("SELECT id FROM brands WHERE id=?", (bid,)):
            continue
        x("UPDATE brands SET handle=? WHERE id=?", (b["handle"], bid))
        for p in b["posts"]:
            media = {"reel": "VIDEO", "carousel": "CAROUSEL_ALBUM", "image": "IMAGE"}.get(p.get("kind"))
            x("""INSERT INTO posts(external_id,brand_id,posted_at,media_type,product_type,permalink,like_count,comment_count,fetched_at)
                 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(external_id) DO NOTHING""",
              (p["sc"], bid, p["posted_at"], media, "REELS" if p.get("kind") == "reel" else None, p["permalink"],
               p.get("likes"), p.get("comments"), at))
        detailed = [p for p in b["posts"] if p["detail"]]
        own = [p for p in detailed if p["own"] and p.get("likes") is not None]
        profile_fields = {"followers": "followers", "total_posts": "totalPosts", "posts3m": "posts3m",
                          "posts6m": "posts6m", "activity": "activity", "formatMix": "formatMix"}
        vals = {key: b[field] for field, key in profile_fields.items() if b.get(field) is not None}
        if own and b["followers"]:
            vals["engagement"] = round(sum(p["likes"] + (p["comments"] or 0) for p in own) / len(own) / b["followers"] * 100, 2)
        if detailed and all("cta" in p for p in detailed):
            vals["ctaRate"] = round(sum(p["cta"] for p in detailed) / len(detailed), 2)
        if detailed and all("non_english" in p for p in detailed):
            vals["captionNonEnglish"] = round(sum(p["non_english"] for p in detailed) / len(detailed), 2)
        for k, v in vals.items():
            sample_count = len(own) if k == "engagement" else len(detailed)
            sample_type = b.get("sample_type", "latest posts")
            detail = b.get("source_details", {}).get(k)
            if k in ("engagement", "ctaRate", "captionNonEnglish"):
                detail = f"{sample_count} {sample_type}"
            label = f"{src} · {detail}" if detail else src
            snapshot(bid, k, v, label, captured_at=at)
        top = sorted(own, key=lambda p: p["likes"] + (p["comments"] or 0), reverse=True)[:5]
        if top:
            snapshot(bid, "topPosts", [{"permalink": p["permalink"], "likes": p["likes"], "comments": p["comments"],
                                        "posted_at": p["posted_at"], "post_id": p["sc"]} for p in top], src, captured_at=at)
        for t in b["tiles"]:
            x("""INSERT INTO post_analysis(post_id,shoot_type,synthetic_likelihood,palette,festive,has_product,model_version,manual_override,analysed_at)
                 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(post_id) DO NOTHING""",
              (t["sc"], t["shoot_type"], None, json.dumps([t["colour"]]), int(t["shoot_type"] == "festive"), 1, "manual review",
               t["shoot_type"], at))
        from .collectors import aggregate_content
        aggregate_content(bid, None)
    set_setting(flag, now())


def _seed_instagram_api(fname: str, flag: str) -> None:
    """Load an Instagram Graph API (business discovery) capture and score it the way the live collector does. Posts first
    read by hand keep their shoot-type tags: their shortcode IDs are renamed to the API's media IDs."""
    import os
    import re as _re
    if q1("SELECT 1 FROM settings WHERE key=?", (flag,)):
        return
    path = os.path.join(os.path.dirname(__file__), "data", fname)
    if not os.path.exists(path):
        return
    doc = json.load(open(path, encoding="utf-8"))
    from datetime import datetime as _dt
    from .collectors import compute_post_metrics, aggregate_content
    at = doc["captured_at"]
    taken = _dt.fromisoformat(at)
    src = f"{doc.get('source', 'Instagram Graph API (Business Discovery)')}, {at[:10]}"
    for handle, a in doc["accounts"].items():
        rows = q("SELECT id FROM brands WHERE lower(replace(handle,'@',''))=?", (handle.lower(),))
        if not rows:
            continue
        # one brand per handle owns the posts (post IDs are unique); prefer the one that already has posts
        bid = max(rows, key=lambda r: (q1("SELECT COUNT(*) n FROM posts WHERE brand_id=?", (r["id"],)) or {"n": 0})["n"])["id"]
        for p in a["posts"]:
            sc = _re.search(r"/(?:p|reel|tv)/([^/?#]+)", p.get("permalink") or "")
            if sc and sc.group(1) != p["id"] and q1("SELECT 1 FROM posts WHERE external_id=?", (sc.group(1),)) \
                    and not q1("SELECT 1 FROM posts WHERE external_id=?", (p["id"],)):
                x("UPDATE posts SET external_id=? WHERE external_id=?", (p["id"], sc.group(1)))
                x("UPDATE post_analysis SET post_id=? WHERE post_id=?", (p["id"], sc.group(1)))
            x("""INSERT INTO posts(external_id,brand_id,posted_at,media_type,product_type,permalink,like_count,comment_count,caption,fetched_at)
                 VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(external_id) DO UPDATE SET like_count=excluded.like_count,
                 comment_count=excluded.comment_count, caption=excluded.caption, fetched_at=excluded.fetched_at""",
              (p["id"], bid, p["timestamp"].replace("+0000", "+00:00"), p.get("media_type"), p.get("media_product_type"),
               p.get("permalink"), p.get("like_count"), p.get("comments_count"), p.get("caption"), at))
        snapshot(bid, "followers", a["followers"], src, captured_at=at)
        snapshot(bid, "totalPosts", a["media_count"], src, captured_at=at)
        compute_post_metrics(bid, a["followers"], None, src)
        # 100 posts may not reach back 3 or 6 months for brands that post daily: drop the counts that window cannot support
        oldest = min(_dt.fromisoformat(p["timestamp"].replace("+0000", "+00:00")) for p in a["posts"])
        span = (taken - oldest).days
        short = (["posts3m"] if span < 91 else []) + (["posts6m", "activity", "festivePosts"] if span < 182 else [])
        for k in short:
            last = q1("SELECT MAX(id) mid FROM metric_snapshots WHERE brand_id=? AND key=? AND source=?", (bid, k, src))
            if last and last["mid"]:
                x("DELETE FROM metric_snapshots WHERE id=?", (last["mid"],))
        aggregate_content(bid, None)
    set_setting(flag, now())


IG_SHARED_KEYS = ("followers", "totalPosts", "posts3m", "posts6m", "activity", "formatMix", "ctaRate", "captionNonEnglish",
                  "festivePosts", "engagement", "topPosts", "contentMix", "gridTiles", "gridCohesion", "syntheticShare")


def _seed_gapfill(fname: str, flag: str) -> None:
    """Fill what the connectors could not: grid posts tagged by eye, website checks run by hand, and the stores with no
    Instagram account or website recorded as such (shown as 'No account' rather than a blank)."""
    import os
    if q1("SELECT 1 FROM settings WHERE key=?", (flag,)):
        return
    path = os.path.join(os.path.dirname(__file__), "data", fname)
    if not os.path.exists(path):
        return
    doc = json.load(open(path, encoding="utf-8"))
    at = doc["captured_at"]
    from .collectors import aggregate_content
    touched = set()
    for handle, tiles in doc["tags"].items():
        for t in tiles:
            post = q1("SELECT brand_id FROM posts WHERE external_id=?", (t["id"],))
            if not post:
                continue
            touched.add(post["brand_id"])
            x("""INSERT INTO post_analysis(post_id,shoot_type,synthetic_likelihood,palette,festive,has_product,model_version,manual_override,analysed_at)
                 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(post_id) DO UPDATE SET shoot_type=excluded.shoot_type,
                 synthetic_likelihood=excluded.synthetic_likelihood, palette=excluded.palette, festive=excluded.festive,
                 model_version=excluded.model_version, manual_override=excluded.manual_override, analysed_at=excluded.analysed_at""",
              (t["id"], t["shoot_type"], 0.9 if t["synthetic"] else 0.0, json.dumps(t["palette"]), int(t["shoot_type"] == "festive"), 1,
               "manual review", t["shoot_type"], at))
    for bid in touched:
        aggregate_content(bid, None)
    for bid, key, value, source in doc["snapshots"]:
        if q1("SELECT id FROM brands WHERE id=?", (bid,)):
            snapshot(bid, key, value, source, captured_at=at)
    for bid, why in doc["absent"].items():
        if q1("SELECT id FROM brands WHERE id=?", (bid,)):
            snapshot(bid, "absent", why, "Checked by hand", captured_at=at)
    # Two stores of one chain share an Instagram account: give both the same Instagram figures.
    for owner in touched:
        h = (q1("SELECT handle FROM brands WHERE id=?", (owner,)) or {}).get("handle")
        if not h:
            continue
        m, src = latest_metrics(owner)
        for sib in q("SELECT id FROM brands WHERE handle=? AND id<>?", (h, owner)):
            for k in IG_SHARED_KEYS:
                if k in m:
                    snapshot(sib["id"], k, m[k], f"{src[k]['src']} · shared account", captured_at=at)
    set_setting(flag, now())


def _seed_dsm_local_set(fname: str, flag: str) -> None:
    """DSM's rivals moved to the shops within about 3 km of New Thippasandra (21 Dec 2026): the chain stores in
    HSR Layout, Marathahalli, Dickenson Road and Malleshwaram come off its set; six nearby jewellers go on."""
    import os
    client = "dhanalakshmi-swarna-mahal"
    if q1("SELECT 1 FROM settings WHERE key=?", (flag,)) or not q1("SELECT id FROM brands WHERE id=?", (client,)):
        return
    path = os.path.join(os.path.dirname(__file__), "data", fname)
    if not os.path.exists(path):
        return
    doc = json.load(open(path, encoding="utf-8"))
    t = now()
    for a in doc["add"]:
        if not q1("SELECT id FROM brands WHERE id=?", (a["id"],)):
            x("INSERT INTO brands(id,name,handle,website,gbp_place_id,is_client,aliases,notes,created_at) VALUES(?,?,?,?,?,0,?,?,?)",
              (a["id"], a["name"], a["handle"], a["website"], a["place_id"], json.dumps(a["aliases"]),
               "Nearby rival of Dhanalakshmi Swarna Mahal, picked from Google Places on 21 Dec 2026.", t))
            x("""INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode)
                 VALUES(?,?,?,?,?,?,?,0,?)""", (a["id"], a["address"], None, "Bengaluru", "Karnataka", a["lat"], a["lng"], pincode_of(a["address"])))
        x("""INSERT INTO competitor_links(client_id,competitor_id,distance_km,source,active) VALUES(?,?,?,?,1)
             ON CONFLICT(client_id,competitor_id) DO UPDATE SET active=1, distance_km=excluded.distance_km""",
          (client, a["id"], a["distance_km"], "places"))
    for bid in doc["drop"]:
        x("UPDATE competitor_links SET active=0 WHERE client_id=? AND competitor_id=?", (client, bid))
    _seed_instagram_api("instagram_dsm_local_2026-12-21.json", flag + "_ig")
    _seed_gapfill(fname, flag + "_fill")
    _seed_aeo_manual(client, "aeo_google_ai_mode_dsm_2026-12-21.json", "aeo_manual_dsm_v4", "DSM AI panel")
    set_setting(flag, t)


PRAVEEN = "praveen-jewels-vijayanagar"
AREA_SETS_FILE, AREA_IG_FILE = "area_sets_2026-12-28.json", "instagram_praveen_hsr_2026-12-28.json"
PRAVEEN_FILL_FILE = "gapfill_praveen_2026-12-29.json"


def areas_of(client_id: str) -> list[dict]:
    """Extra localities a client is compared in without having a store there. Rivals there are linked with the source
    'area:<id>' and stay out of the client's own local set, ranks and AI shares."""
    return get_setting(f"areas:{client_id}") or []


def _seed_area_sets() -> None:
    """28 Dec 2026: Praveen Jewels Vijayanagar as a client with the jewellers within about 3 km, and the HSR Layout
    jewellers as a separate area for Dhanalakshmi Swarna Mahal."""
    import os
    from .collectors import haversine_km
    flag = "area_sets_2026_12_28"
    if q1("SELECT 1 FROM settings WHERE key=?", (flag,)):
        return
    path = os.path.join(os.path.dirname(__file__), "data", AREA_SETS_FILE)
    if not os.path.exists(path):
        return
    doc, t = json.load(open(path, encoding="utf-8")), now()
    area = doc["areas"][0]
    dsm = bool(q1("SELECT id FROM brands WHERE id=?", (area["client"],)))
    base = next(b for b in doc["brands"] if b["set"] == "client")
    for b in doc["brands"]:
        if b["set"] == "hsr" and not dsm:
            continue
        have = q1("SELECT aliases FROM brands WHERE id=?", (b["id"],))
        if have:
            names = list(dict.fromkeys(json.loads(have["aliases"] or "[]") + b["aliases"]))
            x("UPDATE brands SET aliases=?, gbp_place_id=COALESCE(gbp_place_id, ?) WHERE id=?", (json.dumps(names), b["place_id"], b["id"]))
        else:
            note = ("Client added at the team's request, 28 Dec 2026." if b["set"] == "client"
                    else "Picked from Google Places for a client's local set, 28 Dec 2026.")
            x("INSERT INTO brands(id,name,handle,website,gbp_place_id,is_client,aliases,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
              (b["id"], b["name"], b["handle"], b["website"], b["place_id"], int(b["set"] == "client"), json.dumps(b["aliases"]), note, t))
        if q1("SELECT id FROM stores WHERE brand_id=?", (b["id"],)):
            x("UPDATE stores SET address=?, locality=?, lat=?, lng=?, approx_location=0, pincode=? WHERE brand_id=?",
              (b["address"], b["locality"], b["lat"], b["lng"], pincode_of(b["address"]), b["id"]))
        else:
            x("""INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode)
                 VALUES(?,?,?,?,?,?,?,0,?)""", (b["id"], b["address"], b["locality"], "Bengaluru", "Karnataka", b["lat"], b["lng"], pincode_of(b["address"])))
        if b["set"] == "client":
            continue
        centre, cid, source = (area, area["client"], f"area:{area['id']}") if b["set"] == "hsr" else (base, base["id"], "places")
        x("""INSERT INTO competitor_links(client_id,competitor_id,distance_km,source,active) VALUES(?,?,?,?,1)
             ON CONFLICT(client_id,competitor_id) DO UPDATE SET active=1, distance_km=excluded.distance_km, source=excluded.source""",
          (cid, b["id"], haversine_km(centre["lat"], centre["lng"], b["lat"], b["lng"]), source))
    if dsm:
        set_setting(f"areas:{area['client']}", [{k: area[k] for k in ("id", "name", "pincode", "lat", "lng")}])
        snapshot(area["client"], "areaMetrics", {area["id"]: area["metrics"]}, area["source"], captured_at=doc["captured_at"])
    _seed_instagram_manual(AREA_IG_FILE, flag + "_ig")
    _seed_gapfill(AREA_SETS_FILE, flag + "_fill")
    # Chain stores share one Instagram account: reuse the latest reading of that account, keeping its date.
    for b in doc["brands"]:
        if not b["handle"] or not q1("SELECT id FROM brands WHERE id=?", (b["id"],)) or "followers" in latest_metrics(b["id"])[0]:
            continue
        sib = q1("""SELECT s.brand_id FROM metric_snapshots s JOIN brands r ON r.id=s.brand_id
                    WHERE r.handle=? AND r.id<>? AND s.key='followers' ORDER BY s.captured_at DESC, s.id DESC LIMIT 1""", (b["handle"], b["id"]))
        if sib:
            m, src = latest_metrics(sib["brand_id"])
            for k in IG_SHARED_KEYS:
                if k in m:
                    label = src[k]["src"].split(" · shared account")[0]
                    snapshot(b["id"], k, m[k], f"{label} · shared account", captured_at=src[k]["date"] + "T00:00:00+00:00")
    _seed_aeo_manual(base["id"], "aeo_google_ai_mode_praveen_2026-12-28.json", flag + "_aeo", "Praveen AI panel")
    if dsm:
        _seed_aeo_manual(area["client"], "aeo_google_ai_mode_dsm_hsr_2026-12-28.json", flag + "_aeo_hsr", "HSR Layout AI panel", area["id"])
    set_setting(flag, t)


AEO_MANUAL_FILE = "aeo_google_ai_mode_2026-12-09.json"
# Other names the local set goes by in AI answers and on Instagram (checked against each shop's own pages).
AREA_ALIASES = {"v-anand-jewels-rt-street": ["V ANANDJewels", "V Ananda Jewellers", "Gewerchand Jasraj"],
                "c-krishniah-chetty-commercial-street": ["C. Krishniah Chetty", "Krishniah Chetty"],
                "revaz-jewellery-basavanagudi": ["Revaz Diamonds", "Revaz"],
                "tvc-jewel-gandhinagar": ["T V Chandrashekara Setty", "T. V. Chandrashekara Setty", "TVC Jewel", "TVC Jewellery"],
                "sudarshan-jewellers-chickpet": ["Sudarshan Gold Jewellers", "Sudarshan Gold Jewells"]}


def _seed_aeo_manual(client_id: str = "pkb", filename: str = AEO_MANUAL_FILE,
                     flag: str = "aeo_manual_v3", source_name: str = "AEO panel", area: str = "") -> None:
    """AI-answer visibility read by hand from Google AI Mode (no ANTHROPIC_API_KEY yet). Uses the app's own name matching;
    stored outside the reuse cache (run_index 100) so a later Claude pass never mistakes these for its own answers.
    With an area, the panel covers that area's rivals and the client's own shares go to its areaMetrics."""
    import os
    client = q1("SELECT * FROM brands WHERE id=?", (client_id,))
    if not client or q1("SELECT 1 FROM settings WHERE key=?", (flag,)):
        return
    path = os.path.join(os.path.dirname(__file__), "data", filename)
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as source:
        doc = json.load(source)
    captured_at = max(a.get("captured_at", doc["captured_at"]) for a in doc["answers"])
    # Recalculate the manual panel with the latest prompts and competitor set.
    if not area:
        x("DELETE FROM aeo_results WHERE client_id=? AND run_index>=100", (client_id,))
    how = doc.get("how", "read by hand")
    x("""DELETE FROM metric_snapshots WHERE key IN ('aeoShare','aeoMentionRate','aeoPosition')
         AND source LIKE ?""", (f"{source_name}:%",))
    aliases = AREA_ALIASES if client_id == "pkb" else {}
    for bid, names in aliases.items():
        row = q1("SELECT aliases FROM brands WHERE id=?", (bid,))
        if row:
            have = json.loads(row["aliases"] or "[]")
            x("UPDATE brands SET aliases=? WHERE id=?", (json.dumps(list(dict.fromkeys(have + names))), bid))
    from .collectors import names_for
    linked = q("""SELECT b.*, l.source AS link_source FROM brands b JOIN competitor_links l ON l.competitor_id=b.id
                  WHERE l.client_id=? AND l.active=1 AND b.is_sample=0""", (client_id,))
    brands = [client] + [b for b in linked if area_of(b["link_source"]) == area]
    count = {b["id"]: 0 for b in brands}
    pos = {b["id"]: [] for b in brands}
    for a in doc["answers"]:
        low = a["answer"].lower()
        found = sorted((min(i for i in (low.find(n.lower()) for n in names_for(b)) if i >= 0), b["id"])
                       for b in brands if any(n.lower() in low for n in names_for(b)))
        mentions = [{"brand_id": bid, "position": k + 1} for k, (_, bid) in enumerate(found)]
        for m in mentions:
            count[m["brand_id"]] += 1
            pos[m["brand_id"]].append(m["position"])
        if area:
            continue
        x("""INSERT INTO aeo_results(run_id,client_id,prompt,engine,run_index,answer,mentions,cited,created_at,city,cost_usd,cached)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
          (None, client_id, a["prompt"], f"{doc['engine']} ({how})", 100, a["answer"], json.dumps(mentions), "[]",
           a.get("captured_at", doc["captured_at"]), doc["city"], 0, 0))
    total, n = sum(count.values()), len(doc["answers"])
    src = f"{source_name}: {n} Bengaluru and locality answers from {doc['engine']}, {how} ({captured_at[:10]})"
    if area:
        mine = dict((latest_metrics(client_id)[0].get("areaMetrics") or {}).get(area) or {},
                    aeoShare=round(count[client_id] / total * 100, 1) if total else 0.0, aeoMentionRate=round(count[client_id] / n * 100, 1))
        if pos[client_id]:
            mine["aeoPosition"] = round(sum(pos[client_id]) / len(pos[client_id]), 1)
        save_area_metrics(client_id, area, mine, src, captured_at)
        brands = brands[1:]
    for b in brands:
        snapshot(b["id"], "aeoShare", round(count[b["id"]] / total * 100, 1) if total else 0.0, src, captured_at=captured_at)
        snapshot(b["id"], "aeoMentionRate", round(count[b["id"]] / n * 100, 1), src, captured_at=captured_at)
        if pos[b["id"]]:
            snapshot(b["id"], "aeoPosition", round(sum(pos[b["id"]]) / len(pos[b["id"]]), 1), src, captured_at=captured_at)
    set_setting(flag, now())


def _seed_area_v3() -> None:
    """Second check, with Google Places: drop the shop listed as closed, pin the hand-matched profiles."""
    if not q1("SELECT id FROM brands WHERE id='pkb'") or q1("SELECT 1 FROM settings WHERE key='area_seed_v3'"):
        return
    for bid in AREA_DROPPED:
        delete_brand_data(bid)
    base = q1("SELECT lat, lng FROM stores WHERE brand_id='pkb' ORDER BY id LIMIT 1")
    for row in AREA_JEWELLERS:  # adds the replacement same-PIN shop where v2 already ran
        if not q1("SELECT id FROM brands WHERE id=?", (row[0],)):
            _upsert_area_jeweller(row, base, now())
    for bid, pid in AREA_PLACE_IDS.items():
        x("UPDATE brands SET gbp_place_id=? WHERE id=?", (pid, bid))
    set_setting("area_seed_v3", now())


# Asked for by the team on 16 Dec 2026. Google profile from the Places API; Instagram figures from its public profile.
LAXMI = ("laxmi-diamonds-malleshwaram", "Laxmi Diamonds", "laxmidiamondsbangalore", "http://laxmidiamonds.com/",
         "1st, 2nd & 5th Floor, Lakshmi Arcade, No 97, 5th Cross Rd, Malleshwaram, Bengaluru, Karnataka 560003, India",
         12.9970375, 77.572705, "ChIJnZNDk-kXrjsRVQM0-xcIN2Q")


def _seed_laxmi() -> None:
    from .collectors import haversine_km
    if q1("SELECT 1 FROM settings WHERE key='laxmi_v1'"):
        return
    bid, name, handle, site, addr, lat, lng, place = LAXMI
    t = now()
    if not q1("SELECT id FROM brands WHERE id=?", (bid,)):
        x("INSERT INTO brands(id,name,handle,website,gbp_place_id,is_client,notes,created_at) VALUES(?,?,?,?,?,0,?,?)",
          (bid, name, handle, site, place, "Added at the team's request, 16 Dec 2026.", t))
        x("""INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode)
             VALUES(?,?,?,?,?,?,?,0,?)""", (bid, addr, "Malleshwaram", "Bengaluru", "Karnataka", lat, lng, pincode_of(addr)))
        src = "Instagram profile, read by hand (2026-12-16)"
        snapshot(bid, "followers", 177000, src, captured_at="2026-12-16T05:00:00+00:00")
        snapshot(bid, "totalPosts", 635, src, captured_at="2026-12-16T05:00:00+00:00")
    for client in ("pkb", "dhanalakshmi-swarna-mahal"):
        if not q1("SELECT id FROM brands WHERE id=?", (client,)):
            continue
        base = q1("SELECT lat, lng FROM stores WHERE brand_id=? AND lat IS NOT NULL ORDER BY id LIMIT 1", (client,))
        dist = haversine_km(base["lat"], base["lng"], lat, lng) if base else None
        x("""INSERT INTO competitor_links(client_id,competitor_id,distance_km,source,active) VALUES(?,?,?,?,1)
             ON CONFLICT(client_id,competitor_id) DO UPDATE SET active=1""", (client, bid, dist, "manual"))
    set_setting("laxmi_v1", t)


# Three more clients asked for by the team on 17 Dec 2026, each with a local set picked the way area_pick does it: jewellers
# from the client's own PIN code plus a few from neighbouring PIN codes, most-reviewed first, from Google Places nearby search.
# Shops that only buy gold, fashion-jewellery chains and non-jewellers were left out. SK Jewellers is the Yeshwanthpur shop:
# the phone number in @skjewellers1992's captions is the one on skjewellers.store, which the Google profile links to.
# (id, name, instagram, website, address, lat, lng, clients, tier, Google place id)
NEW_CLIENTS = {"laxmi": ("laxmi-diamonds-malleshwaram", "Malleshwaram"), "sk": ("sk-jewellers-yeshwanthpur", "Yeshwanthpur"),
               "madanji": ("madanji-meghraj-mg-road", "MG Road")}
NEW_CLIENT_ROWS = [
    ('laxmi-diamonds-malleshwaram', 'Laxmi Diamonds', '@laxmidiamondsbangalore', 'http://laxmidiamonds.com/', '1st , 2nd , 5th Floor, Lakshmi Arcade, No 97, 5th Cross Rd, Sangeetha Apts, Malleshwaram, Bengaluru, Karnataka 560003', 12.997037, 77.572705, None, None, 'ChIJnZNDk-kXrjsRVQM0-xcIN2Q'),
    ('sk-jewellers-yeshwanthpur', 'S.K. Jewellers', '@skjewellers1992', 'http://skjewellers.store/', '1225, B Narayanaswamappa Rd, H Gurumurthy ReddyColony, L N Colony, Yeswanthpur, Bengaluru, Karnataka 560022', 13.023852, 77.557035, None, None, 'ChIJNXMJb2M9rjsRSVVrXzq3BMg'),
    ('madanji-meghraj-mg-road', 'Madanji Meghraj Jewellers', '@madanjimeghraj', 'https://www.madanjimeghraj.com/', 'Shop No. 109, 1st Floor, BARTON CENTRE, 84, Mahatma Gandhi Rd, Haridevpur, Shanthala Nagar, Ashok Nagar, Bengaluru, Karnataka 560001', 12.975573, 77.605224, None, None, 'ChIJgVb7RpQXrjsRvjJgA-S6BNQ'),
    ('grt-jewellers-malleswaram', 'GRT Jewellers (Malleswaram)', '@grtjewellers', 'http://www.grtjewels.com/', 'Old No: 1794, New No: 530, 2nd Main, Sampige Rd, near Sampige Theatre Complex, Malleshwaram, Bengaluru, Karnataka 560003', 12.993757, 77.57155, 'laxmi', 'same-pin', 'ChIJTWFuZiMWrjsRdDUNXVOejGU'),
    ('c-krishniah-chetty-malleshwaram', 'C. Krishniah Chetty (Malleshwaram)', '@ckcsons', 'https://www.ckcjewellers.com/', '25, The Touchstone West, 9th Cross, Margosa Rd, Malleshwaram, Bengaluru, Karnataka 560003', 13.000364, 77.569266, 'laxmi', 'same-pin', 'ChIJ5TQnYS8WrjsRWpZDMFOcWwg'),
    ('tanishq-malleswaram', 'Tanishq (Malleswaram)', '@tanishqjewellery', 'https://stores.tanishq.co.in/store-locator/jewellery-stores/Karnataka/Bangalore/Bangalore-Malleswaram-MLS', '11, Sampige Road, Between 1st and, 2nd Cross Rd, Malleshwaram, Bengaluru, Karnataka 560003', 12.994357, 77.571366, 'laxmi', 'same-pin', 'ChIJV1Uxuy8WrjsRPO0s85VYiqQ'),
    ('kohira-diamonds-malleshwaram', 'Kohira Diamonds (Malleshwaram)', '@kohiradiamonds', 'https://www.kohira.com/store-details/kohira-malleshwaram-bengaluru', '25/2 1st Cross, Sampige Rd, beside Hydrabad Biryani, Malleshwaram, Bengaluru, Karnataka 560003', 12.994121, 77.571437, 'laxmi', 'same-pin', 'ChIJzeDLHa8XrjsRBPtQh7cCN_U'),
    ('davanam-jewellers-malleshwaram', 'Davanam Jewellers', None, 'http://www.davanam.com/', '10,8th Cross Road, W Park Rd, Malleshwaram, Bengaluru, Karnataka 560003', 12.999313, 77.570194, 'laxmi', 'same-pin', 'ChIJzdp-jyUWrjsRYp6YV57l-Eg'),
    ('malabar-gold-and-diamonds-malleshwaram-bangalore', 'Malabar Gold and Diamonds (Malleshwaram)', '@malabargoldanddiamonds', 'https://www.malabargoldanddiamonds.com/', 'Ground & First Floor, Theater, opp. Sampige Road, near Mantri mall, Jai Bheema Nagar, Sampangiram Nagar, Malleshwaram, Bengaluru, Karnataka 560020', 12.993209, 77.571599, 'laxmi', 'nearby-pin', 'ChIJVebsyCEXrjsRp468TZERT4o'),
    ('bhima-jewellers-rajajinagar', 'Bhima Jewellers (Rajajinagar)', '@bhimagold.official', 'https://www.bhimagold.com/', '54, Chord Rd, next to Metro Station, 1st Block, 2nd Stage, Rajajinagar, Bengaluru, Karnataka 560010', 13.000941, 77.549929, 'laxmi,sk', 'nearby-pin', 'ChIJjxO1z5o9rjsR2ZMb70BkKtA'),
    ('mahaveer-jewellers-yeshwanthpur', 'Mahaveer Jewellers (Yeshwanthpur)', None, None, '512/1, opp. Railway Station, near Corporation Hospital, A.T.Street, Dr.Ambedkar Nagar, Yeswanthpur, Bengaluru, Karnataka 560022', 13.021754, 77.553566, 'sk', 'same-pin', 'ChIJyRFDL3s9rjsRBurm2uXLkDY'),
    ('om-jewellers-yeshwanthpur', 'Om Jewellers (Yeshwanthpur)', None, None, '4/11, 1st Main Rd, H Gurumurthy ReddyColony, Gokula 1st Stage, Kamla Nehru. Extension, Yeswanthpur, Bengaluru, Karnataka 560022', 13.022977, 77.556891, 'sk', 'same-pin', 'ChIJu-g5vXY9rjsRcWj0LOVzt2s'),
    ('sjy-suman-jewellers-yeshwanthpur', 'SJY (Suman Jewellers Yeshwanthpur)', None, None, '1st Main Rd, opposite Bombay dyeing Bus stop, H Gurumurthy ReddyColony, Gokula 1st Stage, Yeswanthpur, Bengaluru, Karnataka 560022', 13.025599, 77.557582, 'sk', 'same-pin', 'ChIJORtxUQA9rjsRIiZtdgDcwvQ'),
    ('shree-ganesh-gold-khajana-yeshwanthpur', 'Shree Ganesh Gold Khajana', None, None, 'Yeshwanthpur Main Rd, Kamla Nehru. Extension, Yeswanthpur, Bengaluru, Karnataka 560022', 13.022121, 77.556588, 'sk', 'same-pin', 'ChIJ8TN6s7w9rjsRGejR42_tzcM'),
    ('the-best-jewellery-yeshwanthpur', 'The Best Jewellery', None, 'http://www.thebestjewellery.in/', '40/2, B Narayanaswamappa Rd, opposite Royalmart, Gokula 1st Stage, Nanjappa Reddy Colony, Yeswanthpur, Bengaluru, Karnataka 560054', 13.028545, 77.558841, 'sk', 'nearby-pin', 'ChIJz9Qbd2E9rjsRcrjOA42ckDA'),
    ('tanishq-new-bel-road', 'Tanishq (New BEL Road)', '@tanishqjewellery', 'https://stores.tanishq.co.in/store-locator/jewellery-stores/Karnataka/Bangalore/Bangalore-NewBELRoad-BBE', 'No. 42/4 , Ground Floor, New BEL Rd, Chikkamaranahalli, Amarjyothi Layout, Raj Mahal Vilas 2nd Stage, R.M.V. 2nd Stage, Bengaluru, Karnataka 560054', 13.034682, 77.568109, 'sk', 'nearby-pin', 'ChIJNWPQx_AXrjsRmGPyZ_IkaEk'),
    ('giva-orion-mall', 'GIVA (Orion Mall)', '@giva.co', 'https://www.giva.co/', 'Bride Shop No. 4, 1st Floor, Orion Mall, Dr Rajkumar Rd, Rajajinagar, Bengaluru, Karnataka 560055', 13.011021, 77.554956, 'sk', 'nearby-pin', 'ChIJ4WNl23w9rjsRr7FkVd_jHLM'),
    ('navrathan-jewellers-mg-road', 'Navrathan Jewellers', None, 'http://www.navrathan.com/', '1st Floor, 87, Mahatma Gandhi Rd, Haridevpur, Shanthala Nagar, Ashok Nagar, Bengaluru, Karnataka 560001', 12.975763, 77.604378, 'madanji', 'same-pin', 'ChIJLU6lP4cWrjsRqTUoBD5rT8c'),
    ('raj-diamonds-mg-road', 'Raj Diamonds (MG Road)', '@rajdiamonds', 'http://www.rajdiamonds.com/', 'The Grandiose, 52, M G Road, opp. Metro Station-MG Road, Haridevpur, Shanthala Nagar, Ashok Nagar, Bengaluru, Karnataka 560001', 12.975051, 77.607534, 'madanji', 'same-pin', 'ChIJr9cyRoMWrjsRPIQQyyg8ra4'),
    ('joyalukkas-jewellery-mg-road-bangalore', 'Joyalukkas (MG Road)', '@joyalukkas', 'https://www.joyalukkas.in/', '98, Mahatma Gandhi Rd, near Anil Kumble Circle, Haridevpur, Shanthala Nagar, Ashok Nagar, Bengaluru, Karnataka 560001', 12.976078, 77.603206, 'madanji', 'same-pin', 'ChIJyX7QiXwWrjsRXBzNdAN8l4A'),
    ('malabar-gold-and-diamonds-mg-road-bangalore', 'Malabar Gold and Diamonds (MG Road)', '@malabargoldanddiamonds', 'https://www.malabargoldanddiamonds.com/stores/india/karnataka/bangalore/banglore-mg-road', 'No 52, opposite Metro Station Mg Road, Haridevpur, Shanthala Nagar, Ashok Nagar, Bengaluru, Karnataka 560001', 12.975046, 77.607662, 'madanji', 'same-pin', 'ChIJwySpRfMXrjsRbo-vAM4w_Lw'),
    ('c-krishniah-chetty-commercial-street', 'C. Krishniah Chetty & Sons', '@ckcsons', None, None, None, None, 'madanji', 'same-pin', None),
    ('abaran-timeless-jewellery-mg-road', 'Abaran Timeless Jewellery', '@abarantimelessjewellery', 'http://www.abaran.com/', '45, Residency Cross Road, Mahatma Gandhi Rd, near Mayo Hall, Shanthala Nagar, Ashok Nagar, Bengaluru, Karnataka 560025', 12.973464, 77.609301, 'madanji', 'nearby-pin', 'ChIJo2swVYAWrjsRdOvrymD8O1Y'),
    ('p-c-chandra-jewellers-ulsoor', 'P.C. Chandra Jewellers (Ulsoor)', '@p.c.chandrajewellers', 'http://www.pcchandraindia.com/', '46, Ulsoor Rd, Yellappa Garden, Yellappa Chetty Layout, Sivanchetti Gardens, Bengaluru, Karnataka 560042', 12.976033, 77.615179, 'madanji', 'nearby-pin', 'ChIJtT58H_IXrjsRRj90IKGXyLo'),
    ('neelkanth-gold-and-diamonds-richmond-road', 'Neelkanth Gold and Diamonds', '@myneelkanth', 'http://myneelkanth.com/', '5, Richmond Rd, Shanthala Nagar, Ashok Nagar, Bengaluru, Karnataka 560025', 12.965481, 77.59992, 'madanji', 'nearby-pin', 'ChIJv6gUstcVrjsRHVHId0ymKRE'),
]


def _seed_new_clients() -> None:
    from .collectors import haversine_km
    if q1("SELECT 1 FROM settings WHERE key='clients_dec17_v1'"):
        return
    t = now()
    rows = {r[0]: r for r in NEW_CLIENT_ROWS}
    client_ids = {v[0] for v in NEW_CLIENTS.values()}
    for bid, name, handle, site, addr, lat, lng, _clients, _tier, place in NEW_CLIENT_ROWS:
        is_client = bid in client_ids
        locality = next((loc for cid, loc in NEW_CLIENTS.values() if cid == bid), None)
        if q1("SELECT id FROM brands WHERE id=?", (bid,)):
            if is_client:
                x("UPDATE brands SET is_client=1, handle=?, website=?, gbp_place_id=? WHERE id=?", (handle, site, place, bid))
            elif place:
                x("UPDATE brands SET gbp_place_id=COALESCE(gbp_place_id, ?) WHERE id=?", (place, bid))
            continue
        if not addr:  # only reused when it is already in the database
            continue
        note = ("Client added at the team's request, 17 Dec 2026." if is_client
                else "Picked from Google Places nearby search for a client's local set, 17 Dec 2026.")
        x("INSERT INTO brands(id,name,handle,website,gbp_place_id,is_client,notes,created_at) VALUES(?,?,?,?,?,?,?,?)",
          (bid, name, handle, site, place, int(is_client), note, t))
        x("""INSERT INTO stores(brand_id,address,locality,city,state,lat,lng,approx_location,pincode)
             VALUES(?,?,?,?,?,?,?,0,?)""", (bid, addr, locality, "Bengaluru", "Karnataka", lat, lng, pincode_of(addr)))
    for key, (cid, _loc) in NEW_CLIENTS.items():
        base = q1("SELECT lat, lng FROM stores WHERE brand_id=? AND lat IS NOT NULL ORDER BY id LIMIT 1", (cid,))
        for bid, *_rest in NEW_CLIENT_ROWS:
            r = rows[bid]
            if not r[7] or key not in r[7].split(",") or not q1("SELECT id FROM brands WHERE id=?", (bid,)):
                continue
            s = q1("SELECT lat, lng FROM stores WHERE brand_id=? AND lat IS NOT NULL ORDER BY id LIMIT 1", (bid,))
            dist = haversine_km(base["lat"], base["lng"], s["lat"], s["lng"]) if base and s else None
            x("""INSERT INTO competitor_links(client_id,competitor_id,distance_km,source,active) VALUES(?,?,?,?,1)
                 ON CONFLICT(client_id,competitor_id) DO UPDATE SET active=1, distance_km=excluded.distance_km, source=excluded.source""",
              (cid, bid, dist, r[8]))
    set_setting("clients_dec17_v1", t)


# How Google's AI answers and Instagram name these jewellers (checked 17 Dec 2026); matched alongside each brand's own name.
NEW_CLIENT_ALIASES = {
    "laxmi-diamonds-malleshwaram": ["Laxmi Diamonds", "Lakshmi Diamonds", "Laxmi Imperial"],
    "sk-jewellers-yeshwanthpur": ["S.K Jewellers", "SK Jewellers", "S K Jewellers"],
    "madanji-meghraj-mg-road": ["Madanji Meghraj"],
    "grt-jewellers-malleswaram": ["GRT Jewellers"], "c-krishniah-chetty-malleshwaram": ["C. Krishniah Chetty", "Krishniah Chetty"],
    "tanishq-malleswaram": ["Tanishq"], "tanishq-new-bel-road": ["Tanishq"], "kohira-diamonds-malleshwaram": ["Kohira"],
    "davanam-jewellers-malleshwaram": ["Davanam"], "malabar-gold-and-diamonds-malleshwaram-bangalore": ["Malabar Gold"],
    "malabar-gold-and-diamonds-mg-road-bangalore": ["Malabar Gold"], "bhima-jewellers-rajajinagar": ["Bhima Jewellers"],
    "mahaveer-jewellers-yeshwanthpur": ["Mahaveer Jewellers"], "om-jewellers-yeshwanthpur": ["Om Jewellers"],
    "sjy-suman-jewellers-yeshwanthpur": ["Suman Jewellers"], "shree-ganesh-gold-khajana-yeshwanthpur": ["Ganesh Gold Khajana"],
    "giva-orion-mall": ["GIVA"], "navrathan-jewellers-mg-road": ["Navrathan"], "raj-diamonds-mg-road": ["Raj Diamonds"],
    "joyalukkas-jewellery-mg-road-bangalore": ["Joyalukkas"], "abaran-timeless-jewellery-mg-road": ["Abaran"],
    "p-c-chandra-jewellers-ulsoor": ["P.C. Chandra", "P C Chandra", "PC Chandra"], "neelkanth-gold-and-diamonds-richmond-road": ["Neelkanth"],
}
NEW_CLIENT_AEO = [("laxmi-diamonds-malleshwaram", "aeo_google_ai_mode_laxmi_2026-12-17.json", "Laxmi AI panel"),
                  ("sk-jewellers-yeshwanthpur", "aeo_google_ai_mode_sk_2026-12-17.json", "SK Jewellers AI panel"),
                  ("madanji-meghraj-mg-road", "aeo_google_ai_mode_madanji_2026-12-17.json", "Madanji Meghraj AI panel")]


def _seed_new_clients_aeo() -> None:
    if q1("SELECT 1 FROM settings WHERE key='clients_aeo_v1'"):
        return
    for bid, names in NEW_CLIENT_ALIASES.items():
        row = q1("SELECT aliases FROM brands WHERE id=?", (bid,))
        if row:
            have = json.loads(row["aliases"] or "[]")
            x("UPDATE brands SET aliases=? WHERE id=?", (json.dumps(list(dict.fromkeys(have + names))), bid))
    for cid, fname, label in NEW_CLIENT_AEO:
        _seed_aeo_manual(cid, fname, "aeo_manual_" + cid + "_v1", label)
    set_setting("clients_aeo_v1", now())


def _seed_area_add(flag: str) -> None:
    """Adds local shops checked after v3 ran (v4: M Goutham, Praveen; v5: V Anand, Rishabh) and pins their Google profiles."""
    if not q1("SELECT id FROM brands WHERE id='pkb'") or q1("SELECT 1 FROM settings WHERE key=?", (flag,)):
        return
    base = q1("SELECT lat, lng FROM stores WHERE brand_id='pkb' ORDER BY id LIMIT 1")
    for row in AREA_JEWELLERS:
        if not q1("SELECT id FROM brands WHERE id=?", (row[0],)):
            _upsert_area_jeweller(row, base, now())
    for bid, pid in AREA_PLACE_IDS.items():
        x("UPDATE brands SET gbp_place_id=? WHERE id=?", (pid, bid))
    set_setting(flag, now())


# Measured with the app's own website collector on the date shown (PageSpeed was rate-limited without a key,
# so mobile speed is left empty rather than estimated).
AREA_SNAPSHOTS: list = [
    ('c-krishniah-chetty-commercial-street', 'schema', True, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'siteFaq', False, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'siteH1', True, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'siteHealth', 75, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'siteHttps', True, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'siteMetaDescription', True, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'sitePhones', ['8040001869', '9740018415'], 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'siteSchemaLocal', True, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'siteSchemaProduct', False, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'siteSitemap', True, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('c-krishniah-chetty-commercial-street', 'siteTitle', True, 'Website fetch (https://www.ckcjewellers.com/)', '2026-12-07T05:40:02+00:00'),
    ('pkb', 'schema', False, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'siteFaq', False, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'siteH1', False, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'siteHealth', 38, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'siteHttps', True, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'siteMetaDescription', False, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'sitePhones', ['9880511008'], 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'siteSchemaLocal', False, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'siteSchemaProduct', False, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'siteSitemap', True, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('pkb', 'siteTitle', True, 'Website fetch (https://pkbjewellers.com/)', '2026-12-07T05:40:00+00:00'),
    ('revaz-jewellery-basavanagudi', 'schema', False, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'siteFaq', False, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'siteH1', True, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'siteHealth', 50, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'siteHttps', True, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'siteMetaDescription', True, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'sitePhones', ['9663944711'], 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'siteSchemaLocal', False, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'siteSchemaProduct', False, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'siteSitemap', False, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('revaz-jewellery-basavanagudi', 'siteTitle', True, 'Website fetch (https://revazdiamonds.com/)', '2026-12-07T05:40:04+00:00'),
    ('sanjay-jewellers-chickpet', 'schema', True, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'siteFaq', False, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'siteH1', False, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'siteHealth', 62, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'siteHttps', True, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'siteMetaDescription', True, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'sitePhones', ['8867676486'], 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'siteSchemaLocal', True, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'siteSchemaProduct', False, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'siteSitemap', True, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sanjay-jewellers-chickpet', 'siteTitle', True, 'Website fetch (https://sanjayjewellers.in/)', '2026-12-07T05:40:10+00:00'),
    ('sundeep-jewellers-avenue-road', 'schema', False, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'siteFaq', False, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'siteH1', True, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'siteHealth', 50, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'siteHttps', True, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'siteMetaDescription', True, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'sitePhones', ['8884103347'], 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'siteSchemaLocal', False, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'siteSchemaProduct', False, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'siteSitemap', False, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('sundeep-jewellers-avenue-road', 'siteTitle', True, 'Website fetch (https://www.sundeepjewellers.com/)', '2026-12-07T05:40:13+00:00'),
    ('tvc-jewel-gandhinagar', 'schema', False, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'siteFaq', False, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'siteH1', True, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'siteHealth', 50, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'siteHttps', True, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'siteMetaDescription', True, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'sitePhones', ['9900032777'], 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'siteSchemaLocal', False, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'siteSchemaProduct', False, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'siteSitemap', False, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
    ('tvc-jewel-gandhinagar', 'siteTitle', True, 'Website fetch (https://tvcjewel.in/)', '2026-12-07T05:40:15+00:00'),
]


# Google Trends 5-year seasonality for Karnataka, pulled with the app's trends collector on the date shown.
AREA_TREND = [('2026-12', 0.98, '2026-12-07T05:41:03+00:00'), ('2027-01', 1.0, '2026-12-07T05:41:03+00:00'), ('2027-02', 1.1, '2026-12-07T05:41:03+00:00'), ('2027-03', 0.97, '2026-12-07T05:41:03+00:00'), ('2027-04', 1.03, '2026-12-07T05:41:03+00:00'), ('2027-05', 0.95, '2026-12-07T05:41:03+00:00'), ('2027-06', 0.84, '2026-12-07T05:41:03+00:00'), ('2027-07', 0.88, '2026-12-07T05:41:03+00:00'), ('2027-08', 0.94, '2026-12-07T05:41:03+00:00'), ('2027-09', 0.93, '2026-12-07T05:41:03+00:00'), ('2027-10', 1.17, '2026-12-07T05:41:03+00:00'), ('2027-11', 1.21, '2026-12-07T05:41:03+00:00')]


def delete_brand_data(bid: str) -> None:
    for sql in ("DELETE FROM competitor_links WHERE competitor_id=? OR client_id=?", "DELETE FROM metric_snapshots WHERE brand_id=?",
                "DELETE FROM posts WHERE brand_id=?", "DELETE FROM stores WHERE brand_id=?", "DELETE FROM brands WHERE id=?"):
        x(sql, (bid, bid) if sql.count("?") == 2 else (bid,))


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
