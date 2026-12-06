/* KYU Audit for Jewellery Brands — web app (vanilla JS, talks to the FastAPI backend in /backend). */

const $app = document.getElementById("app");
const state = { period: 6, radius: 10, anon: false, fill: true, sortKey: "score", sortAsc: false, me: { admin: false, auth_enabled: false } };
const TODAY = new Date();
const DEFAULT_WEIGHTS = { seo: 33, aeo: 33, social: 34 };

// ---------- helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-IN"));
const compact = (n) => (n >= 100000 ? (n / 100000).toFixed(1) + "L" : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "K" : String(n));
const pct = (x, d = 0) => (x == null ? "—" : (x * 100).toFixed(d) + "%");
const nums = (arr) => arr.filter((v) => v != null && !Number.isNaN(v));
const median = (arr) => { const s = nums(arr).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const initials = (n) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
const fmtDate = (d) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const daysBetween = (a, b) => Math.round((b - a) / 86400000);
const loading = (msg = "Loading…") => ($app.innerHTML = `<div class="loading">${esc(msg)}</div>`);
function toast(msg) { const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2800); }

async function api(path, opts = {}) {
  const res = await fetch("/api" + path, { headers: { "Content-Type": "application/json" }, credentials: "same-origin", ...opts,
    body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body });
  if (res.status === 401 && !path.startsWith("/login")) { location.hash = "#/login?next=" + encodeURIComponent(location.hash); throw new Error("Login required"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail ? (typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail)) : res.statusText);
  return data;
}
function errorView(e) { $app.innerHTML = `<div class="banner warn"><b>Something went wrong.</b> ${esc(e.message)}</div>`; }

// ---------- data preparation ----------
function normalize(b, fill) {
  const ill = illustrativeMetrics(b.name);
  const m = {}, illus = new Set();
  for (const k of METRIC_KEYS) {
    const v = b.m?.[k];
    if (v != null) m[k] = v;
    else if (fill) { m[k] = ill.m[k]; illus.add(k); }
    else m[k] = null;
  }
  // Funnel reach/intent need the client's own Instagram Insights + GBP Performance access: always illustrative for now.
  if (b.m?.funnel == null) { m.funnel = { ...ill.m.funnel }; illus.add("funnel"); }
  let distanceKm = b.distance_km;
  if (distanceKm == null && !b.is_client) { distanceKm = fill ? ill.distanceKm : null; if (fill) illus.add("distance"); }
  return { ...b, m, illus, distanceKm, src: b.src || {}, locality: b.store?.locality || "", city: b.store?.city || "" };
}

function prepare(payload) {
  const client = normalize(payload.client, state.fill);
  const competitors = payload.competitors.map((c) => normalize(c, state.fill));
  const latestWalk = payload.footfall?.[0];
  if (latestWalk) { client.m.funnel = { ...client.m.funnel, visits: latestWalk.count }; client.walkins = latestWalk; }
  return { ...payload, client, competitors, weights: payload.weights || DEFAULT_WEIGHTS };
}

const SRC_ALIAS = { posts: () => (state.period === 3 ? "posts3m" : "posts6m"), postsPerWeek: () => (state.period === 3 ? "posts3m" : "posts6m"), proShare: () => "contentMix", reelShare: () => "formatMix" };
const srcKey = (k) => (SRC_ALIAS[k] ? SRC_ALIAS[k]() : k);

function metric(b, key) {
  const m = b.m;
  switch (key) {
    case "posts": return state.period === 3 ? m.posts3m : m.posts6m;
    case "postsPerWeek": { const p = metric(b, "posts"); return p == null ? null : +(p / (state.period === 3 ? 13 : 26)).toFixed(1); }
    case "proShare": return m.contentMix ? m.contentMix.studio : null;
    case "reelShare": return m.formatMix ? m.formatMix.reel : null;
    default: return m[key] ?? null;
  }
}
const isIllus = (b, key) => b.illus.has(srcKey(key));

// Value with traceability: real values show source + capture date; illustrative values say so; missing values show a dash.
function val(b, key, text) {
  const k = srcKey(key);
  const v = key === "score" || key === "address" || key === "totalPosts" ? 0 : metric(b, key);
  if (v == null) return `<span class="na" title="${esc(`Data unavailable · needs ${SOURCE_HINT[k] || "a connector"}`)}">—</span>`;
  if (key === "score") return `<span data-src title="Computed by the KYU scoring engine from the metrics in this view">${text}</span>`;
  if (b.illus.has(k)) return `<span data-src title="${esc(`Illustrative data · will come from ${SOURCE_HINT[k] || "the KYU pipeline"}`)}">${text}</span>`;
  const s = b.src[k];
  return `<span data-src class="real" title="${esc(s ? `Source: ${s.src} · Captured ${s.date}` : "Live data")}">${text}</span>`;
}
const illusBadge = `<span class="badge-illus" title="Some numbers in this panel are sample values, not real data">Includes illustrative data</span>`;
const liveBadge = `<span class="badge-real">Live</span>`;
const panelBadge = (set, keys) => (set.some((b) => keys.some((k) => isIllus(b, k))) ? illusBadge : liveBadge);

// ---------- scoring ----------
const PILLARS = {
  seo: [["gbpRating", 1], ["gbpReviews", 1], ["gbpPhotos", 1], ["gbpComplete", 1], ["localRank", -1], ["pagespeed", 1]],
  aeo: [["aeoShare", 1], ["aeoPosition", -1]],
  social: [["followers", 1], ["followerGrowth90", 1], ["postsPerWeek", 1], ["engagement", 1]],
  content: [["gridCohesion", 1], ["proShare", 1]],
};
const PILLAR_LABEL = { seo: "SEO", aeo: "AEO", social: "Social", content: "Content" };

function percentile(b, set, key, dir) {
  const bv = metric(b, key);
  if (bv == null) return null;
  const others = set.filter((x) => x !== b && metric(x, key) != null);
  if (!others.length) return null; // nothing to compare against locally
  let better = 0, tie = 0;
  others.forEach((o) => { const d = dir * (bv - metric(o, key)); if (d > 0) better++; else if (d === 0) tie++; });
  return ((better + tie * 0.5) / others.length) * 100;
}
function computeScores(set, weights) {
  const out = {};
  set.forEach((b) => {
    const s = {};
    for (const p in PILLARS) {
      const vals = nums(PILLARS[p].map(([k, d]) => percentile(b, set, k, d)));
      s[p] = vals.length ? Math.round(vals.reduce((a, v) => a + v, 0) / vals.length) : null;
    }
    let tw = 0, tot = 0;
    ["seo", "aeo", "social"].forEach((p) => { if (s[p] != null) { tw += weights[p]; tot += s[p] * weights[p]; } });
    s.score = tw ? Math.round(tot / tw) : null;
    out[b.id] = s;
  });
  return out;
}
function rankOf(b, set, fn, asc = false) {
  const withVal = set.filter((x) => fn(x) != null);
  if (fn(b) == null) return null;
  return [...withVal].sort((x, y) => (asc ? fn(x) - fn(y) : fn(y) - fn(x))).indexOf(b) + 1;
}

function context(data) {
  const client = data.client;
  let comps = data.competitors.filter((c) => c.distanceKm == null || c.distanceKm <= state.radius);
  const fallback = comps.length < 3 && data.competitors.length >= comps.length;
  if (fallback) comps = [...data.competitors].sort((a, b) => (a.distanceKm ?? 99) - (b.distanceKm ?? 99)).slice(0, 3);
  const set = [client, ...comps];
  const scores = computeScores(set, data.weights);
  const med = (key) => median(comps.map((c) => metric(c, key)));
  const label = (b) => (b === client || !state.anon ? b.name : "Competitor " + String.fromCharCode(65 + comps.indexOf(b)));
  const handle = (b) => (b === client || !state.anon ? b.handle : null);
  const scope = !comps.length ? "no competitors yet" : fallback ? `${comps.length} nearest jewellers (fewer than 3 within ${state.radius} km)` : `${comps.length} competitors within ${state.radius} km`;
  return { client, comps, set, scores, med, label, handle, scope, data };
}

// ---------- season & recommendations ----------
function peaksFrom(events, limit = 99) {
  return events.map((e) => {
    const date = new Date(e.date + "T00:00:00");
    const start = new Date(date - e.lead_weeks * 7 * 86400000);
    return { ...e, dateObj: date, start, daysToStart: daysBetween(TODAY, start), daysTo: daysBetween(TODAY, date) };
  }).filter((e) => e.daysTo >= -3).sort((a, b) => a.dateObj - b.dateObj).slice(0, limit);
}

