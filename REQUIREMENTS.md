# KYU Audit for Jewellery Brands — Requirements & Build Plan

Sources (all from Kim Vemula, WhatsApp):
- Meeting notes + transcript, "Jewelry Industry Business Intelligence Dashboard", 05/12/2026
- `PKB Jewellers BI Dashboard POC Scope.pdf` (Draft v1, 11 pages, "Karigaar by KYU")
- Chat instructions, 06/12/2026 00:03–00:05

## Kim's latest instructions (override the PDF where they differ)
1. **For ALL jewellers, like Google search** — type any jeweller's name, show everything about them.
2. **Branding:** "KYU Audit for Jewellery Brands" (the PDF used "Karigaar Market Intelligence").
3. Worked example / demo tenant: **PKB Jewellers (Panchkesari Badera Jewellers)**
   - Website: https://pkbjewellers.com/
   - Instagram: https://www.instagram.com/pkbjewellers/ (~60K followers, 27 following, 976 posts)

Deadline you committed to: deliver for review by 07/12/2026. Kim will update second half of 07/12.

## Problem & goal
Jewellers can't convert their digital footprint into **physical store footfall**. Build one screen that shows how a jeweller performs online (SEO, AEO, social), how that compares with **local competitors**, what content works, what the season ahead looks like, and how digital links to walk-ins. Primary user: a **KYU salesperson sitting in front of a jeweller** (pitch tool).

## Users
| User | Need |
|---|---|
| Jeweller (owner / marketing head) | Weekly view: score, gaps, seasonal plan, quick wins |
| KYU salesperson | Pitch mode: pick prospect + locality + competitors, show positioning, export PDF |
| KYU marketing team | Content analysis + seasonal forecast for shoot/posting calendars |
| KYU admin | Add jeweller, set store location(s), confirm competitor set, trigger data pull |

## Modules
| # | Module | Priority |
|---|---|---|
| M1 | Jeweller setup & competitor set | P0 |
| M2 | Digital presence scorecard: SEO, AEO, social | P0 |
| M3 | Local competitor benchmark (followers, IG handle, 3–6 mo activity) | P0 |
| M4 | Content analysis: photo shoots, synthetic/AI content, grid layout | P0 |
| M5 | Seasonal forecast (12 months) | P0 |
| M6 | Digital-to-footfall funnel | P1 |
| M7 | Sales pitch mode + PDF export | P0 |
| M8 | Rule-based recommendations | P1 |

**Out of scope:** billing/subscriptions, mobile app, POS integration, paid ads integration, backlinks/domain authority, auto-posting, review sentiment, WhatsApp delivery, roles beyond one admin login + read-only share link.

