/* KYU Audit for Jewellery Brands — demo UI (vanilla JS, no build step). */

const $app = document.getElementById("app");
const state = { period: 6, radius: 10, anon: false, sortKey: "score", sortAsc: false };
const TODAY = new Date();

// ---------- helpers ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n).toLocaleString("en-IN");
const compact = (n) => (n >= 100000 ? (n / 100000).toFixed(1) + "L" : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "K" : String(n));
const pct = (x, d = 0) => (x * 100).toFixed(d) + "%";
const median = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const initials = (n) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
const fmtDate = (d) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const daysBetween = (a, b) => Math.round((b - a) / 86400000);
function toast(msg) { const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2600); }

const SOURCE = {
  followers: "Instagram Graph API · Business Discovery", followerGrowth90: "KYU follower snapshots",
  posts: "Instagram Graph API · media timestamps", postsPerWeek: "Instagram Graph API · media timestamps",
  engagement: "Instagram Graph API · last 30 posts", gbpRating: "Google Places API", gbpReviews: "Google Places API",
  gbpPhotos: "Google Places API", gbpComplete: "Google Places API", localRank: "SERP API · local pack",
  pagespeed: "PageSpeed Insights API", aeoShare: "AEO prompt panel · 2 engines × 3 runs", aeoPosition: "AEO prompt panel",
  gridCohesion: "Vision model · latest 12 posts", proShare: "Vision model · last 30–50 posts", syntheticShare: "Vision model (probabilistic)",
  score: "KYU scoring engine (see Methodology)", funnel: "Instagram Insights / GBP Performance / store entry",
};

// A value wrapped with its source + capture time (traceability requirement).
function val(b, key, text) {
  const real = b.real && b.real[key];
  const title = real ? `Source: ${real.src} · Captured ${real.date}` : `Illustrative data · will come from ${SOURCE[key] || "KYU pipeline"} · ${CAPTURED}`;
  return `<span data-src class="${real ? "real" : ""}" title="${esc(title)}">${text}</span>`;
}
const illus = `<span class="badge-illus" title="Sample numbers, not real client data">Illustrative data</span>`;

// ---------- metrics & scoring ----------
function metric(b, key) {
  const m = b.m;
  switch (key) {
    case "posts": return state.period === 3 ? m.posts3m : m.posts6m;
    case "postsPerWeek": return +(state.period === 3 ? m.posts3m / 13 : m.posts6m / 26).toFixed(1);
    case "proShare": return m.contentMix.studio;
    case "reelShare": return m.formatMix.reel;
    default: return m[key];
  }
}
const PILLARS = {
  seo: [["gbpRating", 1], ["gbpReviews", 1], ["gbpPhotos", 1], ["gbpComplete", 1], ["localRank", -1], ["pagespeed", 1]],
  aeo: [["aeoShare", 1], ["aeoPosition", -1]],
  social: [["followers", 1], ["followerGrowth90", 1], ["postsPerWeek", 1], ["engagement", 1]],
  content: [["gridCohesion", 1], ["proShare", 1]],
};
const PILLAR_LABEL = { seo: "SEO", aeo: "AEO", social: "Social", content: "Content" };

function percentile(b, set, key, dir) {
  const bv = metric(b, key), others = set.filter((x) => x !== b);
  if (!others.length) return 50;
  let better = 0, tie = 0;
  others.forEach((o) => { const d = dir * (bv - metric(o, key)); if (d > 0) better++; else if (d === 0) tie++; });
  return ((better + tie * 0.5) / others.length) * 100;
}
function computeScores(set) {
  const out = {};
  set.forEach((b) => {
    const s = {};
    for (const p in PILLARS) s[p] = Math.round(PILLARS[p].reduce((a, [k, d]) => a + percentile(b, set, k, d), 0) / PILLARS[p].length);
    s.score = Math.round((s.seo * WEIGHTS.seo + s.aeo * WEIGHTS.aeo + s.social * WEIGHTS.social) / (WEIGHTS.seo + WEIGHTS.aeo + WEIGHTS.social));
    out[b.id] = s;
  });
  return out;
}
function rankOf(b, set, fn, asc = false) {
  const sorted = [...set].sort((x, y) => (asc ? fn(x) - fn(y) : fn(y) - fn(x)));
  return sorted.indexOf(b) + 1;
}

function context(client) {
  let comps = competitorsFor(client).filter((c) => c.distanceKm <= state.radius);
  // Never benchmark against an empty set: fall back to the 3 nearest jewellers.
  const fallback = comps.length < 3;
  if (fallback) comps = [...competitorsFor(client)].sort((a, b) => a.distanceKm - b.distanceKm).slice(0, 3);
  const set = [client, ...comps];
  const scores = computeScores(set);
  const med = (key) => median(comps.map((c) => metric(c, key)));
  const label = (b) => {
    if (b === client || !state.anon) return b.name;
    return "Competitor " + String.fromCharCode(65 + comps.indexOf(b));
  };
  const handle = (b) => (b === client || !state.anon ? b.handle : "@hidden");
  const scope = fallback ? `${comps.length} nearest jewellers (fewer than 3 within ${state.radius} km)` : `${comps.length} competitors within ${state.radius} km`;
  return { client, comps, set, scores, med, label, handle, scope };
}

// ---------- recommendations (rule-based, M8) ----------
function nextPeaks(limit = 99) {
  return SEASON_EVENTS.map((e) => {
    const date = new Date(e.date + "T00:00:00");
    const start = new Date(date - e.lead * 7 * 86400000);
    return { ...e, dateObj: date, start, daysToStart: daysBetween(TODAY, start), daysTo: daysBetween(TODAY, date) };
  }).filter((e) => e.daysTo >= -3).sort((a, b) => a.dateObj - b.dateObj).slice(0, limit);
}