function recommendations(ctx) {
  const { client: c, med } = ctx, recs = [];
  const lt = (a, b) => a != null && b != null && a < b;
  const ppw = metric(c, "postsPerWeek"), mPpw = med("postsPerWeek");
  if (lt(ppw, mPpw)) recs.push({ gap: (mPpw - ppw) / mPpw, title: `Lift posting to ${Math.ceil(mPpw)}+ posts a week`,
    body: "Consistency is the cheapest visibility lever. Lock a weekly calendar: 2 reels, 1 carousel, 1 product still.",
    why: `You post ${ppw}/wk; local median is ${mPpw.toFixed(1)}/wk (last ${state.period} months).` });
  const peak = peaksFrom(ctx.data.season_events).find((p) => p.daysTo > 0 && p.daysToStart < 42 && /High|Very/.test(p.level));
  const fest = c.m.festivePosts, mFest = med("festivePosts");
  if (peak && fest != null && mFest != null && fest <= mFest) recs.push({ gap: 0.9, title: `Start the ${peak.name} campaign now`,
    body: `Content should start by ${fmtDate(peak.start)} (${peak.lead_weeks} weeks ahead). Lead with: ${peak.themes[0] || "festive collection"}.`,
    why: `${peak.name} on ${fmtDate(peak.dateObj)}. You posted ${fest} festive creatives in the last 6 months vs median ${Math.round(mFest)}.` });
  const ph = c.m.gbpPhotos, mPh = med("gbpPhotos");
  if (lt(ph, mPh)) recs.push({ gap: (mPh - ph) / mPh, title: `Add ${Math.round(mPh - ph + 20)} photos to Google Business Profile`,
    body: "Store front, counters, bridal sets on model, staff. Listings with more photos win more direction requests.", why: `Your GBP has ${ph} photos; local median is ${Math.round(mPh)}.` });
  const sov = c.m.aeoShare, mSov = med("aeoShare");
  if (lt(sov, mSov)) recs.push({ gap: (mSov - sov) / (mSov || 1), title: "Get named in AI answers (AEO)",
    body: "Publish an FAQ page (hallmarking, making charges, bridal consultation), add LocalBusiness + Product schema, keep name, address and phone identical everywhere.",
    why: `You appear in ${sov}% of AI answer mentions; local median is ${mSov.toFixed(1)}%.` });
  if (c.m.schema === false) recs.push({ gap: 0.5, title: "Add structured data to the website",
    body: "LocalBusiness, Product and FAQ schema help both Google and AI engines cite the store.", why: "No LocalBusiness or Product schema found on the website." });
  if (c.m.pagespeed != null && c.m.pagespeed < 50) recs.push({ gap: (50 - c.m.pagespeed) / 50, title: "Fix mobile site speed",
    body: "Compress hero images and defer scripts. Most jewellery searches are on phones.", why: `Mobile PageSpeed score is ${c.m.pagespeed}/100.` });
  const er = c.m.engagement, mEr = med("engagement");
  if (lt(er, mEr)) recs.push({ gap: (mEr - er) / mEr, title: "Shift the mix toward reels and real customers",
    body: "Try-on reels, bride stories and in-store moments out-engage plain product stills.",
    why: `Engagement ${er}% vs local median ${mEr.toFixed(2)}%; reels are ${pct(c.m.formatMix?.reel)} of your posts.` });
  const rg = c.m.gbpReviewGrowth, mRg = med("gbpReviewGrowth");
  if (lt(rg, mRg)) recs.push({ gap: (mRg - rg) / (mRg || 1), title: "Ask for Google reviews at the billing counter",
    body: "A QR card at billing doubles as a footfall signal (offer-code redemption).", why: `+${rg} reviews in 90 days vs median +${Math.round(mRg)}.` });
  if (c.m.napConsistent === false) recs.push({ gap: 0.45, title: "Make the phone number match everywhere",
    body: "The website and Google profile list different numbers. Search and AI engines trust consistent name, address and phone.", why: "Website phone numbers don't include the Google Business Profile number." });
  return recs.sort((a, b) => b.gap - a.gap).map((r) => ({ ...r, illus: false }));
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
    if (v == null || m == null || !m) return null;
    return { k, label, d, v: f(v), m: f(m), gap: (d * (v - m)) / Math.abs(m), illus: isIllus(ctx.client, k) || ctx.comps.some((c) => isIllus(c, k)) };
  }).filter((g) => g && g.gap < 0).sort((a, b) => a.gap - b.gap).slice(0, n);
}

// ---------- charts ----------
function radarSVG(ctx) {
  const axes = ["seo", "aeo", "social", "content"], size = 260, c = size / 2, R = 95;
  const pt = (i, v) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / axes.length; return [c + Math.cos(a) * R * v / 100, c + Math.sin(a) * R * v / 100]; };
  const poly = (vals) => vals.map((v, i) => pt(i, v ?? 0).join(",")).join(" ");
  const cs = ctx.scores[ctx.client.id];
  const mk = axes.map((a) => median(ctx.comps.map((b) => ctx.scores[b.id][a])) ?? 0);
  let g = "";
  [25, 50, 75, 100].forEach((r) => (g += `<polygon points="${poly(axes.map(() => r))}" fill="none" stroke="#e6dfcf"/>`));
  axes.forEach((a, i) => {
    const [x, y] = pt(i, 100), [lx, ly] = pt(i, 122);
    g += `<line x1="${c}" y1="${c}" x2="${x}" y2="${y}" stroke="#e6dfcf"/><text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11.5" fill="#1a2238" font-weight="600">${PILLAR_LABEL[a]}</text>`;
  });
  if (ctx.comps.length) g += `<polygon points="${poly(mk)}" fill="rgba(11,27,63,.12)" stroke="#0b1b3f" stroke-width="2"/>`;
  g += `<polygon points="${poly(axes.map((a) => cs[a]))}" fill="rgba(201,151,74,.25)" stroke="#c9974a" stroke-width="2.5"/>`;
  return `<svg viewBox="-20 -10 ${size + 40} ${size + 20}" width="100%" style="max-height:290px">${g}</svg>
    <div class="legend" style="justify-content:center"><span><i style="background:#c9974a"></i>${esc(ctx.client.name)}</span><span><i style="background:#0b1b3f"></i>Local median</span></div>`;
}

