/* Illustrative-data generator and shared constants.
 * Live numbers come from the API (/api/audit). This file only fills gaps when the viewer turns on
 * "Fill gaps with illustrative data", and powers the no-login preview of an unknown jeweller.
 * Every value produced here is labelled "Illustrative data" in the UI. */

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
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const METRIC_KEYS = [
  "followers", "followerGrowth90", "posts3m", "posts6m", "engagement", "gbpRating", "gbpReviews", "gbpReviewGrowth",
  "gbpPhotos", "gbpComplete", "localRank", "pagespeed", "schema", "napConsistent", "aeoShare", "aeoPosition",
  "formatMix", "contentMix", "syntheticShare", "gridCohesion", "ctaRate", "festivePosts", "activity", "funnel",
];

function illustrativeMetrics(name) {
  const r = rng(hashStr(name.toLowerCase()));
  const followers = Math.round(between(r, 4000, 140000) / 100) * 100;
  const ppw = between(r, 0.8, 6.5);
  const posts6m = Math.round(ppw * 26);
  const reel = between(r, 0.15, 0.6), carousel = between(r, 0.1, 0.35), image = Math.max(0.05, 1 - reel - carousel);
  const ft = reel + carousel + image;
  const mix = { studio: between(r, 0.1, 0.55), instore: between(r, 0.05, 0.3), flatlay: between(r, 0.05, 0.25), ugc: between(r, 0.02, 0.15), festive: between(r, 0.05, 0.25) };
  const ct = Object.values(mix).reduce((a, b) => a + b);
  const activity = [];
  let gap = 0;
  for (let w = 0; w < 26; w++) {
    if (gap > 0) { activity.push(0); gap--; continue; }
    if (r() < 0.06 + (6.5 - ppw) * 0.02) { gap = Math.floor(between(r, 1, 4)); activity.push(0); continue; }
    activity.push(Math.max(0, Math.round(ppw + between(r, -1.5, 1.5))));
  }
  const reach = Math.round(followers * between(r, 2.5, 6));
  const engaged = Math.round(reach * between(r, 0.04, 0.09));
  const intent = Math.round(engaged * between(r, 0.05, 0.12));
  return {
    distanceKm: +between(r, 0.3, 9.5).toFixed(1),
    m: {
      followers, followerGrowth90: +between(r, -1, 9).toFixed(1),
      posts3m: Math.round(posts6m * between(r, 0.42, 0.6)), posts6m,
      engagement: +between(r, 0.4, 4.2).toFixed(2),
      gbpRating: +between(r, 3.9, 4.9).toFixed(1), gbpReviews: Math.round(between(r, 60, 2400)),
      gbpReviewGrowth: Math.round(between(r, 2, 60)), gbpPhotos: Math.round(between(r, 15, 420)),
      gbpComplete: Math.round(between(r, 55, 100)), localRank: +between(r, 1.5, 14).toFixed(1),
      pagespeed: Math.round(between(r, 22, 92)), schema: r() > 0.55, napConsistent: r() > 0.4,
      aeoShare: +between(r, 1, 24).toFixed(1), aeoPosition: +between(r, 1.4, 6).toFixed(1),
      formatMix: { reel: reel / ft, carousel: carousel / ft, image: image / ft },
      contentMix: Object.fromEntries(Object.entries(mix).map(([k, v]) => [k, v / ct])),
      syntheticShare: +between(r, 0, 0.35).toFixed(2), gridCohesion: Math.round(between(r, 35, 92)),
      ctaRate: +between(r, 0.1, 0.8).toFixed(2), festivePosts: Math.round(between(r, 2, 28)), activity,
      funnel: { reach, engaged, intent, visits: Math.round(intent * between(r, 0.25, 0.5)) },
    },
  };
}

// Offline preview payload for a jeweller that is not in the index (no login, nothing stored).
function previewPayload(name) {
  const fake = (n, isClient) => ({ id: slugify(n), name: n, handle: "@" + slugify(n).replace(/-/g, "_"), is_client: isClient,
    is_sample: !isClient, store: { locality: "Chickpet", city: "Bengaluru", state: "Karnataka" }, distance_km: isClient ? 0 : null, m: {}, src: {}, categories: [] });
  return {
    preview: true,
    client: fake(name, true),
    competitors: ["A", "B", "C", "D", "E", "F"].map((l) => fake("Sample Jeweller " + l, false)),
    season_events: [], trend: { real: false, series: [] }, footfall: [], weights: { seo: 33, aeo: 33, social: 34 }, aeo_prompts: [],
  };
}

const CT_COLORS = { studio: "#16130f", instore: "#7a7266", flatlay: "#a8741c", ugc: "#2e6b4f", festive: "#b8321e" };
const CT_LABEL = { studio: "Studio shoot", instore: "In-store phone", flatlay: "Flat lay", ugc: "Customer / UGC", festive: "Festive creative" };

const SOURCE_HINT = {
  followers: "Instagram Graph API", followerGrowth90: "KYU follower snapshots", posts3m: "Instagram Graph API", posts6m: "Instagram Graph API",
  posts: "Instagram Graph API", postsPerWeek: "Instagram Graph API", engagement: "Instagram Graph API", gbpRating: "Google Places API",
  gbpReviews: "Google Places API", gbpReviewGrowth: "KYU review snapshots", gbpPhotos: "Google Places API", gbpComplete: "Google Places API",
  localRank: "SerpAPI local results", pagespeed: "PageSpeed Insights API", schema: "Website check", napConsistent: "Website vs Google profile",
  aeoShare: "AEO prompt panel", aeoPosition: "AEO prompt panel", gridCohesion: "Vision model", proShare: "Vision model",
  syntheticShare: "Vision model", contentMix: "Vision model", formatMix: "Instagram Graph API", ctaRate: "Instagram captions",
  festivePosts: "Instagram captions", activity: "Instagram Graph API", funnel: "Instagram Insights / GBP Performance (needs client access)",
  score: "KYU scoring engine",
};