### Main screen (wireframe from PDF)
Header filter bar: jeweller selector · radius (default 10 km) · period (last 6 mo) · **Pitch mode** button.
4 KPI tiles: Digital Presence Score (/100) · Local search rank (#x of N) · AI answer share of voice (%) · Posting consistency (/wk).
Middle: competitor benchmark table (Jeweller, IG handle, Followers, Posts 6m, Eng %, Score) + radar (SEO / AEO / Social / Content: client vs market).
Bottom: Instagram grid client vs top competitor · Seasonal forecast bars (next 12 mo) · Digital→footfall funnel (Reach → Engaged → Intent actions → Store visits).

### M1 Setup
- Brand profile: name, website, Instagram, Facebook, GBP link, store address(es) with map pin.
- Competition radius per store (default 10 km). Auto-suggest competitors via Google Places (jewellery store in radius); admin confirms/edits. 5–10 per jeweller.
- Brands stored once, reusable as competitor for many clients.

### M2 Scorecard — three pillars, each 0–100, percentile vs local set
- **SEO:** GBP rating, review count/growth, photos, categories, hours, completeness; local rank for jewellery queries (geo grid P1); website mobile PageSpeed, title/H1, LocalBusiness/Product schema, sitemap, HTTPS, indexed pages.
- **AEO:** ~25 buyer prompts (Appendix A) on ≥2 AI engines; mention rate, position, cited source; FAQ/structured data; NAP consistency.
- **Social:** followers, growth, posts in 90/180 days, posts/week, format mix (reel/carousel/image), avg likes & comments, engagement rate, top posts. Instagram first; FB/YouTube P2.
- Weights in config: SEO 33 / AEO 33 / Social 34. Methodology page shows formula.

### M3 Competitor benchmark
- Table: store, IG handle (clickable), followers, posts last 3/6 months (toggle), posts/week, engagement rate, GBP rating + reviews, AEO share of voice, overall score.
- Activity history: per-brand calendar heat strip over 3–6 months; flag gaps ≥14 days.
- Sort/filter; highlight ahead/behind competitor median. Snapshot follower counts from day one.

### M4 Content analysis (vision model on last 30–50 posts, cached per post)
- Shoot quality label: studio/pro shoot, in-store phone, flat lay, customer/UGC, festive creative, reel. Share of pro shoots.
- Synthetic content: "likely synthetic" + confidence, manual override, never stated as fact in client-facing pitches.
- Grid: latest 12 posts as 3×4 grid, client vs competitor side by side; cohesion score (palette, pattern, variety).
- Caption/CTA: language (English/Hindi/Hinglish), CTA, hashtags, product/offer mention.
- What works: top 5 posts by engagement + which tags correlate with engagement.

### M5 Seasonal forecast
- Next 12 months of demand moments (Appendix B), each with date, demand level, recommended content start date.
- Seasonality index from 5 yrs Google Trends (gold jewellery, bridal jewellery, diamond ring, gold coin…) by state/city.
- Plan view: upcoming peaks vs client & competitor posting in the same window last year.
- Per peak: 3 content themes + posting rhythm. Festival dates in an editable DB table, not hard-coded.

### M6 Footfall funnel (P1)
Reach (IG insights) → Intent actions (GBP calls, directions, website clicks) → Store visits (manual weekly walk-in entry; QR P2).
**Honesty rule:** anything not real client data shows a visible **"Illustrative data"** label, including in PDFs.

### M7 Pitch mode
Guided flow: pick prospect, locality, competitor set → clean read-only view. Shows rank per pillar, 3 biggest gaps vs local median, 3 quick wins. **Anonymise toggle** (Competitor A/B/C). Branded PDF export + expiring share link. Works on tablet/phone landscape.

### M8 Recommendations (rule-based)
e.g. posts/week < median → recommend cadence; peak < 6 weeks away & no festive creatives → start campaign; GBP photos < median → upload target. Each shows its triggering data. LLM may reword, never invent numbers.

## Data sources
| Data | Preferred | Fallback |
|---|---|---|
| Instagram | Graph API Business Discovery (KYU-owned business account) | Manual entry / approved vendor |
| GBP / places | Google Places API; GBP Performance API (with client permission) | Manual CSV |
| Website health | PageSpeed Insights API + HTML fetch | Manual |
| Local rank | SERP API with location (3×3 geo grid P1) | Single-point rank |
| AEO | Prompt panel on ≥2 AI engine APIs, each prompt ×3, averaged | Manual sample of 10 |
| Seasonality | Google Trends, 5 yrs | Manual export |
| Footfall | Manual entry / QR / offer code | Illustrative, labelled |

**Compliance:** official APIs only, no scraping behind logins, public business info only, show "data unavailable since [date]" instead of silently estimating.

## Metric definitions
- Engagement rate = (likes + comments) / followers, avg over last 30 posts.
- Posts per week = posts in window / weeks in window. Activity gap = ≥14 days with no post.
- AEO share of voice = brand mentions / total mentions of all brands in set (%). Mention position = avg list position when mentioned.
- Local rank = avg organic + map-pack position across queries / grid points.
- Pillar sub-score = percentile in local set, 0–100. Digital Presence Score = weighted avg of pillars.
- Grid cohesion = 0–100 from vision model over latest 12 posts. Seasonality index = period interest / 5-yr avg.

## Architecture (proposed; Karigaar uses FastAPI + Postgres)
- Frontend: React, responsive, charts (radar, bar, timeline).
- Backend: FastAPI, Postgres, scheduler (cron or Celery/Redis). Weekly refresh + manual refresh max 1/day/brand; raw payload + run ID stored.
- AI: vision model for post tagging; text model for AEO parsing & recommendation wording; cache by post/prompt ID.
- Observability: per-run API call/cost/failure log, cost cap per run.
- Entities: Brand, Store, CompetitorLink, Channel, MetricSnapshot, Post, PostAnalysis, AEOPrompt/AEORun/AEOResult, SeasonEvent, TrendSeries, FootfallEntry, Report.

## Non-functional
- Every number shows source + capture time (hover / drawer).
- Dashboard loads < 3 s from stored snapshots; no live third-party calls on page load.
- Failed source degrades gracefully.
- Admin login; read-only share links with unguessable expiring tokens; API keys in env secrets.
- Branding: Midnight Navy, Metallic Gold, Warm Ivory; Poppins font.
- PDF export matches on-screen numbers exactly.

## Acceptance criteria (full POC)
- PKB + ≥5 local competitors with real follower counts & IG handles.
- 3/6-month post counts with working toggle.
- SEO/AEO/Social sub-scores for every brand + methodology page.
- AEO: ≥20 prompts on ≥2 engines, share of voice per brand.
- Content tags on latest 30 posts per brand; grid view PKB vs one competitor.
- Seasonal forecast: 12 months, start-content dates, ≥3 themes per peak.
- Pitch PDF in < 2 min setup, anonymise toggle works.
- Source + capture time on every metric; non-real data labelled "Illustrative data".
- No scraping behind logins; keys as secrets; share links expire.

## PDF delivery plan (3 weeks) vs our deadline (tomorrow)
PDF: W1 foundation + IG/Google connectors; W2 scorecard, benchmark, content pipeline, AEO; W3 forecast, footfall, pitch/PDF, recs, QA.
**For tomorrow's review**, proposed: a clickable front-end demo of the full main screen + pitch mode with
"search any jeweller" entry, PKB pre-loaded, competitor data seeded and clearly labelled illustrative where not real,
seasonal calendar seeded from Appendix B. Real API connectors follow in the POC weeks.

## Open questions for Kim (from PDF §15 + chat)
- PKB store addresses, Facebook, GBP link (website + IG given).
- Will PKB connect its own Instagram / GBP for real reach & actions?
- Demo locality & radius; who picks the competitor set?
- Named competitors OK in demo, or anonymised by default?
- API/AI budget ceiling and who owns the keys?
- Hosting location; reviewer on KYU side?
- Hinglish UI copy or English only?
- Karigaar / KYU logo file?
- Confirm the final brand name: "KYU Audit for Jewellery Brands" vs "Karigaar Market Intelligence".

## Appendix A — AEO prompt groups (~25 total, [area]/[city] per jeweller, stored in DB)
Discovery (best jewellers in [area]…), Occasion (bridal jewellery in [city], Dhanteras shopping…), Product (diamond rings, lightweight daily-wear, gold coins/bars), Trust (BIS hallmark, good reviews, transparent making charges), Brand ([jeweller] reviews, [jeweller] vs [competitor]).

## Appendix B — Seasonal moments (verify dates; lunar calendar)
| Moment | Lead time |
|---|---|
| Wedding seasons (multiple) | 8–12 wks |
| Akshaya Tritiya | 4–6 wks |
| Dhanteras & Diwali | 6–8 wks |
| Navratri & Dussehra | 4–6 wks |
| Karwa Chauth | 3–4 wks |
| Raksha Bandhan | 3–4 wks |
| Regional new year/harvest (Gudi Padwa, Ugadi, Pongal, Onam) | 3–4 wks |
| Valentine's Day, Mother's Day | 3–4 wks |
| Gold price dips/spikes (P2) | Reactive |