function seasonSVG(trend) {
  const series = trend.series.map((s) => ({ m: new Date(s.month + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short" }), v: s.value })).slice(0, 12);
  const W = 560, H = 200, pad = 26, bw = (W - pad * 2) / Math.max(1, series.length), max = Math.max(1.8, ...series.map((s) => s.v + 0.1));
  let g = "";
  const y1 = H - pad - (1 / max) * (H - pad * 2);
  series.forEach((s, i) => {
    const h = (s.v / max) * (H - pad * 2), x = pad + i * bw + 4, y = H - pad - h;
    const fill = s.v >= 1.3 ? "#c9974a" : s.v >= 1 ? "#e8d3ad" : "#efe7d6";
    g += `<rect x="${x}" y="${y}" width="${bw - 8}" height="${h}" rx="3" fill="${fill}"><title>${s.m}: index ${s.v.toFixed(2)}</title></rect>
      <text x="${x + (bw - 8) / 2}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#6b7285">${s.m}</text>
      <text x="${x + (bw - 8) / 2}" y="${y - 4}" text-anchor="middle" font-size="9.5" fill="#1a2238">${s.v.toFixed(2)}</text>`;
  });
  g += `<line x1="${pad}" x2="${W - pad}" y1="${y1}" y2="${y1}" stroke="#0b1b3f" stroke-dasharray="4 3"/><text x="${W - pad}" y="${y1 - 4}" text-anchor="end" font-size="10" fill="#0b1b3f">1.0 = normal</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%">${g}</svg>`;
}

function igGrid(b) {
  const tiles = b.mRaw?.gridTiles;
  if (tiles?.length) {
    return `<div class="ig">${tiles.map((t) => `<a href="${esc(t.permalink || "#")}" target="_blank" rel="noopener" title="${esc(CT_LABEL[t.shoot_type] || t.shoot_type)}${t.synthetic ? " · likely synthetic" : ""}" style="background:${CT_COLORS[t.shoot_type] || "#999"}">
      ${t.img ? `<img src="${esc(t.img)}" referrerpolicy="no-referrer" loading="lazy" alt="" onerror="this.remove()">` : ""}<span>${t.video ? "▶ " : ""}${esc((CT_LABEL[t.shoot_type] || t.shoot_type).split(" ")[0])}</span></a>`).join("")}</div>`;
  }
  const r = rng(hashStr(b.name + "grid"));
  const entries = Object.entries(b.m.contentMix || { studio: 1 });
  let out = "";
  for (let i = 0; i < 12; i++) {
    let x = r(), pick = entries[0][0];
    for (const [k, v] of entries) { pick = k; if ((x -= v) <= 0) break; }
    const reel = r() < (b.m.formatMix?.reel || 0);
    out += `<div style="background:${CT_COLORS[pick]};opacity:${0.72 + r() * 0.28}" title="${CT_LABEL[pick]}${reel ? " · reel" : ""}"><span>${reel ? "▶ " : ""}${CT_LABEL[pick].split(" ")[0]}</span></div>`;
  }
  return `<div class="ig">${out}</div>`;
}

// ---------- shared filter bar ----------
function filterBar(client, mode, data) {
  const live = METRIC_KEYS.filter((k) => !client.illus.has(k) && client.m[k] != null).length;
  return `<div class="filterbar no-print">
    <div class="title">${esc(client.name)}<small>${esc([client.locality, client.city].filter(Boolean).join(", "))}</small></div>
    <label class="pill">Radius <select id="radius">${[3, 5, 10, 15, 25].map((r) => `<option value="${r}" ${r === state.radius ? "selected" : ""}>${r} km</option>`).join("")}</select></label>
    <div class="seg" id="period"><button data-p="3" class="${state.period === 3 ? "on" : ""}">Last 3 mo</button><button data-p="6" class="${state.period === 6 ? "on" : ""}">Last 6 mo</button></div>
    <label class="toggle"><input type="checkbox" id="anon" ${state.anon ? "checked" : ""}/> Anonymise</label>
    ${data.share ? "" : `<label class="toggle" title="Fill metrics that have no live data yet with clearly labelled sample values"><input type="checkbox" id="fill" ${state.fill ? "checked" : ""}/> Fill gaps (${live}/${METRIC_KEYS.length} live)</label>`}
    ${mode === "audit" ? `<button class="btn-gold" id="pitchbtn">Pitch mode</button>` : data.share || data.preview ? "" : `<button class="btn-gold" id="backbtn">Full dashboard</button>`}
  </div>`;
}
function bindFilters(rerender, client, data) {
  document.getElementById("radius").onchange = (e) => { state.radius = +e.target.value; rerender(); };
  document.querySelectorAll("#period button").forEach((b) => (b.onclick = () => { state.period = +b.dataset.p; rerender(); }));
  document.getElementById("anon").onchange = (e) => { state.anon = e.target.checked; rerender(); };
  const f = document.getElementById("fill"); if (f) f.onchange = (e) => { state.fill = e.target.checked; rerender(true); };
  const base = data.preview ? `preview/${encodeURIComponent(client.name)}` : client.id;
  const p = document.getElementById("pitchbtn"); if (p) p.onclick = () => (location.hash = data.preview ? `#/pitch-preview/${encodeURIComponent(client.name)}` : `#/pitch/${client.id}`);
  const bk = document.getElementById("backbtn"); if (bk) bk.onclick = () => (location.hash = `#/audit/${base}`);
}

// ---------- home / search ----------
async function viewHome() {
  $app.innerHTML = `
  <section class="hero">
    <div class="eyebrow">KYU Audit for Jewellery Brands</div>
    <h1>Type any jeweller.<br>See everything about them online.</h1>
    <p>SEO, AI-answer visibility, Instagram, content style and the season ahead, benchmarked against jewellers in the same locality, built to turn digital activity into store footfall.</p>
    <div class="search">
      <span class="icon">⌕</span>
      <input id="q" autocomplete="off" placeholder="Search a jeweller, e.g. PKB Jewellers or @pkbjewellers" />
      <button id="go">Search</button>
      <div class="suggest" id="sug" hidden></div>
    </div>
    <div class="chips" id="chips"></div>
    <div class="features">
      <div class="feature"><b>Digital presence score</b><span>SEO, AEO and social, scored against the local competitor set.</span></div>
      <div class="feature"><b>Local benchmark</b><span>Followers, handles and 3–6 months of activity for every jeweller in the radius.</span></div>
      <div class="feature"><b>Content & season</b><span>Shoot quality, AI content, grid style, and a 12-month festive and wedding forecast.</span></div>
      <div class="feature"><b>Pitch mode</b><span>A clean, anonymisable view with PDF export and expiring share links.</span></div>
    </div>
  </section>`;
  const q = document.getElementById("q"), sug = document.getElementById("sug");
  if (!state.me.admin) {
    document.getElementById("chips").innerHTML = `<a class="chip" href="#/login">Log in to search the KYU index</a>`;
  } else {
    api("/brands?clients_only=true").then((list) => {
      document.getElementById("chips").innerHTML = list.slice(0, 6).map((b) => `<a class="chip" href="#/audit/${esc(b.id)}">${esc(b.name)}${b.locality ? " · " + esc(b.locality) : ""}</a>`).join("");
    }).catch(() => {});
  }
  let seq = 0;
  const render = async () => {
    const t = q.value.trim();
    if (!t) return (sug.hidden = true);
    const my = ++seq;
    const hits = state.me.admin ? await api("/brands?q=" + encodeURIComponent(t)).catch(() => []) : [];
    if (my !== seq) return;
    sug.innerHTML = hits.slice(0, 6).map((b) => `<div data-go="#/audit/${esc(b.id)}">${esc(b.name)} <small>${esc(b.handle || "")}${b.locality ? " · " + esc(b.locality) : ""}${b.is_client ? "" : " · competitor"}</small></div>`).join("") +
      (state.me.admin ? `<div data-go="#/admin/new?name=${encodeURIComponent(t)}">Add “${esc(t)}” to the index <small>admin · pulls real data</small></div>` : "") +
      `<div data-go="#/preview/${encodeURIComponent(t)}">Preview “${esc(t)}” with illustrative data <small>nothing saved</small></div>`;
    sug.hidden = false;
  };
  q.addEventListener("input", render);
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { const first = sug.querySelector("[data-go]"); if (first) location.hash = first.dataset.go; } });
  document.getElementById("go").onclick = render;
  sug.addEventListener("click", (e) => { const d = e.target.closest("[data-go]"); if (d) location.hash = d.dataset.go; });
  q.focus();
}

// ---------- dashboard ----------
function benchmarkTable(ctx) {
  const cols = [["name", "Jeweller"], ["handle", "IG handle"], ["distanceKm", "Dist"], ["followers", "Followers"], ["posts", `Posts ${state.period}m`],
    ["postsPerWeek", "Posts/wk"], ["engagement", "Eng %"], ["gbpRating", "GBP ★"], ["gbpReviews", "Reviews"], ["aeoShare", "AEO SoV"], ["score", "Score"]];
  const getV = (b, k) => (k === "score" ? ctx.scores[b.id].score : k === "name" ? ctx.label(b) : k === "handle" ? ctx.handle(b) || "" : k === "distanceKm" ? b.distanceKm : metric(b, k));
  const rows = [...ctx.set].sort((a, b) => {
    const x = getV(a, state.sortKey), y = getV(b, state.sortKey);
    if (x == null) return 1; if (y == null) return -1;
    const d = typeof x === "string" ? x.localeCompare(y) : x - y;
    return state.sortAsc ? d : -d;
  });
  const cmp = (b, k, v) => {
    if (b !== ctx.client || v == null || ["name", "handle", "distanceKm", "score"].includes(k)) return "";
    const m = ctx.med(k); return m == null ? "" : v > m ? "cell-good" : v < m ? "cell-bad" : "";
  };
  const cell = (b, k) => {
    const v = getV(b, k);
    switch (k) {
      case "name": return `${esc(v)}${b === ctx.client ? ' <span class="badge-real">Client</span>' : b.is_sample ? ' <span class="badge-illus">Placeholder</span>' : ""}`;
      case "handle": return !v ? "—" : b.is_sample ? esc(v) : `<a href="https://www.instagram.com/${esc(v.slice(1))}/" target="_blank" rel="noopener">${esc(v)}</a>`;
      case "distanceKm": return b === ctx.client ? "—" : v == null ? "?" : `${v} km`;
      case "followers": return val(b, k, fmt(v));
      case "engagement": return val(b, k, v?.toFixed(2) + "%");
      case "aeoShare": return val(b, k, v?.toFixed(1) + "%");
      case "gbpRating": return val(b, k, v?.toFixed(1));
      case "score": return v == null ? "—" : `<b>${val(b, "score", v)}</b>`;
      default: return val(b, k, fmt(v));
    }
  };
  const medCell = (k) => {
    if (["name", "handle", "distanceKm"].includes(k)) return k === "name" ? "Local median" : "";
    const m = k === "score" ? median(ctx.comps.map((c) => ctx.scores[c.id].score)) : ctx.med(k);
    if (m == null) return "—";
    return k === "engagement" ? m.toFixed(2) + "%" : k === "aeoShare" ? m.toFixed(1) + "%" : k === "gbpRating" ? m.toFixed(1) : fmt(Math.round(m * 10) / 10);
  };
  return `<div class="table-scroll"><table id="bench"><thead><tr>${cols.map(([k, l]) => `<th data-k="${k}" class="${state.sortKey === k ? "sorted" + (state.sortAsc ? " asc" : "") : ""}">${l}</th>`).join("")}</tr></thead>
  <tbody>${rows.map((b) => `<tr class="${b === ctx.client ? "client" : ""}">${cols.map(([k]) => `<td class="${cmp(b, k, getV(b, k))}">${cell(b, k)}</td>`).join("")}</tr>`).join("")}
  <tr class="median-row">${cols.map(([k]) => `<td>${medCell(k)}</td>`).join("")}</tr></tbody></table></div>`;
}

function heatStrip(ctx) {
  const weeks = state.period === 3 ? 13 : 26;
  const row = (b) => {
    if (!b.m.activity) return `<div class="name">${esc(ctx.label(b))}</div><div class="na-row">No post history yet</div><div></div>`;
    const acts = b.m.activity.slice(-weeks);
    const cells = acts.map((n, i) => {
      const gap = n === 0 && (acts[i - 1] === 0 || acts[i + 1] === 0);
      const bg = n === 0 ? "#f1ece0" : `rgba(201,151,74,${0.25 + Math.min(1, n / 7) * 0.75})`;
      return `<div class="cell ${gap ? "gap" : ""}" style="background:${bg}" title="${n} posts · week ${i + 1} of ${weeks}${gap ? " · activity gap ≥14 days" : ""}"></div>`;
    }).join("");
    let gaps = 0; for (let i = 0; i < acts.length; i++) if (acts[i] === 0 && acts[i + 1] === 0 && acts[i - 1] !== 0) gaps++;
    return `<div class="name" style="${b === ctx.client ? "font-weight:600" : ""}">${esc(ctx.label(b))}${b.illus.has("activity") ? ' <span class="dot-illus" title="Illustrative">●</span>' : ""}</div><div class="cells" style="grid-template-columns:repeat(${weeks},1fr)">${cells}</div><div class="${gaps ? "cell-bad" : "cell-good"}">${gaps ? gaps + " gap" + (gaps > 1 ? "s" : "") : "No gaps"}</div>`;
  };
  return `<div class="heat">${ctx.set.map(row).join("")}<div></div><div class="weeks"><span>${state.period} months ago</span><span>This week</span></div><div></div></div>
  <div class="legend"><span><i style="background:#f1ece0"></i>No posts</span><span><i style="background:rgba(201,151,74,.5)"></i>1–3</span><span><i style="background:#c9974a"></i>6+</span><span><i style="outline:1.5px solid #c0503a"></i>Gap ≥14 days</span><span><span class="dot-illus">●</span> illustrative</span></div>`;
}

function contentMix(ctx) {
  const bar = (b) => `<div class="name" style="font-size:12px;${b === ctx.client ? "font-weight:600" : ""}">${esc(ctx.label(b))}</div>` +
    (b.m.contentMix ? `<div class="stack">${Object.entries(b.m.contentMix).map(([k, v]) => `<span style="width:${v * 100}%;background:${CT_COLORS[k]}" title="${CT_LABEL[k]}: ${pct(v)}${b.illus.has("contentMix") ? " (illustrative)" : ""}"></span>`).join("")}</div>` : `<div class="na-row">Not analysed yet</div>`);
  return `<div class="hbar">${ctx.set.map(bar).join("")}</div>
    <div class="legend">${Object.keys(CT_COLORS).map((k) => `<span><i style="background:${CT_COLORS[k]}"></i>${CT_LABEL[k]}</span>`).join("")}</div>`;
}

function contentTable(ctx) {
  const rows = ctx.set.map((b) => `<tr class="${b === ctx.client ? "client" : ""}"><td>${esc(ctx.label(b))}</td>
    <td>${val(b, "proShare", pct(metric(b, "proShare")))}</td><td>${val(b, "syntheticShare", pct(b.m.syntheticShare))} <small class="muted">likely</small></td>
    <td>${val(b, "gridCohesion", b.m.gridCohesion)}</td><td>${b.m.formatMix ? val(b, "formatMix", `${pct(b.m.formatMix.reel)} / ${pct(b.m.formatMix.carousel)} / ${pct(b.m.formatMix.image)}`) : "—"}</td><td>${val(b, "ctaRate", pct(b.m.ctaRate))}</td></tr>`).join("");
  return `<div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>Pro shoots</th><th>Synthetic (AI)</th><th>Grid cohesion</th><th>Reel / Carousel / Image</th><th>Posts with CTA</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p class="hint" style="margin-top:8px">Synthetic share is a probabilistic flag (admins can override a post's label) and is never shown on client-facing pitch pages.</p>`;
}

function whatWorks(ctx) {
  const set = ctx.set.filter((b) => b.m.contentMix && b.m.engagement != null);
  if (set.length < 3) return `<p class="hint">Needs content tags and engagement for at least 3 brands.</p>`;
  const types = Object.keys(CT_LABEL).map((k) => {
    const xs = set.map((b) => b.m.contentMix[k] || 0), ys = set.map((b) => b.m.engagement);
    const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
    let num = 0, dx = 0, dy = 0; xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); dx += (x - mx) ** 2; dy += (ys[i] - my) ** 2; });
    return { k, r: num / Math.sqrt(dx * dy || 1) };
  }).sort((a, b) => b.r - a.r);
  const top = ctx.client.m.topPosts;
  return `<ol style="margin:0;padding-left:18px;font-size:13px">${types.slice(0, 3).map((t) => `<li><b>${CT_LABEL[t.k]}</b> correlates ${t.r > 0.2 ? "positively" : "weakly"} with engagement (r = ${t.r.toFixed(2)})</li>`).join("")}</ol>
  <p class="hint" style="margin-top:8px">Indicative only: ${set.length} brands in the sample.</p>
  ${top ? `<h4 style="margin:10px 0 4px;font-size:12.5px;color:#0b1b3f">${esc(ctx.client.name)} top posts</h4><ol style="margin:0;padding-left:18px;font-size:12.5px">${top.map((p) => `<li><a href="${esc(p.permalink)}" target="_blank" rel="noopener">${fmtDate(new Date(p.posted_at))}</a> · ${fmt(p.likes)} likes · ${fmt(p.comments)} comments</li>`).join("")}</ol>` : ""}`;
}

