/* KYU Audit for Jewellery Brands — web app (vanilla JS, talks to the FastAPI backend in /backend). */

const $app = document.getElementById("app");
const state = { loc: "", period: 6, radius: 10, anon: false, fill: false, sortKey: "score", sortAsc: false, me: { admin: false, auth_enabled: false } };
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
const can = (f) => !!(state.me && (state.me.admin || (state.me.features || []).includes(f)));
function toast(msg) { const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2800); }

// ---------- picture cards: a rounded 3D card for any picture, swipeable like a deck (drag, arrows, keys) ----------
// items: [{img, kicker, title, lines: [html], actions: [{label, primary, fn}], href, hrefLabel, color, initial}]
function cardStack(items, start = 0) {
  if (!items || !items.length) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const n = items.length; let i = Math.max(0, Math.min(start, n - 1));
  const back = document.activeElement;
  const ov = document.createElement("div");
  ov.className = "cs-ov"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true");
  ov.innerHTML = `<div class="cs-stage"></div>${n > 1 ? `<div class="cs-nav"><button class="cs-b" data-p aria-label="Previous">←</button><span class="cs-n"></span><button class="cs-b" data-n aria-label="Next">→</button></div>` : ""}<button class="cs-x" aria-label="Close">×</button>`;
  document.body.appendChild(ov); document.body.classList.add("cs-lock");
  const stage = ov.querySelector(".cs-stage");
  const html = (it) => `${it.img ? `<div class="cs-img"><img src="${esc(it.img)}" alt="" referrerpolicy="no-referrer" draggable="false"></div>` : `<div class="cs-img none" style="--cc:${esc(it.color || "")}">${esc(it.initial || "")}</div>`}
    <span class="cs-stamp l">Next</span><span class="cs-stamp r">Back</span>
    <div class="cs-body">${it.kicker ? `<p class="kicker">${esc(it.kicker)}</p>` : ""}<h3>${esc(it.title || "")}</h3>${(it.lines || []).filter(Boolean).map((l) => `<p>${l}</p>`).join("")}
    <div class="cs-act">${(it.actions || []).map((a, k) => `<button class="btn sm ${a.primary ? "" : "quiet"}" data-a="${k}">${esc(a.label)}</button>`).join("")}${it.href ? `<a class="btn sm quiet" href="${esc(it.href)}" target="_blank" rel="noopener">${esc(it.hrefLabel || "Source ↗")}</a>` : ""}</div></div>`;
  const make = (k, cls) => {
    const c = document.createElement("div"); c.className = "cs-card " + cls; c.innerHTML = html(items[k]);
    const im = c.querySelector(".cs-img img");
    if (im) im.onerror = () => { const d = im.parentNode; d.classList.add("none"); d.style.setProperty("--cc", items[k].color || ""); d.textContent = items[k].initial || ""; };
    return c;
  };
  let top = null;
  const render = (enter) => {
    stage.innerHTML = "";
    for (let d = Math.min(2, n - 1); d >= 1; d--) stage.appendChild(make((i + d) % n, "back" + d));
    top = make(i, "top" + (enter && !reduce ? " in" : "")); stage.appendChild(top);
    const cnt = ov.querySelector(".cs-n"); if (cnt) cnt.textContent = `${i + 1} / ${n}`;
    top.querySelectorAll("[data-a]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const a = items[i].actions[+b.dataset.a]; if (a.close !== false) close(); a.fn(items[i]); }));
    wire(top);
  };
  const step = (dir) => {   // dir 1 = next (card leaves left), -1 = back (leaves right)
    if (n < 2) return;
    const c = top; c.classList.remove("in", "drag");
    if (!reduce) { c.classList.add("fly"); c.style.transform = `translate(${dir > 0 ? "-" : ""}140%, 40px) rotate(${dir > 0 ? -24 : 24}deg)`; }
    i = (i + dir + n) % n;
    setTimeout(() => render(true), reduce ? 0 : 230);
  };
  const wire = (c) => {
    let x0 = 0, y0 = 0, dx = 0, dy = 0, t0 = 0, on = false;
    const sl = c.querySelector(".cs-stamp.l"), sr = c.querySelector(".cs-stamp.r");
    c.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, a") || n < 2) return;
      on = true; x0 = e.clientX; y0 = e.clientY; dx = dy = 0; t0 = Date.now(); c.classList.remove("in"); c.classList.add("drag"); c.setPointerCapture(e.pointerId);
    });
    c.addEventListener("pointermove", (e) => {
      const r = c.getBoundingClientRect();
      if (!on) {   // gentle 3D tilt and a light sheen that follow the pointer
        if (reduce || e.pointerType !== "mouse") return;
        const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
        c.style.setProperty("--ry", `${(px - 0.5) * 10}deg`); c.style.setProperty("--rx", `${(0.5 - py) * 8}deg`);
        c.style.setProperty("--gx", `${px * 100}%`); c.style.setProperty("--gy", `${py * 100}%`);
        return;
      }
      dx = e.clientX - x0; dy = e.clientY - y0;
      c.style.transform = `translate(${dx}px, ${dy * 0.35}px) rotate(${dx / 16}deg)`;
      sl.style.opacity = Math.min(1, Math.max(0, -dx / 110)); sr.style.opacity = Math.min(1, Math.max(0, dx / 110));
    });
    const end = () => {
      if (!on) return; on = false; c.classList.remove("drag");
      const fast = Math.abs(dx) / Math.max(1, Date.now() - t0) > 0.6;
      if (Math.abs(dx) > 110 || (fast && Math.abs(dx) > 40)) return step(dx < 0 ? 1 : -1);
      c.style.transform = ""; sl.style.opacity = sr.style.opacity = 0;
    };
    c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
    c.addEventListener("pointerleave", () => { if (!on) { c.style.setProperty("--rx", "0deg"); c.style.setProperty("--ry", "0deg"); } });
  };
  const key = (e) => { if (e.key === "Escape") close(); else if (e.key === "ArrowRight") step(1); else if (e.key === "ArrowLeft") step(-1); };
  function close() {
    document.removeEventListener("keydown", key); ov.classList.add("out");
    if (top && !reduce) { top.classList.remove("in"); top.style.transform = "translateY(40px) scale(.9) rotateX(12deg)"; top.style.opacity = "0"; }
    setTimeout(() => { ov.remove(); document.body.classList.remove("cs-lock"); if (back && back.focus) back.focus(); }, reduce ? 0 : 240);
  }
  document.addEventListener("keydown", key);
  ov.addEventListener("click", (e) => { if (e.target === ov || e.target === stage) close(); });
  ov.querySelector(".cs-x").onclick = close;
  const pb = ov.querySelector("[data-p]"), nb = ov.querySelector("[data-n]");
  if (pb) pb.onclick = () => step(-1); if (nb) nb.onclick = () => step(1);
  render(true); ov.querySelector(".cs-x").focus();
}

async function api(path, opts = {}) {
  const res = await fetch("/api" + path, { headers: { "Content-Type": "application/json" }, credentials: "same-origin", ...opts,
    body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body });
  if (res.status === 401 && !path.startsWith("/login")) { location.hash = "#/login?next=" + encodeURIComponent(location.hash); throw new Error("Login required"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail ? (typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail)) : res.statusText);
  return data;
}
function errorView(e) { $app.innerHTML = `<div class="note warn" style="margin-top:48px"><p><b>That did not load.</b> ${esc(e.message)}</p></div>`; }