function recommendations(ctx) {
  const { client: c, med } = ctx;
  const recs = [];
  const ppw = metric(c, "postsPerWeek"), mPpw = med("postsPerWeek");
  if (ppw < mPpw) recs.push({ gap: (mPpw - ppw) / mPpw, title: `Lift posting to ${Math.ceil(mPpw)}+ posts a week`,
    body: "Consistency is the cheapest visibility lever. Lock a weekly calendar: 2 reels, 1 carousel, 1 product still.",
    why: `You post ${ppw}/wk; local median is ${mPpw.toFixed(1)}/wk (last ${state.period} months).` });
  const peak = nextPeaks().find((p) => p.daysTo > 0 && p.daysToStart < 42 && /High|Very/.test(p.level));
  const mFest = med("festiveLastYear");
  if (peak && c.m.festiveLastYear <= mFest) recs.push({ gap: 0.9, title: `Start the ${peak.name} campaign now`,
    body: `Content should start by ${fmtDate(peak.start)} (${peak.lead} weeks ahead). Lead with: ${peak.themes[0]}.`,
    why: `${peak.name} on ${fmtDate(peak.dateObj)}. You posted ${c.m.festiveLastYear} festive creatives last season vs median ${Math.round(mFest)}.` });
  const ph = c.m.gbpPhotos, mPh = med("gbpPhotos");
  if (ph < mPh) recs.push({ gap: (mPh - ph) / mPh, title: `Add ${Math.round(mPh - ph + 20)} photos to Google Business Profile`,
    body: "Store front, counters, bridal sets on model, staff. Listings with more photos win more direction requests.",
    why: `Your GBP has ${ph} photos; local median is ${Math.round(mPh)}.` });
  const sov = c.m.aeoShare, mSov = med("aeoShare");
  if (sov < mSov) recs.push({ gap: (mSov - sov) / mSov, title: "Get named in AI answers (AEO)",
    body: "Publish an FAQ page (hallmarking, making charges, bridal consultation), add LocalBusiness + Product schema, keep NAP identical everywhere.",
    why: `You appear in ${sov}% of AI answer mentions; local median is ${mSov.toFixed(1)}%.` });
  if (!c.m.schema) recs.push({ gap: 0.4, title: "Add structured data to the website",
    body: "LocalBusiness, Product and FAQ schema help both Google and AI engines cite the store.", why: "No LocalBusiness/Product schema detected." });
  if (c.m.pagespeed < 50) recs.push({ gap: (50 - c.m.pagespeed) / 50, title: "Fix mobile site speed",
    body: "Compress hero images and defer scripts. Most jewellery searches are on phones.", why: `Mobile PageSpeed score is ${c.m.pagespeed}/100.` });
  const er = c.m.engagement, mEr = med("engagement");
  if (er < mEr) recs.push({ gap: (mEr - er) / mEr, title: "Shift the mix toward reels and real customers",
    body: "Try-on reels, bride stories and in-store moments out-engage plain product stills.",
    why: `Engagement ${er}% vs local median ${mEr.toFixed(2)}%; reels are ${pct(c.m.formatMix.reel)} of your posts.` });
  const rg = c.m.gbpReviewGrowth, mRg = med("gbpReviewGrowth");
  if (rg < mRg) recs.push({ gap: (mRg - rg) / mRg, title: "Ask for Google reviews at the billing counter",
    body: "A QR card at billing doubles as a footfall signal (offer code redemption).", why: `+${rg} reviews in 90 days vs median +${Math.round(mRg)}.` });
  return recs.sort((a, b) => b.gap - a.gap);
}

const GAP_METRICS = [
  ["followers", 1, "Instagram followers", (v) => compact(v)], ["postsPerWeek", 1, "Posts per week", (v) => (+v).toFixed(1)],
  ["engagement", 1, "Engagement rate", (v) => (+v).toFixed(2) + "%"], ["gbpReviews", 1, "Google reviews", (v) => fmt(Math.round(v))],
  ["gbpRating", 1, "Google rating", (v) => (+v).toFixed(1) + "★"], ["gbpPhotos", 1, "GBP photos", (v) => Math.round(v)],
  ["localRank", -1, "Avg local search position", (v) => "#" + (+v).toFixed(1)], ["aeoShare", 1, "AI answer share of voice", (v) => (+v).toFixed(1) + "%"],
  ["pagespeed", 1, "Mobile site speed", (v) => Math.round(v) + "/100"], ["gridCohesion", 1, "Grid cohesion", (v) => Math.round(v) + "/100"],
];
function biggestGaps(ctx, n = 3) {
  return GAP_METRICS.map(([k, d, label, f]) => {
    const v = metric(ctx.client, k), m = ctx.med(k);
    return { k, label, d, v: f(v), m: f(m), gap: m ? (d * (v - m)) / Math.abs(m) : 0 };
  }).filter((g) => g.gap < 0).sort((a, b) => a.gap - b.gap).slice(0, n);
}

// ---------- charts ----------
function radarSVG(ctx) {
  const axes = ["seo", "aeo", "social", "content"], size = 260, c = size / 2, R = 95;
  const pt = (i, v) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / axes.length; return [c + Math.cos(a) * R * v / 100, c + Math.sin(a) * R * v / 100]; };
  const poly = (vals) => vals.map((v, i) => pt(i, v).join(",")).join(" ");
  const cs = ctx.scores[ctx.client.id];
  const mk = axes.map((a) => median(ctx.comps.map((b) => ctx.scores[b.id][a])));
  let g = "";
  [25, 50, 75, 100].forEach((r) => (g += `<polygon points="${poly(axes.map(() => r))}" fill="none" stroke="#e6dfcf"/>`));
  axes.forEach((a, i) => {
    const [x, y] = pt(i, 100), [lx, ly] = pt(i, 122);
    g += `<line x1="${c}" y1="${c}" x2="${x}" y2="${y}" stroke="#e6dfcf"/>`;
    g += `<text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11.5" fill="#1a2238" font-weight="600">${PILLAR_LABEL[a]}</text>`;
  });
  g += `<polygon points="${poly(mk)}" fill="rgba(11,27,63,.12)" stroke="#0b1b3f" stroke-width="2"/>`;
  g += `<polygon points="${poly(axes.map((a) => cs[a]))}" fill="rgba(201,151,74,.25)" stroke="#c9974a" stroke-width="2.5"/>`;
  return `<svg viewBox="-20 -10 ${size + 40} ${size + 20}" width="100%" style="max-height:290px">${g}</svg>
    <div class="legend" style="justify-content:center"><span><i style="background:#c9974a"></i>${esc(ctx.client.name)}</span><span><i style="background:#0b1b3f"></i>Local median</span></div>`;
}