function websiteCard(c) {
  const checks = [["siteHttps", "HTTPS"], ["siteTitle", "Page title"], ["siteH1", "H1 heading"], ["siteMetaDescription", "Meta description"],
    ["siteSchemaLocal", "LocalBusiness schema"], ["siteSchemaProduct", "Product schema"], ["siteFaq", "FAQ schema"], ["siteSitemap", "Sitemap"]];
  const raw = c.mRaw || {};
  if (raw.siteHealth == null) return `<p class="hint">Website not checked yet. Run a refresh (admin).</p>`;
  const s = c.src.siteHealth;
  return `<div class="checks">${checks.map(([k, l]) => `<div class="${raw[k] ? "ok" : "bad"}">${raw[k] ? "✓" : "✕"} ${l}</div>`).join("")}</div>
    <p class="hint" style="margin-top:8px">${raw.siteHealth}/100 · ${esc(s?.src || "")} · ${esc(s?.date || "")}${raw.pagespeed == null ? " · PageSpeed needs an API key" : ""}</p>`;
}

function peaksList(ctx, limit) {
  const mFest = ctx.med("festivePosts");
  const peaks = peaksFrom(ctx.data.season_events, limit);
  if (!peaks.length) return `<p class="hint">No upcoming events. Add them in Settings.</p>`;
  return peaks.map((p) => {
    const startTxt = p.daysToStart < 0 ? `<span class="urgent">Content should have started ${-p.daysToStart} days ago: start now</span>`
      : p.daysToStart <= 21 ? `<span class="urgent">Start content in ${p.daysToStart} days (${fmtDate(p.start)})</span>` : `Start content by ${fmtDate(p.start)} · ${p.lead_weeks} wks ahead`;
    return `<div class="peak"><div class="top"><div><b>${esc(p.name)}</b><div class="when">${fmtDate(p.dateObj)}${p.end_date ? " – " + fmtDate(new Date(p.end_date + "T00:00:00")) : ""}${p.verified ? " · verified" : " · approx, verify"}</div></div><span class="lvl lvl-${esc(p.level.split(" ")[0])}">${esc(p.level)}</span></div>
      <div class="start">${startTxt}</div><ul>${p.themes.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
      ${ctx.client.m.festivePosts != null ? `<div class="when" style="margin-top:4px">Festive posts, last 6 months: ${esc(ctx.client.name)} ${val(ctx.client, "festivePosts", ctx.client.m.festivePosts)} · local median ${mFest == null ? "—" : Math.round(mFest)}</div>` : ""}</div>`;
  }).join("");
}