// ---------- client sign-off: Approved / Let's discuss under everything the team posts ----------
// The jeweller's login gets the buttons; the team sees the answer. `A` is the map from /brands/{id}/approvals.
const slugOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
function apprBar(A, key) {
  const a = A && A[key]; if (!a) return "";
  const on = (s) => a.status === s && !a.changed;
  const said = a.status === "approved" ? "Approved" : "Let's discuss";
  const info = a.status === "waiting" ? (state.me.admin ? "Waiting for the client" : "") : a.changed ? `Changed since “${said}” on ${fmtTime(a.at)}` : `${state.me.admin ? said + " · " : ""}${fmtTime(a.at)}`;
  return `<div class="appr ${a.changed ? "changed" : a.status}" data-appr="${esc(key)}">
    ${state.me.admin ? "" : `<div class="appr-b"><button data-s="approved" class="${on("approved") ? "on" : ""}" aria-pressed="${on("approved")}" aria-label="Approve ${esc(a.title)}">${on("approved") ? "✓ Approved" : "Approve"}</button><button data-s="discuss" class="${on("discuss") ? "on" : ""}" aria-pressed="${on("discuss")}" aria-label="Let's discuss ${esc(a.title)}">Let's discuss</button></div>`}
    ${info ? `<p class="appr-i">${esc(info)}</p>` : ""}${a.note ? `<p class="appr-n">“${esc(a.note)}”</p>` : ""}</div>`;
}
function wireAppr(root, cid, A) {
  if (state.me.admin) return;
  root.querySelectorAll("[data-appr]").forEach((el) => wireApprOne(el, cid, A));
}
function wireApprOne(el, cid, A) {
  const key = el.dataset.appr;
  const redraw = () => { const t = document.createElement("div"); t.innerHTML = apprBar(A, key); const n = t.firstElementChild; el.replaceWith(n); wireApprOne(n, cid, A); return n; };
  const send = async (status, note = "") => {
    el.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      A[key] = await api(`/brands/${encodeURIComponent(cid)}/approvals`, { method: "PUT", body: { item: key, status, note } });
      toast(status === "approved" ? "Approved. Your KYU team can see it." : status === "discuss" ? "Sent. Your KYU team will discuss it with you." : "Answer cleared");
      redraw();
    } catch (e) { toast(e.message); el.querySelectorAll("button").forEach((b) => (b.disabled = false)); }
  };
  el.querySelectorAll("[data-s]").forEach((b) => (b.onclick = () => {
    const s = b.dataset.s;
    if (s === "approved") return send(b.classList.contains("on") ? "waiting" : "approved");   // a second tap takes it back
    if (el.querySelector(".appr-f")) return el.querySelector(".appr-f").remove();
    const f = document.createElement("form"); f.className = "appr-f";
    f.innerHTML = `<textarea rows="3" maxlength="1000" aria-label="What would you like to discuss?" placeholder="What would you like to change? (optional)">${esc(A[key].note || "")}</textarea><button class="btn sm">Send</button>`;
    f.onsubmit = (e) => { e.preventDefault(); send("discuss", f.querySelector("textarea").value); };
    el.appendChild(f); f.querySelector("textarea").focus();
  }));
}
function apprCount(A, kinds) {
  const v = Object.entries(A || {}).filter(([k]) => kinds.includes(k.split(":")[0])).map(([, a]) => a);
  const n = (s) => v.filter((a) => a.status === s && !a.changed).length;
  return v.length ? `${n("approved")} approved · ${n("discuss")} to discuss · ${v.length - n("approved") - n("discuss")} waiting` : "";
}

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
  return { ...b, m, mRaw: b.m || {}, illus, distanceKm, src: { ...b.src }, locality: b.store?.locality || "", city: b.store?.city || "" };
}

function prepare(payload) {
  const client = normalize(payload.client, state.fill);
  const competitors = payload.competitors.map((c) => normalize(c, state.fill));
  const latestWalk = payload.footfall?.[0];
  if (latestWalk) { client.m.funnel = { ...client.m.funnel, visits: latestWalk.count }; client.walkins = latestWalk; }
  const out = { ...payload, client, competitors, weights: payload.weights || DEFAULT_WEIGHTS };
  if (state.loc.startsWith("area:")) {
    const a = (payload.areas || []).find((x) => "area:" + x.id === state.loc);
    if (a) return atArea(out, a);
  }
  out.competitors = competitors.filter((c) => !c.area);   // jewellers of an extra area only show when it is picked
  return state.loc ? atLocality(out, state.loc) : out;
}

// An area the client has no shop in: that area's jewellers, distances from its centre, and the client's rank and AI share there.
function atArea(data, area) {
  const client = data.client, own = client.mRaw.areaMetrics?.[area.id] || {};
  for (const k of ["localRank", "aeoShare", "aeoMentionRate", "aeoPosition"]) {
    client.m[k] = own[k] ?? null;
    client.illus.delete(k);
    client.src[k] = client.src.areaMetrics;
  }
  client.mRaw = { ...client.mRaw, aeoMentionRate: own.aeoMentionRate };
  return { ...data, client, competitors: data.competitors.filter((c) => c.area === area.id), area };
}

// One store's locality: that store's Google profile against the jewellers in the same PIN code, distances from that store.
function atLocality(data, pin) {
  const client = data.client, st = (client.stores || []).find((s) => s.pincode === pin);
  if (!st) return data;
  client.store = st;
  client.locality = st.locality || client.locality;
  if (st.id !== client.stores[0].id) {
    const g = (client.mRaw.storesGbp || []).find((profile) => profile.store_id === st.id);
    const values = { gbpRating: g?.rating, gbpReviews: g?.reviews, gbpPhotos: g?.photos, gbpComplete: g?.complete,
      gbpReviewGrowth: null, napConsistent: null, localRank: null };
    for (const [key, value] of Object.entries(values)) {
      client.m[key] = value ?? null;
      client.illus.delete(key);
      client.src[key] = value != null && (g?.captured_at
        ? { src: "Google Places API", date: g.captured_at } : client.src.storesGbp);
    }
    client.mRaw = { ...client.mRaw, gbpMapsUrl: g?.maps_url };
  }
  const km = (a, b) => Math.hypot((b.lng - a.lng) * 111.32 * Math.cos((a.lat * Math.PI) / 180), (b.lat - a.lat) * 110.57);
  const competitors = data.competitors.filter((c) => c.store?.pincode === pin).map((c) => ({
    ...c, distanceKm: [st.lat, st.lng, c.store.lat, c.store.lng].every(Number.isFinite)
      ? +km(st, c.store).toFixed(2) : null }));
  return { ...data, client, competitors, locality: st };
}
function localityLabel(s, i) {
  return `${s.pincode}${s.locality ? " · " + s.locality : ""}${i === 0 ? " (main)" : ""}`;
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
// A blank with a known reason: the store has no Instagram account or website, its site is down, or AI answers never name it.
const IG_KEYS = new Set(["followers", "totalPosts", "posts3m", "posts6m", "posts", "postsPerWeek", "engagement", "formatMix", "reelShare", "ctaRate",
  "captionNonEnglish", "contentMix", "proShare", "syntheticShare", "gridCohesion", "festivePosts", "activity", "topPosts", "followerGrowth90", "gridTiles"]);
function naReason(b, key) {
  const k = srcKey(key), a = (b.mRaw || b.m || {}).absent || {};
  if (IG_KEYS.has(k) && (a.instagram || !b.handle)) return ["No account", a.instagram || "No Instagram account on file"];
  if ((k.startsWith("site") || k === "pagespeed" || k === "schema" || k === "napConsistent") && (a.website || !b.website)) return ["No website", a.website || "No website on file"];
  if ((k.startsWith("site") || k === "pagespeed" || k === "schema") && a.website_down) return ["Site down", a.website_down];
  if (k === "gbpPhone" && a.phone) return ["Not listed", a.phone];
  if ((k === "engagement" || k === "topPosts") && a.likes_hidden) return ["Likes hidden", a.likes_hidden];
  if (k === "aeoPosition" && (b.m.aeoMentionRate === 0 || b.mRaw?.aeoMentionRate === 0)) return ["Not named", "Not named in any AI answer checked, so it has no position"];
  return null;
}
function naCell(b, key) {
  const r = naReason(b, key);
  return r ? `<span class="na-why" title="${esc(r[1])}">${r[0]}</span>` : `<span class="na" title="${esc(`Data unavailable · needs ${SOURCE_HINT[srcKey(key)] || "a connector"}`)}">—</span>`;
}
function val(b, key, text) {
  const k = srcKey(key);
  const v = key === "score" || key === "address" || key === "totalPosts" ? 0 : metric(b, key);
  if (v == null || (key === "totalPosts" && b.m.totalPosts == null && naReason(b, key))) return naCell(b, key);
  if (key === "score") return `<span class="calc" title="Computed by the KYU scoring engine from the metrics in this view">${text}</span>`;
  if (b.illus.has(k)) return `<span data-src title="${esc(`Illustrative data · will come from ${SOURCE_HINT[k] || "the KYU pipeline"}`)}">${text}</span>`;
  const s = b.src[k];
  return `<span data-src class="real" title="${esc(s ? `Source: ${s.src} · Captured ${s.date}` : "Live data")}">${text}</span>`;
}
const illusBadge = `<span class="badge-illus" title="Some numbers here are sample values, not real data">Illustrative</span>`;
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
  let comps = data.locality ? data.competitors : data.competitors.filter((c) => c.distanceKm == null || c.distanceKm <= state.radius);
  const fallback = !data.locality && comps.length < 3 && data.competitors.length >= comps.length;
  if (fallback) comps = [...data.competitors].sort((a, b) => (a.distanceKm ?? 99) - (b.distanceKm ?? 99)).slice(0, 3);
  const set = [client, ...comps];
  const scores = computeScores(set, data.weights);
  const med = (key) => median(comps.map((c) => metric(c, key)));
  const label = (b) => (b === client || !state.anon ? b.name : "Competitor " + String.fromCharCode(65 + comps.indexOf(b)));
  const handle = (b) => (b === client || !state.anon ? b.handle : null);
  const scope = data.locality ? `${comps.length} jewellers in PIN ${data.locality.pincode}${data.locality.locality ? " (" + data.locality.locality + ")" : ""}, against ${client.name}'s store there` : data.area && comps.length ? `${comps.length} jewellers in ${data.area.name}, where ${client.name} has no shop` : !comps.length ? "no competitors yet" : fallback ? `${comps.length} nearest jewellers (fewer than 3 within ${state.radius} km)` : `${comps.length} competitors within ${state.radius} km`;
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
  else if (mRg == null && rg != null && rg <= 10 && lt(c.m.gbpRating, med("gbpRating"))) recs.push({ gap: 0.6, title: "Restart Google reviews at the billing counter",
    body: "Put a review QR card at billing and reply to every review, starting with the low ones.",
    why: `${rg} new reviews in 90 days; rated ${c.m.gbpRating.toFixed(1)} vs local median ${med("gbpRating").toFixed(1)}.` });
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

// ---------- layout pieces ----------
const sec = (n, title, deck, body) => `<section class="sec"><div class="sec-h"><span class="sec-n">${n}</span><h2>${title}</h2>${deck ? `<p>${deck}</p>` : ""}</div><div class="sec-b">${body}</div></section>`;
const blk = (title, body) => `<div class="blk"><h3>${title}</h3>${body}</div>`;

// Store pins around the client, to scale, with the client's PIN code shaded. No map tiles: the pins are what matter.
function areaMap(ctx) {
  const c = ctx.data.area || ctx.client.store;
  if (!c || c.lat == null) return "";
  const pin = c.pincode || "";
  const pts = ctx.comps.filter((b) => b.store && b.store.lat != null).map((b) => {
    const dx = (b.store.lng - c.lng) * 111.32 * Math.cos((c.lat * Math.PI) / 180), dy = (b.store.lat - c.lat) * 110.57;
    return { b, dx, dy, d: Math.hypot(dx, dy), same: pin && b.store.pincode === pin, approx: !!b.store.approx_location };
  });
  if (!pts.length) return "";
  const W = 900, H = 340, cx = W / 2, cy = H / 2;
  const maxD = Math.max(0.3, ...pts.map((p) => p.d));
  const ring = [0.25, 0.5, 1, 2, 3, 5, 10, 25].find((r) => r >= maxD) || maxD;
  // square-root distance scale: close neighbours spread out, far ones still fit
  const R = H / 2 - 30, rad = (d) => Math.sqrt(d / ring) * R;
  const rings = [...new Set([0.5, 1, 2, 5, 10, 25].filter((r) => r < ring).slice(-2).concat(ring))].map((r) => `<circle cx="${cx}" cy="${cy}" r="${rad(r)}" fill="none" stroke="#16130f" stroke-opacity=".18" stroke-dasharray="2 4"/>
    <text x="${cx}" y="${cy - rad(r) - 4}" text-anchor="middle" font-size="13" fill="#7a7266" font-family="IBM Plex Mono, monospace">${r < 1 ? Math.round(r * 1000) + " m" : r + " km"}</text>`).join("");
  // place labels left or right of each pin, then push apart vertically so a tight cluster stays readable
  const labels = pts.map((p) => {
    const s = p.d ? rad(p.d) / p.d : 0, x = cx + p.dx * s, y = cy - p.dy * s;
    const name = ctx.label(p.b), max = p.same || !p.b.store.pincode ? 26 : 20, short = name.length > max ? name.slice(0, max - 1) + "…" : name;
    return { p, x, y, right: p.dx >= 0, ly: y, text: short + (p.same || !p.b.store.pincode ? "" : ` · ${p.b.store.pincode}`) };
  });
  // balance the two label columns
  const byX = [...labels].sort((a, b) => a.x - b.x);
  byX.forEach((l, i) => (l.right = i >= Math.floor(byX.length / 2)));
  for (const side of [true, false]) {
    const col = labels.filter((l) => l.right === side).sort((a, b) => a.y - b.y);
    for (let i = 1; i < col.length; i++) col[i].ly = Math.max(col[i].ly, col[i - 1].ly + 22);
  }
  const dots = labels.map((l) => {
    const lx = l.right ? Math.max(l.x + 16, cx + R + 24) : Math.min(l.x - 16, cx - R - 24);
    return `<g><line x1="${l.x}" y1="${l.y}" x2="${lx}" y2="${l.ly}" stroke="#16130f" stroke-opacity=".35"/>
      <circle cx="${l.x}" cy="${l.y}" r="7" fill="${l.p.same ? "#16130f" : "#f3f0e8"}" stroke="#16130f" stroke-width="1.5"/>
      <text x="${l.right ? lx + 4 : lx - 4}" y="${l.ly + 6}" text-anchor="${l.right ? "start" : "end"}" font-size="17" fill="#16130f" font-family="IBM Plex Sans, sans-serif">${esc(l.text)}</text></g>`;
  }).join("");
  const samePin = pts.filter((p) => p.same).length, approx = pts.some((p) => p.approx) || c.approx_location;
  return blk(`Where they sit${pin ? `, PIN ${esc(pin)}` : ""}`, `<svg class="areamap" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of competitor stores around ${esc(ctx.client.name)}">
    ${rings}<line x1="${cx}" y1="14" x2="${cx}" y2="30" stroke="#7a7266"/><text x="${cx}" y="11" text-anchor="middle" font-size="13" fill="#7a7266" font-family="IBM Plex Mono, monospace">N</text>
    ${dots}
    <rect x="${cx - 9}" y="${cy - 9}" width="18" height="18" fill="#b8321e" transform="rotate(45 ${cx} ${cy})"/>
    <text x="${cx}" y="${cy + 34}" text-anchor="middle" font-size="18" font-weight="600" fill="#b8321e" font-family="IBM Plex Sans, sans-serif">${esc(ctx.data.area ? "Centre of " + ctx.data.area.name : ctx.client.name)}</text></svg>
    <p class="hint">Filled: same PIN code (${samePin}). Hollow: neighbouring PIN codes (${pts.length - samePin}), labelled with theirs. ${approx ? "Pins sit on the store's street (OpenStreetMap) until each is matched in Google Places." : ""}</p>`);
}
const extUrl = (u) => (u.startsWith("http") ? u : "https://" + u);
const igUrl = (h) => `https://www.instagram.com/${encodeURIComponent(h.replace(/^@/, ""))}/`;
const two = (n) => String(n).padStart(2, "0");

function hallmark(score, sub, label = "Digital presence") {
  return `<div class="hallmark"><span class="hm-k">${label}</span><span class="hm-v">${score ?? "—"}</span><span class="hm-s">/100</span>${sub ? `<span class="hm-d">${sub}</span>` : ""}</div>`;
}

// ---------- charts ----------
// Where the client sits inside the local set on each pillar: every competitor is a tick, the median a bar, the client a dot.
function pillarPlot(ctx) {
  const s = ctx.scores[ctx.client.id];
  const rows = ["seo", "aeo", "social", "content"].map((p) => {
    const others = ctx.comps.map((b) => ctx.scores[b.id][p]).filter((v) => v != null);
    const med = median(others), v = s[p];
    return `<div class="plot-row"><div class="plot-l">${PILLAR_LABEL[p]}</div>
      <div class="plot-t">${others.map((o) => `<i class="tick" style="left:${o}%"></i>`).join("")}
        ${med != null ? `<i class="tick med" style="left:${med}%" title="Local median ${Math.round(med)}"></i>` : ""}
        ${v != null ? `<b class="dot" style="left:${v}%" title="${esc(ctx.client.name)}: ${v}"></b>` : ""}</div>
      <div class="plot-v">${v ?? "—"}</div></div>`;
  }).join("");
  return `${rows}<div class="plot-axis"><span></span><div><span>0</span><span>50</span><span>100</span></div><span></span></div>
    <div class="legend"><span><b class="dot sm"></b>${esc(ctx.client.name)}</span><span><i class="tick med sm"></i>Local median</span><span><i class="tick sm"></i>Each competitor</span></div>`;
}

function seasonSVG(trend) {
  const series = trend.series.map((s) => ({ m: new Date(s.month + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short" }), v: s.value })).slice(0, 12);
  const W = 560, H = 210, padX = 4, padB = 26, padT = 18, bw = (W - padX * 2) / Math.max(1, series.length), max = Math.max(1.8, ...series.map((s) => s.v + 0.1));
  const yOf = (v) => H - padB - (v / max) * (H - padB - padT);
  let g = "";
  series.forEach((s, i) => {
    const x = padX + i * bw + 3, w = bw - 6, y = yOf(s.v);
    const fill = s.v >= 1.3 ? "#b8321e" : s.v >= 1 ? "#4a453d" : "#cfc9bc";
    g += `<rect x="${x}" y="${y}" width="${w}" height="${H - padB - y}" fill="${fill}"><title>${s.m}: index ${s.v.toFixed(2)}</title></rect>
      <text x="${x + w / 2}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#857e72" font-family="IBM Plex Mono, monospace">${s.m.toUpperCase()}</text>
      <text x="${x + w / 2}" y="${y - 5}" text-anchor="middle" font-size="10" fill="#16130f" font-family="IBM Plex Mono, monospace">${s.v.toFixed(2)}</text>`;
  });
  const y1 = yOf(1);
  g += `<line x1="0" x2="${W}" y1="${y1}" y2="${y1}" stroke="#16130f" stroke-dasharray="2 3"/>
    <line x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}" stroke="#16130f"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Demand index by month">${g}</svg>
    <div class="legend"><span><i class="sw" style="background:#b8321e"></i>Peak (1.3 and above)</span><span><i class="sw" style="background:#4a453d"></i>Above normal</span><span><i class="sw" style="background:#cfc9bc"></i>Below normal</span><span><i class="sw" style="border-top:1px dashed #16130f;height:0;vertical-align:3px"></i>1.0, a normal month</span></div>`;
}

function igGrid(b) {
  const tiles = b.mRaw?.gridTiles;
  if (tiles?.length) {
    return `<div class="ig">${tiles.map((t) => `<a href="${esc(t.permalink || "#")}" target="_blank" rel="noopener" title="${esc(CT_LABEL[t.shoot_type] || t.shoot_type)}${t.synthetic ? " · likely synthetic" : ""}" style="background:${CT_COLORS[t.shoot_type] || "#857e72"}">
      ${t.img ? `<img src="${esc(t.img)}" referrerpolicy="no-referrer" loading="lazy" alt="" onerror="this.remove()">` : ""}<span>${t.video ? "▶ " : ""}${esc((CT_LABEL[t.shoot_type] || t.shoot_type).split(" ")[0])}</span></a>`).join("")}</div>`;
  }
  const r = rng(hashStr(b.name + "grid"));
  const entries = Object.entries(b.m.contentMix || { studio: 1 });
  let out = "";
  for (let i = 0; i < 12; i++) {
    let x = r(), pick = entries[0][0];
    for (const [k, v] of entries) { pick = k; if ((x -= v) <= 0) break; }
    const reel = r() < (b.m.formatMix?.reel || 0);
    out += `<div style="background:${CT_COLORS[pick]};opacity:${0.78 + r() * 0.22}" title="${CT_LABEL[pick]}${reel ? " · reel" : ""}"><span>${reel ? "▶ " : ""}${CT_LABEL[pick].split(" ")[0]}</span></div>`;
  }
  return `<div class="ig">${out}</div>`;
}

// ---------- controls ----------
function filterBar(client, mode, data) {
  const live = METRIC_KEYS.filter((k) => !client.illus.has(k) && client.m[k] != null).length;
  const areas = data.areas || [], home = client.store?.locality || client.locality, centre = data.area?.name || home;
  return `<div class="controls no-print">
    ${areas.length ? `<label class="ctl"><span class="ctl-k">Area</span><select id="loc"><option value="">${esc(home || "Main store")} (store)</option>${areas.map((a) => `<option value="area:${esc(a.id)}" ${"area:" + a.id === state.loc ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>` : client.stores?.length > 1 ? `<label class="ctl"><span class="ctl-k">Locality</span><select id="loc"><option value="">All stores</option>${client.stores.map((s, i) => `<option value="${esc(s.pincode)}" ${s.pincode === state.loc ? "selected" : ""}>${esc(localityLabel(s, i))}</option>`).join("")}</select></label>` : ""}
    <label class="ctl"><span class="ctl-k">${centre && !data.locality ? `Radius from ${esc(centre)}` : "Radius"}</span><select id="radius" ${data.locality ? "disabled" : ""}>${[3, 5, 10, 15, 25].map((r) => `<option value="${r}" ${r === state.radius ? "selected" : ""}>${r} km</option>`).join("")}</select></label>
    <div class="ctl"><span class="ctl-k">Window</span><div class="seg" id="period"><button data-p="3" class="${state.period === 3 ? "on" : ""}">3 months</button><button data-p="6" class="${state.period === 6 ? "on" : ""}">6 months</button></div></div>
    <label class="ctl chk"><input type="checkbox" id="anon" ${state.anon ? "checked" : ""}/> Anonymise rivals</label>
    ${data.share || !(state.me.admin || data.preview) ? "" : `<label class="ctl chk" title="Fill metrics that have no live data yet with clearly labelled sample values"><input type="checkbox" id="fill" ${state.fill ? "checked" : ""}/> Fill gaps <span class="muted">${live} of ${METRIC_KEYS.length} live</span></label>`}
    <span class="spacer"></span>
    ${mode === "audit" ? `<button class="btn primary" id="pitchbtn">Pitch view</button>` : data.share || data.preview ? "" : `<button class="btn" id="backbtn">Full audit</button>`}
  </div>`;
}
function bindFilters(rerender, client, data) {
  document.getElementById("radius").onchange = (e) => { state.radius = +e.target.value; rerender(); };
  const lc = document.getElementById("loc"); if (lc) lc.onchange = (e) => { state.loc = e.target.value; rerender(); };
  document.querySelectorAll("#period button").forEach((b) => (b.onclick = () => { state.period = +b.dataset.p; rerender(); }));
  document.getElementById("anon").onchange = (e) => { state.anon = e.target.checked; rerender(); };
  const f = document.getElementById("fill"); if (f) f.onchange = (e) => { state.fill = e.target.checked; rerender(true); };
  const base = data.preview ? `preview/${encodeURIComponent(client.name)}` : client.id;
  const p = document.getElementById("pitchbtn"); if (p) p.onclick = () => (location.hash = data.preview ? `#/pitch-preview/${encodeURIComponent(client.name)}` : `#/pitch/${client.id}`);
  const bk = document.getElementById("backbtn"); if (bk) bk.onclick = () => (location.hash = `#/audit/${base}`);
}

// ---------- home / search ----------
const COVERS = [
  ["Standing", "One score out of 100, read against the jewellers around the store."],
  ["The local field", "Every jeweller inside the radius, side by side, with handles and activity."],
  ["Cadence and content", "Twenty-six weeks of posting, shoot styles, and how the grid reads."],
  ["Search and AI answers", "Google profile, local rank, and which jewellers AI names first."],
  ["The season ahead", "Festival and wedding demand, with the date content has to start."],
];
function viewClientHome() {
  const cid = encodeURIComponent(state.me.client_id);
  const cards = [can("audit") && [`#/audit/${cid}`, "Your audit", "Where the store stands on Google, AI answers and Instagram."], can("shoots") && ["#/shoots", "Shoot planner", "Looks and concepts to approve or discuss, with the cost of each shoot."],
    can("proposal") && ["#/proposal", "Your proposal", "What KYU has put forward, ready to present."], can("leads") && ["#/leads", "Wedding leads", "Upcoming weddings to reach out to."],
    can("footfall") && ["#/footfall", "Footfall tools", "Bookings, events, gold rate and reviews."]].filter(Boolean);
  $app.innerHTML = `<div class="page-h"><div><p class="kicker">Private to you and KYU</p><h1>${esc(state.me.client_name || "Welcome")}</h1></div></div>
    <div class="concepts">${cards.map(([h, t, d]) => `<a class="concept" style="text-decoration:none" href="${h}"><b>${t}</b><span>${d}</span></a>`).join("") || `<p class="hint">Nothing is switched on for this login yet. Please ask your KYU team.</p>`}</div>`;
}
async function viewHome() {
  if (!state.me.user && !state.me.admin) return viewLogin(new URLSearchParams());
  if (!state.me.admin) return viewClientHome();
  $app.innerHTML = `
  <section class="home">
    <div>
      <p class="kicker">KYU Audit &nbsp;/&nbsp; jewellery brands</p>
      <h1>Assay any jeweller's <em>presence</em> online.</h1>
      <p class="lede">Google, AI answers and Instagram, measured against the jewellers in the same locality and read as one question: is it bringing people to the counter?</p>
      <div class="search">
        <label for="q" class="sr">Search a jeweller</label>
        <input id="q" autocomplete="off" spellcheck="false" placeholder="Jeweller name, or @handle" />
        <button id="go" class="btn primary">Search</button>
        <div class="suggest" id="sug" hidden></div>
      </div>
    </div>
    <aside class="home-r" id="homer"></aside>
  </section>`;
  const right = document.getElementById("homer");
  const coversHTML = `<p class="kicker">What an assay covers</p><ol class="covers">${COVERS.map(([t, d], i) => `<li><span class="n">${two(i + 1)}</span><div><b>${t}</b><span>${d}</span></div></li>`).join("")}</ol>`;
  {
    right.innerHTML = `<p class="kicker">In the index</p><div class="idx">Loading…</div>`;
    api("/brands?clients_only=true").then((list) => {
      right.querySelector(".idx").innerHTML = list.slice(0, 7).map((b) => `<a href="#/audit/${esc(b.id)}"><b>${esc(b.name)}</b><span class="go">Open →</span>
        <small>${esc([b.locality, b.city].filter(Boolean).join(", ") || "No store yet")}${b.last_run ? " · refreshed " + fmtTime(b.last_run.started_at) : " · not refreshed"}</small></a>`).join("") || `<p class="hint">Nothing yet. Search a name to add the first jeweller.</p>`;
      right.insertAdjacentHTML("beforeend", `<a class="btn quiet" href="#/admin/new">Add a jeweller</a>`);
    }).catch(() => (right.innerHTML = coversHTML));
  }
  const q = document.getElementById("q"), sug = document.getElementById("sug");
  let seq = 0;
  const render = async () => {
    const t = q.value.trim();
    if (!t) return (sug.hidden = true);
    const my = ++seq;
    const hits = state.me.admin ? await api("/brands?q=" + encodeURIComponent(t)).catch(() => []) : [];
    if (my !== seq) return;
    sug.innerHTML = hits.slice(0, 6).map((b) => `<div data-go="#/audit/${esc(b.id)}">${esc(b.name)} <small>${esc(b.handle || "")}${b.locality ? " · " + esc(b.locality) : ""}${b.is_client ? "" : " · competitor"}</small></div>`).join("") +
      (state.me.admin ? `<div data-go="#/admin/new?name=${encodeURIComponent(t)}">Add “${esc(t)}” to the index <small>pulls real data</small></div>` : "") +
      `<div data-go="#/preview/${encodeURIComponent(t)}">Preview “${esc(t)}” <small>sample data · nothing saved</small></div>`;
    sug.hidden = false;
  };
  q.addEventListener("input", render);
  q.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return (sug.hidden = true);
    if (e.key === "Enter") { const first = sug.querySelector("[data-go]"); if (first) location.hash = first.dataset.go; else render(); }
  });
  document.getElementById("go").onclick = render;
  sug.addEventListener("click", (e) => { const d = e.target.closest("[data-go]"); if (d) location.hash = d.dataset.go; });
  q.focus();
}

// ---------- audit sections ----------
function benchmarkTable(ctx) {
  const cols = [["name", "Jeweller"], ["handle", "Instagram"], ["distanceKm", "Dist."], ["followers", "Followers"], ["posts", `Posts, ${state.period} mo`],
    ["postsPerWeek", "Per week"], ["engagement", "Eng."], ["gbpRating", "Rating"], ["gbpReviews", "Reviews"], ["aeoShare", "AI share"], ["score", "Score"]];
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
      case "name": return `${esc(v)}${b.is_sample ? ' <span class="dot-illus" title="Placeholder jeweller, not a real competitor">●</span>' : ""}`;
      case "handle": return !v ? naCell(b, "followers") : b.is_sample ? esc(v) : `<a href="${igUrl(v)}" target="_blank" rel="noopener">${esc(v)}</a>`;
      case "distanceKm": return b === ctx.client ? `<span class="na-why" title="${ctx.data.area ? "No shop in " + esc(ctx.data.area.name) : "Distances are measured from this store"}">${ctx.data.area ? "No shop here" : "Base"}</span>` : v == null ? "?" : `${v} km`;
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
  <tr class="median-row">${cols.map(([k]) => `<td>${medCell(k)}</td>`).join("")}</tr></tbody></table></div>
  ${ctx.comps.some((c) => c.is_sample) ? `<p class="hint"><span class="dot-illus">●</span> Placeholder jeweller, not a real competitor yet.</p>` : ""}`;
}

function heatStrip(ctx) {
  const weeks = state.period === 3 ? 13 : 26;
  const set = ctx.set.filter((b) => b.m.activity || naReason(b, "activity"));  // a jeweller nobody has read yet is left out, not shown empty
  const row = (b) => {
    if (!b.m.activity) return `<div class="name">${esc(ctx.label(b))}</div><div class="na-row">${esc(naReason(b, "activity")[1])}</div><div></div>`;
    const acts = b.m.activity.slice(-weeks);
    const cells = acts.map((n, i) => {
      const gap = n === 0 && (acts[i - 1] === 0 || acts[i + 1] === 0);
      const bg = n === 0 ? "#e3ded2" : `rgba(22,19,15,${0.18 + Math.min(1, n / 7) * 0.82})`;
      return `<div class="cell ${gap ? "gap" : ""}" style="background:${bg}" title="${n} posts · week ${i + 1} of ${weeks}${gap ? " · gap of 14+ days" : ""}"></div>`;
    }).join("");
    let gaps = 0; for (let i = 0; i < acts.length; i++) if (acts[i] === 0 && acts[i + 1] === 0 && acts[i - 1] !== 0) gaps++;
    return `<div class="name" style="${b === ctx.client ? "font-weight:600" : ""}">${esc(ctx.label(b))}${b.illus.has("activity") ? ' <span class="dot-illus" title="Illustrative">●</span>' : ""}</div><div class="cells" style="grid-template-columns:repeat(${weeks},1fr)">${cells}</div><div class="g ${gaps ? "down" : "up"}">${gaps ? gaps + " gap" + (gaps > 1 ? "s" : "") : "steady"}</div>`;
  };
  return `<div class="heat">${set.map(row).join("")}<div></div><div class="weeks"><span>${state.period} MONTHS AGO</span><span>THIS WEEK</span></div><div></div></div>
  <div class="legend"><span><i class="sw" style="background:#e3ded2"></i>No posts</span><span><i class="sw" style="background:rgba(22,19,15,.45)"></i>1 to 3</span><span><i class="sw" style="background:#16130f"></i>6 or more</span><span><i class="sw" style="box-shadow:inset 0 -3px 0 #b8321e;background:#e3ded2"></i>Gap of 14+ days</span>${state.fill ? `<span><span class="dot-illus">●</span> illustrative</span>` : ""}</div>`;
}

function contentMix(ctx) {
  const bar = (b) => `<div class="name" style="${b === ctx.client ? "font-weight:600" : ""}">${esc(ctx.label(b))}</div>` +
    (b.m.contentMix ? `<div class="stack">${Object.entries(b.m.contentMix).map(([k, v]) => `<span style="width:${v * 100}%;background:${CT_COLORS[k]}" title="${CT_LABEL[k]}: ${pct(v)}${b.illus.has("contentMix") ? " (illustrative)" : ""}"></span>`).join("")}</div>` : `<div class="na-row">${esc(naReason(b, "contentMix")[1])}</div>`);
  return `<div class="hbar">${ctx.set.filter((b) => b.m.contentMix || naReason(b, "contentMix")).map(bar).join("")}</div>
    <div class="legend">${Object.keys(CT_COLORS).map((k) => `<span><i class="sw" style="background:${CT_COLORS[k]}"></i>${CT_LABEL[k]}</span>`).join("")}</div>`;
}

function contentTable(ctx) {
  const rows = ctx.set.map((b) => `<tr class="${b === ctx.client ? "client" : ""}"><td>${esc(ctx.label(b))}</td>
    <td>${val(b, "proShare", pct(metric(b, "proShare")))}</td><td>${val(b, "syntheticShare", pct(b.m.syntheticShare))}</td>
    <td>${val(b, "gridCohesion", b.m.gridCohesion)}</td><td>${b.m.formatMix ? val(b, "formatMix", `${pct(b.m.formatMix.reel)} / ${pct(b.m.formatMix.carousel)} / ${pct(b.m.formatMix.image)}`) : naCell(b, "formatMix")}</td><td>${val(b, "ctaRate", pct(b.m.ctaRate))}</td></tr>`).join("");
  return `<div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>Pro shoots</th><th>Likely AI-made</th><th>Cohesion</th><th>Reel / carousel / image</th><th>With a call to action</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p class="hint">“Likely AI-made” is a probability flag that admins can override per post. It never appears on client-facing pitch pages.</p>`;
}

function whatWorks(ctx) {
  const set = ctx.set.filter((b) => b.m.contentMix && b.m.engagement != null);
  if (set.length < 3) return `<p class="hint">Needs content tags and engagement for at least 3 jewellers.</p>`;
  const types = Object.keys(CT_LABEL).map((k) => {
    const xs = set.map((b) => b.m.contentMix[k] || 0), ys = set.map((b) => b.m.engagement);
    const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
    let num = 0, dx = 0, dy = 0; xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); dx += (x - mx) ** 2; dy += (ys[i] - my) ** 2; });
    return { k, r: num / Math.sqrt(dx * dy || 1) };
  }).sort((a, b) => b.r - a.r);
  const top = ctx.client.m.topPosts;
  return `<ul class="works">${types.slice(0, 3).map((t) => `<li><b>${CT_LABEL[t.k]}</b> ${t.r > 0.2 ? "tracks with higher engagement" : "has little link to engagement"} here <span class="muted">(r = ${t.r.toFixed(2)})</span></li>`).join("")}</ul>
  <p class="hint">Indicative only: ${set.length} jewellers in the sample.</p>
  ${top ? `<h4 class="works">Best posts, ${esc(ctx.client.name)}</h4><ul class="works">${top.map((p) => `<li><a href="${esc(p.permalink)}" target="_blank" rel="noopener">${fmtDate(new Date(p.posted_at))}</a> · ${fmt(p.likes)} likes · ${fmt(p.comments)} comments</li>`).join("")}</ul>` : ""}`;
}

function websiteCard(c) {
  const checks = [["siteHttps", "HTTPS"], ["siteTitle", "Page title"], ["siteH1", "H1 heading"], ["siteMetaDescription", "Meta description"],
    ["siteSchemaLocal", "LocalBusiness schema"], ["siteSchemaProduct", "Product schema"], ["siteFaq", "FAQ schema"], ["siteSitemap", "Sitemap"]];
  const raw = c.mRaw || {};
  if (raw.siteHealth == null) return `<p class="hint">Website not checked yet. Run a refresh from admin.</p>`;
  const s = c.src.siteHealth;
  return `<div class="checks">${checks.map(([k, l]) => `<div class="${raw[k] ? "ok" : "bad"}"><span class="ck">${raw[k] ? "PASS" : "MISSING"}</span>${l}</div>`).join("")}</div>
    <p class="hint">${raw.siteHealth}/100 · ${esc(s?.src || "")} · ${esc(s?.date || "")}${raw.pagespeed == null ? " · mobile speed needs a PageSpeed key" : ""}</p>`;
}

function peaksList(ctx, limit) {
  const mFest = ctx.med("festivePosts");
  const peaks = peaksFrom(ctx.data.season_events, limit);
  if (!peaks.length) return `<p class="hint">No upcoming events. Add them in Settings.</p>`;
  return peaks.map((p) => {
    const startTxt = p.daysToStart < 0 ? `<span class="urgent">Content should have started ${-p.daysToStart} days ago</span>`
      : p.daysToStart <= 21 ? `<span class="urgent">Start content in ${p.daysToStart} days, by ${fmtDate(p.start)}</span>` : `Start content by ${fmtDate(p.start)}, ${p.lead_weeks} weeks ahead`;
    return `<div class="peak"><div class="pk-d"><b>${p.dateObj.getDate()}</b><span>${p.dateObj.toLocaleDateString("en-IN", { month: "short", year: "2-digit" })}</span></div>
      <div class="pk-b"><h4>${esc(p.name)} <span class="lvl lvl-${esc(p.level.split(" ")[0])}">${esc(p.level)} demand</span></h4>
      <p class="pk-s">${startTxt}${p.verified ? "" : ` <span class="muted">· date approximate</span>`}</p>
      ${p.themes.length ? `<p class="pk-t">${p.themes.map(esc).join(" · ")}</p>` : ""}
      ${ctx.client.m.festivePosts != null ? `<p class="pk-t muted">Festive posts in 6 months: ${val(ctx.client, "festivePosts", ctx.client.m.festivePosts)} vs local median ${mFest == null ? "—" : Math.round(mFest)}</p>` : ""}</div></div>`;
  }).join("");
}

function funnel(ctx) {
  const c = ctx.client;
  // Reach, engagement and intent need the jeweller's own Insights access; a stage without a real number is left out.
  const f = state.fill ? c.m.funnel : { reach: null, engaged: null, intent: null, visits: c.walkins ? c.walkins.count : null };
  const stages = [["Reach", f.reach, "Impressions and profile visits · Instagram Insights (client must connect)"], ["Engaged", f.engaged, "Likes, comments, saves, shares"],
    ["Intent", f.intent, "Calls, directions, website clicks · Google profile performance (client must grant access)"],
    ["Store visits", f.visits, c.walkins ? `Walk-ins entered for the week of ${c.walkins.week_start}` : "Weekly walk-ins"]].filter(([, v]) => v != null);
  const canEnter = state.me.admin && !ctx.data.share && !ctx.data.preview;
  if (!stages.length && !canEnter) return "";
  const max = Math.log10(Math.max(10, ...[f.reach, f.engaged, f.intent, f.visits].filter((v) => v != null)));
  const monday = new Date(TODAY); monday.setDate(TODAY.getDate() - ((TODAY.getDay() + 6) % 7));
  return `<div class="funnel">${stages.map(([l, v, s]) => `<div class="stage ${l === "Store visits" ? "last" : ""}"><div class="r1"><span>${l}</span><b>${fmt(v)}</b></div><div class="bar" style="width:${Math.max(6, (Math.log10(Math.max(v, 1)) / max) * 100)}%"></div><small>${s}</small></div>`).join("")}</div>
  ${!canEnter ? "" : `<div class="walkin no-print"><input id="wk" type="date" value="${monday.toISOString().slice(0, 10)}" aria-label="Week starting"/><input id="walkins" type="number" min="0" placeholder="Walk-ins that week"/><button class="btn sm" id="savewalk">Save</button></div>`}
  ${state.fill || canEnter ? `<p class="hint">${state.fill ? "Reach and intent are illustrative until the jeweller connects Instagram Insights and Google Business Profile." : "Enter the store's walk-ins for a week and they show here. Clients see this panel only once it has a number."}</p>` : ""}`;
}

function runBadge(run) {
  if (!run) return state.me.admin ? `<span class="muted">Never refreshed</span>` : "";
  const cls = run.status === "done" ? "ok" : run.status === "running" ? "run" : "bad";
  return `<span>Last refresh ${fmtTime(run.started_at)} <span class="runstat ${cls}">${esc(run.status)}</span>${run.cost_usd ? ` <span class="muted">$${run.cost_usd.toFixed(2)}</span>` : ""}</span>`;
}

function exhibitionBoard(communities) {
  const zones = ["South", "East", "North", "West"];
  return `<section class="exhibitions" aria-labelledby="exhibition-title">
    <div class="exhibitions-head"><div>
      <p class="kicker">Bengaluru · Venue shortlist</p>
      <h2 id="exhibition-title">Apartment &amp; villa exhibitions</h2>
      <p>Explore communities with publicly listed homes at ₹4 crore or above. Prices refer to example homes. Venue access and event permission are pending.</p>
    </div>
    </div>
    <div class="exhibition-filter no-print" role="group" aria-label="Filter by Bengaluru zone">
      ${["", ...zones].map((zone) => `<button type="button" data-exhibition-filter="${zone}" aria-pressed="${!zone}">
        ${zone || "All zones"} <span>${zone ? communities.filter((community) => community.zone === zone).length : communities.length}</span>
      </button>`).join("")}
    </div>
    ${zones.map((zone) => `<section class="exhibition-zone" data-exhibition-zone="${zone}">
      <h3>${zone} Bengaluru</h3><div class="exhibition-grid">
      ${communities.filter((community) => community.zone === zone).map((community) => `<article class="exhibition-card">
        <figure class="exhibition-image">
          <div class="exhibition-image-fallback">Project image unavailable</div>
          <img src="${esc(community.image)}" alt="${esc(community.imageAlt)}" width="800" height="450" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.hidden=true">
          <span class="exhibition-type">${esc(community.type)}</span>
          <figcaption><a href="${esc(community.imageSource)}" target="_blank" rel="noopener">${esc(community.imageCredit)} ↗</a></figcaption>
        </figure>
        <div class="exhibition-card-body">
          <div class="exhibition-card-title"><div><p class="kicker">${esc(community.area)}</p><h4>${esc(community.name)}</h4></div>
            <p class="exhibition-price"><strong>${esc(community.price)}</strong><small>${esc(community.basis)}</small></p></div>
          <p class="exhibition-venue">${esc(community.venue)}</p>
          <div class="exhibition-links">
            <a class="btn sm" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(community.name + " " + community.area + " Bengaluru")}" target="_blank" rel="noopener">View on map ↗</a>
            <a href="${esc(community.source)}" target="_blank" rel="noopener">Price source ↗</a>
            ${community.project ? `<a href="${esc(community.project)}" target="_blank" rel="noopener">Community details ↗</a>` : ""}
          </div>
        </div>
      </article>`).join("")}</div></section>`).join("")}
  </section>`;
}

async function viewAudit(id, preview = false) {
  loading();
  let payload;
  let exhibitionZone = "";
  try { payload = preview ? previewPayload(decodeURIComponent(id)) : await api("/audit/" + encodeURIComponent(id)); } catch (e) { return errorView(e); }
  const render = () => {
    const data = prepare(payload);
    const ctx = context(data), client = ctx.client, s = ctx.scores[client.id];
    const medScore = median(ctx.comps.map((c) => ctx.scores[c.id].score));
    const localRank = rankOf(client, ctx.set, (b) => metric(b, "localRank"), true);
    const sovRank = rankOf(client, ctx.set, (b) => metric(b, "aeoShare"));
    const ppw = metric(client, "postsPerWeek"), mPpw = ctx.med("postsPerWeek");
    const recs = recommendations(ctx);
    const topComp = [...ctx.comps].sort((a, b) => (ctx.scores[b.id].social ?? -1) - (ctx.scores[a.id].social ?? -1))[0];
    const samples = ctx.comps.filter((c) => c.is_sample).length;
    const notConfigured = payload.connectors ? Object.entries(payload.connectors).filter(([, v]) => !v.configured).map(([k]) => k) : [];
    const delta = s.score == null || medScore == null ? "Needs more data" : `<span class="${s.score >= medScore ? "up" : "down"}">${s.score >= medScore ? "+" : "−"}${Math.abs(s.score - Math.round(medScore))}</span> vs local median ${Math.round(medScore)}`;
    const meta = [client.store?.address ? esc(client.store.address) : esc([client.locality, client.city].filter(Boolean).join(", ")),
      client.handle ? `<a href="${igUrl(client.handle)}" target="_blank" rel="noopener">${esc(client.handle)}</a>` : "",
      client.website ? `<a href="${esc(extUrl(client.website))}" target="_blank" rel="noopener">${esc(client.website.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>` : "",
      client.since ? `Since ${client.since}` : "",
      payload.searchcheck ? `<a href="#/search/${encodeURIComponent(client.id)}"><b>Search check: SEO · AEO · GEO →</b></a>` : ""].filter(Boolean).map((x) => `<span>${x}</span>`).join("");
    $app.innerHTML = `
      ${filterBar(client, "audit", data)}
      ${data.preview ? `<div class="note warn"><p><b>${esc(client.name)} is not in the KYU index.</b> Everything below is sample data and nothing is saved. ${state.me.admin ? `<a href="#/admin/new?name=${encodeURIComponent(client.name)}">Add it to the index</a> to pull real numbers.` : "Log in to add it."}</p></div>`
        : `<div class="note"><p>Hover any number for its source and capture date. Solid green underline: live data.${state.fill ? " Dotted ochre underline: <b>illustrative</b>, filling a gap." : ""}</p>
          ${samples ? `<p><b>${samples} of the competitors ${samples > 1 ? "are placeholders" : "is a placeholder"}.</b> ${state.me.admin ? `<a href="#/admin/brand/${esc(client.id)}">Confirm the real local set</a>.` : ""}</p>` : ""}
          ${notConfigured.length && state.me.admin ? `<p>Not connected yet: ${notConfigured.join(", ")}. <a href="#/admin">Data sources</a>.</p>` : ""}</div>`}
      <header class="mast">
        <div>
          <p class="kicker">${esc([client.locality, client.city].filter(Boolean).join(", ") || "Jeweller")} &nbsp;/&nbsp; ${ctx.scope}</p>
          <h1>${esc(client.full_name || client.name)}</h1>
          <p class="mast-meta">${meta}</p>
          ${client.categories?.length ? `<p class="mast-cats">${client.categories.map(esc).join(", ")}</p>` : ""}
        </div>
        ${s.score == null ? hallmark(null, delta) : hallmark(`<span class="calc" title="Computed by the KYU scoring engine from the metrics in this view">${s.score}</span>`, delta)}
      </header>
      ${payload.exhibition_communities?.length ? exhibitionBoard(payload.exhibition_communities) : ""}
      ${payload.bridal_references?.length ? `<section class="exhibition-references" aria-labelledby="bridal-title">
        <h2 id="bridal-title">Bridal jewellery from the catalogue</h2>
        <div class="exhibition-grid">${payload.bridal_references.map((item) => `<a href="${esc(item.source)}" target="_blank" rel="noopener">
          <img src="${esc(item.image)}" alt="" width="124" height="124" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">
          <span>${esc(item.title)} ↗</span></a>`).join("")}</div>
      </section>` : ""}
      <div class="strip">
        <div class="fig"><div class="fig-k">Local search rank</div><div class="fig-v">${localRank ? val(client, "localRank", "#" + localRank) : "—"} <small>of ${ctx.set.length}</small></div>
          <div class="fig-d">${client.m.localRank != null ? `Average position ${val(client, "localRank", client.m.localRank)} on local searches` : "Needs SerpAPI"}</div></div>
        <div class="fig"><div class="fig-k">Share of AI answers</div><div class="fig-v">${client.m.aeoShare != null ? val(client, "aeoShare", client.m.aeoShare.toFixed(0) + "%") : "—"}</div>
          <div class="fig-d">${sovRank ? `Rank ${sovRank} of ${ctx.set.length}` : "Needs the AEO panel"}${client.m.aeoPosition != null ? ` · named ${ordinal(Math.round(client.m.aeoPosition))} on average` : ""}</div></div>
        <div class="fig"><div class="fig-k">Posts per week</div><div class="fig-v">${ppw == null ? "—" : val(client, "postsPerWeek", ppw)}</div>
          <div class="fig-d ${ppw != null && mPpw != null ? (ppw >= mPpw ? "up" : "down") : ""}">${mPpw == null ? "" : `Local median ${mPpw.toFixed(1)}`}</div></div>
        <div class="fig"><div class="fig-k">Instagram followers</div><div class="fig-v">${client.m.followers != null ? val(client, "followers", compact(client.m.followers)) : "—"}</div>
          <div class="fig-d">${client.mRaw?.totalPosts ? `${fmt(client.mRaw.totalPosts)} posts in total` : client.m.followerGrowth90 != null ? `${val(client, "followerGrowth90", (client.m.followerGrowth90 > 0 ? "+" : "") + client.m.followerGrowth90 + "%")} in 90 days` : ""}</div></div>
      </div>
      ${data.preview ? "" : `<div class="opsline no-print">${runBadge(payload.last_run)}${state.me.admin ? `<span class="spacer"></span><button class="btn sm" id="refresh">Refresh data</button><a class="btn sm quiet" href="#/admin/brand/${esc(client.id)}">Manage</a>` : ""}</div>`}
      <div id="runlog"></div>

      ${sec("01", "Standing", "Percentile within the local set on each pillar. Content is shown for context; it is not in the score.", pillarPlot(ctx))}

      ${sec("02", "The local field", `${ctx.scope}. Click a column to sort. Arrows compare ${esc(client.name)} with the local median.`,
        ctx.comps.length ? `${areaMap(ctx)}${panelBadge(ctx.set, ["followers", "posts", "engagement", "gbpRating", "aeoShare"])}<div style="height:12px"></div>${benchmarkTable(ctx)}` : `<p class="hint">No competitors yet. ${state.me.admin ? `<a href="#/admin/brand/${esc(client.id)}">Add the local set</a>.` : ""}</p>`)}

      ${sec("03", "Cadence", `Posts per week across the last ${state.period} months. A red base marks two or more silent weeks.`,
        blk(`Posting, week by week ${panelBadge(ctx.set, ["activity"])}`, heatStrip(ctx)))}

      ${sec("04", "Content", "What the feed is made of, and what earns engagement locally.", `
        <div class="cols">
          ${blk(`Style mix, last 30 posts ${panelBadge(ctx.set, ["contentMix"])}`, contentMix(ctx))}
          ${blk(`The grid${topComp ? `, against ${esc(ctx.label(topComp))}` : ""} ${panelBadge([client, topComp].filter(Boolean), ["contentMix"])}`,
            `<div class="igwrap"><div><div class="ig-head"><span>${esc(client.name)}</span><span>Cohesion ${val(client, "gridCohesion", client.m.gridCohesion)}</span></div>${igGrid(client)}</div>
            ${topComp ? `<div><div class="ig-head"><span>${esc(ctx.label(topComp))}</span><span>Cohesion ${val(topComp, "gridCohesion", topComp.m.gridCohesion)}</span></div>${igGrid(topComp)}</div>` : ""}</div>
            <p class="hint">Latest 12 posts. Competitor images are for internal comparison only.</p>`)}
        </div>
        <div style="margin-top:40px">${blk(`Shoots, format, calls to action ${panelBadge(ctx.set, ["contentMix", "syntheticShare", "formatMix"])}`, contentTable(ctx))}</div>
        <div class="cols" style="margin-top:40px">${blk("What works locally", whatWorks(ctx))}<div></div></div>`)}

      ${sec("05", "Search basics", "The website and Google profile: what search engines and AI answers read first.", `
        <div class="cols">
          ${blk(`Website ${payload.client.m.siteHealth != null ? liveBadge : ""}`, websiteCard(client))}
          ${blk(`Google Business Profile ${panelBadge([client], ["gbpRating", "gbpReviews", "gbpPhotos", "gbpComplete"])}`,
            `<dl class="kv"><dt>Rating</dt><dd>${val(client, "gbpRating", client.m.gbpRating?.toFixed?.(1))}</dd><dt>Reviews</dt><dd>${val(client, "gbpReviews", fmt(client.m.gbpReviews))}</dd>
            <dt>New reviews, 90 days</dt><dd>${val(client, "gbpReviewGrowth", "+" + client.m.gbpReviewGrowth)}</dd><dt>Photos</dt><dd>${val(client, "gbpPhotos", client.m.gbpPhotos)}</dd>
            <dt>Profile completeness</dt><dd>${val(client, "gbpComplete", client.m.gbpComplete + "%")}</dd><dt>Same name, address, phone as the website</dt><dd>${val(client, "napConsistent", client.m.napConsistent ? "Yes" : "No")}</dd></dl>
            ${client.mRaw.gbpMapsUrl ? `<p class="hint"><a href="${esc(client.mRaw.gbpMapsUrl)}" target="_blank" rel="noopener">Open on Google Maps</a></p>` : ""}`)}
        </div>`)}

      ${sec("06", "The season ahead", "Jewellery demand by month, and the dates content has to start.", `
        <div class="cols">
          ${blk(`Demand index, next 12 months ${payload.trend.real ? liveBadge : illusBadge}`, `<p class="hint" style="margin:0 0 12px">Search interest against the 5-year average for gold, bridal, diamond and coin searches${payload.trend.real ? ` (${esc(payload.trend.region)}, Google Trends, ${esc(payload.trend.captured_at)})` : ""}.</p>${payload.trend.real || state.fill ? seasonSVG(payload.trend) : `<p class="hint">No Google Trends pull yet for this region. It runs with the next refresh.</p>`}`)}
          ${blk("Coming up", `<div class="peaks">${peaksList(ctx, 4)}</div><p class="hint">Festival and muhurat dates follow the lunar calendar. Mark each as verified in Settings.</p>`)}
        </div>`)}

      ${sec("07", "Next moves", "Rule-based. Each move shows the numbers that triggered it.", `
        <div class="${funnel(ctx) ? "cols wide-l" : ""}">
          ${blk("Recommended", `<ol class="moves">${recs.slice(0, 6).map((r, i) => `<li><span class="mv-n">${two(i + 1)}</span><div><h4>${esc(r.title)}</h4><p>${esc(r.body)}</p><p class="why">${esc(r.why)}</p></div></li>`).join("") || "<li><span></span><p>No gaps against the local median. Keep the cadence.</p></li>"}</ol>
            ${state.fill ? `<p class="hint">With gap-filling on, some triggers may come from illustrative numbers. Turn it off to see moves from live data only.</p>` : ""}`)}
          ${funnel(ctx) ? blk(`From screen to store ${state.fill ? illusBadge : ""}`, funnel(ctx)) : ""}
        </div>`)}
      ${state.me.admin && !data.preview && client.is_client ? `<div class="note shootlink"><p><b>Shoot planner.</b> Locations, studios, influencers, photographers, stylists, hair, saree drapers and makeup artists on a map, with a cost calculator and ${esc(client.name)}'s looks.</p><a class="btn sm" href="#/shoots/${encodeURIComponent(client.id)}">Open the shoot planner →</a></div>` : ""}
      <p class="footer-note">KYU Audit for jewellery brands · Official APIs and public business information only · No scraping behind logins.</p>`;
    bindFilters(render, client, data);
    const zoneButtons = $app.querySelectorAll("[data-exhibition-filter]");
    if (zoneButtons.length) {
      const filterExhibitions = (zone) => {
        exhibitionZone = zone;
        zoneButtons.forEach((button) => {
          button.setAttribute("aria-pressed", String(button.dataset.exhibitionFilter === zone));
        });
        $app.querySelectorAll("[data-exhibition-zone]").forEach((section) => {
          section.hidden = Boolean(zone && zone !== section.dataset.exhibitionZone);
        });
      };
      zoneButtons.forEach((button) => {
        button.onclick = () => filterExhibitions(button.dataset.exhibitionFilter);
      });
      filterExhibitions(exhibitionZone);
    }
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
const ordinal = (n) => n + (["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || "th");

async function startRefresh(id, logEl, onDone, force = false) {
  let run;
  runPending(logEl, "Refresh");
  try { run = await api(`/brands/${id}/refresh${force ? "?force=true" : ""}`, { method: "POST" }); }
  catch (e) {
    if (logEl) logEl.innerHTML = "";
    if (/once a day/.test(e.message) && confirm(e.message + ". Run anyway? This uses API credits.")) return startRefresh(id, logEl, onDone, true);
    return toast(e.message);
  }
  pollRun(run.run_id, logEl, onDone);
}

// AEO is the costly step: a normal refresh runs it only when due; this panel runs it on demand with a cost estimate.
async function aeoCard(id, el, onDone) {
  let e;
  try { e = await api(`/brands/${id}/aeo`); } catch (err) { el.innerHTML = `<h2>AI answer check</h2><p class="hint">${esc(err.message)}</p>`; return; }
  const usd = (n) => "$" + Number(n || 0).toFixed(2);
  const used = Math.min(100, Math.round((e.month_spent_usd / Math.max(0.01, e.month_budget_usd)) * 100));
  el.innerHTML = `<h2>AI answer check <small>The most expensive step, so it runs on its own schedule and budget.</small></h2>
    <p class="lead">A normal refresh skips it until it is due. Saved answers to the same question in the same city are reused for ${e.cache_days} days.</p>
    <div class="aeo-grid">
      <div><span class="ctl-k">Last checked</span><b>${e.last_run_at ? fmtDate(new Date(e.last_run_at)) : "Never"}</b><small>${e.last_run_at ? fmtTime(e.last_run_at) : "Runs with the next refresh"}</small></div>
      <div><span class="ctl-k">Next automatic</span><b>${e.next_due_at ? fmtDate(new Date(e.next_due_at)) : "Next refresh"}</b><small>Every ${e.every_days} days</small></div>
      <div><span class="ctl-k">Spent this month</span><b>${usd(e.month_spent_usd)}</b><small>of ${usd(e.month_budget_usd)} budget</small><div class="budget ${used >= 80 ? "hot" : ""}"><span style="width:${used}%"></span></div></div>
      <div><span class="ctl-k">A check now</span><b>${usd(e.est_usd)}</b><small>${e.to_ask} new questions, ${e.reused} reused</small></div>
    </div>
    ${e.configured ? `<div class="inline-form"><label><input type="checkbox" id="aeofresh"/> Ask every question again, ignoring saved answers</label><span class="spacer"></span>
      <button class="btn" id="aeorun" ${e.running ? "disabled" : ""}>Run AI check now</button></div>`
    : `<p class="hint">Add ANTHROPIC_API_KEY to the environment to turn this on.</p>`}`;
  const btn = document.getElementById("aeorun");
  if (!btn) return;
  btn.onclick = async () => {
    const fresh = document.getElementById("aeofresh").checked;
    const est = fresh ? await api(`/brands/${id}/aeo?fresh=true`) : e;
    if (!est.fits_budget) return toast(`Over this month's AI budget: needs about ${usd(est.est_usd)}, ${usd(est.month_budget_usd - est.month_spent_usd)} left`);
    if (!confirm(`Run the AI answer check now?\n\n${est.to_ask} new questions to Claude, ${est.reused} saved answers reused.\nEstimated cost: ${usd(est.est_usd)}\nSpent this month: ${usd(est.month_spent_usd)} of ${usd(est.month_budget_usd)}`)) return;
    try {
      runPending(document.getElementById("runlog"), "AI answer check");
      const r = await api(`/brands/${id}/aeo${fresh ? "?fresh=true" : ""}`, { method: "POST" });
      pollRun(r.run_id, document.getElementById("runlog"), onDone);
    } catch (err) { toast(err.message); }
  };
}

// On the hosted version a run happens inside the request, so the button waits for it; say so.
function runPending(logEl, label) {
  if (!logEl) return;
  logEl.innerHTML = `<div class="runlog"><div class="rl-h">${label} <span class="runstat run">running</span> <span class="spin"></span></div>
    <table><tbody><tr><td class="wrap">Pulling each source in turn. This can take a few minutes; keep this page open. A run that hits the time limit keeps what it collected, and the next one carries on.</td></tr></tbody></table></div>`;
}

async function pollRun(runId, logEl, onDone) {
  const r = await api("/runs/" + runId).catch(() => null);
  if (!r) return;
  if (logEl) logEl.innerHTML = runLog(r);
  if (r.status === "running") return setTimeout(() => pollRun(runId, logEl, onDone), 2000);
  toast(`${r.kind === "aeo" ? "AI answer check" : "Refresh"} ${r.status}${r.cost_usd ? ` · $${r.cost_usd.toFixed(2)}` : ""}`);
  onDone && onDone(r);
}
function runLog(r) {
  return `<div class="runlog"><div class="rl-h">${r.kind === "aeo" ? "AI answer check" : "Refresh"} ${r.id} <span class="runstat ${r.status === "done" ? "ok" : r.status === "running" ? "run" : "bad"}">${esc(r.status)}</span>${r.status === "running" ? ' <span class="spin"></span>' : ""}<span class="spacer"></span><span class="muted">$${(r.cost_usd || 0).toFixed(2)} spent</span></div>
    <table><tbody>${r.log.map((l) => `<tr><td>${fmtTime(l.at)}</td><td>${esc(l.brand || "")}</td><td>${esc(l.step)}</td><td><span class="runstat ${l.status === "ok" ? "ok" : l.status === "skipped" ? "skip" : "bad"}">${esc(l.status)}</span></td><td class="wrap">${esc(l.detail)}</td></tr>`).join("") || `<tr><td>Starting…</td></tr>`}</tbody></table></div>`;
}

// ---------- pitch view (also used for share links) ----------
async function viewPitch(id, opts = {}) {
  loading();
  let payload;
  try {
    payload = opts.preview ? previewPayload(decodeURIComponent(id)) : opts.token ? await api("/share/" + encodeURIComponent(opts.token)) : await api("/audit/" + encodeURIComponent(id));
  } catch (e) { return errorView(e); }
  if (payload.share) { state.anon = payload.share.anon; state.period = payload.share.period; state.radius = payload.share.radius; state.fill = false; }
  const render = () => {
    const data = prepare(payload);
    const ctx = context(data), client = ctx.client, s = ctx.scores[client.id];
    const gaps = biggestGaps(ctx), wins = recommendations(ctx).slice(0, 3), peaks = peaksFrom(data.season_events, 3);
    const n = ctx.set.length;
    const illusCount = METRIC_KEYS.filter((k) => k !== "funnel" && ctx.set.some((b) => b.illus.has(k))).length;
    const overall = rankOf(client, ctx.set, (b) => ctx.scores[b.id].score);
    $app.innerHTML = `
      ${payload.share ? `<div class="note no-print"><p>Read-only view shared by KYU. This link expires ${fmtDate(new Date(payload.share.expires_at))}.</p></div>` : filterBar(client, "pitch", data)}
      <div class="pitch-actions no-print">
        <button class="btn primary" id="pdf">Save as PDF</button>
        ${payload.share || data.preview || !state.me.admin ? "" : `<button class="btn" id="share">Create share link</button><select id="days" aria-label="Link expiry"><option value="7">Expires in 7 days</option><option value="14" selected>Expires in 14 days</option><option value="30">Expires in 30 days</option></select>`}
        <span class="hint" style="margin:0">Same numbers as the full audit.</span>
      </div>
      <article class="report">
        <header class="rp-head">
          <div><p class="kicker">KYU Audit &nbsp;/&nbsp; ${fmtDate(TODAY)}</p>
            <h1>Where ${esc(client.name)} stands in <em>${esc(ctx.data.area?.name || client.locality || client.city || "its locality")}</em></h1>
            <p class="rp-sub">Against ${ctx.scope} · last ${state.period} months</p></div>
          ${hallmark(s.score, `Overall rank ${overall ?? "—"} of ${n}`)}
        </header>
        ${illusCount ? `<div class="note"><p>This page includes <b>illustrative data</b> for ${illusCount} metric${illusCount > 1 ? "s" : ""} not yet connected (dotted underline). Don't present those as results.</p></div>` : `<div class="note"><p>Every number is measured, none is a sample. Hover for source and capture date.</p></div>`}
        <div class="rp-pillars">${["seo", "aeo", "social", "content"].map((p) => {
          const r = rankOf(client, ctx.set, (b) => ctx.scores[b.id][p]);
          return `<div class="rp-p"><div class="ctl-k">${PILLAR_LABEL[p]}</div><div class="r">${r ? ordinal(r) : "—"} <small>of ${n}</small></div><div class="meter"><span style="width:${s[p] ?? 0}%"></span></div><div class="s">SCORE ${s[p] ?? "—"} / 100</div></div>`;
        }).join("")}</div>
        <div class="cols">
          <div><h2 class="rp-h">Three biggest gaps</h2><div class="rp-list">
            ${gaps.map((g) => `<div class="it"><b>${g.label}${g.illus ? ' <span class="dot-illus" title="Uses illustrative data">●</span>' : ""}</b><div class="nums">${esc(client.name)} <span class="cell-bad">${g.v}</span> &nbsp;·&nbsp; local median ${g.m}${g.d > 0 ? ` &nbsp;·&nbsp; ${Math.round(-g.gap * 100)}% behind` : " &nbsp;·&nbsp; lower is better"}</div></div>`).join("") || "<p>Ahead of the local median on every tracked metric.</p>"}</div></div>
          <div><h2 class="rp-h">Three quick wins</h2><ol class="moves">
            ${wins.map((w, i) => `<li><span class="mv-n">${two(i + 1)}</span><div><h4>${esc(w.title)}</h4><p>${esc(w.body)}</p></div></li>`).join("")}</ol></div>
        </div>
        <h2 class="rp-h">Local positioning</h2>
        <div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>Instagram</th><th>Followers</th><th>Posts, ${state.period} mo</th><th>Eng.</th><th>Rating</th><th>AI share</th><th>Score</th></tr></thead><tbody>
          ${[...ctx.set].sort((a, b) => (ctx.scores[b.id].score ?? -1) - (ctx.scores[a.id].score ?? -1)).map((b) => `<tr class="${b === client ? "client" : ""}"><td>${esc(ctx.label(b))}</td><td>${ctx.handle(b) ? esc(ctx.handle(b)) : naCell(b, "followers")}</td><td>${val(b, "followers", fmt(b.m.followers))}</td><td>${val(b, "posts", metric(b, "posts"))}</td><td>${val(b, "engagement", b.m.engagement?.toFixed(2) + "%")}</td><td>${val(b, "gbpRating", b.m.gbpRating?.toFixed(1))}</td><td>${val(b, "aeoShare", b.m.aeoShare?.toFixed(1) + "%")}</td><td><b>${ctx.scores[b.id].score ?? "—"}</b></td></tr>`).join("")}
        </tbody></table></div>
        ${peaks.length ? `<h2 class="rp-h">The season ahead</h2>
        <div class="rp-season">${peaks.map((p) => `<div class="s-i"><span class="lvl lvl-${esc(p.level.split(" ")[0])}">${esc(p.level)} demand</span><h4>${esc(p.name)}</h4><p>${fmtDate(p.dateObj)}${p.verified ? "" : " (approx.)"} · start content ${p.daysToStart < 0 ? "now" : "by " + fmtDate(p.start)}</p>${p.themes.length ? `<p class="muted">${p.themes.map(esc).join(" · ")}</p>` : ""}</div>`).join("")}</div>` : ""}
        <p class="footer-note">Prepared by KYU · ${fmtDate(TODAY)} · Sources: public Instagram profiles, Google Places, PageSpeed Insights, SerpAPI, AI answer panel, Google Trends, store entries. ${state.fill ? "Illustrative values are labelled. " : ""}Synthetic-content flags are left out of this view.</p>
      </article>`;
    if (!payload.share) bindFilters(render, client, data);
    document.getElementById("pdf").onclick = () => window.print();
    const sh = document.getElementById("share");
    if (sh) sh.onclick = async () => {
      try {
        const r = await api("/share", { method: "POST", body: { brand_id: client.id, anon: state.anon, period: state.period, radius: state.radius, days: +document.getElementById("days").value } });
        const url = `${location.origin}/#/share/${r.token}`;
        try { await navigator.clipboard.writeText(url); toast("Share link copied. Expires " + fmtDate(new Date(r.expires_at))); } catch { prompt("Copy this link:", url); }
      } catch (e) { toast(e.message); }
    };
  };
  render();
}

// ---------- admin ----------
async function viewLogin(params) {
  $app.innerHTML = `<div class="loginwrap"><p class="kicker">KYU Audit</p><h1>Log in</h1>
    <form id="lf"><label class="field">Username<input id="un" autocomplete="username" autocapitalize="none" spellcheck="false" autofocus/></label><label class="field">Password<input type="password" id="pw" autocomplete="current-password"/></label><button class="btn primary">Log in</button><p class="err" id="lerr"></p></form></div>`;
  document.getElementById("lf").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/login", { method: "POST", body: { username: document.getElementById("un").value, password: document.getElementById("pw").value } }); state.me = await api("/me"); location.hash = params.get("next") || "#/"; route(); }
    catch (err) { document.getElementById("lerr").textContent = err.message; }
  };
}

const SOURCE_NAMES = { website: "Website check", pagespeed: "PageSpeed Insights", places: "Google Places", instagram: "Instagram Graph API", serp: "SerpAPI local rank", aeo: "AI answers (Claude + web search)", vision: "Post tagging (Claude vision)", trends: "Google Trends" };
async function viewAdmin() {
  loading();
  let st, list, ans;
  try { [st, list, ans] = await Promise.all([api("/status"), api("/brands"), api("/approvals")]); } catch (e) { return errorView(e); }
  const conn = Object.entries(st.connectors);
  $app.innerHTML = `
    <div class="page-h"><div><p class="kicker">Admin</p><h1>The index</h1></div><span class="spacer"></span><a class="btn quiet" href="#/admin/users">Users and access</a><a class="btn quiet" href="#/proposal">Proposals</a><a class="btn quiet" href="#/admin/settings">Settings</a><a class="btn primary" href="#/admin/new">Add jeweller</a></div>
    ${ans.length ? `<section class="panel"><h2>Client replies <small>${ans.filter((a) => a.status === "discuss").length} to discuss · ${ans.filter((a) => a.status === "approved" && !a.changed).length} approved</small></h2>
      <div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>Item</th><th>Reply</th><th>Note</th><th>When</th></tr></thead><tbody>
      ${ans.map((a) => { const [k, id] = a.item.split(":"); const href = k === "look" ? `#/shoots/${a.client_id}/${id}` : k === "concept" ? `#/shoots/${a.client_id}` : k === "proposal" ? `#/proposal/${id}` : `#/footfall/${a.client_id}/events`;
        return `<tr><td>${esc(a.client_name)}</td><td><a href="${esc(href)}">${esc(a.title)}</a> <span class="muted">${esc(k)}</span></td><td>${a.status === "approved" ? "Approved" : "Let's discuss"}${a.changed ? ' <span class="muted">· changed since</span>' : ""}</td><td>${esc(a.note)}</td><td>${fmtTime(a.at)}</td></tr>`; }).join("")}</tbody></table></div></section>` : ""}
    <div class="grid-admin">
      <section class="panel"><h2>Jewellers <small>${list.length} in the index</small></h2>
        <div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>Type</th><th>Locality</th><th>Rivals</th><th>Last refresh</th><th></th></tr></thead><tbody>
        ${list.map((b) => `<tr><td><a href="#/admin/brand/${esc(b.id)}">${esc(b.name)}</a> <span class="muted">${esc(b.handle || "")}</span></td><td>${b.is_client ? '<span class="badge-client">Client</span>' : b.is_sample ? '<span class="badge-illus">Placeholder</span>' : '<span class="muted">Competitor</span>'}</td>
          <td>${esc([b.locality, b.city].filter(Boolean).join(", "))}</td><td>${b.is_client ? b.competitors : ""}</td><td>${b.last_run ? `<span class="runstat ${b.last_run.status === "done" ? "ok" : "bad"}">${esc(b.last_run.status)}</span> ${fmtTime(b.last_run.started_at)}` : '<span class="muted">—</span>'}</td>
          <td>${b.is_client ? `<a href="#/audit/${esc(b.id)}">Audit →</a>` : ""}</td></tr>`).join("")}</tbody></table></div></section>
      <section class="panel"><h2>Data sources</h2><p class="lead">Keys live in the server environment. AI model: ${esc(st.model)}.</p>
        ${conn.map(([k, v]) => `<div class="conn"><span class="runstat ${v.configured ? "ok" : "skip"}">${v.configured ? "On" : "Off"}</span><div>${esc(SOURCE_NAMES[k] || k)}<small>${esc(v.note)}</small></div></div>`).join("")}</section>
    </div>
    <section class="panel"><h2>Recent runs</h2><div class="table-scroll"><table><thead><tr><th>Run</th><th>Jeweller</th><th>Kind</th><th>Status</th><th>Started</th><th>Finished</th><th>Cost</th><th>Error</th></tr></thead><tbody>
      ${st.runs.map((r) => `<tr><td>${r.id}</td><td>${esc(r.brand_id)}</td><td>${r.kind === "aeo" ? "AI check" : "Refresh"}</td><td><span class="runstat ${r.status === "done" ? "ok" : r.status === "running" ? "run" : "bad"}">${esc(r.status)}</span></td><td>${fmtTime(r.started_at)}</td><td>${fmtTime(r.finished_at)}</td><td>$${(r.cost_usd || 0).toFixed(2)}</td><td class="wrap">${esc(r.error || "")}</td></tr>`).join("") || `<tr><td colspan="8" class="muted">No runs yet</td></tr>`}</tbody></table></div></section>`;
}

function brandForm(b = {}) {
  const s = b.store || {};
  const f = (id, label, v, ph = "", type = "text") => `<label class="field">${label}<input id="${id}" type="${type}" value="${esc(v ?? "")}" placeholder="${esc(ph)}"/></label>`;
  return `<form id="bf" class="grid2">
    ${f("name", "Brand name *", b.name, "Store name")}${f("full_name", "Full or legal name", b.full_name)}${f("handle", "Instagram handle or URL", b.handle, "@brand")}
    ${f("website", "Website", b.website, "https://")}${f("facebook", "Facebook page", b.facebook)}${f("gbp_place_id", "Google place id (found automatically)", b.gbp_place_id)}
    ${f("aliases", "Other names, comma separated", (b.aliases || []).join(", "), "Short names used in search and AI answers")}${f("categories", "Categories, comma separated", (b.categories || []).join(", "))}
    ${f("since", "Established (year)", b.since, "", "number")}
    ${f("address", "Store address", s.address)}${f("locality", "Locality or area", s.locality, "Chickpet")}${f("city", "City", s.city, "Bengaluru")}
    ${f("state", "State", s.state, "Karnataka")}${f("lat", "Latitude (optional)", s.lat, "", "number")}${f("lng", "Longitude (optional)", s.lng, "", "number")}
    <label class="field">Type<select id="is_client"><option value="1" ${b.is_client !== false ? "selected" : ""}>Client or prospect</option><option value="0" ${b.is_client === false ? "selected" : ""}>Competitor only</option></select></label>
    <label class="field full">Notes<textarea id="notes">${esc(b.notes || "")}</textarea></label>
    <div class="full"><button class="btn primary">Save</button> <span class="err" id="ferr"></span></div></form>`;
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
  $app.innerHTML = `<div class="page-h"><div><p class="kicker">Admin / index</p><h1>Add a jeweller</h1></div></div>
    <section class="panel"><p class="lead">Name and Instagram handle are enough to start. The first refresh finds the Google listing and store location.</p>${brandForm({ name: params.get("name") || "" })}</section>`;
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
    <div class="page-h"><div><p class="kicker">Admin / ${b.is_client ? "client" : "competitor"}</p><h1>${esc(b.name)}</h1></div><span class="spacer"></span>
      ${b.is_client ? `<a class="btn quiet" href="#/audit/${esc(b.id)}">Open audit</a>` : ""}
      <button class="btn primary" id="refresh" ${b.can_refresh[0] ? "" : `title="${esc(b.can_refresh[1])}"`}>Refresh data</button></div>
    <div id="runlog">${lastRun ? runLog({ ...lastRun, log: JSON.parse(lastRun.log || "[]") }) : ""}</div>
    ${b.is_client ? `<section class="panel" id="aeocard"><h2>AI answer check</h2><p class="hint">Loading…</p></section>` : ""}
    ${b.is_client ? `<section class="panel"><h2>Competitor set <small>3 to 4 jewellers from the same PIN code${b.store?.pincode ? ` (${esc(b.store.pincode)})` : ""} and up to 4 from nearby PIN codes; refreshes top this up automatically.</small></h2>
      <div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>Instagram</th><th>PIN</th><th>Distance</th><th>Added from</th><th></th></tr></thead><tbody>
      ${b.competitors.map((c) => `<tr><td><a href="#/admin/brand/${esc(c.id)}">${esc(c.name)}</a>${c.is_sample ? ' <span class="badge-illus">Placeholder</span>' : ""}</td><td>${esc(c.handle || "—")}</td><td>${esc(c.pincode || "—")}</td><td>${c.distance_km == null ? "?" : c.distance_km + " km"}</td><td>${esc(c.source)}</td><td><button class="btn sm quiet" data-rm="${esc(c.id)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="6" class="muted">None yet</td></tr>`}</tbody></table></div>
      <div class="inline-form"><button class="btn" id="cauto">Fill from same and nearby PIN codes</button><span class="hint" id="cautonote"></span></div>
      <div class="inline-form"><input id="cname" placeholder="Competitor name" aria-label="Competitor name"/><input id="chandle" placeholder="@instagram" aria-label="Instagram"/><input id="csite" placeholder="Website" aria-label="Website"/><button class="btn" id="cadd">Add</button></div>
      <div class="inline-form"><label>Find on Google within <select id="crad"><option>3</option><option>5</option><option selected>10</option><option>15</option></select> km</label><button class="btn" id="csug">Suggest from Google Places</button></div>
      <div id="sugs"></div></section>` : ""}
    <section class="panel"><h2>Profile</h2>${brandForm(b)}</section>
    ${b.is_client ? `<section class="panel"><h2>Weekly walk-ins <small>Store footfall, entered by the store.</small></h2>
      <div class="inline-form"><input id="fw" type="date" aria-label="Week starting"/><input id="fc" type="number" min="0" placeholder="Walk-ins" aria-label="Walk-ins"/><button class="btn" id="fadd">Save week</button></div>
      <div class="table-scroll" style="margin-top:16px"><table><thead><tr><th>Week starting</th><th>Walk-ins</th><th>Source</th></tr></thead><tbody>${b.footfall.map((f) => `<tr><td>${esc(f.week_start)}</td><td>${fmt(f.count)}</td><td>${esc(f.source)}</td></tr>`).join("") || `<tr><td colspan="3" class="muted">No entries yet</td></tr>`}</tbody></table></div></section>` : ""}
    <section class="panel"><h2>Stored metrics <small>Latest value of each, with source.</small></h2><div class="table-scroll"><table><thead><tr><th>Metric</th><th>Value</th><th>Source</th><th>Captured</th></tr></thead><tbody>
      ${Object.keys(b.m).sort().map((k) => `<tr><td>${esc(k)}</td><td class="wrap">${esc(typeof b.m[k] === "object" ? JSON.stringify(b.m[k]).slice(0, 120) : b.m[k])}</td><td>${esc(b.src[k]?.src)}</td><td>${esc(b.src[k]?.date)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">No data yet. Run a refresh.</td></tr>`}</tbody></table></div></section>
    <section class="panel"><h2>Delete</h2><p class="lead">Removes the jeweller and everything stored about it.</p><button class="btn quiet" id="del">Delete ${esc(b.name)}</button></section>`;
  const reload = () => viewBrandAdmin(id);
  document.getElementById("refresh").onclick = () => startRefresh(b.id, document.getElementById("runlog"), reload);
  if (b.is_client) aeoCard(b.id, document.getElementById("aeocard"), reload);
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
  const cauto = document.getElementById("cauto");
  if (cauto) cauto.onclick = async () => {
    cauto.disabled = true;
    try { const r = await api(`/brands/${b.id}/competitors/auto`, { method: "POST" }); toast(r.note); if (r.added.length) return reload(); document.getElementById("cautonote").textContent = r.note; }
    catch (e) { toast(e.message); }
    cauto.disabled = false;
  };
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
      box.innerHTML = `<div class="table-scroll" style="margin-top:16px"><table><thead><tr><th>Jeweller</th><th>Address</th><th>Distance</th><th>Rating</th><th></th></tr></thead><tbody>${list.map((p, i) => `<tr><td>${esc(p.name)}${p.same_pin ? ' <span class="badge-real">Same PIN</span>' : ""}</td><td class="wrap">${esc(p.address)}</td><td>${p.distance_km} km</td><td>${p.rating ?? "—"} (${fmt(p.reviews)})</td><td>${p.already_linked ? '<span class="muted">Added</span>' : `<button class="btn sm" data-add="${i}">Add</button>`}</td></tr>`).join("")}</tbody></table></div>`;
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
  const evRow = (e = {}) => `<tr><td><input data-f="name" value="${esc(e.name || "")}" aria-label="Name"/></td><td><input data-f="date" type="date" value="${esc(e.date || "")}" aria-label="Date"/></td><td><input data-f="end_date" type="date" value="${esc(e.end_date || "")}" aria-label="End date"/></td>
    <td><select data-f="level" aria-label="Demand">${["Low", "Medium", "High", "Very high"].map((l) => `<option ${l === e.level ? "selected" : ""}>${l}</option>`).join("")}</select></td>
    <td><input data-f="lead_weeks" type="number" min="0" style="width:60px" value="${e.lead_weeks ?? 4}" aria-label="Lead weeks"/></td><td><input data-f="themes" value="${esc((e.themes || []).join(" | "))}" placeholder="Theme 1 | Theme 2" aria-label="Themes"/></td>
    <td><input data-f="verified" type="checkbox" ${e.verified ? "checked" : ""} aria-label="Verified"/></td><td><button class="btn sm quiet" data-del aria-label="Remove">Remove</button></td></tr>`;
  const prRow = (p = {}) => `<tr><td><select data-f="grp" aria-label="Group">${["Discovery", "Occasion", "Product", "Trust", "Brand"].map((g) => `<option ${g === p.grp ? "selected" : ""}>${g}</option>`).join("")}</select></td>
    <td style="width:100%"><input data-f="text" value="${esc(p.text || "")}" aria-label="Prompt"/></td><td><input data-f="active" type="checkbox" ${p.active !== 0 ? "checked" : ""} aria-label="Active"/></td><td><button class="btn sm quiet" data-del>Remove</button></td></tr>`;
  $app.innerHTML = `
    <div class="page-h"><div><p class="kicker">Admin</p><h1>Settings</h1></div></div>
    <section class="panel"><h2>Score weights</h2><p class="lead">How much each pillar counts toward the digital presence score.</p>
      <div class="inline-form">${["seo", "aeo", "social"].map((k) => `<label>${k.toUpperCase()} <input id="w_${k}" type="number" min="0" value="${s.weights[k]}"/></label>`).join("")}<button class="btn primary" id="wsave">Save weights</button></div>
      <p class="hint">Limits per refresh: ${s.limits.aeo_max_prompts} questions × ${s.limits.aeo_runs_per_prompt} runs, ${s.limits.vision_max_posts} posts tagged per jeweller, cost cap $${s.limits.run_cost_cap_usd}. Change them in the server environment.</p></section>
    <section class="panel"><h2>Demand calendar <small>Verify lunar dates each year.</small></h2>
      <div class="table-scroll"><table class="edit" id="evt"><thead><tr><th>Name</th><th>Date</th><th>Ends</th><th>Demand</th><th>Lead wks</th><th>Themes</th><th>Verified</th><th></th></tr></thead><tbody>${s.season_events.map(evRow).join("")}</tbody></table></div>
      <div class="inline-form"><button class="btn quiet" id="evadd">Add event</button><button class="btn primary" id="evsave">Save calendar</button></div></section>
    <section class="panel"><h2>AI answer questions <small>[area], [city], [jeweller] and [competitor] are filled per client.</small></h2>
      <div class="table-scroll"><table class="edit" id="prt"><thead><tr><th>Group</th><th>Question</th><th>Active</th><th></th></tr></thead><tbody>${s.aeo_prompts.map(prRow).join("")}</tbody></table></div>
      <div class="inline-form"><button class="btn quiet" id="pradd">Add question</button><button class="btn primary" id="prsave">Save questions</button></div></section>`;
  const bindDel = () => document.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => b.closest("tr").remove()));
  bindDel();
  const rows = (sel) => [...document.querySelectorAll(sel + " tbody tr")].map((tr) => Object.fromEntries([...tr.querySelectorAll("[data-f]")].map((i) => [i.dataset.f, i.type === "checkbox" ? i.checked : i.value])));
  document.getElementById("evadd").onclick = () => { document.querySelector("#evt tbody").insertAdjacentHTML("beforeend", evRow()); bindDel(); };
  document.getElementById("pradd").onclick = () => { document.querySelector("#prt tbody").insertAdjacentHTML("beforeend", prRow()); bindDel(); };
  document.getElementById("wsave").onclick = async () => {
    const w = (k) => +document.getElementById("w_" + k).value;
    try { await api("/settings/weights", { method: "PUT", body: { seo: w("seo"), aeo: w("aeo"), social: w("social") } }); toast("Weights saved"); } catch (e) { toast(e.message); }
  };
  document.getElementById("evsave").onclick = async () => {
    const ev = rows("#evt").filter((r) => r.name && r.date).map((r) => ({ ...r, lead_weeks: +r.lead_weeks, end_date: r.end_date || null, themes: r.themes.split("|").map((t) => t.trim()).filter(Boolean) }));
    try { await api("/settings/events", { method: "PUT", body: ev }); toast(`${ev.length} events saved`); } catch (e) { toast(e.message); }
  };
  document.getElementById("prsave").onclick = async () => {
    const pr = rows("#prt").filter((r) => r.text.trim());
    try { await api("/settings/prompts", { method: "PUT", body: pr }); toast(`${pr.length} questions saved`); } catch (e) { toast(e.message); }
  };
}

function viewMethodology() {
  const defs = [
    ["Engagement rate", "(likes + comments) ÷ followers, averaged over the last 30 posts."],
    ["Posts per week", "Posts in the selected window ÷ weeks in that window (13 or 26)."],
    ["Activity gap", "Any stretch of 14 or more days with no post."],
    ["Share of AI answers", "Mentions of the jeweller across all answers ÷ mentions of every jeweller in the set."],
    ["AI mention position", "The average order in which the jeweller is named in an answer (1 is first), counted only where it appears."],
    ["Local rank", "Average position in Google local and organic results across 5 local jewellery searches (21 means not on page one)."],
    ["Pillar score", "The jeweller's percentile within the local set, 0 to 100, averaged across the pillar's metrics that have data."],
    ["Digital presence score", "Weighted average of the SEO, AEO and Social pillar scores (weights in Settings). Pillars without data are left out and the weights rebalanced."],
    ["Grid cohesion", "0 to 100: how close the dominant colours of the latest 12 posts are to each other."],
    ["Demand index", "A month's search interest ÷ the five-year average. 1.0 is normal; 1.5 is 50% above normal."],
  ];
  const pill = Object.entries(PILLARS).map(([p, ms]) => `<tr><td>${PILLAR_LABEL[p]}</td><td>${ms.map(([k, d]) => `${k}${d < 0 ? " (lower is better)" : ""}`).join(", ")}</td></tr>`).join("");
  $app.innerHTML = `<article class="prose">
    <p class="kicker">How the assay works</p>
    <h1>Methodology</h1>
    <p>Every jeweller, client or competitor, is measured the same way, so the numbers compare. A score reads as <em>where you stand locally</em>: each metric becomes a percentile among the jewellers inside the chosen radius.</p>
    <h2>Pillars and their metrics</h2><table><tbody>${pill}</tbody></table>
    <p class="hint">Content appears in the standing chart for context; it is not part of the digital presence score.</p>
    <h2>Definitions</h2><table><tbody>${defs.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</tbody></table>
    <h2>Where the numbers come from</h2>
    <ul><li>Instagram: Graph API Business Discovery, through a KYU-owned business account. Public business and creator accounts only.</li>
    <li>Google Business Profile: Google Places API. Competitors are suggested from Places within the radius and confirmed by a person.</li>
    <li>Website: a plain fetch of the public homepage, plus PageSpeed Insights for mobile speed.</li>
    <li>Local rank: SerpAPI Google results for the store's city.</li>
    <li>AI answers: each question is put to Claude with web search, more than once. Jewellers are matched by name and alias. Answers are reused for a month to keep costs down.</li>
    <li>Until the Instagram API and an Anthropic key are connected, Instagram figures and AI answers are read by hand (Instagram profiles and Google AI Mode, 9 Dec 2026). Each figure's source line says so.</li>
    <li>Content: Claude vision labels each recent post (shoot type, likely AI-made, palette). Labels are cached and can be overridden.</li>
    <li>Season: Google Trends over five years where available; festival dates sit in an editable table.</li>
    <li>Footfall: weekly walk-ins entered by the store.</li></ul>
    <h2>Honesty rules</h2>
    <ul><li>Every number shows its source and capture time on hover.</li><li>Anything that is not real data is marked <span class="badge-illus">Illustrative</span>, in PDFs too. Turning off “Fill gaps” shows live data only.</li>
    <li>Official APIs only. No scraping behind logins. Public business information only; nothing about followers as people.</li><li>When a source fails, the refresh log records it and the metric shows as unavailable.</li><li>Shoot planner (admin only): places from the Google Places API, Instagram-only people with followers as checked on the date shown. Costs are planning estimates, marked as such, until the team enters a quote.</li><li>Wedding leads (admin only, never in shared audits) come from public engagement and wedding posts that involve a wedding vendor with 50K+ followers. Nothing is posted or messaged automatically.</li></ul>
  </article>`;
}

// ---------- wedding leads (admin only) ----------
async function viewLeads(clientId) {
  loading();
  let clients;
  try { clients = state.me.admin ? await api("/brands?clients_only=true") : [{ id: state.me.client_id, name: state.me.client_name }]; } catch (e) { return errorView(e); }
  clients = clients.filter((c) => !c.is_sample);
  const cid = clientId || (clients[0] || {}).id;
  if (!cid) { $app.innerHTML = `<div class="note warn" style="margin-top:48px"><p>No client jeweller yet.</p></div>`; return; }
  let d;
  try { d = await api(`/brands/${encodeURIComponent(cid)}/leads`); } catch (e) { return errorView(e); }
  const client = clients.find((c) => c.id === cid) || { name: cid };
  const filter = state.leadFilter || "open";
  const open = (l) => !["visit booked", "not a fit"].includes(l.status);
  const shown = d.leads.filter((l) => filter === "all" || (filter === "open" ? open(l) : l.status === filter));
  const count = (f) => d.leads.filter((l) => (f === "all" ? true : f === "open" ? open(l) : l.status === f)).length;
  const ig = (h) => `<a href="https://www.instagram.com/${esc(h)}/" target="_blank" rel="noopener">@${esc(h)}</a>`;
  const lr = d.last_refresh;
  const card = (l) => `
    <article class="lead ${open(l) ? "" : "done"}" data-id="${l.id}">
      <div>
        <p class="kicker">${esc(l.event || "wedding")} · ${l.posted_at ? fmtDate(new Date(l.posted_at)) : "—"}</p>
        <h3>${esc(l.couple || "Couple not named")}</h3>
        <div class="meta">${l.couple_handles.length ? "Couple: " + l.couple_handles.map(ig).join(", ") : "No couple account tagged"}<br>
          Vendors: ${l.vendors.map((v) => `${ig(v.handle)} ${v.followers ? compact(v.followers) : ""}`).join(", ") || "—"}<br>
          ${(() => { const inP = l.vendors.map((v) => (d.planner || {})[(v.handle || "").toLowerCase()]).filter(Boolean); return inP.length ? `In the shoot planner: ${inP.map((x) => esc(x.name)).join(", ")} · <a href="#/shoots/${encodeURIComponent(cid)}">Plan a shoot with them →</a><br>` : ""; })()}
          <a href="${esc(l.permalink)}" target="_blank" rel="noopener">Open the post ↗</a> · <span>${esc(l.source || "")}</span></div>
        ${l.signals.map((s) => `<span class="sig">${esc(s)}</span>`).join("")}
      </div>
      <div>
        <p class="draft"><b>Comment on the post</b>${esc(l.comment_draft)}</p>
        <p class="draft"><b>DM${l.dm_to ? " to @" + esc(l.dm_to) : ""}</b>${esc(l.dm_draft)}</p>
      </div>
      <div class="act">
        <button class="btn sm" data-copy="comment">Copy comment</button>
        <button class="btn sm" data-copy="dm">Copy DM</button>
        <button class="btn sm quiet" data-booklink>Copy booking link</button>
        <select data-status>${d.statuses.map((s) => `<option ${s === l.status ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
        <textarea data-notes placeholder="Notes: HNI check, who replied, visit date…">${esc(l.notes || "")}</textarea>
      </div>
    </article>`;
  $app.innerHTML = `
    <div class="page-h"><div><p class="kicker">${state.me.admin ? "Admin · private, never in shared audits" : "Private to you and KYU"}</p><h1>Wedding leads</h1></div><span class="spacer"></span>
      ${clients.length > 1 ? `<select id="leadclient" class="btn quiet">${clients.map((c) => `<option value="${esc(c.id)}" ${c.id === cid ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>` : ""}</div>
    <div class="note"><p><b>For ${esc(client.name)}.</b> Engagements, rokas, pre-wedding shoots and weddings in Bangalore posted publicly, kept only when a photographer, makeup artist, stylist or planner with ${compact(d.min_vendor_followers)}+ followers is involved.
      Instagram does not show wealth: check each couple before reaching out. Comment and DM by hand from ${esc(client.name)}'s own account, once per couple.</p>
      ${d.api_ready || state.me.admin ? `<p>Last check: ${lr ? `${fmtTime(lr.at)} · ${lr.status === "skipped" ? "skipped: " + esc(lr.log[0] || "") : `${lr.added} new from ${lr.checked || 0} posts`}` : "not yet"}.
      ${d.api_ready ? "Checks run every morning." : "Daily checks start once the Instagram connector is set; until then leads are added by hand."}</p>` : d.leads.length ? `<p>Last read by hand: ${fmtDate(new Date(d.leads.map((l) => l.created_at).sort().at(-1)))}.</p>` : ""}</div>
    <div class="lead-filters">${["open", ...d.statuses, "all"].map((f) => `<button class="btn sm ${f === filter ? "on" : ""}" data-f="${esc(f)}">${esc(f)} (${count(f)})</button>`).join("")}</div>
    <section class="leads">${shown.map(card).join("") || `<p class="muted" style="padding:24px 0">No leads here.</p>`}</section>
    <section class="panel"><h2>Vendor watch list <small>${d.vendors.filter((v) => v.followers >= d.min_vendor_followers).length} accounts with ${compact(d.min_vendor_followers)}+ followers · plus #${d.hashtags.join(", #")}</small></h2>
      <div class="table-scroll"><table><thead><tr><th>Account</th><th>Type</th><th>Followers</th><th>Checked</th></tr></thead><tbody>
      ${d.vendors.filter((v) => v.followers >= d.min_vendor_followers).map((v) => `<tr><td>${ig(v.handle)}</td><td>${esc(v.category || "")}</td><td>${fmt(v.followers)}</td><td>${fmtTime(v.checked_at)}</td></tr>`).join("")}</tbody></table></div></section>`;
  const sel = document.getElementById("leadclient"); if (sel) sel.onchange = () => (location.hash = `#/leads/${sel.value}`);
  $app.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { state.leadFilter = b.dataset.f; viewLeads(cid); }));
  $app.querySelectorAll(".lead").forEach((el) => {
    const l = d.leads.find((x) => String(x.id) === el.dataset.id);
    el.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => {
      const text = b.dataset.copy === "dm" ? l.dm_draft : l.comment_draft;
      try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { prompt("Copy this:", text); }
    }));
    el.querySelector("[data-booklink]").onclick = async () => {
      const u = `${location.origin}/book/${encodeURIComponent(cid)}?src=lead&ref=${l.id}`;
      try { await navigator.clipboard.writeText(u); toast("Booking link copied: add it to the DM"); } catch { prompt("Copy this:", u); }
    };
    el.querySelector("[data-status]").onchange = async (e) => { await api(`/leads/${l.id}`, { method: "PUT", body: { status: e.target.value } }); l.status = e.target.value; toast("Saved"); };
    el.querySelector("[data-notes]").onchange = async (e) => { await api(`/leads/${l.id}`, { method: "PUT", body: { notes: e.target.value } }); toast("Notes saved"); };
  });
}

// ---------- shoot planner (admin only): people and places on a map, looks, cost calculator ----------
const inr = (n) => (n == null ? "—" : "₹" + Number(n).toLocaleString("en-IN"));
const inrK = (n) => (n == null ? "—" : n >= 100000 ? "₹" + (n / 100000).toFixed(n % 100000 ? 1 : 0) + "L" : "₹" + Math.round(n / 1000) + "K");
const midCost = (p) => (p.cost_low != null && p.cost_high != null ? Math.round((p.cost_low + p.cost_high) / 2 / 1000) * 1000 : p.cost_low || 0);
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  if (loadLeaflet._p) return loadLeaflet._p;
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"; document.head.appendChild(css);
  loadLeaflet._p = new Promise((ok, bad) => { const s = document.createElement("script"); s.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"; s.onload = ok; s.onerror = () => bad(new Error("The map library did not load")); document.head.appendChild(s); });
  return loadLeaflet._p;
}
function loadQR() {
  if (window.qrcode) return Promise.resolve();
  if (loadQR._p) return loadQR._p;
  loadQR._p = new Promise((ok, bad) => { const s = document.createElement("script"); s.src = "https://unpkg.com/qrcode-generator@1.4.4/qrcode.js"; s.onload = ok; s.onerror = () => { loadQR._p = null; bad(new Error("The QR library did not load")); }; document.head.appendChild(s); });
  return loadQR._p;
}
// A printable counter card (A5 at 300 dpi) with a QR code to the booking page or the old gold estimator.
const QR_KINDS = {
  book: { kicker: "PRIVATE VIEWING", title: ["Book a", "private visit"], line: "Scan to choose a day and time.", sub: "A quiet room, the full collection and time to try every piece." },
  exchange: { kicker: "OLD GOLD EXCHANGE", title: ["What is your", "old gold worth?"], line: "Scan for an estimate from today's rate.", sub: "Then bring it in for an exact valuation, tested in front of you." },
};
function qrCard(canvas, url, store, address, kind) {
  const k = QR_KINDS[kind], W = 1748, H = 2480, c = canvas.getContext("2d");
  canvas.width = W; canvas.height = H;
  const bg = c.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#4a1220"); bg.addColorStop(1, "#22090e");
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  c.strokeStyle = "#c9a063"; c.lineWidth = 5; c.strokeRect(80, 80, W - 160, H - 160); c.lineWidth = 2; c.strokeRect(104, 104, W - 208, H - 208);
  c.textAlign = "center";
  c.fillStyle = "#e3c38f"; c.font = "500 54px Georgia"; c.fillText(store.toUpperCase(), W / 2, 300);
  c.fillStyle = "#c9a063"; c.fillRect(W / 2 - 60, 345, 120, 3);
  c.font = "600 38px Georgia"; c.fillStyle = "#d9b77e"; c.fillText(k.kicker.split("").join(String.fromCharCode(8202)), W / 2, 455);
  c.fillStyle = "#fff6e8"; c.font = "500 140px Georgia"; c.fillText(k.title[0], W / 2, 640);
  c.font = "italic 140px Georgia"; c.fillStyle = "#f1d2a3"; c.fillText(k.title[1], W / 2, 800);
  const qr = qrcode(0, "M"); qr.addData(url); qr.make();
  const n = qr.getModuleCount(), box = 900, x0 = (W - box) / 2, y0 = 930, cell = box / (n + 8), pad = cell * 4;
  c.fillStyle = "#fffaf1"; c.beginPath(); c.roundRect(x0, y0, box, box, 36); c.fill();
  c.fillStyle = "#2a0b12";
  for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) if (qr.isDark(r, q)) c.fillRect(Math.floor(x0 + pad + q * cell), Math.floor(y0 + pad + r * cell), Math.ceil(cell), Math.ceil(cell));
  c.fillStyle = "#fff6e8"; c.font = "500 62px Georgia"; c.fillText(k.line, W / 2, 2000);
  c.fillStyle = "#d9c3a0"; c.font = "italic 46px Georgia"; c.fillText(k.sub, W / 2, 2085);
  c.fillStyle = "#a8957a"; c.font = "34px Georgia";
  c.fillText(url.replace(/^https?:\/\//, "").replace(/\?.*$/, ""), W / 2, 2210);
  if (address) c.fillText(address.length > 80 ? address.slice(0, 78) + "…" : address, W / 2, 2265);
}

// Shrinks an uploaded picture in the browser so it is stored small (longest side 1000 px, JPEG).
function shrinkImage(file) {
  return new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => { const im = new Image(); im.onload = () => {
      const k = Math.min(1, 1000 / Math.max(im.width, im.height)), c = document.createElement("canvas");
      c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      ok(c.toDataURL("image/jpeg", 0.82)); }; im.onerror = () => bad(new Error("That file is not an image")); im.src = r.result; };
    r.onerror = () => bad(r.error); r.readAsDataURL(file);
  });
}
const SHOOT_TAGS = ["outdoor", "studio", "podcast", "bridal", "festive", "everyday", "cotton", "silk", "handloom", "lehenga", "saree", "indo-western"];

async function viewShoots(clientId, lookParam) {
  loading();
  let clients, P, Lk;
  try { clients = (state.me.admin ? await api("/brands?clients_only=true") : [{ id: state.me.client_id, name: state.me.client_name }]).filter((c) => !c.is_sample); } catch (e) { return errorView(e); }
  const cid = clientId || (clients[0] || {}).id;
  if (!cid) { $app.innerHTML = `<div class="note warn" style="margin-top:48px"><p>No client jeweller yet.</p></div>`; return; }
  let A;
  try { [P, Lk, A] = await Promise.all([api("/shoot/partners"), api(`/brands/${encodeURIComponent(cid)}/looks`), api(`/brands/${encodeURIComponent(cid)}/approvals`)]); } catch (e) { return errorView(e); }
  const client = clients.find((c) => c.id === cid) || { name: cid };
  const circ = Object.fromEntries(P.circles.map((c) => [c.id, c]));
  const byId = Object.fromEntries(P.partners.map((p) => [p.id, p]));
  state.shootOn = state.shootOn || new Set(P.circles.map((c) => c.id));
  const conceptF = state.conceptF || "";
  let look = Lk.looks.find((l) => String(l.id) === String(lookParam)) || null;
  const ig = (h) => `<a href="https://www.instagram.com/${esc(h)}/" target="_blank" rel="noopener">@${esc(h)}</a>`;
  const bubble = (p) => `<div class="bub">
      ${p.has_photo ? `<img src="/api/shoot/partners/${encodeURIComponent(p.id)}/photo" alt="" loading="lazy" onerror="this.remove()">` : ""}
      <div class="bub-b"><p class="kicker" style="color:${circ[p.circle].color}">${esc(circ[p.circle].label)}${p.sub ? " · " + esc(p.sub) : ""}</p>
      <b>${esc(p.name)}</b>
      ${p.address ? `<span class="bub-a">${esc(p.address)}</span>` : ""}
      <span>${p.rating ? `${p.rating}★ · ${fmt(p.reviews)} Google reviews` : ""}${p.followers ? `${p.rating ? " · " : ""}${compact(p.followers)} followers` : ""}</span>
      <span class="bub-c">${inrK(p.cost_low)}–${inrK(p.cost_high)} <small>${esc(p.cost_unit || "")}</small></span>
      <small class="muted">${esc(p.cost_source === "Quote" ? "Quote from the team" : "Estimate, not a quote")}${p.cost_note ? " · " + esc(p.cost_note) : ""}</small>
      <small class="muted">Click to open the card</small></div></div>`;
  const shown = P.partners.filter((p) => state.shootOn.has(p.circle));
  const seenPinterestImages = new Set();
  const looksShown = Lk.looks.filter((l) => !conceptF || l.concept === conceptF).map((l) => {
    // Pinterest serves the same image under several size paths. Keep its first thumbnail on the board.
    const asset = l.image_url?.match(/^https:\/\/i\.pinimg\.com\/[^/]+\/([^?#]+)/i)?.[1];
    if (!asset) return l;
    if (seenPinterestImages.has(asset)) return { ...l, image_url: null, repeatedImage: true };
    seenPinterestImages.add(asset);
    return l;
  });
  const lookCard = (l) => {
    const tot = l.plan.reduce((s, it) => s + it.cost * it.qty, 0);
    return `<div class="look-w"><button class="look ${look && look.id === l.id ? "on" : ""}" data-look="${l.id}">
      ${l.image_url ? `<img src="${esc(l.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span class="look-ph" hidden>Image unavailable · open source</span>` : `<span class="look-ph">${l.repeatedImage ? "Photo shown on another look" : "No image"}</span>`}
      <span class="look-t">${esc(l.title || "Untitled look")}</span>
      <span class="look-m">${esc(l.concept || "No concept yet")}${l.plan.length ? ` · ${l.plan.length} picked · ${inrK(tot)}` : ""}</span></button>${apprBar(A, "look:" + l.id)}</div>`;
  };
  const planPanel = () => {
    if (!look) return `<div class="plan-empty"><p class="kicker">Shoot cost</p><p>Pick a look above, or add one, then click people and places on the map to lock their cost in.</p>
      <button class="btn sm" id="newplan">Start a shoot without a look</button></div>`;
    const items = look.plan.map((it) => ({ ...it, p: byId[it.partner_id] })).filter((it) => it.p);
    const tot = items.reduce((s, it) => s + it.cost * it.qty, 0);
    const lo = items.reduce((s, it) => s + (it.p.cost_low || 0) * it.qty, 0), hi = items.reduce((s, it) => s + (it.p.cost_high || 0) * it.qty, 0);
    const groups = P.circles.map((c) => [c, items.filter((it) => it.p.circle === c.id)]).filter(([, a]) => a.length);
    return `<div class="plan-h">${look.image_url ? `<img src="${esc(look.image_url)}" alt="" referrerpolicy="no-referrer">` : ""}
        <div><p class="kicker">Shoot cost · ${esc(client.name)}</p><input id="lktitle" value="${esc(look.title || "")}" aria-label="Look title">
        <select id="lkconcept"><option value="">No concept</option>${Lk.concepts.map((c) => `<option ${c.name === look.concept ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div></div>
      <div class="tagrow">${SHOOT_TAGS.map((t) => `<button class="tag ${look.tags.includes(t) ? "on" : ""}" data-tag="${t}">${t}</button>`).join("")}</div>
      ${groups.map(([c, a]) => `<p class="plan-g" style="color:${c.color}">${esc(c.label)}</p>` + a.map((it) => `
        <div class="plan-i" data-pid="${esc(it.p.id)}"><span class="plan-n">${esc(it.p.name)}<small>${esc(it.p.cost_unit || "")} · range ${inrK(it.p.cost_low)}–${inrK(it.p.cost_high)}</small></span>
          <label>₹<input type="number" min="0" step="1000" data-cost value="${it.cost}"></label>
          <label>×<input type="number" min="1" step="1" data-qty value="${it.qty}" title="Days or looks"></label>
          <button class="x" data-rm title="Remove">×</button></div>`).join("")).join("") || `<p class="muted" style="margin:14px 0">Nothing picked yet. Click a pin or a name to add it.</p>`}
      <div class="plan-t"><span>Locked total</span><b>${inr(tot)}</b></div>
      <p class="hint">Range if every pick came in at its low or high estimate: ${inr(lo)} to ${inr(hi)}. Change any locked figure to the real quote.</p>
      <textarea id="lknotes" placeholder="Notes: dates, model, what the client chose…">${esc(look.notes || "")}</textarea>
      <div class="plan-a"><button class="btn sm" id="lkcopy">Copy summary</button>${look.source_url ? `<a class="btn sm quiet" href="${esc(look.source_url)}" target="_blank" rel="noopener">Source ↗</a>` : ""}<button class="btn sm quiet" id="lkdel">Delete look</button></div>`;
  };
  const listRows = (c) => shown.filter((p) => p.circle === c.id).map((p) => `
      <div class="pt" data-pid="${esc(p.id)}"><span class="pt-n"><b>${esc(p.name)}</b><small>${p.instagram ? ig(p.instagram) + (p.followers ? " " + compact(p.followers) : "") : ""}${p.rating ? ` ${p.rating}★ (${fmt(p.reviews)})` : ""}${p.sub ? " · " + esc(p.sub) : ""}${p.lat == null ? " · no fixed address" : ""}</small></span>
        <span class="pt-c">${inrK(p.cost_low)}–${inrK(p.cost_high)}</span>
        <button class="btn sm" data-add>${look && look.plan.some((it) => it.partner_id === p.id) ? "Added" : "Add"}</button></div>`).join("");
  $app.innerHTML = `
    <div class="page-h"><div><p class="kicker">${state.me.admin ? "Admin · private, never in shared audits" : "Private to " + esc(client.name) + " and KYU"}</p><h1>Shoot planner</h1></div><span class="spacer"></span>
      <select id="shootclient" class="btn quiet" ${clients.length < 2 ? "hidden" : ""}>${clients.map((c) => `<option value="${esc(c.id)}" ${c.id === cid ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>
    <div class="note"><p><b>For ${esc(client.name)}.</b> Pick a look, then choose the place, the people and the influencer from the map. Each pick locks its cost, so the client sees the shoot's price as it is built: they choose, we execute.
      Places come from Google; Instagram-only people show their handle and followers as checked on 16 Dec 2026. Costs are planning estimates until the team types in a quote.</p></div>
    <section class="panel"><h2>Looks <small>${Lk.looks.length} for ${esc(client.name)}</small></h2>
      ${Object.keys(A).length ? `<p class="hint" style="margin:0 0 12px">${state.me.admin ? "Client replies: " + apprCount(A, ["look", "concept"]) : "Tap Approve on what you like, or Let's discuss to tell us what to change."}</p>` : ""}
      ${Lk.concepts.length ? `<div class="concepts">${Lk.concepts.map((c) => `<div class="concept-w"><button class="concept ${c.name === conceptF ? "on" : ""}" data-concept="${esc(c.name)}"><b>${esc(c.name)}</b><span>${esc(c.description)}</span><small>${Lk.looks.filter((l) => l.concept === c.name).length} looks</small></button>${apprBar(A, "concept:" + slugOf(c.name))}</div>`).join("")}</div>` : `<p class="hint" style="margin:0 0 12px">No concepts yet for ${esc(client.name)}. Add the ones chosen from the mood board.</p>`}
      <div class="looks">
        <div class="look add"><p class="kicker">Add a look</p>
          <label class="btn sm">Upload a picture<input type="file" id="lkfile" accept="image/*" hidden></label>
          <input id="lkurl" placeholder="or paste an image or Pinterest pin link"><button class="btn sm quiet" id="lkurlgo">Add link</button></div>
        ${looksShown.map(lookCard).join("")}</div>
      <p class="hint">${conceptF ? `Showing “${esc(conceptF)}”. <a href="#" id="allconcepts">Show all</a> · ` : ""}<a href="#" id="editconcepts">Edit concepts</a></p></section>
    <div class="circles">${P.circles.map((c) => `<button class="circ ${state.shootOn.has(c.id) ? "on" : ""}" data-circ="${c.id}"><i style="background:${c.color}"></i>${esc(c.label)} <small>${P.partners.filter((p) => p.circle === c.id).length}</small></button>`).join("")}</div>
    <div class="shoot">
      <div><div id="shootmap" class="shootmap"><div class="loading">Loading the map…</div></div>
        <section class="panel ptlist">${P.circles.filter((c) => state.shootOn.has(c.id)).map((c) => `<h3 style="color:${c.color}">${esc(c.label)}</h3>${listRows(c)}`).join("")}
          <details class="addpt"><summary>Add someone the team works with</summary>
            <div class="addpt-f"><select id="npc">${P.circles.map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join("")}</select>
            <input id="npn" placeholder="Name"><input id="npi" placeholder="Instagram handle"><input id="npa" placeholder="Address (optional)">
            <input id="npl" type="number" placeholder="Quote low ₹"><input id="nph" type="number" placeholder="Quote high ₹"><button class="btn sm" id="npgo">Add</button></div></details></section></div>
      <aside class="plan">${planPanel()}</aside>
    </div>`;

  const go = (lid) => (location.hash = `#/shoots/${encodeURIComponent(cid)}${lid ? "/" + lid : ""}`);
  document.getElementById("shootclient").onchange = (e) => (location.hash = `#/shoots/${e.target.value}`);
  const lookItem = (l) => ({ img: l.image_url, kicker: l.concept || "Look · no concept yet", title: l.title || "Untitled look",
    lines: [l.plan.length ? `${l.plan.length} picked · ${esc(inrK(l.plan.reduce((a, it) => a + (it.cost || 0) * (it.qty || 1), 0)))}` : "No one picked yet", l.notes && !/^From (Pinterest|the team)/.test(l.notes) ? esc(l.notes) : ""],
    actions: [{ label: look && look.id === l.id ? "Planning this look" : "Plan this shoot →", primary: true, fn: () => go(l.id) }],
    href: l.source_url, hrefLabel: /pinterest/.test(l.source_url || "") ? "Pinterest ↗" : "Source ↗", initial: (l.title || "L")[0] });
  $app.querySelectorAll("[data-look]").forEach((b) => (b.onclick = () => cardStack(looksShown.map(lookItem), looksShown.findIndex((l) => String(l.id) === b.dataset.look))));
  const ph = $app.querySelector(".plan-h img"); if (ph && look) ph.onclick = () => cardStack([lookItem(look)]);
  wireAppr($app, cid, A);
  $app.querySelectorAll("[data-concept]").forEach((b) => (b.onclick = () => { state.conceptF = b.dataset.concept === conceptF ? "" : b.dataset.concept; viewShoots(cid, look && look.id); }));
  const all = document.getElementById("allconcepts"); if (all) all.onclick = (e) => { e.preventDefault(); state.conceptF = ""; viewShoots(cid, look && look.id); };
  document.getElementById("editconcepts").onclick = async (e) => {
    e.preventDefault();
    const cur = Lk.concepts.map((c) => `${c.name} :: ${c.description}`).join("\n");
    const txt = prompt("One concept per line, as  Name :: description", cur);
    if (txt == null) return;
    const list = txt.split("\n").map((l) => l.split("::")).filter((a) => a[0].trim()).map(([n, d]) => ({ name: n.trim(), description: (d || "").trim() }));
    try { await api(`/brands/${encodeURIComponent(cid)}/concepts`, { method: "PUT", body: list }); viewShoots(cid, look && look.id); } catch (err) { toast(err.message); }
  };
  $app.querySelectorAll("[data-circ]").forEach((b) => (b.onclick = () => { const k = b.dataset.circ; state.shootOn.has(k) ? state.shootOn.delete(k) : state.shootOn.add(k); viewShoots(cid, look && look.id); }));
  const newLook = async (body) => { try { const r = await api(`/brands/${encodeURIComponent(cid)}/looks`, { method: "POST", body: { concept: conceptF, ...body } }); toast("Look added"); go(r.id); } catch (err) { toast(err.message); } };
  document.getElementById("lkfile").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { newLook({ title: f.name.replace(/\.[^.]+$/, ""), image: await shrinkImage(f), tags: [] }); } catch (err) { toast(err.message); }
  };
  document.getElementById("lkurlgo").onclick = () => {
    const u = document.getElementById("lkurl").value.trim();
    if (!/^https:\/\//.test(u)) return toast("Paste an https link");
    const direct = /\.(jpe?g|png|webp|gif)(\?|$)/i.test(u) || /pinimg\.com/.test(u);
    newLook(direct ? { title: "Inspiration", image: u, tags: [] } : { title: "Inspiration", source_url: u, tags: [], notes: "Link only: upload the picture to show it here." });
  };
  const np = document.getElementById("newplan"); if (np) np.onclick = () => newLook({ title: "Shoot plan", tags: [] });
  document.getElementById("npgo").onclick = async () => {
    const v = (i) => document.getElementById(i).value.trim();
    try {
      await api("/shoot/partners", { method: "POST", body: { circle: v("npc"), name: v("npn"), instagram: v("npi") || null, address: v("npa") || null,
        cost_low: v("npl") ? +v("npl") : null, cost_high: v("nph") ? +v("nph") : v("npl") ? +v("npl") : null } });
      toast("Added"); viewShoots(cid, look && look.id);
    } catch (err) { toast(err.message); }
  };

  // ----- the look being planned -----
  const save = async (body, rerender = true) => {
    try { await api(`/looks/${look.id}`, { method: "PUT", body }); Object.assign(look, body); if (rerender) viewShoots(cid, look.id); } catch (err) { toast(err.message); }
  };
  const addPick = async (p) => {
    if (!look) { const r = await api(`/brands/${encodeURIComponent(cid)}/looks`, { method: "POST", body: { title: "Shoot plan", concept: conceptF, plan: [{ partner_id: p.id, cost: midCost(p) }] } }); toast(`${p.name}: ${inr(midCost(p))} locked`); return go(r.id); }
    if (look.plan.some((it) => it.partner_id === p.id)) return toast("Already in this shoot");
    toast(`${p.name}: ${inr(midCost(p))} locked`);
    save({ plan: [...look.plan, { partner_id: p.id, cost: midCost(p), qty: 1 }] });
  };
  $app.querySelectorAll(".pt").forEach((row) => (row.querySelector("[data-add]").onclick = () => addPick(byId[row.dataset.pid])));
  const partnerCards = (p) => {   // the deck is every partner in the same circle, so a swipe browses the alternatives
    const deck = shown.filter((q) => q.circle === p.circle);
    cardStack(deck.map((q) => ({
      img: q.has_photo ? `/api/shoot/partners/${encodeURIComponent(q.id)}/photo` : "", color: circ[q.circle].color, initial: (q.name || "?")[0],
      kicker: circ[q.circle].label + (q.sub ? " · " + q.sub : ""), title: q.name,
      lines: [q.address ? esc(q.address) : "", [q.rating ? `${q.rating}★ · ${fmt(q.reviews)} Google reviews` : "", q.followers ? `${compact(q.followers)} followers` : ""].filter(Boolean).join(" · "),
        `<b>${esc(inrK(q.cost_low))}–${esc(inrK(q.cost_high))}</b> <small>${esc(q.cost_unit || "")}</small> · ${esc(q.cost_source === "Quote" ? "quote from the team" : "estimate, not a quote")}`],
      actions: [{ label: look && look.plan.some((it) => it.partner_id === q.id) ? "Already in this shoot" : `Lock ${inrK(midCost(q))} into the shoot`, primary: true, fn: () => addPick(q) }],
      href: q.instagram ? `https://www.instagram.com/${q.instagram}/` : q.website || "", hrefLabel: q.instagram ? `@${q.instagram} ↗` : "Website ↗",
    })), deck.indexOf(p));
  };
  $app.querySelectorAll(".pt").forEach((row) => { const b = row.querySelector(".pt-n b"); if (b) b.onclick = () => partnerCards(byId[row.dataset.pid]); });
  if (look) {
    document.getElementById("lktitle").onchange = (e) => save({ title: e.target.value }, false);
    document.getElementById("lkconcept").onchange = (e) => save({ concept: e.target.value });
    document.getElementById("lknotes").onchange = (e) => save({ notes: e.target.value }, false);
    $app.querySelectorAll("[data-tag]").forEach((b) => (b.onclick = () => { const t = b.dataset.tag; save({ tags: look.tags.includes(t) ? look.tags.filter((x) => x !== t) : [...look.tags, t] }); }));
    $app.querySelectorAll(".plan-i").forEach((row) => {
      const pid = row.dataset.pid, upd = (f) => save({ plan: look.plan.map((it) => (it.partner_id === pid ? f(it) : it)) });
      row.querySelector("[data-cost]").onchange = (e) => upd((it) => ({ ...it, cost: Math.max(0, +e.target.value || 0) }));
      row.querySelector("[data-qty]").onchange = (e) => upd((it) => ({ ...it, qty: Math.max(1, +e.target.value || 1) }));
      row.querySelector("[data-rm]").onclick = () => save({ plan: look.plan.filter((it) => it.partner_id !== pid) });
    });
    document.getElementById("lkdel").onclick = async () => { if (!confirm("Delete this look and its shoot plan?")) return; await api(`/looks/${look.id}`, { method: "DELETE" }); go(""); };
    document.getElementById("lkcopy").onclick = async () => {
      const items = look.plan.map((it) => ({ ...it, p: byId[it.partner_id] })).filter((it) => it.p);
      const txt = [`${look.title}${look.concept ? " · " + look.concept : ""}`, ...items.map((it) => `${circ[it.p.circle].label}: ${it.p.name}, ${inr(it.cost)}${it.qty > 1 ? " × " + it.qty : ""}`),
        `Total: ${inr(items.reduce((s, it) => s + it.cost * it.qty, 0))} (estimates until quotes are confirmed)`].join("\n");
      try { await navigator.clipboard.writeText(txt); toast("Copied"); } catch { prompt("Copy this:", txt); }
    };
  }

  // ----- the map -----
  try { await loadLeaflet(); } catch (e) { document.getElementById("shootmap").innerHTML = `<p class="muted" style="padding:24px">${esc(e.message)}. The lists below still work.</p>`; return; }
  const el = document.getElementById("shootmap"); if (!el) return; el.innerHTML = "";
  const map = L.map(el, { scrollWheelZoom: false }).setView([12.97, 77.59], 11);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(map);
  const pts = [];
  shown.filter((p) => p.lat != null).forEach((p) => {
    const picked = look && look.plan.some((it) => it.partner_id === p.id);
    const m = L.circleMarker([p.lat, p.lng], { radius: picked ? 9 : 6, color: picked ? "#16130f" : "#fff", weight: picked ? 2.5 : 1.5, fillColor: circ[p.circle].color, fillOpacity: 0.9 }).addTo(map);
    m.bindTooltip(bubble(p), { direction: "top", offset: [0, -6], className: "bubtip", opacity: 1 });
    m.on("click", () => partnerCards(p));
    pts.push([p.lat, p.lng]);
  });
  const inCity = pts.filter(([a, b]) => Math.abs(a - 12.97) < 0.2 && Math.abs(b - 77.59) < 0.2);
  if (inCity.length) map.fitBounds(inCity, { padding: [20, 20], maxZoom: 13 });
  const far = pts.length - inCity.length;
  const note = far ? `${far} more further out (Hesaraghatta, Nandi Hills, Mysuru, Coorg, Hampi): zoom out` : "";
  if (far) { const n = L.control({ position: "bottomleft" }); n.onAdd = () => Object.assign(document.createElement("div"), { className: "mapnote", textContent: note }); n.addTo(map); }
}


// ---------- users and access (admin): one login per client, features switched on per login ----------
async function viewUsers() {
  loading();
  let d; try { d = await api("/users"); } catch (e) { return errorView(e); }
  const F = d.features;
  $app.innerHTML = `<div class="page-h"><div><p class="kicker">Admin</p><h1>Users and access</h1></div><span class="spacer"></span><a class="btn quiet" href="#/admin">← Index</a></div>
    <div class="note"><p><b>kyu_admin</b> signs in with the admin password and sees everything. Each client login sees Search and Methodology, plus whatever you switch on below, only ever for its own jeweller.</p></div>
    <section class="panel"><h2>Client logins <small>${d.users.length}</small></h2>
    <div class="tablewrap"><table class="tbl"><thead><tr><th>Username</th><th>Jeweller</th>${F.map((f) => `<th title="${esc(f.label)}">${esc(f.label)}</th>`).join("")}<th>Last login</th><th></th></tr></thead><tbody>
    ${d.users.map((u) => `<tr data-u="${esc(u.username)}" class="${u.active ? "" : "muted"}"><td><b>${esc(u.username)}</b>${u.active ? "" : " (off)"}</td><td>${esc(u.client_name || "")}</td>
      ${F.map((f) => `<td><input type="checkbox" data-f="${f.id}" ${u.features.includes(f.id) ? "checked" : ""} aria-label="${esc(f.label)} for ${esc(u.username)}"></td>`).join("")}
      <td class="muted">${u.last_login ? esc(u.last_login.slice(0, 16).replace("T", " ")) : "never"}</td>
      <td style="white-space:nowrap"><button class="btn sm quiet" data-pw>New password</button><button class="btn sm quiet" data-on>${u.active ? "Turn off" : "Turn on"}</button></td></tr>`).join("") || `<tr><td colspan="${F.length + 4}" class="muted">No client logins yet</td></tr>`}
    </tbody></table></div></section>
    <section class="panel"><h2>Add a login</h2><form id="uf" class="row" style="gap:10px;flex-wrap:wrap;align-items:end">
      <label class="field">Username<input id="nu" required pattern="[a-z0-9_.\-]{3,40}" placeholder="e.g. store_name" autocapitalize="none"></label>
      <label class="field">Jeweller<select id="nc">${d.clients.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select></label>
      <label class="field">Password<input id="np" placeholder="blank = generate one"></label>
      <div>${F.map((f) => `<label style="margin-right:12px"><input type="checkbox" name="nf" value="${f.id}"> ${esc(f.label)}</label>`).join("")}</div>
      <button class="btn primary">Create</button></form><p id="newpw" class="note" hidden></p></section>`;
  const showPw = (u, pw) => { const n = document.getElementById("newpw"); n.hidden = false; n.innerHTML = `Password for <b>${esc(u)}</b>: <code>${esc(pw)}</code> · shown once, copy it now.`; };
  $app.querySelectorAll("tr[data-u]").forEach((tr) => {
    const u = tr.dataset.u;
    tr.querySelectorAll("[data-f]").forEach((cb) => (cb.onchange = async () => {
      const feats = [...tr.querySelectorAll("[data-f]:checked")].map((x) => x.dataset.f);
      try { await api(`/users/${encodeURIComponent(u)}`, { method: "PUT", body: { features: feats } }); toast(`${u}: saved`); } catch (e) { toast(e.message); cb.checked = !cb.checked; }
    }));
    tr.querySelector("[data-pw]").onclick = async () => { if (!confirm(`Make a new password for ${u}? The old one stops working.`)) return; const r = await api(`/users/${encodeURIComponent(u)}`, { method: "PUT", body: { password: "" } }); showPw(u, r.password); };
    tr.querySelector("[data-on]").onclick = async () => { await api(`/users/${encodeURIComponent(u)}`, { method: "PUT", body: { active: tr.classList.contains("muted") } }); viewUsers(); };
  });
  document.getElementById("uf").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api("/users", { method: "POST", body: { username: document.getElementById("nu").value, client_id: document.getElementById("nc").value,
        password: document.getElementById("np").value || null, features: [...document.querySelectorAll("[name=nf]:checked")].map((x) => x.value) } });
      await viewUsers(); showPw(r.username, r.password);
    } catch (err) { toast(err.message); }
  };
}

// ---------- proposals: every image is fetched (and decoded) before the deck shows, then served from cache ----------
async function portableProposal(proposal) {
  const base = `/api/proposals/${proposal.id}`;
  const [page, styles] = await Promise.all([fetch(`${base}/view`), fetch("/css/proposal-print.css?v=1")]);
  if (!page.ok || !styles.ok) throw new Error("The proposal could not be prepared. Try again after signing in.");
  let html = await page.text();
  const printStyles = await styles.text();
  const pattern = new RegExp(`${base}/a/[0-9a-f]{24}(?![0-9a-f])`, "g");
  const urls = [...new Set(html.match(pattern) || [])];
  const embedded = new Map();
  let next = 0;
  const loadAssets = async () => {
    while (next < urls.length) {
      const url = urls[next++];
      const response = await fetch(url);
      const type = response.headers.get("content-type") || "";
      if (!response.ok || !/^(image\/|font\/|application\/(font|octet-stream|x-font))/.test(type)) {
        throw new Error("A proposal image or font is unavailable. Please retry the export.");
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error("A proposal image or font was empty. Please retry the export.");
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("An asset could not be embedded. Please retry the export."));
        reader.readAsDataURL(blob);
      });
      embedded.set(url, data);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, urls.length) }, loadAssets));
  html = html.replace(pattern, (url) => embedded.get(url));
  const style = `<style>${printStyles}</style>`;
  return /<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>/i, () => style + "</body>") : html + style;
}

function proposalPrintHTML(html) {
  const printScript = `<script>
    (function () {
      function printProposal() {
        document.querySelectorAll("details").forEach((detail) => { detail.open = true; });
        Promise.all([document.fonts.ready, ...Array.from(document.images, (image) => image.decode())])
          .then(() => requestAnimationFrame(() => requestAnimationFrame(() => window.print())))
          .catch(() => alert("A proposal image could not be prepared. Close this tab and retry."));
      }
      window.addEventListener("load", printProposal, { once: true });
    })();
  </script>`;
  return /<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>/i, () => printScript + "</body>") : html + printScript;
}

function bindProposalExports(proposal) {
  const htmlButton = document.getElementById("proposal-html");
  const pdfButton = document.getElementById("proposal-pdf");
  if (!htmlButton || !pdfButton) return;
  let cached;
  const filename = (proposal.title || "proposal").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "proposal";
  const exportFile = async (format) => {
    const tab = format === "pdf" ? window.open("", "_blank") : null;
    if (format === "pdf" && !tab) return toast("Allow pop-ups to open the PDF print window.");
    if (tab) {
      tab.opener = null;
      tab.document.title = "Preparing proposal PDF";
      tab.document.body.textContent = "Preparing the proposal and its images…";
    }
    const button = format === "pdf" ? pdfButton : htmlButton;
    const label = button.textContent;
    htmlButton.disabled = pdfButton.disabled = true;
    button.textContent = "Preparing…";
    try {
      cached ||= portableProposal(proposal);
      const html = await cached;
      const file = new Blob([tab ? proposalPrintHTML(html) : html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(file);
      if (tab) {
        if (tab.closed) {
          URL.revokeObjectURL(url);
          return;
        }
        tab.location.replace(url);
        const release = () => { if (tab.closed) { clearInterval(watch); URL.revokeObjectURL(url); } };
        const watch = setInterval(release, 3000);
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.download = filename + ".html";
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    } catch (e) {
      cached = null;
      tab?.close();
      toast(e.message || "The proposal export failed. Please retry.");
    } finally {
      htmlButton.disabled = pdfButton.disabled = false;
      button.textContent = label;
    }
  };
  htmlButton.onclick = () => exportFile("html");
  pdfButton.onclick = () => exportFile("pdf");
}

async function viewProposal(pid) {
  loading();
  let list; try { list = await api("/proposals"); } catch (e) { return errorView(e); }
  if (!list.length) { $app.innerHTML = `<div class="page-h"><div><p class="kicker">Proposal</p><h1>No proposal yet</h1></div></div><p class="hint">${state.me.admin ? "Upload one with the operator script, then it shows here." : "Your KYU team will share it here."}</p>`; return; }
  const p = list.find((x) => String(x.id) === String(pid)) || list[0];
  const url = (h) => `/api/proposals/${p.id}/a/${h}`;
  const total = p.assets.reduce((a, x) => a + x.size, 0);
  let A = {}; try { A = await api(`/brands/${encodeURIComponent(p.client_id)}/approvals`); } catch (e) { toast("Approvals did not load: " + e.message); }
  $app.innerHTML = `<div class="page-h prop-h"><div><p class="kicker">Proposal${state.me.admin && p.client_name ? " · " + esc(p.client_name) : ""}</p><h1>${esc(p.title || "Proposal")}</h1></div><span class="spacer"></span>
      ${list.length > 1 ? `<select id="propsel" class="btn quiet">${list.map((x) => `<option value="${x.id}" ${x.id === p.id ? "selected" : ""}>${esc(x.title)}${state.me.admin ? " · " + esc(x.client_name || "") : ""}</option>`).join("")}</select>` : ""}
      <a class="btn quiet" href="/api/proposals/${p.id}/view" target="_blank" rel="noopener">Open in a new tab ↗</a>
      ${p.exportable ? `<button class="btn quiet" id="proposal-html">Export HTML</button><button class="btn quiet" id="proposal-pdf">Export PDF</button>` : ""}
      <button class="btn quiet" id="proposal-share">Copy share link</button>
      <button class="btn primary" id="present" disabled>▶ Present</button></div>
    <div class="appr-prop">${apprBar(A, "proposal:" + p.id)}</div>
    <p id="proposal-share-result" class="hint" hidden></p>
    <div class="prop-frame" id="pf"><div class="prop-load" id="pl"><p class="kicker">Preparing the proposal</p><div class="prop-bar"><span id="pb"></span></div><p class="muted" id="pt">0 of ${p.assets.length} images</p></div></div>
    <p class="hint">Present goes full screen: → or Space for the next section, ← to go back, Esc to leave.</p>`;
  const sel = document.getElementById("propsel"); if (sel) sel.onchange = () => (location.hash = `#/proposal/${sel.value}`);
  wireAppr($app, p.client_id, A);
  bindProposalExports(p);
  const shareButton = document.getElementById("proposal-share");
  shareButton.onclick = async () => {
    shareButton.disabled = true;
    try {
      const share = await api(`/proposals/${p.id}/share`, { method: "POST" });
      const link = new URL(share.path, location.origin).href;
      const result = document.getElementById("proposal-share-result");
      if (!result) return;
      result.innerHTML = `View-only link · expires in ${share.expires_in_days} days · <a href="${esc(link)}" target="_blank" rel="noopener">Open shared proposal ↗</a>
        <input aria-label="Proposal share link" readonly value="${esc(link)}">`;
      result.hidden = false;
      try { await navigator.clipboard.writeText(link); toast("Proposal link copied"); }
      catch { result.querySelector("input").select(); }
    } catch (e) {
      toast(e.message);
    } finally {
      shareButton.disabled = false;
    }
  };
  let done = 0, bytes = 0;
  const tick = (a) => { done++; bytes += a.size; document.getElementById("pb").style.width = `${Math.round((bytes / Math.max(1, total)) * 100)}%`; document.getElementById("pt").textContent = `${done} of ${p.assets.length} images · ${(bytes / 1048576).toFixed(1)} of ${(total / 1048576).toFixed(1)} MB`; };
  // Preload in parallel; images are decoded so the first scroll never waits. Fonts and others are just fetched into the cache.
  await Promise.all(p.assets.map(async (a) => {
    try {
      if (/^image\//.test(a.mime)) { const im = new Image(); im.src = url(a.hash); await im.decode().catch(() => {}); }
      else await fetch(url(a.hash), { credentials: "same-origin" });
    } finally { tick(a); }
  }));
  if (!document.getElementById("pf")) return;   // the user moved on while loading
  const pf = document.getElementById("pf");
  const fr = document.createElement("iframe");
  fr.src = `/api/proposals/${p.id}/view`; fr.title = p.title || "Proposal"; fr.className = "prop-if";
  fr.onload = () => { document.getElementById("pl")?.remove(); document.getElementById("present").disabled = false; };
  pf.appendChild(fr);
  const send = (m) => fr.contentWindow && fr.contentWindow.postMessage(m, location.origin);
  let presenting = false;
  const stop = () => { if (!presenting) return; presenting = false; send({ kyu: "present", on: false }); pf.classList.remove("fake-fs"); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  document.getElementById("present").onclick = async () => {
    presenting = true;
    try { await pf.requestFullscreen({ navigationUI: "hide" }); } catch { /* not allowed here: fill the window instead */ }
    setTimeout(() => { if (presenting && !document.fullscreenElement) pf.classList.add("fake-fs"); send({ kyu: "present", on: true }); fr.focus(); }, 150);
  };
  const onFs = () => {
    if (!document.getElementById("pf")) return cleanup();
    if (document.fullscreenElement) { pf.dataset.fsAt = Date.now(); return; }
    if (!presenting || pf.classList.contains("fake-fs")) return;
    if (Date.now() - (+pf.dataset.fsAt || 0) < 1000) pf.classList.add("fake-fs");   // the browser dropped fullscreen at once: fill the window
    else stop();
  };
  const onKey = (e) => {   // keys pressed while focus is outside the deck still drive it
    if (!document.getElementById("pf")) return cleanup();
    if (!presenting) return;
    if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); send({ kyu: "go", d: 1 }); }
    else if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); send({ kyu: "go", d: -1 }); }
    else if (e.key === "Escape") stop();
  };
  const onMsg = (e) => { if (e.origin === location.origin && e.data && e.data.kyu === "exit") stop(); };
  const cleanup = () => { document.removeEventListener("fullscreenchange", onFs); document.removeEventListener("keydown", onKey); window.removeEventListener("message", onMsg); };
  document.addEventListener("fullscreenchange", onFs); document.addEventListener("keydown", onKey); window.addEventListener("message", onMsg);
}

// ---------- router ----------
// ---------- footfall tools: bookings, events, gold rate, near-me ranking, reviews, reminders, calendar ----------
const FF_TABS = [["bookings", "Bookings"], ["events", "Events"], ["gold", "Gold rate"], ["nearme", "Near me"], ["reviews", "Reviews"], ["reminders", "Reminders"], ["calendar", "Calendar"]];
const FF_CHANNELS = [["instagram", "Instagram bio"], ["google", "Google profile"], ["whatsapp", "WhatsApp status"], ["website", "Website"], ["planner", "Wedding planners"], ["elite", "The Elite hamper card"], ["counter", "In-store QR / counter"]];
const waLink = (phone, text) => `https://wa.me/${String(phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
const dayLabel = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
async function copyText(t) { try { await navigator.clipboard.writeText(t); toast("Copied"); } catch { prompt("Copy this:", t); } }

async function viewFootfall(clientId, tab) {
  loading();
  let clients;
  try { clients = state.me.admin ? await api("/brands?clients_only=true") : [{ id: state.me.client_id, name: state.me.client_name }]; } catch (e) { return errorView(e); }
  clients = clients.filter((c) => !c.is_sample);
  const cid = clientId || (clients[0] || {}).id;
  if (!cid) { $app.innerHTML = `<div class="note warn" style="margin-top:48px"><p>No client jeweller yet.</p></div>`; return; }
  tab = FF_TABS.some(([k]) => k === tab) ? tab : "bookings";
  let d;
  try { d = await api(`/brands/${encodeURIComponent(cid)}/footfall`); d.appr = tab === "events" ? await api(`/brands/${encodeURIComponent(cid)}/approvals`) : {}; } catch (e) { return errorView(e); }
  const base = `${location.origin}/book/${encodeURIComponent(cid)}`;
  const go = (t) => (location.hash = `#/footfall/${encodeURIComponent(cid)}/${t}`);
  const reload = () => viewFootfall(cid, tab);
  const f = d.funnel;
  $app.innerHTML = `
    <div class="page-h"><div><p class="kicker">Footfall · ${esc(d.store.name)}</p><h1>Bring people into the store</h1></div><span class="spacer"></span>
      ${clients.length > 1 ? `<select id="ffclient" class="btn quiet">${clients.map((c) => `<option value="${esc(c.id)}" ${c.id === cid ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>` : ""}</div>
    <div class="ff-kpis">
      ${[["Booked", f.booked], ["Visited", f.visited, f.booked ? Math.round((f.visited / f.booked) * 100) + "% of bookings" : ""], ["Purchased", f.purchased, f.visited ? Math.round((f.purchased / f.visited) * 100) + "% of visits" : ""],
         ["Sales from bookings", inr(f.value), "entered by the store"], ["To update", f.to_update, "past visits without an outcome"]].map(([k, v, s]) => `<div class="ff-kpi"><span>${k}</span><b>${typeof v === "number" ? fmt(v) : v}</b><small>${s || "&nbsp;"}</small></div>`).join("")}
    </div>
    <nav class="ff-tabs">${FF_TABS.map(([k, l]) => `<button class="${k === tab ? "on" : ""}" data-tab="${k}">${l}${k === "reminders" && d.reminders.length ? ` <i>${d.reminders.length}</i>` : ""}</button>`).join("")}</nav>
    <div id="ffbody" class="ff-body"></div>`;
  const sel = document.getElementById("ffclient"); if (sel) sel.onchange = () => (location.hash = `#/footfall/${sel.value}/${tab}`);
  $app.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => go(b.dataset.tab)));
  const body = document.getElementById("ffbody");
  ({ bookings: ffBookings, events: ffEvents, gold: ffGold, nearme: ffNearme, reviews: ffReviews, reminders: ffReminders, calendar: ffCalendar })[tab](body, d, { cid, base, reload });
}

