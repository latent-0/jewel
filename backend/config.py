"""Settings loaded from environment variables (and an optional .env file in the project root).

Every connector is optional: when its key is missing the connector reports "not configured"
and the dashboard shows that metric as unavailable (or illustrative, if the viewer chooses).
"""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv() -> None:
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv()


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


ON_VERCEL = bool(env("VERCEL"))
# Postgres when a URL is given (Vercel's Neon integration sets DATABASE_URL / POSTGRES_URL); SQLite otherwise.
DATABASE_URL = env("DATABASE_URL") or env("POSTGRES_URL")
# Vercel's filesystem is read-only apart from /tmp, so SQLite there is a throwaway demo store.
DB_PATH = Path(env("KYU_DB_PATH", "/tmp/kyu.db" if ON_VERCEL else str(ROOT / "data" / "kyu.db")))
# Serverless functions stop when the response is sent, so refreshes run inside the request there.
SYNC_JOBS = ON_VERCEL or env("KYU_SYNC_JOBS") == "1"
JOB_TIME_BUDGET_S = int(env("KYU_JOB_TIME_BUDGET_S", "240"))  # stop a refresh cleanly before the function limit
CRON_SECRET = env("CRON_SECRET")
SECRET_KEY = env("KYU_SECRET_KEY", "dev-secret-change-me")
ADMIN_PASSWORD = env("KYU_ADMIN_PASSWORD")  # empty = auth disabled (local dev only)

# Connectors
GOOGLE_PLACES_API_KEY = env("GOOGLE_PLACES_API_KEY")
PAGESPEED_API_KEY = env("PAGESPEED_API_KEY")  # optional; PageSpeed works keyless at low volume
SERPAPI_KEY = env("SERPAPI_KEY")
IG_ACCESS_TOKEN = env("IG_ACCESS_TOKEN")  # long-lived token of a KYU-owned IG business account
IG_BUSINESS_ID = env("IG_BUSINESS_ID")  # that account's IG user id
IG_GRAPH_VERSION = env("IG_GRAPH_VERSION", "v23.0")
ANTHROPIC_ENABLED = bool(env("ANTHROPIC_API_KEY") or env("ANTHROPIC_AUTH_TOKEN") or env("ANTHROPIC_PROFILE"))

# AI usage
CLAUDE_MODEL = env("KYU_CLAUDE_MODEL", "claude-opus-5-5")
AEO_RUNS_PER_PROMPT = int(env("KYU_AEO_RUNS_PER_PROMPT", "2"))
AEO_EVERY_DAYS = int(env("KYU_AEO_EVERY_DAYS", "30"))  # automatic AEO at most this often per jeweller
AEO_CACHE_DAYS = int(env("KYU_AEO_CACHE_DAYS", "30"))  # reuse a saved answer to the same question in the same city
AEO_MONTHLY_BUDGET_USD = float(env("KYU_AEO_MONTHLY_BUDGET_USD", "20"))  # all AEO spend per calendar month
AEO_EST_PER_ANSWER_USD = float(env("KYU_AEO_EST_PER_ANSWER_USD", "0.08"))  # used until real costs are logged
AEO_MAX_PROMPTS = int(env("KYU_AEO_MAX_PROMPTS", "25"))
VISION_MAX_POSTS = int(env("KYU_VISION_MAX_POSTS", "30"))
RUN_COST_CAP_USD = float(env("KYU_RUN_COST_CAP_USD", "5"))
SERP_MAX_QUERIES = int(env("KYU_SERP_MAX_QUERIES", "5"))

# Jobs
WEEKLY_REFRESH = env("KYU_WEEKLY_REFRESH", "1") == "1"  # background thread locally; Vercel Cron on Vercel
SHARE_LINK_DAYS = int(env("KYU_SHARE_LINK_DAYS", "14"))

# Claude Opus 5.5 list prices, USD per 1M tokens (for the per-run cost log)
PRICE_IN, PRICE_OUT = 4.0, 20.0


def connector_status() -> dict:
    return {
        "website": {"configured": True, "note": "Keyless HTML checks"},
        "pagespeed": {"configured": True, "note": "Keyed" if PAGESPEED_API_KEY else "Keyless (low rate limit)"},
        "places": {"configured": bool(GOOGLE_PLACES_API_KEY), "note": "GOOGLE_PLACES_API_KEY"},
        "instagram": {"configured": bool(IG_ACCESS_TOKEN and IG_BUSINESS_ID), "note": "IG_ACCESS_TOKEN + IG_BUSINESS_ID"},
        "serp": {"configured": bool(SERPAPI_KEY), "note": "SERPAPI_KEY"},
        "aeo": {"configured": ANTHROPIC_ENABLED, "note": f"ANTHROPIC_API_KEY · {CLAUDE_MODEL} with web search"},
        "vision": {"configured": ANTHROPIC_ENABLED and bool(IG_ACCESS_TOKEN), "note": "ANTHROPIC_API_KEY + Instagram connector"},
        "trends": {"configured": _has_pytrends(), "note": "pip install pytrends (unofficial)"},
    }


def _has_pytrends() -> bool:
    try:
        import pytrends  # noqa: F401
        return True
    except Exception:
        return False