function funnel(ctx) {
  const c = ctx.client, f = c.m.funnel;
  const stages = [["Reach", f.reach, "Impressions + profile visits · Instagram Insights (client must connect)"], ["Engaged", f.engaged, "Likes, comments, saves, shares"],
    ["Intent actions", f.intent, "Calls, directions, website clicks · GBP Performance (client must grant access)"],
    ["Store visits", f.visits, c.walkins ? `Store entry for week of ${c.walkins.week_start} (real)` : "Weekly walk-ins · enter below"]];
  const max = Math.log10(Math.max(10, f.reach));
  const monday = new Date(TODAY); monday.setDate(TODAY.getDate() - ((TODAY.getDay() + 6) % 7));
  return `<div class="funnel">${stages.map(([l, v, s], i) => `<div class="stage"><div class="bar" style="width:${Math.max(28, (Math.log10(Math.max(v, 1)) / max) * 100)}%;${i === 3 ? "background:#c9974a;color:#0b1b3f" : ""}">${l}: ${fmt(v)}</div><small>${s}</small></div>`).join("")}</div>
  ${ctx.data.share || ctx.data.preview || !state.me.admin ? "" : `<div class="walkin no-print"><input id="wk" type="date" value="${monday.toISOString().slice(0, 10)}"/><input id="walkins" type="number" min="0" placeholder="Walk-ins that week"/><button class="btn-ghost" id="savewalk">Save</button></div>`}
  <p class="hint" style="margin-top:8px">Reach and intent are illustrative until the jeweller connects Instagram Insights and Google Business Profile. Store visits are real once entered.</p>`;
}

function runBadge(run) {
  if (!run) return `<span class="hint" style="margin:0">Never refreshed</span>`;
  const cls = run.status === "done" ? "ok" : run.status === "running" ? "run" : "bad";
  return `<span class="runstat ${cls}">${esc(run.status)}</span> <span class="hint" style="margin:0">last refresh ${fmtTime(run.started_at)}${run.cost_usd ? ` · $${run.cost_usd.toFixed(2)}` : ""}</span>`;
}

async function viewAudit(id, preview = false) {
  loading();
  let payload;
  try { payload = preview ? previewPayload(decodeURIComponent(id)) : await api("/audit/" + encodeURIComponent(id)); } catch (e) { return errorView(e); }
  const render = () => {
    const data = prepare(payload);
    [data.client, ...data.competitors].forEach((b, i) => (b.mRaw = i === 0 ? payload.client.m : payload.competitors[i - 1].m));
    const ctx = context(data), client = ctx.client, s = ctx.scores[client.id];
    const medScore = median(ctx.comps.map((c) => ctx.scores[c.id].score));
    const localRank = rankOf(client, ctx.set, (b) => metric(b, "localRank"), true);
    const sovRank = rankOf(client, ctx.set, (b) => metric(b, "aeoShare"));
    const ppw = metric(client, "postsPerWeek"), mPpw = ctx.med("postsPerWeek");
    const recs = recommendations(ctx);
    const topComp = [...ctx.comps].sort((a, b) => (ctx.scores[b.id].social ?? -1) - (ctx.scores[a.id].social ?? -1))[0];
    const samples = ctx.comps.filter((c) => c.is_sample).length;
    const notConfigured = payload.connectors ? Object.entries(payload.connectors).filter(([, v]) => !v.configured).map(([k]) => k) : [];
    $app.innerHTML = `
      ${filterBar(client, "audit", data)}
      ${data.preview ? `<div class="banner warn"><b>${esc(client.name)} is not in the KYU index.</b> This preview is entirely illustrative and nothing is saved. ${state.me.admin ? `<a href="#/admin/new?name=${encodeURIComponent(client.name)}">Add it to the index</a> to pull real data.` : "Log in to add it."}</div>`
        : `<div class="banner">Hover any number for its source and capture date. A solid green underline means live data; a dotted underline means ${state.fill ? "<b>illustrative data</b> filling a gap" : "illustrative"}; a dash means the data isn't available yet.
          ${samples ? `<br/><b>${samples} competitor${samples > 1 ? "s are" : " is a"} placeholder${samples > 1 ? "s" : ""}.</b> ${state.me.admin ? `<a href="#/admin/brand/${esc(client.id)}">Confirm the real local set</a>.` : ""}` : ""}
          ${notConfigured.length && state.me.admin ? `<br/>Not connected yet: ${notConfigured.join(", ")}. <a href="#/admin">Connector status</a>.` : ""}</div>`}
      <div class="brandcard">
        <div class="avatar">${initials(client.name)}</div>
        <div style="flex:1">
          <h2>${esc(client.full_name || client.name)}</h2>
          <div class="meta">${client.store?.address ? esc(client.store.address) + " · " : esc(client.locality) + " · "}
            ${client.handle ? `<a href="https://www.instagram.com/${esc(client.handle.slice(1))}/" target="_blank" rel="noopener">${esc(client.handle)}</a>` : ""}
            ${client.website ? ` · <a href="${esc(client.website.startsWith("http") ? client.website : "https://" + client.website)}" target="_blank" rel="noopener">${esc(client.website.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>` : ""}
            ${client.since ? ` · Since ${client.since}` : ""}</div>
          ${client.categories?.length ? `<div class="tags">${client.categories.map((c) => `<span class="tag">${esc(c)}</span>`).join("")}</div>` : ""}
        </div>
        <div style="text-align:right;font-size:12px;color:#6b7285">${ctx.scope}<br/>
          ${client.m.followers != null ? `${val(client, "followers", fmt(client.m.followers))} followers` : ""}${client.mRaw?.totalPosts ? ` · ${fmt(client.mRaw.totalPosts)} posts` : ""}
          ${data.preview ? "" : `<br/>${runBadge(payload.last_run)}${state.me.admin ? `<br/><button class="btn-ghost sm no-print" id="refresh">Refresh data</button> <a class="btn-ghost sm no-print" href="#/admin/brand/${esc(client.id)}">Manage</a>` : ""}`}</div>
      </div>
      <div id="runlog"></div>

      <div class="kpis">
        <div class="kpi"><div class="lbl">Digital Presence Score</div><div class="val">${s.score == null ? "—" : val(client, "score", s.score)} <small>/ 100</small></div>
          <div class="sub ${s.score >= medScore ? "up" : "down"}">${s.score == null || medScore == null ? "Needs more data" : `${s.score >= medScore ? "▲" : "▼"} ${Math.abs(s.score - Math.round(medScore))} vs local median (${Math.round(medScore)})`}</div></div>
        <div class="kpi"><div class="lbl">Local search rank</div><div class="val">${localRank ? val(client, "localRank", "#" + localRank) : "—"} <small>of ${ctx.set.length}</small></div>
          <div class="sub">${client.m.localRank != null ? `Avg position ${val(client, "localRank", client.m.localRank)} across jewellery queries` : "Needs SerpAPI"}</div></div>
        <div class="kpi"><div class="lbl">AI answer share of voice</div><div class="val">${client.m.aeoShare != null ? val(client, "aeoShare", client.m.aeoShare.toFixed(0) + "%") : "—"}</div>
          <div class="sub">${sovRank ? `Rank #${sovRank} of ${ctx.set.length}` : "Needs the AEO panel"}${client.m.aeoPosition != null ? ` · avg position ${client.m.aeoPosition}` : ""}</div></div>
        <div class="kpi"><div class="lbl">Posting consistency</div><div class="val">${ppw == null ? "—" : val(client, "postsPerWeek", ppw)} <small>/ wk</small></div>
          <div class="sub ${ppw >= mPpw ? "up" : "down"}">${mPpw == null ? "" : `Local median ${mPpw.toFixed(1)} / wk`}</div></div>
      </div>

      <div class="row r-2-1">
        <div class="card"><h3>Local competitor benchmark ${panelBadge(ctx.set, ["followers", "posts", "engagement", "gbpRating", "aeoShare"])}<span class="spacer"></span><span class="hint" style="margin:0">Click a column to sort · green/red = vs local median</span></h3>${ctx.comps.length ? benchmarkTable(ctx) : `<p class="hint">No competitors yet. ${state.me.admin ? `<a href="#/admin/brand/${esc(client.id)}">Add the local set</a>.` : ""}</p>`}</div>
        <div class="card"><h3>${esc(client.name)} vs market</h3>${radarSVG(ctx)}
          <div class="pillnums">${["seo", "aeo", "social", "content"].map((p) => `<div><b>${s[p] ?? "—"}</b><br/>${PILLAR_LABEL[p]}</div>`).join("")}</div></div>
      </div>

      <h2 class="section-title">Activity history</h2>
      <div class="card" style="margin-top:10px"><h3>Posting cadence, last ${state.period} months ${panelBadge(ctx.set, ["activity"])}</h3>${heatStrip(ctx)}</div>

      <h2 class="section-title">Content analysis</h2>
      <div class="row r-1-1">
        <div class="card"><h3>Content style mix (last 30 posts) ${panelBadge(ctx.set, ["contentMix"])}</h3>${contentMix(ctx)}</div>
        <div class="card"><h3>Instagram grid: ${esc(client.name)}${topComp ? ` vs ${esc(ctx.label(topComp))}` : ""} ${panelBadge([client, topComp].filter(Boolean), ["contentMix"])}</h3>
          <div class="igwrap"><div><div class="ig-head"><span>${esc(client.name)}</span><span>Cohesion ${val(client, "gridCohesion", client.m.gridCohesion)}</span></div>${igGrid(client)}</div>
          ${topComp ? `<div><div class="ig-head"><span>${esc(ctx.label(topComp))}</span><span>Cohesion ${val(topComp, "gridCohesion", topComp.m.gridCohesion)}</span></div>${igGrid(topComp)}</div>` : ""}</div>
          <p class="hint" style="margin-top:8px">Latest 12 posts. Real thumbnails appear once the Instagram connector is live; competitor images are for internal comparison only.</p></div>
      </div>
      <div class="row r-2-1">
        <div class="card"><h3>Shoot quality, synthetic content, format ${panelBadge(ctx.set, ["contentMix", "syntheticShare", "formatMix"])}</h3>${contentTable(ctx)}</div>
        <div class="card"><h3>What works locally</h3>${whatWorks(ctx)}</div>
      </div>

      <h2 class="section-title">Website & search basics</h2>
      <div class="row r-1-1">
        <div class="card"><h3>${esc(client.name)} website checks ${payload.client.m.siteHealth != null ? liveBadge : ""}</h3>${websiteCard(client)}</div>
        <div class="card"><h3>Google Business Profile ${panelBadge([client], ["gbpRating", "gbpReviews", "gbpPhotos", "gbpComplete"])}</h3>
          <div class="checks"><div>Rating ${val(client, "gbpRating", client.m.gbpRating?.toFixed?.(1))}</div><div>Reviews ${val(client, "gbpReviews", fmt(client.m.gbpReviews))}</div>
          <div>Photos ${val(client, "gbpPhotos", client.m.gbpPhotos)}</div><div>Profile completeness ${val(client, "gbpComplete", client.m.gbpComplete + "%")}</div>
          <div>Name, address, phone consistent ${val(client, "napConsistent", client.m.napConsistent ? "Yes" : "No")}</div><div>Review growth, 90 days ${val(client, "gbpReviewGrowth", "+" + client.m.gbpReviewGrowth)}</div></div>
          ${payload.client.m.gbpMapsUrl ? `<p class="hint" style="margin-top:8px"><a href="${esc(payload.client.m.gbpMapsUrl)}" target="_blank" rel="noopener">Open on Google Maps</a></p>` : ""}</div>
      </div>

      <h2 class="section-title">Season ahead</h2>
      <div class="row r-1-1">
        <div class="card"><h3>Jewellery demand index, next 12 months ${payload.trend.real ? liveBadge : illusBadge}</h3><p class="hint">Search interest ÷ 5-year average for gold, bridal, diamond and coin terms${payload.trend.real ? ` (${esc(payload.trend.region)}, Google Trends, ${esc(payload.trend.captured_at)})` : ""}. Gold bars are peaks (≥1.3).</p>${seasonSVG(payload.trend)}</div>
        <div class="card"><h3>Upcoming demand moments</h3><p class="hint">Festival and muhurat dates follow the lunar calendar: mark each verified in Settings.</p><div class="peaks">${peaksList(ctx, 6)}</div></div>
      </div>

      <h2 class="section-title">Digital to footfall</h2>
      <div class="row r-2-1">
        <div class="card"><h3>Recommended next moves <span class="hint" style="margin:0">rule-based · each shows the data that triggered it</span></h3>
          <div class="recs">${recs.slice(0, 6).map((r) => `<div class="rec"><b>${esc(r.title)}</b><div style="font-size:12.5px">${esc(r.body)}</div><div class="why">Why: ${esc(r.why)}</div></div>`).join("") || "<p>No gaps against the local median. Maintain cadence.</p>"}</div>
          ${state.fill ? `<p class="hint" style="margin-top:8px">With gap-filling on, some triggers may come from illustrative numbers. Turn it off to see recommendations from live data only.</p>` : ""}</div>
        <div class="card"><h3>Digital → footfall funnel ${illusBadge}</h3>${funnel(ctx)}</div>
      </div>
      <p class="footer-note">KYU Audit for Jewellery Brands · Official APIs and public business information only · No scraping behind logins.</p>`;
    bindFilters(render, client, data);
    document.querySelectorAll("#bench th").forEach((th) => (th.onclick = () => {
      const k = th.dataset.k; if (state.sortKey === k) state.sortAsc = !state.sortAsc; else { state.sortKey = k; state.sortAsc = ["name", "handle", "distanceKm"].includes(k); } render();
    }));
    const sw = document.getElementById("savewalk");
    if (sw) sw.onclick = async () => {
      const n = document.getElementById("walkins").value, wk = document.getElementById("wk").value;
      if (n === "" || !wk) return toast("Enter the week and a walk-in count");
      try { await api(`/brands/${client.id}/footfall`, { method: "POST", body: { week_start: wk, count: +n } }); toast("Walk-ins saved"); payload = await api("/audit/" + client.id); render(); } catch (e) { toast(e.message); }
    };
    const rb = document.getElementById("refresh");
    if (rb) rb.onclick = () => startRefresh(client.id, document.getElementById("runlog"), async () => { payload = await api("/audit/" + client.id); render(); });
  };
  render();
}

async function startRefresh(id, logEl, onDone, force = false) {
  let run;
  try { run = await api(`/brands/${id}/refresh${force ? "?force=true" : ""}`, { method: "POST" }); }
  catch (e) {
    if (/once a day/.test(e.message) && confirm(e.message + ". Run anyway? (costs API credits)")) return startRefresh(id, logEl, onDone, true);
    return toast(e.message);
  }
  pollRun(run.run_id, logEl, onDone);
}
async function pollRun(runId, logEl, onDone) {
  const r = await api("/runs/" + runId).catch(() => null);
  if (!r) return;
  if (logEl) logEl.innerHTML = runLog(r);
  if (r.status === "running") return setTimeout(() => pollRun(runId, logEl, onDone), 2000);
  toast(`Refresh ${r.status}${r.cost_usd ? ` · $${r.cost_usd.toFixed(2)}` : ""}`);
  onDone && onDone(r);
}
function runLog(r) {
  return `<div class="card runlog"><h3>Refresh #${r.id} · ${esc(r.status)}${r.status === "running" ? ' <span class="spin"></span>' : ""}<span class="spacer"></span><span class="hint" style="margin:0">$${(r.cost_usd || 0).toFixed(2)} so far</span></h3>
    <table><tbody>${r.log.map((l) => `<tr><td>${fmtTime(l.at)}</td><td>${esc(l.brand || "")}</td><td>${esc(l.step)}</td><td><span class="runstat ${l.status === "ok" ? "ok" : l.status === "skipped" ? "skip" : "bad"}">${esc(l.status)}</span></td><td class="wrap">${esc(l.detail)}</td></tr>`).join("") || `<tr><td>Starting…</td></tr>`}</tbody></table></div>`;
}

// ---------- pitch mode (also used for share links) ----------
async function viewPitch(id, opts = {}) {
  loading();
  let payload;
  try {
    payload = opts.preview ? previewPayload(decodeURIComponent(id)) : opts.token ? await api("/share/" + encodeURIComponent(opts.token)) : await api("/audit/" + encodeURIComponent(id));
  } catch (e) { return errorView(e); }
  if (payload.share) { state.anon = payload.share.anon; state.period = payload.share.period; state.radius = payload.share.radius; state.fill = true; }
  const render = () => {
    const data = prepare(payload);
    const ctx = context(data), client = ctx.client, s = ctx.scores[client.id];
    const gaps = biggestGaps(ctx), wins = recommendations(ctx).slice(0, 3), peaks = peaksFrom(data.season_events, 3);
    const n = ctx.set.length;
    const illusCount = METRIC_KEYS.filter((k) => ctx.set.some((b) => b.illus.has(k))).length;
    $app.innerHTML = `
      ${payload.share ? `<div class="banner no-print">Read-only view shared by KYU · link expires ${fmtDate(new Date(payload.share.expires_at))}</div>` : filterBar(client, "pitch", data)}
      <div class="pitch-actions no-print">
        <button class="btn-gold" id="pdf">Export PDF</button>
        ${payload.share || data.preview || !state.me.admin ? "" : `<button class="btn-ghost" id="share">Create share link</button><select id="days" class="btn-ghost"><option value="7">7 days</option><option value="14" selected>14 days</option><option value="30">30 days</option></select>`}
        <span class="hint" style="margin:0">PDF uses your browser's Save as PDF. Numbers match the dashboard exactly.</span>
      </div>
      <div class="pitch">
        <div class="pitch-head">
          <div class="eyebrow">KYU Audit for Jewellery Brands</div>
          <h1>Where ${esc(client.name)} stands in ${esc(client.locality || client.city || "its locality")}</h1>
          <p>Benchmarked against ${ctx.scope} · last ${state.period} months · ${fmtDate(TODAY)}</p>
          <div class="pitch-score"><div>Digital Presence Score</div><b>${s.score ?? "—"}</b><span>/100</span>
            <div>Overall rank #${rankOf(client, ctx.set, (b) => ctx.scores[b.id].score) ?? "—"} of ${n}</div></div>
        </div>
        <div class="pitch-body">
          ${illusCount ? `<div class="banner" style="margin-top:0">This view includes <b>illustrative data</b> for ${illusCount} metric${illusCount > 1 ? "s" : ""} not yet connected (dotted underline). Don't present those as client results.</div>` : `<div class="banner" style="margin-top:0">All numbers are live data. Hover for source and capture date.</div>`}
          <div class="pillars">${["seo", "aeo", "social", "content"].map((p) => {
            const r = rankOf(client, ctx.set, (b) => ctx.scores[b.id][p]);
            return `<div class="pillar"><div class="lbl">${PILLAR_LABEL[p]} rank</div><div class="rank">${r ? "#" + r : "—"} <small>of ${n}</small></div><div class="meter"><span style="width:${s[p] ?? 0}%"></span></div><div class="lbl" style="margin-top:4px">Score ${s[p] ?? "—"} / 100</div></div>`;
          }).join("")}</div>
          <div class="two">
            <div><h3 class="ph3">3 biggest gaps vs local median</h3>
              ${gaps.map((g) => `<div class="gap-item"><b>${g.label}</b>${g.illus ? ' <span class="dot-illus" title="Uses illustrative data">●</span>' : ""}<div class="nums">${esc(client.name)}: <span class="cell-bad">${g.v}</span> · local median: ${g.m}${g.d > 0 ? ` · ${Math.round(-g.gap * 100)}% behind` : " · lower is better"}</div></div>`).join("") || "<p>Ahead of the local median on every tracked metric.</p>"}</div>
            <div><h3 class="ph3">3 quick wins</h3>
              ${wins.map((w, i) => `<div class="win-item"><b>${i + 1}. ${esc(w.title)}</b><div class="nums" style="font-size:12.5px">${esc(w.body)}</div></div>`).join("")}</div>
          </div>
          <h3 class="ph3" style="margin-top:24px">Local positioning</h3>
          <div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>IG handle</th><th>Followers</th><th>Posts ${state.period}m</th><th>Eng %</th><th>GBP ★</th><th>AEO SoV</th><th>Score</th></tr></thead><tbody>
            ${[...ctx.set].sort((a, b) => (ctx.scores[b.id].score ?? -1) - (ctx.scores[a.id].score ?? -1)).map((b) => `<tr class="${b === client ? "client" : ""}"><td>${esc(ctx.label(b))}</td><td>${esc(ctx.handle(b) || "—")}</td><td>${val(b, "followers", fmt(b.m.followers))}</td><td>${val(b, "posts", metric(b, "posts"))}</td><td>${val(b, "engagement", b.m.engagement?.toFixed(2) + "%")}</td><td>${val(b, "gbpRating", b.m.gbpRating?.toFixed(1))}</td><td>${val(b, "aeoShare", b.m.aeoShare?.toFixed(1) + "%")}</td><td><b>${ctx.scores[b.id].score ?? "—"}</b></td></tr>`).join("")}
          </tbody></table></div>
          ${peaks.length ? `<h3 class="ph3" style="margin-top:24px">The season ahead</h3>
          <div class="row r-3" style="margin-top:0">${peaks.map((p) => `<div class="peak"><div class="top"><b>${esc(p.name)}</b><span class="lvl lvl-${esc(p.level.split(" ")[0])}">${esc(p.level)}</span></div><div class="when">${fmtDate(p.dateObj)}${p.verified ? "" : " (approx)"} · start content ${p.daysToStart < 0 ? "now" : "by " + fmtDate(p.start)}</div><ul>${p.themes.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>`).join("")}</div>` : ""}
          <p class="footer-note">Prepared by KYU · ${fmtDate(TODAY)} · Sources: Instagram Graph API, Google Places, PageSpeed Insights, SerpAPI, AEO prompt panel, Google Trends, store entries. Illustrative values are labelled. Synthetic-content flags are excluded from this view.</p>
        </div>
      </div>`;
    if (!payload.share) bindFilters(render, client, data);
    document.getElementById("pdf").onclick = () => window.print();
    const sh = document.getElementById("share");
    if (sh) sh.onclick = async () => {
      try {
        const r = await api("/share", { method: "POST", body: { brand_id: client.id, anon: state.anon, period: state.period, radius: state.radius, days: +document.getElementById("days").value } });
        const url = `${location.origin}/#/share/${r.token}`;
        try { await navigator.clipboard.writeText(url); toast("Share link copied · expires " + fmtDate(new Date(r.expires_at))); } catch { prompt("Copy this link:", url); }
      } catch (e) { toast(e.message); }
    };
  };
  render();
}

