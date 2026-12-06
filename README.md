# KYU Audit for Jewellery Brands

Jewellery market-intelligence dashboard (scope: [REQUIREMENTS.md](REQUIREMENTS.md)).
FastAPI + SQLite backend pulls real data from official APIs; vanilla-JS frontend in `web/`.

## Run
```
pip install -r requirements.txt
copy .env.example .env      # add the keys you have
python -m uvicorn backend.app:app --port 5173
```
Open http://localhost:5173. With `KYU_ADMIN_PASSWORD` empty there is no login (local dev only); set it before sharing the server.

## What works
- **Search** the index; add any jeweller (admin), or preview an unknown one with illustrative data.
- **Admin**: add/edit jewellers and store locations, build the competitor set (manual, or suggested from Google Places within the radius), refresh data (background run with live log, once a day per jeweller, cost cap per run), weekly auto-refresh, enter weekly walk-ins, edit score weights, festival calendar and the AEO prompt panel.
- **Dashboard**: presence score, local rank, AI-answer share of voice, posting cadence, sortable benchmark, radar, activity heat strip, content mix, Instagram grid with real thumbnails, website checks, Google profile, 12-month demand index, festival calendar, footfall funnel, rule-based recommendations.
- **Pitch mode**: pillar ranks, biggest gaps, quick wins, anonymise toggle, PDF export (browser print), **expiring read-only share links**.
- **Data honesty**: every number shows source + capture date on hover. "Fill gaps" (on by default) fills missing metrics with clearly labelled illustrative values; turn it off to see live data only.

## Connectors (each optional; set in `.env`)
| Source | Needs | Feeds |
|---|---|---|
| Website check | nothing | HTTPS, title, H1, meta description, schema, sitemap, phone (for name/address/phone consistency) |
| PageSpeed Insights | `PAGESPEED_API_KEY` (keyless is rate-limited) | mobile performance |
| Google Places (New) | `GOOGLE_PLACES_API_KEY` | rating, reviews, photos, completeness, store location, competitor suggestions |
| Instagram Graph API | `IG_ACCESS_TOKEN` + `IG_BUSINESS_ID` (KYU-owned business account) | followers, posts, cadence, engagement, formats, captions, thumbnails |
| Claude vision | `ANTHROPIC_API_KEY` + Instagram | shoot type, likely-synthetic, palette → content mix, grid cohesion |
| Claude + web search | `ANTHROPIC_API_KEY` | AEO share of voice and mention position |
| SerpAPI | `SERPAPI_KEY` | local search rank |
| Google Trends | `pip install pytrends` (unofficial) | 5-year seasonality index |

Funnel reach and intent need the jeweller's own Instagram Insights and Google Business Profile Performance access, so they stay illustrative; store visits are real once entered.

## Layout
- `backend/app.py`: API, auth, share links, static hosting
- `backend/collectors.py`: one function per data source
- `backend/ai.py`: Claude calls (AEO answers, image tagging)
- `backend/jobs.py`: refresh runs + weekly scheduler
- `backend/db.py`: SQLite schema (ports to Postgres) + seed data
- `web/`: the app (`js/app.js` views and scoring, `js/data.js` illustrative generator)