function bookingCard(b, d) {
  const past = b.visit_date < d.today;
  const confirmText = `Hello ${b.name.split(" ")[0]}, this is ${d.store.name}. Your private viewing is confirmed for ${dayLabel(b.visit_date)} at ${b.slot}. We look forward to welcoming you.`;
  return `<article class="ff-bk ${["purchased", "cancelled", "no-show"].includes(b.status) ? "done" : ""} ${past && ["requested", "confirmed"].includes(b.status) ? "due" : ""}" data-id="${b.id}">
    <div class="ff-when"><b>${dayLabel(b.visit_date)}</b><span>${esc(b.slot)}</span><small>${esc(b.code)}</small></div>
    <div class="ff-who"><h3>${esc(b.name)} <small>${b.party_size} ${b.party_size === 1 ? "person" : "people"}</small></h3>
      <p><a href="tel:${esc(b.phone)}">${esc(b.phone)}</a>${b.email ? ` · ${esc(b.email)}` : ""} · from <b>${esc(b.source_label)}</b>${b.ref ? ` (${esc(b.ref)})` : ""}${b.event_id ? " · event RSVP" : ""}</p>
      <p>${[b.occasion, b.event_date && "on " + dayLabel(b.event_date), b.budget].filter(Boolean).map(esc).join(" · ")}</p>
      ${b.interests.length ? `<p>${b.interests.map((i) => `<span class="sig">${esc(i)}</span>`).join("")}</p>` : ""}
      ${b.message ? `<p class="muted">“${esc(b.message)}”</p>` : ""}</div>
    <div class="ff-act">
      <select data-status>${d.statuses.map((s) => `<option ${s === b.status ? "selected" : ""}>${s}</option>`).join("")}</select>
      <input data-value type="number" min="0" placeholder="Sale value ₹" value="${b.purchase_value ?? ""}" ${b.status === "purchased" ? "" : "hidden"}>
      <a class="btn sm" target="_blank" rel="noopener" href="${waLink(b.phone, confirmText)}">WhatsApp to confirm</a>
      <textarea data-notes placeholder="Notes: pieces shown, follow-up…">${esc(b.notes || "")}</textarea>
    </div></article>`;
}
function bindBookingCards(root, d, reload) {
  root.querySelectorAll(".ff-bk").forEach((el) => {
    const id = el.dataset.id, v = el.querySelector("[data-value]");
    el.querySelector("[data-status]").onchange = async (e) => {
      try { await api(`/bookings/${id}`, { method: "PUT", body: { status: e.target.value } }); toast("Saved"); v.hidden = e.target.value !== "purchased"; if (e.target.value === "purchased") v.focus(); else reload(); }
      catch (err) { toast(err.message); }
    };
    v.onchange = async () => { await api(`/bookings/${id}`, { method: "PUT", body: { purchase_value: v.value } }); toast("Sale value saved"); reload(); };
    el.querySelector("[data-notes]").onchange = async (e) => { await api(`/bookings/${id}`, { method: "PUT", body: { notes: e.target.value } }); toast("Notes saved"); };
  });
}