// ---------- admin ----------
async function viewLogin(params) {
  $app.innerHTML = `<div class="formcard"><h2>KYU admin login</h2><form id="lf"><label>Password<input type="password" id="pw" autofocus/></label><button class="btn-gold">Log in</button></form><p class="hint" id="lerr"></p></div>`;
  document.getElementById("lf").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/login", { method: "POST", body: { password: document.getElementById("pw").value } }); state.me = await api("/me"); location.hash = params.get("next") || "#/admin"; }
    catch (err) { document.getElementById("lerr").textContent = err.message; }
  };
}

async function viewAdmin() {
  loading();
  let st, list;
  try { [st, list] = await Promise.all([api("/status"), api("/brands")]); } catch (e) { return errorView(e); }
  const conn = Object.entries(st.connectors);
  $app.innerHTML = `
    <div class="adminhead"><h2>Admin</h2><span class="spacer"></span><a class="btn-ghost" href="#/admin/settings">Settings</a> <a class="btn-gold" href="#/admin/new">Add jeweller</a></div>
    <div class="row r-2-1">
      <div class="card"><h3>Jewellers in the index</h3><div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>Type</th><th>Locality</th><th>Competitors</th><th>Last refresh</th><th></th></tr></thead><tbody>
        ${list.map((b) => `<tr><td><a href="#/admin/brand/${esc(b.id)}">${esc(b.name)}</a> <small class="muted">${esc(b.handle || "")}</small></td><td>${b.is_client ? '<span class="badge-real">Client</span>' : b.is_sample ? '<span class="badge-illus">Placeholder</span>' : "Competitor"}</td>
          <td>${esc([b.locality, b.city].filter(Boolean).join(", "))}</td><td>${b.is_client ? b.competitors : ""}</td><td>${b.last_run ? `${esc(b.last_run.status)} · ${fmtTime(b.last_run.started_at)}` : "—"}</td>
          <td>${b.is_client ? `<a href="#/audit/${esc(b.id)}">Dashboard</a>` : ""}</td></tr>`).join("")}</tbody></table></div></div>
      <div class="card"><h3>Data connectors</h3>
        ${conn.map(([k, v]) => `<div class="conn"><span class="runstat ${v.configured ? "ok" : "skip"}">${v.configured ? "on" : "off"}</span> <b>${esc(k)}</b><div class="hint" style="margin:2px 0 0">${esc(v.note)}</div></div>`).join("")}
        <p class="hint" style="margin-top:10px">Keys go in <code>.env</code> (see <code>.env.example</code>), then restart the server. AI model: ${esc(st.model)}.</p></div>
    </div>
    <div class="card" style="margin-top:14px"><h3>Recent refresh runs</h3><table><thead><tr><th>#</th><th>Jeweller</th><th>Status</th><th>Started</th><th>Finished</th><th>Cost</th><th>Error</th></tr></thead><tbody>
      ${st.runs.map((r) => `<tr><td>${r.id}</td><td>${esc(r.brand_id)}</td><td><span class="runstat ${r.status === "done" ? "ok" : r.status === "running" ? "run" : "bad"}">${esc(r.status)}</span></td><td>${fmtTime(r.started_at)}</td><td>${fmtTime(r.finished_at)}</td><td>$${(r.cost_usd || 0).toFixed(2)}</td><td class="wrap">${esc(r.error || "")}</td></tr>`).join("") || `<tr><td colspan="7">No runs yet</td></tr>`}</tbody></table></div>`;
}

