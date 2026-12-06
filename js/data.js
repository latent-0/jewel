/* KYU Audit for Jewellery Brands — demo data layer.
 * REAL values carry src + date. Everything else is ILLUSTRATIVE and is labelled in the UI.
 * Swap illustrative values for connector output (Instagram Graph, Places, PageSpeed, SERP, AEO runs, Trends)
 * when the POC data pipeline is built. */

const CAPTURED = "06 Dec 2026";

// Deterministic RNG so the same jeweller name always shows the same illustrative audit.
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed || 1;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const between = (r, lo, hi) => lo + r() * (hi - lo);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function genBrand(name, opts = {}) {
  const r = rng(hashStr(name.toLowerCase()));
  const followers = Math.round(between(r, 4000, 140000) / 100) * 100;
  const postsPerWeek = +between(r, 0.8, 6.5).toFixed(1);
  const posts6m = Math.round(postsPerWeek * 26);
  const reel = between(r, 0.15, 0.6), carousel = between(r, 0.1, 0.35);
  const image = Math.max(0.05, 1 - reel - carousel);
  const tot = reel + carousel + image;
  const studio = between(r, 0.1, 0.55), instore = between(r, 0.05, 0.3), flat = between(r, 0.05, 0.25),
        ugc = between(r, 0.02, 0.15), festive = between(r, 0.05, 0.25);
  const ct = studio + instore + flat + ugc + festive;
  // 26 weeks of posting activity, with occasional gaps
  const activity = [];
  let gapLeft = 0;
  for (let w = 0; w < 26; w++) {
    if (gapLeft > 0) { activity.push(0); gapLeft--; continue; }
    if (r() < 0.06 + (6.5 - postsPerWeek) * 0.02) { gapLeft = Math.floor(between(r, 1, 4)); activity.push(0); continue; }
    activity.push(Math.max(0, Math.round(postsPerWeek + between(r, -1.5, 1.5))));
  }
  return {
    id: opts.id || slug(name),
    name,
    handle: opts.handle || "@" + slug(name).replace(/-/g, "_"),
    website: opts.website || null,
    locality: opts.locality || "Chickpet, Bengaluru",
    city: opts.city || "Bengaluru",
    state: opts.state || "Karnataka",
    distanceKm: opts.distanceKm ?? +between(r, 0.3, 9.5).toFixed(1),
    isClient: !!opts.isClient,
    illustrative: true,
    real: {},
    m: {
      followers,
      followerGrowth90: +between(r, -1, 9).toFixed(1),
      posts3m: Math.round(posts6m * between(r, 0.42, 0.6)),
      posts6m,
      postsPerWeek,
      engagement: +between(r, 0.4, 4.2).toFixed(2),
      gbpRating: +between(r, 3.9, 4.9).toFixed(1),
      gbpReviews: Math.round(between(r, 60, 2400)),
      gbpReviewGrowth: Math.round(between(r, 2, 60)),
      gbpPhotos: Math.round(between(r, 15, 420)),
      gbpComplete: Math.round(between(r, 55, 100)),
      localRank: +between(r, 1.5, 14).toFixed(1),
      pagespeed: Math.round(between(r, 22, 92)),
      schema: r() > 0.55,
      napConsistent: r() > 0.4,
      aeoShare: +between(r, 1, 24).toFixed(1),
      aeoPosition: +between(r, 1.4, 6).toFixed(1),
      formatMix: { reel: reel / tot, carousel: carousel / tot, image: image / tot },
      contentMix: { studio: studio / ct, instore: instore / ct, flatlay: flat / ct, ugc: ugc / ct, festive: festive / ct },
      syntheticShare: +between(r, 0, 0.35).toFixed(2),
      gridCohesion: Math.round(between(r, 35, 92)),
      captionLang: { English: between(r, 0.4, 0.9) },
      ctaRate: +between(r, 0.1, 0.8).toFixed(2),
      festiveLastYear: Math.round(between(r, 2, 28)),
      activity,
      funnel: { reach: Math.round(followers * between(r, 2.5, 6)), engaged: 0, intent: 0, visits: 0 },
    },
  };
}

function finishFunnel(b) {
  const r = rng(hashStr(b.name + "funnel"));
  const f = b.m.funnel;
  f.engaged = Math.round(f.reach * between(r, 0.04, 0.09));
  f.intent = Math.round(f.engaged * between(r, 0.05, 0.12));
  f.visits = Math.round(f.intent * between(r, 0.25, 0.5));
  return b;
}

// ---- Worked example: PKB Jewellers (real facts where we have them) ----
function makePKB() {
  const b = genBrand("PKB Jewellers", {
    id: "pkb", handle: "@pkbjewellers", website: "pkbjewellers.com", isClient: true, distanceKm: 0,
  });
  b.fullName = "Panchkesari Badera Jewellers";
  b.address = "No 10, A S Char Street, BVK Iyengar Road, Chickpet, Bengaluru 560053";
  b.since = 1950;
  b.categories = ["Traditional gold", "Diamond", "Temple jewellery", "Victorian & antique", "Bridal"];
  b.m.followers = 60000;
  b.m.totalPosts = 976;
  b.real = {
    followers: { src: "Instagram public profile (@pkbjewellers)", date: CAPTURED },
    totalPosts: { src: "Instagram public profile (@pkbjewellers)", date: CAPTURED },
    name: { src: "pkbjewellers.com", date: CAPTURED },
    address: { src: "pkbjewellers.com/contact-us", date: CAPTURED },
  };
  return finishFunnel(b);
}

// Competitor set: placeholders until KYU confirms the real Places-suggested set inside the radius.
const COMPETITOR_NAMES = [
  "Sample Jeweller A", "Sample Jeweller B", "Sample Jeweller C",
  "Sample Jeweller D", "Sample Jeweller E", "Sample Jeweller F",
];