function ffBookings(el, d, { cid, base, reload }) {
  const s = d.settings, filt = state.ffFilter || "upcoming";
  const upcoming = (b) => b.visit_date >= d.today && !["cancelled", "no-show"].includes(b.status);
  const needs = (b) => b.visit_date < d.today && ["requested", "confirmed"].includes(b.status);
  const list = d.bookings.filter((b) => !b.event_id || filt === "all").filter((b) => filt === "all" ? true : filt === "upcoming" ? upcoming(b) : filt === "needs" ? needs(b) : b.status === filt);
  if (filt === "upcoming") list.reverse();
  const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  el.innerHTML = `
    <section class="panel ff-open"><div class="ff-row"><div><h2>Booking page <span class="ff-pill ${s.enabled ? "on" : ""}">${s.enabled ? "Open" : "Closed"}</span></h2>
      <p class="muted">Customers pick a day and time, the store confirms by call or WhatsApp. Nothing is sent automatically.</p></div>
      <span class="spacer"></span><a class="btn sm" target="_blank" rel="noopener" href="${base}">Open the page ↗</a>
      <button class="btn sm ${s.enabled ? "quiet" : ""}" id="fftoggle">${s.enabled ? "Close bookings" : "Open bookings"}</button></div>
      <details><summary>Times and days</summary><div class="ff-grid3">
        <label>Time slots<input id="ffslots" value="${esc(s.slots.join(", "))}"></label>
        <label>Visits per slot<input id="ffcap" type="number" min="1" max="20" value="${s.capacity}"></label>
        <label>Days ahead<input id="ffdays" type="number" min="7" max="120" value="${s.days_ahead}"></label></div>
        <p class="muted">Closed on: ${WD.map((w, i) => `<label class="ff-ck"><input type="checkbox" data-wd="${i}" ${s.closed_weekdays.includes(i) ? "checked" : ""}> ${w}</label>`).join("")}</p>
        <label class="ff-full">Line under the heading<textarea id="ffintro" rows="2">${esc(s.intro)}</textarea></label>
        <button class="btn sm" id="ffsave">Save</button></details></section>
    <section class="panel"><h2>Links for each channel <small>each booking records where it came from</small></h2>
      <div class="ff-links">${FF_CHANNELS.map(([k, l]) => `<div><span>${l}</span><code>${esc(base)}?src=${k}</code><button class="btn sm quiet" data-copy="${esc(base)}?src=${k}">Copy</button></div>`).join("")}
        <div><span>Old gold estimator</span><code>${esc(location.origin)}/exchange/${esc(cid)}?src=instagram</code><button class="btn sm quiet" data-copy="${esc(location.origin)}/exchange/${esc(cid)}?src=instagram">Copy</button></div></div>
      <p class="muted">Wedding leads have their own booking link on each lead card: a booking from it marks the lead “visit booked”.</p></section>
    <section class="panel"><h2>Counter card with a QR code <small>A5, print-ready</small></h2>
      <div class="ff-card ff-qr"><canvas id="qrcv"></canvas><div>
        <p>Stand it at the counter, the entrance and the trial room, or slip it into packaging. Scans are counted as <b>In-store QR / counter</b> in the channel table, so you can see how many visits it brings back.</p>
        <p><label class="ff-ck"><input type="radio" name="qrk" value="book" checked> Booking page</label><label class="ff-ck"><input type="radio" name="qrk" value="exchange"> Old gold estimator</label></p>
        <button class="btn sm" id="qrdl">Download PNG</button> <button class="btn sm quiet" id="qrpr">Print</button>
        <p class="muted" id="qrurl"></p></div></div></section>
    ${d.by_source.length ? `<section class="panel"><h2>Which channels bring visits</h2><div class="table-scroll"><table><thead><tr><th>Channel</th><th>Booked</th><th>Visited</th><th>Purchased</th><th>Sales</th></tr></thead><tbody>
      ${d.by_source.map((r) => `<tr><td>${esc(r.label)}</td><td>${r.booked}</td><td>${r.visited}</td><td>${r.purchased}</td><td>${inr(r.value)}</td></tr>`).join("")}</tbody></table></div></section>` : ""}
    <section class="panel"><h2>Log a visit or phone booking</h2><div class="ff-grid3">
      <label>Name<input id="nbname"></label><label>Mobile<input id="nbphone" type="tel"></label><label>Came from<select id="nbsrc">${["walk-in", "phone", ...FF_CHANNELS.map(([k]) => k), "lead", "exchange", "reminder"].map((k) => `<option value="${k}">${esc(d.sources[k] || k)}</option>`).join("")}</select></label>
      <label>Date<input id="nbdate" type="date" value="${d.today}"></label><label>Time<input id="nbslot" type="time" value="${new Date().toTimeString().slice(0, 5)}"></label>
      <label>Outcome<select id="nbstatus"><option value="confirmed">Booked for later</option><option value="visited" selected>Visited today</option><option value="purchased">Purchased</option></select></label>
      <label>Occasion<select id="nbocc"><option value="">—</option>${d.occasions.map((o) => `<option>${esc(o)}</option>`).join("")}</select></label>
      <label>Occasion date<input id="nbev" type="date"></label><label>Sale value ₹<input id="nbval" type="number" min="0"></label></div>
      <button class="btn sm" id="nbadd">Add</button> <span class="muted">Ask “how did you hear about us?” at billing: it fills the channel table above.</span></section>
    <div class="lead-filters">${[["upcoming", "Upcoming"], ["needs", "Needs an outcome"], ["requested", "Requested"], ["purchased", "Purchased"], ["all", "All"]].map(([k, l]) => `<button class="btn sm ${k === filt ? "on" : ""}" data-f="${k}">${l}</button>`).join("")}</div>
    <section class="ff-list">${list.map((b) => bookingCard(b, d)).join("") || `<p class="muted" style="padding:20px 0">No bookings here yet.</p>`}</section>`;
  el.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => copyText(b.dataset.copy)));
  el.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { state.ffFilter = b.dataset.f; reload(); }));
  const save = async (extra) => {
    try {
      await api(`/brands/${encodeURIComponent(cid)}/booking-settings`, { method: "PUT", body: extra || { slots: document.getElementById("ffslots").value.split(/[,\s]+/).filter(Boolean),
        capacity: +document.getElementById("ffcap").value, days_ahead: +document.getElementById("ffdays").value, intro: document.getElementById("ffintro").value,
        closed_weekdays: [...el.querySelectorAll("[data-wd]:checked")].map((c) => +c.dataset.wd) } });
      toast("Saved"); reload();
    } catch (e) { toast(e.message); }
  };
  document.getElementById("fftoggle").onclick = () => save({ enabled: !d.settings.enabled });
  document.getElementById("ffsave").onclick = () => save();
  document.getElementById("nbadd").onclick = async () => {
    const v = (id) => document.getElementById(id).value;
    try {
      const r = await api(`/brands/${encodeURIComponent(cid)}/bookings`, { method: "POST", body: { name: v("nbname"), phone: v("nbphone"), source: v("nbsrc"), visit_date: v("nbdate"), slot: v("nbslot"), occasion: v("nbocc"), event_date: v("nbev"), consent: true } });
      const st = v("nbstatus");
      if (st !== "confirmed") await api(`/bookings/${r.id}`, { method: "PUT", body: { status: st, purchase_value: st === "purchased" ? v("nbval") : null } });
      toast("Added"); reload();
    } catch (e) { toast(e.message); }
  };
  const qcv = document.getElementById("qrcv"), addr = d.store.address && d.store.city && d.store.address.includes(d.store.city) ? d.store.address : [d.store.address, d.store.city].filter(Boolean).join(" · ");
  const qrUrl = () => { const k = el.querySelector("[name=qrk]:checked").value; return [k, k === "book" ? `${base}?src=counter` : `${location.origin}/exchange/${encodeURIComponent(cid)}?src=counter`]; };
  const drawQR = () => loadQR().then(() => { const [k, u] = qrUrl(); qrCard(qcv, u, d.store.name, addr, k); document.getElementById("qrurl").textContent = u; }).catch((e) => toast(e.message));
  el.querySelectorAll("[name=qrk]").forEach((r) => (r.onchange = drawQR));
  drawQR();
  document.getElementById("qrdl").onclick = () => { const a = document.createElement("a"); a.download = `${cid}-${qrUrl()[0]}-qr-card.png`; a.href = qcv.toDataURL("image/png"); a.click(); };
  document.getElementById("qrpr").onclick = () => {
    const w = window.open("", "_blank"); if (!w) return toast("Allow pop-ups to print");
    w.document.write(`<title>${esc(d.store.name)} QR card</title><style>@page{size:A5;margin:0}html,body{margin:0}img{width:100vw;height:100vh;object-fit:contain;display:block}</style><img src="${qcv.toDataURL("image/png")}" onload="setTimeout(()=>print(),200)">`);
    w.document.close();
  };
  bindBookingCards(el, d, reload);
}