function seasonSVG() {
  const W = 560, H = 200, pad = 26, bw = (W - pad * 2) / SEASON_INDEX.length, max = 1.8;
  let g = "";
  const y1 = H - pad - (1 / max) * (H - pad * 2);
  SEASON_INDEX.forEach((s, i) => {
    const h = (s.v / max) * (H - pad * 2), x = pad + i * bw + 4, y = H - pad - h;
    const fill = s.v >= 1.3 ? "#c9974a" : s.v >= 1 ? "#e8d3ad" : "#efe7d6";
    g += `<rect x="${x}" y="${y}" width="${bw - 8}" height="${h}" rx="3" fill="${fill}"><title>${s.m}: index ${s.v.toFixed(2)} (illustrative until Google Trends pull)</title></rect>`;
    g += `<text x="${x + (bw - 8) / 2}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#6b7285">${s.m.split(" ")[0]}</text>`;
    g += `<text x="${x + (bw - 8) / 2}" y="${y - 4}" text-anchor="middle" font-size="9.5" fill="#1a2238">${s.v.toFixed(2)}</text>`;
  });
  g += `<line x1="${pad}" x2="${W - pad}" y1="${y1}" y2="${y1}" stroke="#0b1b3f" stroke-dasharray="4 3"/><text x="${W - pad}" y="${y1 - 4}" text-anchor="end" font-size="10" fill="#0b1b3f">1.0 = normal</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%">${g}</svg>`;
}

const CT_COLORS = { studio: "#0b1b3f", instore: "#4a5f93", flatlay: "#c9974a", ugc: "#2f8f5b", festive: "#b5523b" };
const CT_LABEL = { studio: "Studio shoot", instore: "In-store phone", flatlay: "Flat lay", ugc: "Customer / UGC", festive: "Festive creative" };
function igGrid(b) {
  const r = rng(hashStr(b.name + "grid"));
  const entries = Object.entries(b.m.contentMix);
  let tiles = "";
  for (let i = 0; i < 12; i++) {
    let x = r(), pick = entries[0][0];
    for (const [k, v] of entries) { if ((x -= v) <= 0) { pick = k; break; } pick = k; }
    const reel = r() < b.m.formatMix.reel;
    const synthetic = r() < b.m.syntheticShare;
    tiles += `<div style="background:${CT_COLORS[pick]};opacity:${0.72 + r() * 0.28}" title="${CT_LABEL[pick]}${reel ? " · reel" : ""}${synthetic ? " · likely synthetic" : ""}">${reel ? "▶ " : ""}${CT_LABEL[pick].split(" ")[0]}${synthetic ? "<br>AI?" : ""}</div>`;
  }
  return `<div class="ig">${tiles}</div>`;
}

// ---------- views ----------
function viewHome() {
  $app.innerHTML = `
  <section class="hero">
    <div class="eyebrow">KYU Audit for Jewellery Brands</div>
    <h1>Type any jeweller.<br>See everything about them online.</h1>
    <p>SEO, AI-answer visibility, Instagram, content style and the season ahead, benchmarked against jewellers in the same locality, built to turn digital activity into store footfall.</p>
    <div class="search">
      <span class="icon">⌕</span>
      <input id="q" autocomplete="off" placeholder="Search a jeweller, e.g. PKB Jewellers or @pkbjewellers" />
      <button id="go">Run audit</button>
      <div class="suggest" id="sug" hidden></div>
    </div>
    <div class="chips">
      <button class="chip" data-q="PKB Jewellers">PKB Jewellers · Chickpet, Bengaluru</button>
      <button class="chip" data-q="Sample Jeweller C">Sample Jeweller C</button>
    </div>
    <div class="features">
      <div class="feature"><b>Digital presence score</b><span>SEO, AEO and social, scored against the local competitor set.</span></div>
      <div class="feature"><b>Local benchmark</b><span>Followers, handles and 3–6 months of activity for every jeweller in the radius.</span></div>
      <div class="feature"><b>Content & season</b><span>Shoot quality, AI content, grid style, and a 12-month festive and wedding forecast.</span></div>
      <div class="feature"><b>Pitch mode</b><span>A clean, anonymisable view with PDF export for the sales conversation.</span></div>
    </div>
  </section>`;
  const q = document.getElementById("q"), sug = document.getElementById("sug");
  const go = (text) => { if (!text.trim()) return q.focus(); const b = getOrCreateBrand(text); location.hash = `#/audit/${b.id}`; };
  const renderSug = () => {
    const t = q.value.trim().toLowerCase();
    if (!t) return (sug.hidden = true);
    const hits = Object.values(BRANDS).filter((b) => !b.notIndexed && (b.name.toLowerCase().includes(t) || b.handle.includes(t) || (b.fullName || "").toLowerCase().includes(t))).slice(0, 5);
    sug.innerHTML = hits.map((b) => `<div data-q="${esc(b.name)}">${esc(b.name)} <small>${esc(b.handle)} · ${esc(b.locality)}</small></div>`).join("") +
      `<div data-q="${esc(q.value.trim())}">Audit “${esc(q.value.trim())}” <small>new jeweller</small></div>`;
    sug.hidden = false;
  };
  q.addEventListener("input", renderSug);
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") go(q.value); });
  document.getElementById("go").onclick = () => go(q.value);
  $app.querySelectorAll("[data-q]").forEach((el) => (el.onclick = () => go(el.dataset.q)));
  sug.addEventListener("click", (e) => { const d = e.target.closest("[data-q]"); if (d) go(d.dataset.q); });
  q.focus();
}