function brandForm(b = {}) {
  const s = b.store || {};
  const f = (id, label, v, ph = "", type = "text") => `<label>${label}<input id="${id}" type="${type}" value="${esc(v ?? "")}" placeholder="${esc(ph)}"/></label>`;
  return `<form id="bf" class="grid2">
    ${f("name", "Brand name *", b.name, "PKB Jewellers")}${f("full_name", "Full / legal name", b.full_name)}
    ${f("handle", "Instagram handle or URL", b.handle, "@brand")}${f("website", "Website", b.website, "https://…")}
    ${f("facebook", "Facebook page", b.facebook)}${f("gbp_place_id", "Google place id (optional, auto-found)", b.gbp_place_id)}
    ${f("aliases", "Other names (comma separated)", (b.aliases || []).join(", "), "Short names used in search / AI answers")}${f("categories", "Categories (comma separated)", (b.categories || []).join(", "))}
    ${f("address", "Store address", s.address)}${f("locality", "Locality / area", s.locality, "Chickpet")}
    ${f("city", "City", s.city, "Bengaluru")}${f("state", "State", s.state, "Karnataka")}
    ${f("lat", "Latitude (optional, auto from Google)", s.lat, "", "number")}${f("lng", "Longitude", s.lng, "", "number")}
    ${f("since", "Established (year)", b.since, "", "number")}<label>Type<select id="is_client"><option value="1" ${b.is_client !== false ? "selected" : ""}>Client / prospect</option><option value="0" ${b.is_client === false ? "selected" : ""}>Competitor only</option></select></label>
    <label class="full">Notes<textarea id="notes">${esc(b.notes || "")}</textarea></label>
    <div class="full"><button class="btn-gold">Save</button> <span class="hint" id="ferr"></span></div></form>`;
}
function readBrandForm() {
  const v = (id) => document.getElementById(id).value.trim();
  const num = (id) => (v(id) === "" ? null : +v(id));
  const list = (id) => v(id).split(",").map((x) => x.trim()).filter(Boolean);
  return { name: v("name"), full_name: v("full_name") || null, handle: v("handle") || null, website: v("website") || null, facebook: v("facebook") || null,
    gbp_place_id: v("gbp_place_id") || null, aliases: list("aliases"), categories: list("categories"), address: v("address") || null, locality: v("locality") || null,
    city: v("city") || null, state: v("state") || null, lat: num("lat"), lng: num("lng"), since: num("since"), notes: v("notes") || null, is_client: v("is_client") === "1" };
}

function viewNewBrand(params) {
  $app.innerHTML = `<div class="adminhead"><h2>Add jeweller</h2></div><div class="card">${brandForm({ name: params.get("name") || "" })}</div>`;
  document.getElementById("bf").onsubmit = async (e) => {
    e.preventDefault();
    const body = readBrandForm();
    if (!body.name) return (document.getElementById("ferr").textContent = "Name is required");
    try { const r = await api("/brands", { method: "POST", body }); toast("Saved"); location.hash = `#/admin/brand/${r.id}`; }
    catch (err) { document.getElementById("ferr").textContent = err.message; }
  };
}

async function viewBrandAdmin(id) {
  loading();
  let b;
  try { b = await api("/brands/" + encodeURIComponent(id)); } catch (e) { return errorView(e); }
  const lastRun = b.runs[0];
  $app.innerHTML = `
    <div class="adminhead"><h2>${esc(b.name)}</h2>${b.is_client ? '<span class="badge-real">Client</span>' : ""}<span class="spacer"></span>
      ${b.is_client ? `<a class="btn-ghost" href="#/audit/${esc(b.id)}">Open dashboard</a>` : ""}
      <button class="btn-gold" id="refresh" ${b.can_refresh[0] ? "" : `title="${esc(b.can_refresh[1])}"`}>Refresh data</button></div>
    <div id="runlog">${lastRun ? runLog({ ...lastRun, log: JSON.parse(lastRun.log || "[]") }) : ""}</div>
    ${b.is_client ? `<div class="card" style="margin-top:14px"><h3>Competitor set <span class="hint" style="margin:0">target 5–10 jewellers inside the radius</span></h3>
      <table><thead><tr><th>Jeweller</th><th>Handle</th><th>Distance</th><th>Source</th><th></th></tr></thead><tbody>
      ${b.competitors.map((c) => `<tr><td><a href="#/admin/brand/${esc(c.id)}">${esc(c.name)}</a>${c.is_sample ? ' <span class="badge-illus">Placeholder</span>' : ""}</td><td>${esc(c.handle || "—")}</td><td>${c.distance_km == null ? "?" : c.distance_km + " km"}</td><td>${esc(c.source)}</td><td><button class="btn-ghost sm" data-rm="${esc(c.id)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">None yet</td></tr>`}</tbody></table>
      <div class="inline-form"><input id="cname" placeholder="Add manually: competitor name"/><input id="chandle" placeholder="@instagram"/><input id="csite" placeholder="website"/><button class="btn-ghost" id="cadd">Add</button>
        <span class="spacer"></span><select id="crad" class="btn-ghost"><option>3</option><option>5</option><option selected>10</option><option>15</option></select><button class="btn-gold" id="csug">Suggest from Google Places</button></div>
      <div id="sugs"></div></div>` : ""}
    <div class="card" style="margin-top:14px"><h3>Profile</h3>${brandForm(b)}<p class="hint">Delete: <button class="btn-ghost sm" id="del">Delete jeweller</button></p></div>
    ${b.is_client ? `<div class="card" style="margin-top:14px"><h3>Weekly walk-ins (store footfall)</h3>
      <div class="inline-form"><input id="fw" type="date"/><input id="fc" type="number" min="0" placeholder="Walk-ins"/><button class="btn-ghost" id="fadd">Save week</button></div>
      <table><thead><tr><th>Week starting</th><th>Walk-ins</th><th>Source</th></tr></thead><tbody>${b.footfall.map((f) => `<tr><td>${esc(f.week_start)}</td><td>${fmt(f.count)}</td><td>${esc(f.source)}</td></tr>`).join("") || `<tr><td colspan="3">No entries yet</td></tr>`}</tbody></table></div>` : ""}
    <div class="card" style="margin-top:14px"><h3>Latest stored metrics</h3><div class="table-scroll"><table><thead><tr><th>Metric</th><th>Value</th><th>Source</th><th>Captured</th></tr></thead><tbody>
      ${Object.keys(b.m).sort().map((k) => `<tr><td>${esc(k)}</td><td class="wrap">${esc(typeof b.m[k] === "object" ? JSON.stringify(b.m[k]).slice(0, 120) : b.m[k])}</td><td>${esc(b.src[k]?.src)}</td><td>${esc(b.src[k]?.date)}</td></tr>`).join("") || `<tr><td colspan="4">No data yet: run a refresh</td></tr>`}</tbody></table></div></div>`;
  const reload = () => viewBrandAdmin(id);
  document.getElementById("refresh").onclick = () => startRefresh(b.id, document.getElementById("runlog"), reload);
  if (lastRun && lastRun.status === "running") pollRun(lastRun.id, document.getElementById("runlog"), reload);
  document.getElementById("bf").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/brands/" + b.id, { method: "PUT", body: readBrandForm() }); toast("Saved"); reload(); } catch (err) { document.getElementById("ferr").textContent = err.message; }
  };
  document.getElementById("del").onclick = async () => {
    if (!confirm(`Delete ${b.name} and all its stored data? This cannot be undone.`)) return;
    await api("/brands/" + b.id, { method: "DELETE" }); toast("Deleted"); location.hash = "#/admin";
  };
  document.querySelectorAll("[data-rm]").forEach((btn) => (btn.onclick = async () => { await api(`/brands/${b.id}/competitors/${btn.dataset.rm}`, { method: "DELETE" }); reload(); }));
  const cadd = document.getElementById("cadd");
  if (cadd) cadd.onclick = async () => {
    const name = document.getElementById("cname").value.trim();
    if (!name) return toast("Enter a name");
    try { await api(`/brands/${b.id}/competitors`, { method: "POST", body: { name, handle: document.getElementById("chandle").value || null, website: document.getElementById("csite").value || null } }); reload(); } catch (e) { toast(e.message); }
  };
  const csug = document.getElementById("csug");
  if (csug) csug.onclick = async () => {
    const box = document.getElementById("sugs");
    box.innerHTML = `<p class="hint">Searching Google Places…</p>`;
    try {
      const list = await api(`/brands/${b.id}/suggest?radius=${document.getElementById("crad").value}`);
      box.innerHTML = `<table><thead><tr><th>Jeweller</th><th>Address</th><th>Distance</th><th>Rating</th><th></th></tr></thead><tbody>${list.map((p, i) => `<tr><td>${esc(p.name)}</td><td class="wrap">${esc(p.address)}</td><td>${p.distance_km} km</td><td>${p.rating ?? "—"} (${fmt(p.reviews)})</td><td>${p.already_linked ? "Added" : `<button class="btn-ghost sm" data-add="${i}">Add</button>`}</td></tr>`).join("")}</tbody></table>`;
      box.querySelectorAll("[data-add]").forEach((btn) => (btn.onclick = async () => {
        const p = list[+btn.dataset.add];
        await api(`/brands/${b.id}/competitors`, { method: "POST", body: { place_id: p.place_id, name: p.name, address: p.address, website: p.website, lat: p.lat, lng: p.lng, distance_km: p.distance_km } });
        btn.replaceWith("Added"); toast(`${p.name} added. Set its Instagram handle on its page.`);
      }));
    } catch (e) { box.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  };
  const fadd = document.getElementById("fadd");
  if (fadd) fadd.onclick = async () => {
    const wk = document.getElementById("fw").value, n = document.getElementById("fc").value;
    if (!wk || n === "") return toast("Enter the week and count");
    await api(`/brands/${b.id}/footfall`, { method: "POST", body: { week_start: wk, count: +n } }); reload();
  };
}

async function viewSettings() {
  loading();
  let s;
  try { s = await api("/settings"); } catch (e) { return errorView(e); }
  const evRow = (e = {}) => `<tr><td><input data-f="name" value="${esc(e.name || "")}"/></td><td><input data-f="date" type="date" value="${esc(e.date || "")}"/></td><td><input data-f="end_date" type="date" value="${esc(e.end_date || "")}"/></td>
    <td><select data-f="level">${["Low", "Medium", "High", "Very high"].map((l) => `<option ${l === e.level ? "selected" : ""}>${l}</option>`).join("")}</select></td>
    <td><input data-f="lead_weeks" type="number" min="0" style="width:60px" value="${e.lead_weeks ?? 4}"/></td><td><input data-f="themes" value="${esc((e.themes || []).join(" | "))}" placeholder="Theme 1 | Theme 2 | Theme 3"/></td>
    <td><input data-f="verified" type="checkbox" ${e.verified ? "checked" : ""}/></td><td><button class="btn-ghost sm" data-del>✕</button></td></tr>`;
  const prRow = (p = {}) => `<tr><td><select data-f="grp">${["Discovery", "Occasion", "Product", "Trust", "Brand"].map((g) => `<option ${g === p.grp ? "selected" : ""}>${g}</option>`).join("")}</select></td>
    <td><input data-f="text" value="${esc(p.text || "")}" style="width:100%"/></td><td><input data-f="active" type="checkbox" ${p.active !== 0 ? "checked" : ""}/></td><td><button class="btn-ghost sm" data-del>✕</button></td></tr>`;
  $app.innerHTML = `
    <div class="adminhead"><h2>Settings</h2></div>
    <div class="card"><h3>Score weights</h3><div class="inline-form">${["seo", "aeo", "social"].map((k) => `<label>${k.toUpperCase()} <input id="w_${k}" type="number" min="0" value="${s.weights[k]}" style="width:70px"/></label>`).join("")}<button class="btn-gold" id="wsave">Save weights</button></div>
      <p class="hint" style="margin-top:8px">Limits per refresh: ${s.limits.aeo_max_prompts} prompts × ${s.limits.aeo_runs_per_prompt} runs, ${s.limits.vision_max_posts} posts tagged per brand, cost cap $${s.limits.run_cost_cap_usd}. Change in <code>.env</code>.</p></div>
    <div class="card" style="margin-top:14px"><h3>Seasonal demand moments <span class="hint" style="margin:0">verify lunar dates each year</span></h3>
      <div class="table-scroll"><table class="edit" id="evt"><thead><tr><th>Name</th><th>Date</th><th>End</th><th>Demand</th><th>Lead wks</th><th>Themes</th><th>Verified</th><th></th></tr></thead><tbody>${s.season_events.map(evRow).join("")}</tbody></table></div>
      <div class="inline-form"><button class="btn-ghost" id="evadd">Add event</button><button class="btn-gold" id="evsave">Save events</button></div></div>
    <div class="card" style="margin-top:14px"><h3>AEO prompt panel <span class="hint" style="margin:0">[area], [city], [jeweller], [competitor] are filled per client</span></h3>
      <div class="table-scroll"><table class="edit" id="prt"><thead><tr><th>Group</th><th>Prompt</th><th>Active</th><th></th></tr></thead><tbody>${s.aeo_prompts.map(prRow).join("")}</tbody></table></div>
      <div class="inline-form"><button class="btn-ghost" id="pradd">Add prompt</button><button class="btn-gold" id="prsave">Save prompts</button></div></div>`;
  const bindDel = () => document.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => b.closest("tr").remove()));
  bindDel();
  const rows = (sel) => [...document.querySelectorAll(sel + " tbody tr")].map((tr) => Object.fromEntries([...tr.querySelectorAll("[data-f]")].map((i) => [i.dataset.f, i.type === "checkbox" ? i.checked : i.value])));
  document.getElementById("evadd").onclick = () => { document.querySelector("#evt tbody").insertAdjacentHTML("beforeend", evRow()); bindDel(); };
  document.getElementById("pradd").onclick = () => { document.querySelector("#prt tbody").insertAdjacentHTML("beforeend", prRow()); bindDel(); };
  document.getElementById("wsave").onclick = async () => {
    try { await api("/settings/weights", { method: "PUT", body: { seo: +w_seo.value, aeo: +w_aeo.value, social: +w_social.value } }); toast("Weights saved"); } catch (e) { toast(e.message); }
  };
  document.getElementById("evsave").onclick = async () => {
    const ev = rows("#evt").filter((r) => r.name && r.date).map((r) => ({ ...r, lead_weeks: +r.lead_weeks, end_date: r.end_date || null, themes: r.themes.split("|").map((t) => t.trim()).filter(Boolean) }));
    try { await api("/settings/events", { method: "PUT", body: ev }); toast(`${ev.length} events saved`); } catch (e) { toast(e.message); }
  };
  document.getElementById("prsave").onclick = async () => {
    const pr = rows("#prt").filter((r) => r.text.trim());
    try { await api("/settings/prompts", { method: "PUT", body: pr }); toast(`${pr.length} prompts saved`); } catch (e) { toast(e.message); }
  };
}