function ffEvents(el, d, { cid, reload }) {
  const sel = state.ffEvent && d.events.find((e) => e.id === state.ffEvent);
  const link = (e) => `${location.origin}/event/${encodeURIComponent(cid)}/${e.id}${e.public ? "" : "?t=" + e.token}`;
  el.innerHTML = `
    <section class="panel"><h2>Plan an event <small>trunk shows, bridal preview evenings, launches</small></h2><div class="ff-grid3">
      <label>Title<input id="evt" placeholder="Rajsi Virasat bridal preview"></label><label>Kind<select id="evk">${d.event_kinds.map((k) => `<option>${esc(k)}</option>`).join("")}</select></label>
      <label>Date<input id="evd" type="date"></label><label>Starts<input id="evs" type="time" value="18:30"></label><label>Ends<input id="eve" type="time" value="21:00"></label>
      <label>Places<input id="evc" type="number" min="1" value="30"></label><label>Venue<input id="evv" placeholder="Third floor, the store"></label>
      <label>Who can RSVP<select id="evp"><option value="1">Anyone with the link (also listed on the booking page)</option><option value="0">Invitation only (private link)</option></select></label></div>
      <label class="ff-full">Invitation text<textarea id="evx" rows="2" placeholder="An evening with the new bridal collection, with stylists on hand…"></textarea></label>
      <button class="btn sm" id="evadd">Create event</button></section>
    <section class="ff-events">${d.events.map((e) => `<article class="ff-ev ${e.date < d.today ? "past" : ""} ${sel && sel.id === e.id ? "on" : ""}">
      <div class="ff-when"><b>${dayLabel(e.date)}</b><span>${e.start_time}${e.end_time ? "–" + e.end_time : ""}</span></div>
      <div><h3>${esc(e.title)} <small>${esc(e.kind)} · ${e.public ? "open" : "invitation only"}</small></h3>
        <p>${e.rsvps} RSVPs · ${e.guests} of ${e.capacity} places · ${e.came} came · ${e.bought} bought${e.value ? " · " + inr(e.value) : ""}</p></div>
      <div class="ff-act"><button class="btn sm quiet" data-link="${esc(link(e))}">Copy invite link</button><button class="btn sm" data-ev="${e.id}">Guest list</button><button class="btn sm quiet" data-off="${e.id}">Remove</button></div>${apprBar(d.appr, "event:" + e.id)}</article>`).join("") || `<p class="muted">No events yet.</p>`}</section>
    ${sel ? `<section class="panel"><h2>Guest list · ${esc(sel.title)} <small>mark people as they arrive</small></h2><section class="ff-list">${d.bookings.filter((b) => b.event_id === sel.id).map((b) => bookingCard(b, d)).join("") || `<p class="muted">No RSVPs yet.</p>`}</section></section>` : ""}`;
  document.getElementById("evadd").onclick = async () => {
    const v = (id) => document.getElementById(id).value;
    try { await api(`/brands/${encodeURIComponent(cid)}/events`, { method: "POST", body: { title: v("evt"), kind: v("evk"), date: v("evd"), start_time: v("evs"), end_time: v("eve"), capacity: +v("evc"), venue: v("evv"), public: v("evp") === "1", description: v("evx") } }); toast("Event created"); reload(); }
    catch (e) { toast(e.message); }
  };
  el.querySelectorAll("[data-link]").forEach((b) => (b.onclick = () => copyText(b.dataset.link)));
  el.querySelectorAll("[data-ev]").forEach((b) => (b.onclick = () => { state.ffEvent = +b.dataset.ev; reload(); }));
  wireAppr(el, cid, d.appr);
  el.querySelectorAll("[data-off]").forEach((b) => (b.onclick = async () => { if (!confirm("Remove this event? RSVPs stay in bookings.")) return; await api(`/events/${b.dataset.off}`, { method: "PUT", body: { active: false } }); toast("Removed"); reload(); }));
  bindBookingCards(el, d, reload);
}