function filterBar(client, mode) {
  return `<div class="filterbar no-print">
    <div class="title">${esc(client.name)}<small>${esc(client.locality)}</small></div>
    <label class="pill">Radius <select id="radius">${[3, 5, 10, 15].map((r) => `<option value="${r}" ${r === state.radius ? "selected" : ""}>${r} km</option>`).join("")}</select></label>
    <div class="seg" id="period"><button data-p="3" class="${state.period === 3 ? "on" : ""}">Last 3 mo</button><button data-p="6" class="${state.period === 6 ? "on" : ""}">Last 6 mo</button></div>
    <label class="toggle"><input type="checkbox" id="anon" ${state.anon ? "checked" : ""}/> Anonymise competitors</label>
    ${mode === "audit" ? `<button class="btn-gold" id="pitchbtn">Pitch mode</button>` : `<button class="btn-gold" id="backbtn">Full dashboard</button>`}
  </div>`;
}
function bindFilters(rerender, client) {
  document.getElementById("radius").onchange = (e) => { state.radius = +e.target.value; rerender(); };
  document.querySelectorAll("#period button").forEach((b) => (b.onclick = () => { state.period = +b.dataset.p; rerender(); }));
  document.getElementById("anon").onchange = (e) => { state.anon = e.target.checked; rerender(); };
  const p = document.getElementById("pitchbtn"); if (p) p.onclick = () => (location.hash = `#/pitch/${client.id}`);
  const bk = document.getElementById("backbtn"); if (bk) bk.onclick = () => (location.hash = `#/audit/${client.id}`);
}

function benchmarkTable(ctx) {
  const cols = [
    ["name", "Jeweller"], ["handle", "IG handle"], ["distanceKm", "Dist"], ["followers", "Followers"], ["posts", `Posts ${state.period}m`],
    ["postsPerWeek", "Posts/wk"], ["engagement", "Eng %"], ["gbpRating", "GBP ★"], ["gbpReviews", "Reviews"], ["aeoShare", "AEO SoV"], ["score", "Score"],
  ];
  const getV = (b, k) => (k === "score" ? ctx.scores[b.id].score : k === "name" ? ctx.label(b) : k === "handle" ? ctx.handle(b) : k === "distanceKm" ? b.distanceKm : metric(b, k));
  const rows = [...ctx.set].sort((a, b) => {
    const x = getV(a, state.sortKey), y = getV(b, state.sortKey);
    const d = typeof x === "string" ? x.localeCompare(y) : x - y;
    return state.sortAsc ? d : -d;
  });
  const cmp = (b, k, v) => {
    if (b !== ctx.client || ["name", "handle", "distanceKm", "score"].includes(k)) return "";
    const m = ctx.med(k); return v > m ? "cell-good" : v < m ? "cell-bad" : "";
  };
  const cell = (b, k) => {
    const v = getV(b, k);
    switch (k) {
      case "name": return `${esc(v)}${b === ctx.client ? ' <span class="badge-real">Client</span>' : ""}`;
      case "handle": return v === "@hidden" ? "—" : b.website || b.id === "pkb" ? `<a href="https://www.instagram.com/${esc(v.slice(1))}/" target="_blank" rel="noopener">${esc(v)}</a>` : esc(v);
      case "distanceKm": return b === ctx.client ? "—" : v + " km";
      case "followers": return val(b, "followers", fmt(v));
      case "engagement": return val(b, k, v.toFixed(2) + "%");
      case "aeoShare": return val(b, k, v.toFixed(1) + "%");
      case "gbpRating": return val(b, k, v.toFixed(1));
      case "score": return `<b>${val(b, "score", v)}</b>`;
      default: return val(b, k, fmt(v));
    }
  };
  const medCell = (k) => {
    if (["name", "handle", "distanceKm"].includes(k)) return k === "name" ? "Local median" : "";
    const m = k === "score" ? median(ctx.comps.map((c) => ctx.scores[c.id].score)) : ctx.med(k);
    return ["engagement"].includes(k) ? m.toFixed(2) + "%" : k === "aeoShare" ? m.toFixed(1) + "%" : k === "gbpRating" ? m.toFixed(1) : fmt(Math.round(m * 10) / 10);
  };
  return `<div class="table-scroll"><table id="bench"><thead><tr>${cols.map(([k, l]) => `<th data-k="${k}" class="${state.sortKey === k ? "sorted" + (state.sortAsc ? " asc" : "") : ""}">${l}</th>`).join("")}</tr></thead>
  <tbody>${rows.map((b) => `<tr class="${b === ctx.client ? "client" : ""}">${cols.map(([k]) => `<td class="${cmp(b, k, getV(b, k))}">${cell(b, k)}</td>`).join("")}</tr>`).join("")}
  <tr class="median-row">${cols.map(([k]) => `<td>${medCell(k)}</td>`).join("")}</tr></tbody></table></div>`;
}