function viewMethodology() {
  const defs = [
    ["Engagement rate", "(likes + comments) ÷ followers, averaged over the last 30 posts."],
    ["Posts per week", "Posts in the selected window ÷ weeks in that window (13 or 26)."],
    ["Activity gap", "Any period of 14 or more days with no post."],
    ["AEO share of voice", "Mentions of the brand across all prompt answers ÷ total mentions of all brands in the set."],
    ["AEO mention position", "Average order in which the brand is named in an answer (1 is first), only where it appears."],
    ["Local rank", "Average position in Google local and organic results across 5 local jewellery queries (21 = not on page one)."],
    ["Pillar sub-score", "Percentile of the brand within the local competitor set, 0–100, averaged across the pillar's metrics that have data."],
    ["Digital Presence Score", "Weighted average of the SEO, AEO and Social sub-scores (weights in Settings). Pillars without data are left out and the weights re-balanced."],
    ["Grid cohesion", "0–100: how close the dominant colours of the latest 12 posts are to each other (vision model palettes)."],
    ["Seasonality index", "Month search interest ÷ five-year average: 1.0 is normal, 1.5 is 50% above normal."],
  ];
  const pill = Object.entries(PILLARS).map(([p, ms]) => `<tr><td><b>${PILLAR_LABEL[p]}</b></td><td>${ms.map(([k, d]) => `${k}${d < 0 ? " (lower is better)" : ""}`).join(", ")}</td></tr>`).join("");
  $app.innerHTML = `<div class="method">
    <h2>Methodology</h2>
    <p>Every brand, client or competitor, is scored the same way, so the numbers are comparable. Scores read as <b>“where you stand locally”</b>: each metric is turned into a percentile within the jewellers inside the selected radius.</p>
    <h3>Pillars and metrics</h3><table><tbody>${pill}</tbody></table>
    <p class="hint" style="margin-top:6px">Content is shown on the radar for context but is not part of the Digital Presence Score.</p>
    <h3>Metric definitions</h3><table><tbody>${defs.map(([a, b]) => `<tr><td style="width:220px"><b>${a}</b></td><td>${b}</td></tr>`).join("")}</tbody></table>
    <h3>Data sources</h3>
    <ul><li>Instagram: Graph API Business Discovery through a KYU-owned business account (public business and creator accounts only).</li>
    <li>Google Business Profile: Google Places API. Competitors are suggested from Places within the radius and confirmed by an admin.</li>
    <li>Website: a plain fetch of the public homepage, plus PageSpeed Insights for mobile performance.</li>
    <li>Local rank: SerpAPI Google results for the store's city.</li>
    <li>AEO: each prompt is asked of Claude with web search, several times; brand mentions are matched by name and alias.</li>
    <li>Content: Claude vision labels each recent post (shoot type, likely-synthetic, palette). Labels are cached and can be overridden.</li>
    <li>Seasonality: Google Trends (5 years) when available; festival dates are kept in an editable table.</li>
    <li>Footfall: weekly walk-ins entered by the store.</li></ul>
    <h3>Data honesty</h3>
    <ul><li>Every number shows its source and capture time on hover.</li><li>Anything that is not real data is labelled <span class="badge-illus">Illustrative data</span>, including in PDFs; turning off “Fill gaps” shows live data only.</li>
    <li>Official APIs only. No scraping behind logins. Public business information only, with no follower personal data.</li><li>If a source fails, the refresh log records it and the metric shows as unavailable.</li></ul>
  </div>`;
}

// ---------- router ----------
async function route() {
  const [path, qs] = location.hash.replace(/^#/, "").split("?");
  const params = new URLSearchParams(qs || "");
  const parts = (path || "/").split("/").filter(Boolean);
  window.scrollTo(0, 0);
  document.getElementById("navadmin").hidden = !state.me.admin;
  document.getElementById("navlogin").hidden = state.me.admin || !state.me.auth_enabled;
  document.getElementById("navlogout").hidden = !(state.me.admin && state.me.auth_enabled);
  const needAdmin = ["audit", "pitch", "admin"].includes(parts[0]) && !state.me.admin;
  if (needAdmin) { location.hash = "#/login?next=" + encodeURIComponent(location.hash); return; }
  if (parts[0] === "audit" && parts[1] === "preview" && parts[2]) return viewAudit(parts[2], true);
  if (parts[0] === "preview" && parts[1]) return viewAudit(parts[1], true);
  if (parts[0] === "pitch-preview" && parts[1]) return viewPitch(parts[1], { preview: true });
  if (parts[0] === "audit" && parts[1]) return viewAudit(decodeURIComponent(parts[1]));
  if (parts[0] === "pitch" && parts[1]) return viewPitch(decodeURIComponent(parts[1]));
  if (parts[0] === "share" && parts[1]) return viewPitch(null, { token: parts[1] });
  if (parts[0] === "login") return viewLogin(params);
  if (parts[0] === "admin" && parts[1] === "new") return viewNewBrand(params);
  if (parts[0] === "admin" && parts[1] === "brand" && parts[2]) return viewBrandAdmin(decodeURIComponent(parts[2]));
  if (parts[0] === "admin" && parts[1] === "settings") return viewSettings();
  if (parts[0] === "admin") return viewAdmin();
  if (parts[0] === "methodology") return viewMethodology();
  viewHome();
}

(async () => {
  state.me = await api("/me").catch(() => ({ admin: false, auth_enabled: true }));
  document.getElementById("navlogout").onclick = async (e) => { e.preventDefault(); await api("/logout", { method: "POST" }); state.me = await api("/me"); location.hash = "#/"; route(); };
  window.addEventListener("hashchange", route);
  route();
})();
