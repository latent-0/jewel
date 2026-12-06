# KYU Audit for Jewellery Brands (demo)

Clickable front-end demo of the jewellery market-intelligence dashboard scoped in [REQUIREMENTS.md](REQUIREMENTS.md).
Static HTML/CSS/JS, no build step.

## Run
```
python -m http.server 5173
```
Open http://localhost:5173 (or open `index.html` directly).

## What's in it
- **Search any jeweller**: PKB Jewellers is pre-loaded; any other name gets a flagged illustrative audit.
- **Dashboard**: Digital Presence Score, local search rank, AI-answer share of voice, posting consistency; sortable competitor benchmark; SEO/AEO/Social/Content radar; 3/6-month activity heat strip with gap flags; content mix, Instagram grid comparison, synthetic-content flags; 12-month demand index + upcoming festive/wedding moments with content start dates and themes; footfall funnel with manual walk-in entry; rule-based recommendations.
- **Pitch mode**: pillar ranks, 3 biggest gaps vs local median, 3 quick wins, anonymise toggle, Export PDF (browser print), copy share link.
- **Methodology** page with scoring formula, metric definitions, AEO prompt panel.

## Data honesty
Real today: PKB name, address, Instagram followers (60K) and post count (976), captured 06 Dec 2026. Hover any number for its source.
Everything else is **illustrative** and labelled as such. Competitors are `Sample Jeweller A–F` placeholders until KYU confirms the real local set.
Festival dates for 2027 are approximate (lunar calendar) and must be verified before client use.

## Files
- `js/data.js`: brands, seeded illustrative metrics, seasonal events, AEO prompts, weights. Replace with connector output in the POC.
- `js/app.js`: scoring engine, recommendations, views, router.
- `css/styles.css`: Karigaar/KYU styling (navy, gold, ivory, Poppins).