function heatStrip(ctx) {
  const weeks = state.period === 3 ? 13 : 26;
  const row = (b) => {
    const acts = b.m.activity.slice(-weeks);
    const cells = acts.map((n, i) => {
      const gap = n === 0 && (acts[i - 1] === 0 || acts[i + 1] === 0);
      const a = Math.min(1, n / 7);
      const bg = n === 0 ? "#f1ece0" : `rgba(201,151,74,${0.25 + a * 0.75})`;
      return `<div class="cell ${gap ? "gap" : ""}" style="background:${bg}" title="${n} posts · week ${i + 1} of ${weeks}${gap ? " · activity gap ≥14 days" : ""}"></div>`;
    }).join("");
    let gaps = 0; for (let i = 0; i < acts.length; i++) if (acts[i] === 0 && acts[i + 1] === 0 && acts[i - 1] !== 0) gaps++;
    return `<div class="name" style="${b === ctx.client ? "font-weight:600" : ""}">${esc(ctx.label(b))}</div><div class="cells" style="grid-template-columns:repeat(${weeks},1fr)">${cells}</div><div class="${gaps ? "cell-bad" : "cell-good"}">${gaps ? gaps + " gap" + (gaps > 1 ? "s" : "") : "No gaps"}</div>`;
  };
  return `<div class="heat">${ctx.set.map(row).join("")}<div></div><div class="weeks"><span>${state.period} months ago</span><span>This week</span></div><div></div></div>
  <div class="legend"><span><i style="background:#f1ece0"></i>No posts</span><span><i style="background:rgba(201,151,74,.5)"></i>1–3</span><span><i style="background:#c9974a"></i>6+</span><span><i style="outline:1.5px solid #c0503a"></i>Gap ≥14 days</span></div>`;
}

function contentMix(ctx) {
  const bar = (b) => `<div class="name" style="font-size:12px;${b === ctx.client ? "font-weight:600" : ""}">${esc(ctx.label(b))}</div>
    <div class="stack">${Object.entries(b.m.contentMix).map(([k, v]) => `<span style="width:${v * 100}%;background:${CT_COLORS[k]}" title="${CT_LABEL[k]}: ${pct(v)}"></span>`).join("")}</div>`;
  return `<div class="hbar">${ctx.set.map(bar).join("")}</div>
    <div class="legend">${Object.keys(CT_COLORS).map((k) => `<span><i style="background:${CT_COLORS[k]}"></i>${CT_LABEL[k]}</span>`).join("")}</div>`;
}

function contentTable(ctx) {
  const rows = ctx.set.map((b) => `<tr class="${b === ctx.client ? "client" : ""}"><td>${esc(ctx.label(b))}</td>
    <td>${val(b, "proShare", pct(b.m.contentMix.studio))}</td><td>${val(b, "syntheticShare", pct(b.m.syntheticShare))} <small style="color:#6b7285">likely</small></td>
    <td>${val(b, "gridCohesion", b.m.gridCohesion)}</td><td>${pct(b.m.formatMix.reel)} / ${pct(b.m.formatMix.carousel)} / ${pct(b.m.formatMix.image)}</td><td>${pct(b.m.ctaRate)}</td></tr>`).join("");
  return `<div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>Pro shoots</th><th>Synthetic (AI)</th><th>Grid cohesion</th><th>Reel / Carousel / Image</th><th>Posts with CTA</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p class="hint" style="margin-top:8px">Synthetic share is a probabilistic flag with manual override, and is never shown as fact on client-facing pitch pages.</p>`;
}

function whatWorks(ctx) {
  // Correlate content type share with engagement across the local set (indicative, small sample).
  const types = Object.keys(CT_LABEL).map((k) => {
    const xs = ctx.set.map((b) => b.m.contentMix[k]), ys = ctx.set.map((b) => b.m.engagement);
    const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
    let num = 0, dx = 0, dy = 0; xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); dx += (x - mx) ** 2; dy += (ys[i] - my) ** 2; });
    return { k, r: num / Math.sqrt(dx * dy || 1) };
  }).sort((a, b) => b.r - a.r);
  return `<ol style="margin:0;padding-left:18px;font-size:13px">${types.slice(0, 3).map((t) => `<li><b>${CT_LABEL[t.k]}</b> correlates ${t.r > 0 ? "positively" : "weakly"} with engagement (r = ${t.r.toFixed(2)})</li>`).join("")}</ol>
  <p class="hint" style="margin-top:8px">Indicative only: ${ctx.set.length} brands in the sample.</p>`;
}

function peaksList(ctx, limit) {
  const mFest = Math.round(ctx.med("festiveLastYear"));
  return nextPeaks(limit).map((p) => {
    const startTxt = p.daysToStart < 0 ? `<span class="urgent">Content should have started ${-p.daysToStart} days ago: start now</span>`
      : p.daysToStart <= 21 ? `<span class="urgent">Start content in ${p.daysToStart} days (${fmtDate(p.start)})</span>` : `Start content by ${fmtDate(p.start)} · ${p.lead} wks ahead`;
    return `<div class="peak"><div class="top"><div><b>${esc(p.name)}</b><div class="when">${fmtDate(p.dateObj)}${p.end ? " – " + fmtDate(new Date(p.end + "T00:00:00")) : ""} · approx, verify</div></div><span class="lvl lvl-${p.level.split(" ")[0]}">${p.level}</span></div>
      <div class="start">${startTxt}</div>
      <ul>${p.themes.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
      <div class="when" style="margin-top:4px">Same window last year: ${esc(ctx.client.name)} ${ctx.client.m.festiveLastYear} festive posts · local median ${mFest}</div></div>`;
  }).join("");
}