function goldCard(canvas, g, store) {
  const c = canvas.getContext("2d"), W = 1080, H = 1350;
  canvas.width = W; canvas.height = H;
  const bg = c.createRadialGradient(W * 0.7, H * 0.15, 50, W * 0.5, H * 0.5, H * 0.9); bg.addColorStop(0, "#5a1a26"); bg.addColorStop(1, "#1c0a0c");
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  c.strokeStyle = "#c9a063"; c.lineWidth = 3; c.strokeRect(54, 54, W - 108, H - 108); c.lineWidth = 1; c.strokeRect(70, 70, W - 140, H - 140);
  c.textAlign = "center"; c.fillStyle = "#f1d2a3";
  c.font = "500 34px Georgia"; c.fillText(store.toUpperCase(), W / 2, 190);
  c.font = "italic 64px Georgia"; c.fillStyle = "#fff6e8"; c.fillText("Today's gold rate", W / 2, 300);
  c.font = "28px Georgia"; c.fillStyle = "#d9c3a0"; c.fillText(new Date(g.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" }), W / 2, 360);
  [["22K", g.rate22], ["24K", g.rate24], ["18K", g.rate18]].forEach(([k, v], i) => {
    const y = 520 + i * 210;
    c.strokeStyle = "#c9a06366"; c.beginPath(); c.moveTo(200, y + 70); c.lineTo(W - 200, y + 70); c.stroke();
    c.fillStyle = "#f1d2a3"; c.font = "500 40px Georgia"; c.fillText(k + " · per gram", W / 2, y - 75);
    c.fillStyle = "#fff6e8"; c.font = "500 110px Georgia"; c.fillText("₹" + Number(v).toLocaleString("en-IN"), W / 2, y + 40);
  });
  c.fillStyle = "#d9c3a0"; c.font = "26px Georgia"; c.fillText(g.note || "Book a private viewing · link in bio", W / 2, H - 150);
  c.font = "20px Georgia"; c.fillStyle = "#a8957a"; c.fillText("Rates are indicative and exclude making charges and GST", W / 2, H - 110);
}
function ffGold(el, d, { cid, reload }) {
  const g = d.gold || {}, today = g.date === d.today;
  el.innerHTML = `
    <section class="panel"><h2>Today's rate <small>${g.date ? (today ? "set today" : "last set " + dayLabel(g.date)) : "not set yet"}</small></h2>
      <p class="muted">Enter the rate the store is selling at today. It fills the rate card below and the old gold estimator customers see.</p>
      <div class="ff-grid3"><label>22K ₹ per gram<input id="g22" type="number" value="${today ? g.rate22 || "" : ""}" placeholder="${g.rate22 || ""}"></label>
        <label>24K ₹ per gram (optional)<input id="g24" type="number" value="${today ? g.rate24 || "" : ""}" placeholder="worked out from 22K"></label>
        <label>18K ₹ per gram (optional)<input id="g18" type="number" value="${today ? g.rate18 || "" : ""}" placeholder="worked out from 22K"></label>
        <label>Exchange deduction %<input id="gded" type="number" min="0" max="30" step="0.5" value="${g.deduction_pct ?? 0}"></label>
        <label>Line on the card<input id="gnote" value="${esc(g.note || "")}" placeholder="Book a private viewing · link in bio"></label>
        <label class="ff-ck" style="align-self:end"><input type="checkbox" id="gex" ${g.exchange_on !== false ? "checked" : ""}> Show the old gold estimator</label></div>
      <button class="btn sm" id="gsave">Save today's rate</button>
      <p class="muted">The estimator only shows a rate set in the last 3 days, so customers never see an old one.</p></section>
    ${g.rate22 ? `<section class="panel"><h2>Rate card to post <small>Instagram post size, 1080 × 1350</small></h2>
      <div class="ff-card"><canvas id="gcv"></canvas><div><p>Post it in the morning on Instagram and WhatsApp status, with the booking link in the bio, so the rate post turns into visits.</p>
      <button class="btn sm" id="gdl">Download PNG</button> <a class="btn sm quiet" target="_blank" rel="noopener" href="${location.origin}/exchange/${encodeURIComponent(cid)}">Open the estimator ↗</a>
      ${d.gold_history.length > 1 ? `<table class="ff-mini"><thead><tr><th>Day</th><th>22K</th><th>24K</th></tr></thead><tbody>${d.gold_history.slice(-7).reverse().map((h) => `<tr><td>${dayLabel(h.date)}</td><td>${inr(h.rate22)}</td><td>${inr(h.rate24)}</td></tr>`).join("")}</tbody></table>` : ""}</div></div></section>` : ""}`;
  document.getElementById("gsave").onclick = async () => {
    const v = (id) => document.getElementById(id).value;
    try { await api(`/brands/${encodeURIComponent(cid)}/gold`, { method: "PUT", body: { rate22: v("g22") || g.rate22, rate24: v("g24"), rate18: v("g18"), deduction_pct: v("gded"), note: v("gnote"), exchange_on: document.getElementById("gex").checked } }); toast("Rate saved"); reload(); }
    catch (e) { toast(e.message); }
  };
  const cv = document.getElementById("gcv");
  if (cv) {
    goldCard(cv, g, d.store.name);
    document.getElementById("gdl").onclick = () => { const a = document.createElement("a"); a.download = `gold-rate-${g.date}.png`; a.href = cv.toDataURL("image/png"); a.click(); };
  }
}

function ffNearme(el, d, { cid, reload }) {
  const n = d.nearme, last = n.last, names = (last && last.names) || {};
  const colour = (r) => (r == null ? "#b8321e" : r <= 3 ? "#2e6b4f" : r <= 10 ? "#a8741c" : "#d9822b");
  el.innerHTML = `
    <section class="panel"><h2>Where Google shows the store, pincode by pincode</h2>
      <p class="muted">For each pincode around the store, KYU asks Google Places for the search below, centred on that pincode, and notes where ${esc(d.store.name)} and each competitor come in the top 20.
      This is Google's own ranking for that search and area, the closest official stand-in for a customer typing “jewellery shop near me”. It is not a screenshot of the Maps app. Re-checked weekly once run.</p>
      <div class="ff-row"><select id="nmq">${n.queries.map((q) => `<option ${last && last.query === q ? "selected" : ""}>${esc(q)}</option>`).join("")}</select>
        <button class="btn sm" id="nmrun" ${n.api_ready ? "" : "disabled"}>Check ${n.cells.length} pincodes now</button>
        <span class="muted">${n.api_ready ? "One search per pincode, ids only (Google's no-charge tier; estimate)." : "Needs GOOGLE_PLACES_API_KEY."}</span></div></section>
    ${last ? `<section class="panel"><h2>“${esc(last.query)}” <small>checked ${fmtTime(last.at)} · ${esc(last.source)}</small></h2>
      <div class="ff-legend"><span style="--c:#2e6b4f">Top 3</span><span style="--c:#a8741c">4–10</span><span style="--c:#d9822b">11–20</span><span style="--c:#b8321e">Not in the top 20</span></div>
      <div id="nmmap" class="ff-map"></div>
      <div class="table-scroll"><table><thead><tr><th>Pincode</th><th>Area</th><th>${esc(d.store.name)}</th><th>Ahead of you</th></tr></thead><tbody>
      ${last.cells.map((c) => { const ahead = Object.entries(c.ranks).filter(([b, r]) => b !== cid && (c.rank == null || r < c.rank)).sort((a, b) => a[1] - b[1]);
        return `<tr><td>${esc(c.pincode)}${c.own ? " <span class='sig'>store</span>" : ""}</td><td>${esc(c.locality)}</td><td><b style="color:${colour(c.rank)}">${c.rank ? "#" + c.rank : "Not in top 20"}</b></td>
        <td>${ahead.map(([b, r]) => `${esc(names[b] || b)} #${r}`).join(", ") || "—"}</td></tr>`; }).join("")}</tbody></table></div>
      <p class="muted">Other businesses that Google ranks but the audit does not track are counted in the positions, not named.</p></section>` : `<p class="muted">Not checked yet.</p>`}
    ${n.history.length > 1 ? `<section class="panel"><h2>Over time</h2><table class="ff-mini"><thead><tr><th>Checked</th><th>Search</th><th>In the top 20</th><th>Average position</th></tr></thead><tbody>
      ${n.history.slice(-8).reverse().map((h) => `<tr><td>${fmtTime(h.at)}</td><td>${esc(h.query)}</td><td>${h.found_in} of ${h.cells} pincodes</td><td>${h.avg_rank ?? "—"}</td></tr>`).join("")}</tbody></table></section>` : ""}`;
  document.getElementById("nmrun").onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = "Checking…";
    try { await api(`/brands/${encodeURIComponent(cid)}/nearme`, { method: "POST", body: { query: document.getElementById("nmq").value } }); toast("Rankings updated"); reload(); }
    catch (err) { toast(err.message); e.target.disabled = false; }
  };
  if (last) loadLeaflet().then(() => {
    const map = L.map("nmmap", { scrollWheelZoom: false });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(map);
    const pts = last.cells.map((c) => {
      const m = L.circleMarker([c.lat, c.lng], { radius: c.own ? 16 : 13, color: "#fff", weight: 2, fillColor: colour(c.rank), fillOpacity: 0.9 }).addTo(map);
      m.bindTooltip(`${c.rank ? "#" + c.rank : "–"}`, { permanent: true, direction: "center", className: "ff-tip" });
      m.bindPopup(`<b>${esc(c.pincode)}</b> ${esc(c.locality)}<br>${esc(d.store.name)}: ${c.rank ? "#" + c.rank : "not in the top 20"}`);
      return [c.lat, c.lng];
    });
    map.fitBounds(pts, { padding: [30, 30], maxZoom: 14 });
  }).catch(() => {});
}

function ffReviews(el, d, { cid, reload }) {
  const r = d.reviews, L2 = r.latest;
  const stars = (n) => "★".repeat(Math.round(n || 0)) + "☆".repeat(5 - Math.round(n || 0));
  el.innerHTML = `
    <section class="panel"><h2>Reviews against nearby jewellers <small>from the audit's Google Places checks</small></h2>
      ${r.board.length ? `<div class="table-scroll"><table><thead><tr><th>Jeweller</th><th>Rating</th><th>Reviews</th><th>New in ~80 days</th><th>Checked</th></tr></thead><tbody>
      ${r.board.map((b) => `<tr class="${b.own ? "ff-own" : ""}"><td>${esc(b.name)}</td><td>${b.rating ?? "—"}</td><td>${fmt(b.reviews)}</td><td>${b.growth == null ? `<span class="na-why" title="Growth shows from the second weekly read">First read</span>` : (b.growth >= 0 ? "+" : "") + fmt(b.growth)}</td><td>${esc(b.checked || "")}</td></tr>`).join("")}</tbody></table></div>
      <p class="muted">More recent reviews lift a store in local search. Ask every buyer at billing, and share the store's Google review link on the receipt.</p>` : `<p class="muted">Run an audit refresh to fill this in.</p>`}</section>
    <section class="panel"><div class="ff-row"><h2>Latest reviews and reply drafts</h2><span class="spacer"></span>
      <button class="btn sm" id="rvrun" ${r.api_ready ? "" : "disabled"}>Read the latest from Google</button></div>
      ${L2 ? `<p class="muted">${L2.rating ?? "—"}★ from ${fmt(L2.count)} reviews · read ${fmtTime(L2.at)} · ${esc(L2.source)}${L2.maps ? ` · <a target="_blank" rel="noopener" href="${esc(L2.maps)}">Open on Google Maps ↗</a>` : ""}</p>
      ${L2.reviews.map((v, i) => `<article class="ff-rv"><div><p class="ff-stars">${stars(v.rating)}</p><p><b>${v.author_uri ? `<a target="_blank" rel="noopener" href="${esc(v.author_uri)}">${esc(v.author)}</a>` : esc(v.author)}</b> · ${esc(v.when)}</p><p>${esc(v.text) || "<span class='muted'>No text</span>"}</p></div>
        <div><textarea rows="4" id="rd${i}">${esc(v.draft)}</textarea><button class="btn sm" data-copy="${i}">Copy reply</button>${v.review_uri ? ` <a class="btn sm quiet" target="_blank" rel="noopener" href="${esc(v.review_uri)}">Reply on Google ↗</a>` : ""}</div></article>`).join("") || "<p class='muted'>Google returned no reviews.</p>"}
      <p class="muted">Reviews and names from Google. Google shares up to 5 reviews it picks; replies are posted by the store from its own Google Business Profile.</p>` : `<p class="muted">Not read yet.</p>`}</section>`;
  document.getElementById("rvrun").onclick = async (e) => {
    e.target.disabled = true;
    try { await api(`/brands/${encodeURIComponent(cid)}/reviews/refresh`, { method: "POST" }); toast("Reviews read"); reload(); } catch (err) { toast(err.message); e.target.disabled = false; }
  };
  el.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => copyText(document.getElementById("rd" + b.dataset.copy).value)));
}

function ffReminders(el, d) {
  el.innerHTML = `<section class="panel"><h2>Messages to send <small>${d.reminders.length} due</small></h2>
    <p class="muted">Visit reminders, follow-ups before a wedding, and anniversaries, only for customers who agreed to be contacted or whom the store booked itself. Each opens WhatsApp with a draft: read it, change it if needed, and send it yourself.</p>
    ${d.reminders.map((r, i) => `<article class="ff-rm"><div><span class="sig">${esc(r.kind)}</span> <b>${esc(r.name)}</b> · ${dayLabel(r.due)}<textarea rows="3" id="rm${i}">${esc(r.text)}</textarea></div>
      <div class="ff-act"><a class="btn sm" target="_blank" rel="noopener" href="${waLink(r.phone, r.text)}" data-wa="${i}">Open in WhatsApp</a><button class="btn sm quiet" data-copy="${i}">Copy</button></div></article>`).join("") || `<p class="muted">Nothing due in the next few weeks.</p>`}</section>`;
  el.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => copyText(document.getElementById("rm" + b.dataset.copy).value)));
  el.querySelectorAll("[data-wa]").forEach((a) => (a.onclick = () => { const r = d.reminders[+a.dataset.wa]; a.href = waLink(r.phone, document.getElementById("rm" + a.dataset.wa).value); }));
}

function ffCalendar(el, d) {
  el.innerHTML = `<section class="panel"><h2>What to plan, and when to start</h2>
    <p class="muted">Festival and wedding-season dates from the audit's season calendar${d.calendar.some((c) => c.kind === "festival" && !c.verified) ? " (dates marked “check” are not yet confirmed against an almanac)" : ""}, plus the store's own events. Campaigns start a few weeks ahead so invitations and posts land before people decide where to shop.</p>
    <div class="ff-cal">${d.calendar.map((c) => `<article class="${c.start_now ? "now" : ""} ${c.kind}"><div class="ff-when"><b>${dayLabel(c.date)}</b>${c.end_date ? `<span>to ${dayLabel(c.end_date)}</span>` : ""}</div>
      <div><h3>${esc(c.name)} <small>${esc(c.level || "")}${c.kind === "festival" && !c.verified ? " · check" : ""}</small></h3>
      <p>${c.start_now ? "<b>Start now</b>" : `Start the campaign by <b>${dayLabel(c.campaign_start)}</b>`}</p>
      <ul>${c.themes.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div></article>`).join("") || `<p class="muted">No dates ahead.</p>`}</div></section>`;
}

// ---------- search check: SEO, AEO and GEO for one client ----------
const SC_ST = { pass: ["Pass", "sc-pass"], warn: ["Improve", "sc-warn"], fail: ["Fix", "sc-fail"] };
async function viewSearchCheck(cid) {
  loading();
  let d;
  try { d = await api(`/brands/${encodeURIComponent(cid)}/searchcheck`); } catch (e) { return errorView(e); }
  const name = d.client_name;
  const badge = (st) => `<span class="sc-st ${SC_ST[st][1]}">${SC_ST[st][0]}</span>`;
  const fixFirst = d.checks.filter((c) => c.status === "fail" && c.impact === "high");
  const groups = [...new Set(d.checks.map((c) => c.group))];
  const posCell = (v, best = 3, none = "Not in results") => v == null ? `<span class="na-why">${none}</span>` : `<b class="${v <= best ? "up" : ""}">#${v}</b>`;
  const named = d.ai_mode.filter((a) => a.named).length, unb = d.ai_mode.filter((a) => !a.branded), unbNamed = unb.filter((a) => a.named).length;
  $app.innerHTML = `
    <div class="page-h"><div><p class="kicker">Search check · ${esc(name)} · ${esc(d.checked_at)}</p><h1>How Google and AI answers see the store</h1></div><span class="spacer"></span>
      <a class="btn quiet" href="#/audit/${encodeURIComponent(cid)}">← Audit</a></div>
    <div class="sc-scores">
      ${[["SEO", "Website and Google search", d.scores.SEO], ["AEO", "Named in AI answers", d.scores.AEO], ["GEO", "Ready for AI engines", d.scores.GEO]].map(([k, l, v]) =>
        `<div class="sc-score"><span>${k}</span><b>${v}<small>/100</small></b><i style="--v:${v}%"></i><small>${l}</small></div>`).join("")}
      <div class="sc-score"><span>AI Mode</span><b>${named}<small>/${d.ai_mode.length}</small></b><i style="--v:${Math.round(named / d.ai_mode.length * 100)}%"></i><small>answers name the store · ${unbNamed} of ${unb.length} without its name in the question</small></div>
    </div>
    <section class="panel"><h2>Fix first <small>High-impact problems, in order.</small></h2>
      <ol class="sc-fix">${fixFirst.map((c) => `<li><b>${esc(c.name)}</b> <span class="muted">${esc(c.group)}</span><p>${esc(c.detail)}</p><p class="sc-do">→ ${esc(c.fix || "")}</p></li>`).join("")}</ol></section>
    <section class="panel"><h2>Google searches <small>Located in Bengaluru. Own site = ${esc(extUrl(d.site).replace(/^https?:\/\/|\/$/g, ""))} in the organic results; map pack = the 3 shops on the map.</small></h2>
      <div class="table-scroll"><table class="sc-t"><thead><tr><th>Search</th><th>Map pack</th><th>Own site</th><th>Other pages about the store</th><th>AI Overview</th><th>Top of the map pack</th></tr></thead><tbody>
      ${d.ranks.map((r) => `<tr><td>${esc(r.q)}</td><td>${posCell(r.local_pack, 1, r.local_top && r.local_top.length ? "Not in top 3" : "No map pack")}</td><td>${posCell(r.own_site, 3, "Not on page 1–2")}</td>
        <td>${r.other_pages.map((o) => `#${o.pos} ${esc(o.source)}`).join(", ") || `<span class="na-why">None</span>`}</td>
        <td>${r.ai_overview ? ((r.ai_overview_names_client ?? r[Object.keys(r).find((k) => k.startsWith("ai_overview_names_"))]) ? `<b class="up">Names the store</b>` : r.ai_overview_names_client === null ? "Shown, not read" : "Shown, store not named") : `<span class="na-why">Not shown</span>`}</td>
        <td class="muted">${esc((r.local_top || []).join(" · ")) || `<span class="na-why">No map pack</span>`}</td></tr>`).join("")}</tbody></table></div></section>
    <section class="panel"><h2>Google AI Mode answers <small>${named} of ${d.ai_mode.length} name the store. Sources are the sites the answer links to.</small></h2>
      <div class="sc-ai">${d.ai_mode.map((a) => `<article class="${a.named ? "hit" : ""}"><header><b>${esc(a.q)}</b>${a.branded ? ` <span class="sig">names the store</span>` : ""}
        <span class="spacer"></span>${a.named ? `<span class="sc-st sc-pass">${a.position ? `#${a.position} of ${a.of}` : "Named"}</span>` : `<span class="sc-st sc-fail">Not named</span>`}</header>
        <p>${esc(a.summary)}</p><p class="muted">Sources: ${a.sources.map(esc).join(", ") || "none linked"}${a.cites_own_site ? "" : " · not the store's own site"}</p></article>`).join("")}</div></section>
    ${groups.map((g) => `<section class="panel"><h2>${esc(g)}</h2><div class="sc-checks">${d.checks.filter((c) => c.group === g).map((c) => `
      <div class="sc-c">${badge(c.status)}<div><b>${esc(c.name)}</b><p>${esc(c.detail)}</p>${c.fix && c.status !== "pass" ? `<p class="sc-do">→ ${esc(c.fix)}</p>` : ""}</div></div>`).join("")}</div></section>`).join("")}
    <section class="panel"><h2>Pages crawled <small>${d.pages.length} pages opened.</small></h2>
      <div class="table-scroll"><table class="sc-t"><thead><tr><th>Page</th><th>Title</th><th>Desc.</th><th>H1</th><th>Words</th><th>Images without alt</th><th>Schema</th></tr></thead><tbody>
      ${d.pages.map((p) => `<tr><td><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url.replace(/^https?:\/\/[^/]+/, "") || "/")}</a></td>
        <td class="${p.title_len > 65 ? "down" : ""}">${p.title_len}</td><td class="${p.meta_desc_len ? "" : "down"}">${p.meta_desc_len || "none"}</td>
        <td class="${(p.h1 || []).length === 1 ? "" : "down"}">${(p.h1 || []).length}</td><td class="${p.words < 150 ? "down" : ""}">${p.words}</td>
        <td>${p.imgs_no_alt}/${p.imgs}</td><td class="muted">${esc((p.schema || []).join(", "))}</td></tr>`).join("")}</tbody></table></div></section>
    <section class="panel"><h2>How this was checked</h2><ul class="sc-method">${d.method.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>
      <p class="hint">Scores: pass = 1, improve = ½, fix = 0, averaged per group. AI answers change from day to day; treat one day's reading as a sample.</p></section>`;
}

async function route() {
  const [path, qs] = location.hash.replace(/^#/, "").split("?");
  const params = new URLSearchParams(qs || "");
  const parts = (path || "/").split("/").filter(Boolean);
  window.scrollTo(0, 0);
  const mine = !state.me.admin && state.me.client_id;
  document.getElementById("navadmin").hidden = !state.me.admin;
  document.getElementById("navleads").hidden = !can("leads");
  document.getElementById("navshoots").hidden = !can("shoots");
  document.getElementById("navproposal").hidden = !can("proposal");
  document.getElementById("navfootfall").hidden = !can("footfall");
  document.getElementById("navhome").textContent = state.me.admin ? "Search" : "Home";
  document.getElementById("navhome").hidden = !state.me.user && !state.me.admin;
  const na = document.getElementById("navaudit"); na.hidden = !(mine && can("audit")); if (mine) na.href = `#/audit/${encodeURIComponent(state.me.client_id)}`;
  document.getElementById("navlogin").hidden = !!state.me.user || !state.me.auth_enabled;
  document.getElementById("navlogout").hidden = !(state.me.user && state.me.auth_enabled);
  const libraries = state.me.libraries || {};
  const firstLibrary = Object.keys(libraries)[0];
  const uploads = document.getElementById("navuploads");
  uploads.hidden = !firstLibrary;
  uploads.href = "#/uploads/" + (firstLibrary || "");
  const kitAccess = state.me.admin || mine === "dhanalakshmi-swarna-mahal";
  document.getElementById("navkit").hidden = !kitAccess;
  document.getElementById("navcalendar").hidden = !kitAccess;
  watchCalendar(kitAccess);
  const section = ["uploads", "calendar", "brand-kit", "methodology", "leads", "shoots", "proposal", "footfall"].includes(parts[0]) ? parts[0] : mine && ["audit", "pitch", "search"].includes(parts[0]) ? "myaudit" : ["admin", "audit", "pitch", "search"].includes(parts[0]) ? "admin" : !parts[0] ? "home" : "";
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === section));
  const own = (id) => state.me.admin || decodeURIComponent(id || "") === state.me.client_id;
  const preview = parts[1] === "preview";
  const ok = parts[0] === "uploads" ? !!firstLibrary && (!parts[1] || Object.hasOwn(libraries,parts[1]))
    : ["calendar","brand-kit"].includes(parts[0]) ? kitAccess : parts[0] === "admin" ? state.me.admin
    : preview || ["preview", "pitch-preview"].includes(parts[0]) ? state.me.admin   // made-up sample audits: team only
    : ["audit", "pitch", "search"].includes(parts[0]) ? can("audit") && own(parts[1])
    : ["leads", "shoots", "footfall"].includes(parts[0]) ? can(parts[0]) && (!parts[1] || own(parts[1]))
    : parts[0] === "proposal" ? can("proposal") : true;
  if (!ok) { if (state.me.user) { toast("Not available on this login"); location.hash = "#/"; } else location.hash = "#/login?next=" + encodeURIComponent(location.hash); return; }
  if (parts[0] === "uploads" || (!parts.length && mine && firstLibrary && !state.me.features.some(f=>!f.startsWith("files_")))) {
    uploads.classList.add("on");
    return viewUploads(parts[1] || firstLibrary, libraries);
  }
  if (parts[0] === "calendar") return viewCalendar();
  if (parts[0] === "brand-kit") return viewKit();
  if (parts[0] === "proposal") return viewProposal(parts[1] || "");
  if (parts[0] === "admin" && parts[1] === "users") return viewUsers();
  if (parts[0] === "audit" && parts[1] === "preview" && parts[2]) return viewAudit(parts[2], true);
  if (parts[0] === "preview" && parts[1]) return viewAudit(parts[1], true);
  if (parts[0] === "pitch-preview" && parts[1]) return viewPitch(parts[1], { preview: true });
  if (parts[0] === "search" && parts[1]) return viewSearchCheck(decodeURIComponent(parts[1]));
  if (parts[0] === "audit" && parts[1]) return viewAudit(decodeURIComponent(parts[1]));
  if (parts[0] === "pitch" && parts[1]) return viewPitch(decodeURIComponent(parts[1]));
  if (parts[0] === "share" && parts[1]) return viewPitch(null, { token: parts[1] });
  if (parts[0] === "login") return viewLogin(params);
  if (parts[0] === "footfall") return viewFootfall(parts[1] ? decodeURIComponent(parts[1]) : "", parts[2] || "");
  if (parts[0] === "leads") return viewLeads(parts[1] ? decodeURIComponent(parts[1]) : "");
  if (parts[0] === "shoots") return viewShoots(parts[1] ? decodeURIComponent(parts[1]) : "", parts[2] || "");
  if (parts[0] === "admin" && parts[1] === "new") return viewNewBrand(params);
  if (parts[0] === "admin" && parts[1] === "brand" && parts[2]) return viewBrandAdmin(decodeURIComponent(parts[2]));
  if (parts[0] === "admin" && parts[1] === "settings") return viewSettings();
  if (parts[0] === "admin") return viewAdmin();
  if (parts[0] === "methodology") return viewMethodology();
  viewHome();
}

(async () => {
  state.me = await api("/me").catch(() => ({ admin: false, auth_enabled: true }));
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  document.getElementById("navlogout").onclick = async (e) => { e.preventDefault(); await api("/logout", { method: "POST" }); if (window.caches) caches.delete("kyu-proposals").catch(() => {}); state.me = await api("/me"); location.hash = "#/"; route(); };
  window.addEventListener("hashchange", route);
  route();
})();