const BRANDS = {};
function registerBrand(b) { BRANDS[b.id] = b; return b; }
registerBrand(makePKB());
COMPETITOR_NAMES.forEach((n) => registerBrand(finishFunnel(genBrand(n))));

// Any jeweller typed into search gets an illustrative audit against the same local set.
function getOrCreateBrand(query) {
  const q = query.trim();
  const hit = Object.values(BRANDS).find(
    (b) => b.name.toLowerCase() === q.toLowerCase() || b.handle.toLowerCase() === q.toLowerCase().replace(/^@?/, "@") || b.id === slug(q)
  );
  if (hit) return hit;
  const b = finishFunnel(genBrand(q, { isClient: true, distanceKm: 0 }));
  b.notIndexed = true;
  return registerBrand(b);
}

function competitorsFor(client) {
  return COMPETITOR_NAMES.map((n) => BRANDS[slug(n)]).filter((b) => b.id !== client.id);
}

// ---- Seasonal forecast (Appendix B). Lunar dates are APPROXIMATE: verify before demo. ----
// Month index: seasonality index = month interest / 5-yr average (illustrative until Google Trends pull).
const SEASON_INDEX = [
  { m: "Dec 26", v: 1.05 }, { m: "Jan 27", v: 1.12 }, { m: "Feb 27", v: 1.18 }, { m: "Mar 27", v: 0.86 },
  { m: "Apr 27", v: 1.22 }, { m: "May 27", v: 1.34 }, { m: "Jun 27", v: 0.92 }, { m: "Jul 27", v: 0.71 },
  { m: "Aug 27", v: 0.96 }, { m: "Sep 27", v: 0.94 }, { m: "Oct 27", v: 1.62 }, { m: "Nov 27", v: 1.41 },
];

const SEASON_EVENTS = [
  { name: "Winter wedding season", date: "2027-01-20", end: "2027-03-05", level: "High", lead: 10,
    themes: ["Bridal trousseau edit: temple + antique sets", "Real bride features (UGC with consent)", "Making-charge transparency explainer"] },
  { name: "Makar Sankranti / Pongal", date: "2027-01-14", level: "Medium", lead: 3,
    themes: ["Harvest-festival gold coins & lightweight", "Family gifting carousel", "Store visit reel: festive décor"] },
  { name: "Valentine's Day", date: "2027-02-14", level: "Medium", lead: 3,
    themes: ["Diamond solitaire & couple bands", "Under-₹50k gifting grid", "Engraving / personalisation reel"] },
  { name: "Ugadi / Gudi Padwa", date: "2027-04-07", level: "High", lead: 4,
    themes: ["New-year gold purchase muhurat", "Kannada-language festive creative", "Gold coin & bar availability"] },
  { name: "Summer wedding season", date: "2027-04-20", end: "2027-06-15", level: "High", lead: 10,
    themes: ["Heavy bridal necklace close-ups (studio shoot)", "Bride + mother styling series", "Exchange / old-gold offer"] },
  { name: "Akshaya Tritiya", date: "2027-05-09", level: "Very high", lead: 5,
    themes: ["Pre-booking / gold rate lock campaign", "Coins, bars & daily-wear", "Countdown stories + in-store queue reel"] },
  { name: "Mother's Day", date: "2027-05-09", level: "Low", lead: 3,
    themes: ["Lightweight daily-wear gifting", "Three-generation family shoot", "Heritage since-1950 story"] },
  { name: "Raksha Bandhan", date: "2027-08-17", level: "Medium", lead: 3,
    themes: ["Silver & light gold gifting", "Sibling gift guide carousel", "Price-band grid"] },
  { name: "Navratri & Dussehra", date: "2027-10-01", end: "2027-10-10", level: "High", lead: 5,
    themes: ["Nine-day nine-look series", "Temple jewellery feature", "Festive collection launch reel"] },
  { name: "Karwa Chauth", date: "2027-10-18", level: "Medium", lead: 3,
    themes: ["Mangalsutra & bangles edit", "Couple gifting", "Evening-light product shoot"] },
  { name: "Dhanteras & Diwali", date: "2027-10-27", end: "2027-10-29", level: "Very high", lead: 7,
    themes: ["Dhanteras muhurat buying guide", "Coins, utensils & lightweight gold", "Store-visit invitation + offer code (footfall tracking)"] },
  { name: "Winter wedding season (Q4)", date: "2027-11-15", end: "2027-12-15", level: "High", lead: 10,
    themes: ["Bridal consultation booking push", "Diamond & polki sets", "Real-wedding testimonials"] },
];

const AEO_PROMPTS = [
  ["Discovery", "Best jewellers in Chickpet, Bengaluru"], ["Discovery", "Top gold jewellery shops near Avenue Road"],
  ["Discovery", "Which jeweller in Bengaluru has the best collection?"], ["Occasion", "Where to buy bridal jewellery in Bengaluru"],
  ["Occasion", "Best place for wedding gold sets in Chickpet"], ["Occasion", "Jeweller for Dhanteras shopping in Bengaluru"],
  ["Product", "Best place to buy diamond rings in Bengaluru"], ["Product", "Lightweight daily-wear gold jewellery in Chickpet"],
  ["Product", "Gold coins and bars in Bengaluru"], ["Trust", "Which jewellers in Bengaluru are BIS hallmark certified?"],
  ["Trust", "Reliable jewellers in Chickpet with good reviews"], ["Trust", "Jewellers with transparent making charges in Bengaluru"],
  ["Brand", "Is [jeweller] good for bridal jewellery?"], ["Brand", "Reviews of [jeweller] in Bengaluru"],
];

const WEIGHTS = { seo: 33, aeo: 33, social: 34 };