function funnel(ctx) {
  const c = ctx.client, f = { ...c.m.funnel };
  const manual = JSON.parse(localStorage.getItem("walkins_" + c.id) || "null");
  if (manual) f.visits = manual.count;
  const stages = [["Reach", f.reach, "Impressions + profile visits · Instagram Insights"], ["Engaged", f.engaged, "Likes, comments, saves, shares"],
    ["Intent actions", f.intent, "Calls, direction requests, website clicks · GBP Performance"], ["Store visits", f.visits, manual ? "Manual entry by store (real)" : "Weekly walk-ins · manual entry / QR"]];
  const max = Math.log10(f.reach);
  return `<div class="funnel">${stages.map(([l, v, s], i) => `<div class="stage"><div class="bar" style="width:${Math.max(28, (Math.log10(Math.max(v, 1)) / max) * 100)}%;${i === 3 ? "background:#c9974a;color:#0b1b3f" : ""}">${l}: ${fmt(v)}</div><small>${s}</small></div>`).join("")}</div>
  <div style="display:flex;gap:8px;align-items:center;margin-top:8px" class="no-print"><input id="walkins" type="number" min="0" placeholder="This week's walk-ins" style="flex:1;padding:7px 10px;border:1px solid #e6dfcf;border-radius:8px;font:inherit"/><button class="btn-ghost" id="savewalk">Save</button></div>
  <p class="hint" style="margin-top:8px">Conversion ${(f.visits / f.reach * 100).toFixed(3)}% of reach → visit. Attribution is approximate.</p>`;
}

function viewAudit(id) {
  const client = BRANDS[id] || getOrCreateBrand(id.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()));
  const render = () => {
    const ctx = context(client), s = ctx.scores[client.id];
    const medScore = Math.round(median(ctx.comps.map((c) => ctx.scores[c.id].score)));
    const localRank = rankOf(client, ctx.set, (b) => b.m.localRank, true);
    const sovRank = rankOf(client, ctx.set, (b) => b.m.aeoShare);
    const ppw = metric(client, "postsPerWeek"), mPpw = ctx.med("postsPerWeek");
    const recs = recommendations(ctx);
    const topComp = [...ctx.comps].sort((a, b) => ctx.scores[b.id].social - ctx.scores[a.id].social)[0];
    $app.innerHTML = `
      ${filterBar(client, "audit")}
      ${client.notIndexed ? `<div class="banner warn"><b>${esc(client.name)} is not in the KYU index yet.</b> This is a fully illustrative audit so you can see the format. An admin adds the store address, Instagram handle and Google Business Profile to pull real data.</div>`
        : `<div class="banner">Demo build. Values with a solid green underline are real (hover for source and capture time). Everything else is <b>illustrative data</b> until the Instagram, Google, PageSpeed, SERP and AEO connectors are live. Competitors are placeholders until KYU confirms the local set.</div>`}
      <div class="brandcard">
        <div class="avatar">${initials(client.name)}</div>
        <div style="flex:1">
          <h2>${esc(client.fullName || client.name)}</h2>
          <div class="meta">${client.address ? val(client, "address", esc(client.address)) + " · " : esc(client.locality) + " · "}
            <a href="https://www.instagram.com/${esc(client.handle.slice(1))}/" target="_blank" rel="noopener">${esc(client.handle)}</a>
            ${client.website ? ` · <a href="https://${esc(client.website)}" target="_blank" rel="noopener">${esc(client.website)}</a>` : ""}
            ${client.since ? ` · Since ${client.since}` : ""}</div>
          ${client.categories ? `<div class="tags">${client.categories.map((c) => `<span class="tag">${esc(c)}</span>`).join("")}</div>` : ""}
        </div>
        <div style="text-align:right;font-size:12px;color:#6b7285">${ctx.scope}<br/>Data as of ${CAPTURED}${client.m.totalPosts ? `<br/>${val(client, "followers", fmt(client.m.followers))} followers · ${val(client, "totalPosts", fmt(client.m.totalPosts))} posts` : ""}</div>
      </div>

      <div class="kpis">
        <div class="kpi"><div class="lbl">Digital Presence Score</div><div class="val">${val(client, "score", s.score)} <small>/ 100</small></div>
          <div class="sub ${s.score >= medScore ? "up" : "down"}">${s.score >= medScore ? "▲" : "▼"} ${Math.abs(s.score - medScore)} vs local median (${medScore})</div></div>
        <div class="kpi"><div class="lbl">Local search rank</div><div class="val">${val(client, "localRank", "#" + localRank)} <small>of ${ctx.set.length}</small></div>
          <div class="sub">Avg position ${client.m.localRank} across jewellery queries</div></div>
        <div class="kpi"><div class="lbl">AI answer share of voice</div><div class="val">${val(client, "aeoShare", client.m.aeoShare.toFixed(0) + "%")}</div>
          <div class="sub">Rank #${sovRank} of ${ctx.set.length} · avg mention position ${client.m.aeoPosition}</div></div>
        <div class="kpi"><div class="lbl">Posting consistency</div><div class="val">${val(client, "postsPerWeek", ppw)} <small>/ wk</small></div>
          <div class="sub ${ppw >= mPpw ? "up" : "down"}">Local median ${mPpw.toFixed(1)} / wk</div></div>
      </div>

      <div class="row r-2-1">
        <div class="card"><h3>Local competitor benchmark ${illus}<span class="spacer"></span><span class="hint" style="margin:0">Click a column to sort · green/red = vs local median</span></h3>${benchmarkTable(ctx)}</div>
        <div class="card"><h3>${esc(client.name)} vs market</h3>${radarSVG(ctx)}
          <div style="display:grid;grid-template-columns:repeat(4,1fr);text-align:center;font-size:12px;margin-top:6px">${["seo", "aeo", "social", "content"].map((p) => `<div><b style="font-size:18px;color:#0b1b3f">${s[p]}</b><br/>${PILLAR_LABEL[p]}</div>`).join("")}</div></div>
      </div>

      <h2 class="section-title">Activity history</h2>
      <div class="card" style="margin-top:10px"><h3>Posting cadence, last ${state.period} months ${illus}</h3>${heatStrip(ctx)}</div>

      <h2 class="section-title">Content analysis</h2>
      <div class="row r-1-1">
        <div class="card"><h3>Content style mix (last 30–50 posts) ${illus}</h3>${contentMix(ctx)}</div>
        <div class="card"><h3>Instagram grid: ${esc(client.name)} vs ${esc(ctx.label(topComp))} ${illus}</h3>
          <div class="igwrap"><div><div class="ig-head"><span>${esc(client.name)}</span><span>Cohesion ${client.m.gridCohesion}</span></div>${igGrid(client)}</div>
          <div><div class="ig-head"><span>${esc(ctx.label(topComp))}</span><span>Cohesion ${topComp.m.gridCohesion}</span></div>${igGrid(topComp)}</div></div>
          <p class="hint" style="margin-top:8px">Latest 12 posts, 3×4. Tiles show the vision-model label until post thumbnails are connected.</p></div>
      </div>
      <div class="row r-2-1">
        <div class="card"><h3>Shoot quality, synthetic content, format ${illus}</h3>${contentTable(ctx)}</div>
        <div class="card"><h3>What works locally ${illus}</h3>${whatWorks(ctx)}</div>
      </div>

      <h2 class="section-title">Season ahead</h2>
      <div class="row r-1-1">
        <div class="card"><h3>Jewellery demand index, next 12 months ${illus}</h3><p class="hint">Search interest ÷ 5-year average for gold, bridal, diamond and coin terms in Karnataka. Gold bars are peaks (≥1.3).</p>${seasonSVG()}</div>
        <div class="card"><h3>Upcoming demand moments</h3><p class="hint">Festival and muhurat dates are approximate (lunar calendar): verify before client use.</p><div class="peaks">${peaksList(ctx, 6)}</div></div>
      </div>

      <h2 class="section-title">Digital to footfall</h2>
      <div class="row r-2-1">
        <div class="card"><h3>Recommended next moves <span class="hint" style="margin:0">rule-based · each shows the data that triggered it</span></h3>
          <div class="recs">${recs.slice(0, 6).map((r) => `<div class="rec"><b>${esc(r.title)}</b><div style="font-size:12.5px">${esc(r.body)}</div><div class="why">Why: ${esc(r.why)}</div></div>`).join("") || "<p>No gaps against the local median. Maintain cadence.</p>"}</div></div>
        <div class="card"><h3>Digital → footfall funnel ${illus}</h3>${funnel(ctx)}</div>
      </div>
      <p class="footer-note">KYU Audit for Jewellery Brands · Demo build · Data as of ${CAPTURED} · Official APIs only; public business information only.</p>`;
    bindFilters(render, client);
    document.querySelectorAll("#bench th").forEach((th) => (th.onclick = () => {
      const k = th.dataset.k; if (state.sortKey === k) state.sortAsc = !state.sortAsc; else { state.sortKey = k; state.sortAsc = k === "name" || k === "handle" || k === "distanceKm"; } render();
    }));
    document.getElementById("savewalk").onclick = () => {
      const n = +document.getElementById("walkins").value;
      if (!n) return toast("Enter a walk-in count");
      localStorage.setItem("walkins_" + client.id, JSON.stringify({ count: n, at: Date.now() }));
      toast("Walk-ins saved for this week"); render();
    };
  };
  render();
}

function viewPitch(id, params) {
  const client = BRANDS[id] || getOrCreateBrand(id.replace(/-/g, " "));
  if (params.get("anon") === "1") state.anon = true;
  const render = () => {
    const ctx = context(client), s = ctx.scores[client.id];
    const gaps = biggestGaps(ctx), wins = recommendations(ctx).slice(0, 3), peaks = nextPeaks(3);
    const n = ctx.set.length;
    $app.innerHTML = `
      ${filterBar(client, "pitch")}
      <div class="pitch-actions no-print">
        <button class="btn-gold" id="pdf">Export PDF</button>
        <button class="btn-ghost" id="share">Copy share link</button>
        <span class="hint" style="margin:0">PDF uses your browser's Save as PDF. Numbers match the dashboard exactly.</span>
      </div>
      <div class="pitch">
        <div class="pitch-head">
          <div class="eyebrow">KYU Audit for Jewellery Brands</div>
          <h1>Where ${esc(client.name)} stands in ${esc(client.locality.split(",")[0])}</h1>
          <p>Benchmarked against ${ctx.scope} · last ${state.period} months · ${CAPTURED}</p>
          <div style="position:absolute;right:32px;top:28px;text-align:right"><div style="font-size:12px;color:#c9974a">Digital Presence Score</div><div style="font-size:44px;font-weight:700;line-height:1">${s.score}<span style="font-size:18px;color:#cfd6e8">/100</span></div>
            <div style="font-size:12px;color:#cfd6e8">Overall rank #${rankOf(client, ctx.set, (b) => ctx.scores[b.id].score)} of ${n}</div></div>
        </div>
        <div class="pitch-body">
          ${client.notIndexed ? `<div class="banner warn" style="margin-top:0">Illustrative audit: ${esc(client.name)} is not yet in the KYU index.</div>` : `<div class="banner" style="margin-top:0">Includes <b>illustrative data</b>: only the follower and post counts for ${esc(client.name)} are live. Do not present as client results.</div>`}
          <div class="pillars">${["seo", "aeo", "social", "content"].map((p) => {
            const r = rankOf(client, ctx.set, (b) => ctx.scores[b.id][p]);
            return `<div class="pillar"><div class="lbl">${PILLAR_LABEL[p]} rank</div><div class="rank">#${r} <small>of ${n}</small></div><div class="meter"><span style="width:${s[p]}%"></span></div><div class="lbl" style="margin-top:4px">Score ${s[p]} / 100</div></div>`;
          }).join("")}</div>
          <div class="two">
            <div><h3 style="color:#0b1b3f;margin-bottom:4px">3 biggest gaps vs local median</h3>
              ${gaps.map((g) => `<div class="gap-item"><b>${g.label}</b><div class="nums">${esc(client.name)}: <span class="cell-bad">${g.v}</span> · local median: ${g.m}${g.d > 0 ? ` · ${Math.round(-g.gap * 100)}% behind` : " · lower is better"}</div></div>`).join("") || "<p>Ahead of the local median on every tracked metric.</p>"}</div>
            <div><h3 style="color:#0b1b3f;margin-bottom:4px">3 quick wins</h3>
              ${wins.map((w, i) => `<div class="win-item"><b>${i + 1}. ${esc(w.title)}</b><div class="nums" style="font-size:12.5px">${esc(w.body)}</div></div>`).join("")}</div>
          </div>
          <h3 style="color:#0b1b3f;margin:24px 0 8px">Local positioning</h3>
          <div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>IG handle</th><th>Followers</th><th>Posts ${state.period}m</th><th>Eng %</th><th>GBP ★</th><th>AEO SoV</th><th>Score</th></tr></thead><tbody>
            ${[...ctx.set].sort((a, b) => ctx.scores[b.id].score - ctx.scores[a.id].score).map((b) => `<tr class="${b === client ? "client" : ""}"><td>${esc(ctx.label(b))}</td><td>${ctx.handle(b) === "@hidden" ? "—" : esc(ctx.handle(b))}</td><td>${val(b, "followers", fmt(b.m.followers))}</td><td>${val(b, "posts", metric(b, "posts"))}</td><td>${val(b, "engagement", b.m.engagement.toFixed(2) + "%")}</td><td>${val(b, "gbpRating", b.m.gbpRating.toFixed(1))}</td><td>${val(b, "aeoShare", b.m.aeoShare.toFixed(1) + "%")}</td><td><b>${ctx.scores[b.id].score}</b></td></tr>`).join("")}
          </tbody></table></div>
          <h3 style="color:#0b1b3f;margin:24px 0 8px">The season ahead</h3>
          <div class="row r-3" style="margin-top:0">${peaks.map((p) => `<div class="peak"><div class="top"><b>${esc(p.name)}</b><span class="lvl lvl-${p.level.split(" ")[0]}">${p.level}</span></div><div class="when">${fmtDate(p.dateObj)} (approx) · start content ${p.daysToStart < 0 ? "now" : "by " + fmtDate(p.start)}</div><ul>${p.themes.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>`).join("")}</div>
          <p class="footer-note">Prepared by KYU · ${CAPTURED} · Sources: Instagram Graph API, Google Places, PageSpeed Insights, SERP API, AEO prompt panel, Google Trends. Illustrative values are labelled. Synthetic-content flags are excluded from this view.</p>
        </div>
      </div>`;
    bindFilters(render, client);
    document.getElementById("pdf").onclick = () => window.print();
    document.getElementById("share").onclick = async () => {
      const url = `${location.origin}${location.pathname}#/pitch/${client.id}${state.anon ? "?anon=1" : ""}`;
      try { await navigator.clipboard.writeText(url); toast("Share link copied (read-only view)"); } catch { prompt("Copy this link:", url); }
    };
  };
  render();
}

function viewMethodology() {
  const defs = [
    ["Engagement rate", "(likes + comments) ÷ followers, averaged over the last 30 posts. Reels without public like counts are excluded."],
    ["Posts per week", "Posts in the selected window ÷ weeks in that window (13 or 26)."],
    ["Activity gap", "Any period of 14 or more days with no post."],
    ["AEO share of voice", "Mentions of the brand across all prompt runs ÷ total mentions of all brands in the set."],
    ["AEO mention position", "Average position of the brand in the AI engine's list (1 is best), only where it appears."],
    ["Local rank", "Average organic and map-pack position across the prompt queries or geo-grid points."],
    ["Pillar sub-score", "Percentile of the brand within the local competitor set, 0–100, averaged across the pillar's metrics."],
    ["Digital Presence Score", `Weighted average of pillar sub-scores: SEO ${WEIGHTS.seo}, AEO ${WEIGHTS.aeo}, Social ${WEIGHTS.social}. Weights live in config.`],
    ["Grid cohesion", "0–100 rating from the vision model on palette consistency and layout pattern across the latest 12 posts."],
    ["Seasonality index", "Month search interest ÷ five-year average: 1.0 is normal, 1.5 is 50% above normal."],
  ];
  const pill = Object.entries(PILLARS).map(([p, ms]) => `<tr><td><b>${PILLAR_LABEL[p]}</b></td><td>${ms.map(([k, d]) => `${k}${d < 0 ? " (lower is better)" : ""}`).join(", ")}</td></tr>`).join("");
  $app.innerHTML = `<div class="method">
    <h2>Methodology</h2>
    <p>Every brand, client or competitor, is scored the same way, so the numbers are comparable. Scores read as <b>“where you stand locally”</b>: each metric is turned into a percentile within the jewellers inside the selected radius.</p>
    <h3>Pillars and metrics</h3><table><tbody>${pill}</tbody></table>
    <p class="hint" style="margin-top:6px">Content is shown on the radar for context but is not part of the Digital Presence Score.</p>
    <h3>Metric definitions</h3><table><tbody>${defs.map(([a, b]) => `<tr><td style="width:220px"><b>${a}</b></td><td>${b}</td></tr>`).join("")}</tbody></table>
    <h3>AEO prompt panel (sample, ${AEO_PROMPTS.length} of ~25)</h3>
    <p class="hint">Each prompt is run 3 times on at least 2 AI engines; mentions and positions are averaged.</p>
    <table><tbody>${AEO_PROMPTS.map(([g, t]) => `<tr><td style="width:120px">${g}</td><td>${esc(t)}</td></tr>`).join("")}</tbody></table>
    <h3>Data honesty</h3>
    <ul><li>Every number shows its source and capture time on hover.</li><li>Anything that is not real client data is labelled <span class="badge-illus">Illustrative data</span>, including in PDFs.</li>
    <li>Official APIs only. No scraping behind logins. Public business information only, with no follower personal data.</li><li>If a source fails, the screen says “data unavailable since [date]” rather than estimating silently.</li></ul>
  </div>`;
}

// ---------- router ----------
function route() {
  const [path, qs] = location.hash.replace(/^#/, "").split("?");
  const params = new URLSearchParams(qs || "");
  const parts = (path || "/").split("/").filter(Boolean);
  window.scrollTo(0, 0);
  if (parts[0] === "audit" && parts[1]) return viewAudit(decodeURIComponent(parts[1]));
  if (parts[0] === "pitch" && parts[1]) return viewPitch(decodeURIComponent(parts[1]), params);
  if (parts[0] === "methodology") return viewMethodology();
  viewHome();
}
window.addEventListener("hashchange", route);
route();
