(() => {
"use strict";

/* =====================================================================
   Complex Scene Pilot v2 — Scene Review frontend (presentation only)
   Reads the frozen viewer_data.json; no data/QA/quality logic changes.
   ===================================================================== */

const FPS = 30;
const TYPE_ORDER = ["addition", "removal", "relocation", "replacement", "state_change"];
const TYPE_META = {
  addition: { label: "Addition", plural: "Additions", color: "#15803d", soft: "#e6f4ec" },
  removal: { label: "Removal", plural: "Removals", color: "#b91c1c", soft: "#fbeaea" },
  relocation: { label: "Relocation", plural: "Relocations", color: "#1d4ed8", soft: "#e8efff" },
  replacement: { label: "Replacement", plural: "Replacements", color: "#6d28d9", soft: "#f0eafd" },
  state_change: { label: "State Change", plural: "State Changes", color: "#a35a06", soft: "#fdf1df" }
};
const TYPE_SHORT = { addition: "Addition", removal: "Removal", relocation: "Relocation", replacement: "Replacement", state_change: "State Change" };
const REVIEW_STATUS = { pending: "Pending", accepted: "Accept", needs_revision: "Needs Revision", rejected: "Reject" };
const ISSUE_OPTIONS = [
  ["unnatural_change", "Unnatural change"],
  ["physical_issue", "Physical issue"],
  ["insufficient_distractors", "Insufficient distractors"],
  ["insufficient_event_association", "Insufficient event association"],
  ["insufficient_visibility", "Insufficient visibility"],
  ["identity_ambiguity", "Identity ambiguity"],
  ["trajectory_problem", "Trajectory problem"]
];
const REVIEW_KEY = "hssd_complex_scene_review_v2";
const STAGE_TYPE_LABEL = {
  "Type A Local Same-category/Function Distractors": "Same-category / same-function distractors",
  "Type B Multiple Same-type Changes": "Multiple same-type changes",
  "Type C Mixed Change Types": "Mixed change types",
  "Type D Semantic and Functional Distractors": "Semantic & functional distractors",
  "Type E Spatial Relationship Changes": "Spatial relationship changes",
  "Type F Cross-event Relationships": "Cross-event relationships",
  "Type G Replacement with Local Distractors": "Replacement with local distractors",
  "Type H Articulated State Change with Distractors": "Articulated state change with distractors"
};

const S = {
  data: null, view: "overview",
  sceneId: null, pairId: null, eventIdx: 0,
  workspaceMode: "video", evidenceMode: "overlay",
  typeFilter: "all",
  contextObjId: null, groupId: null,
  layoutSide: "before", layoutView: null, layoutFit: "scene",
  trajView: null, trajFit: "scene", trajShowRisk: true, trajShowRel: true,
  cfId: "CF_H1", cfMode: "real",
  review: {}, draft: {},
  motionData: { tracks: {}, side_refs: {} },
  currentFrames: { before: 0, after: 0 },
  pairMaps: {}, eventCache: null,
  explorerBuilt: false, explorerPopulated: false,
  showOrdinary: false,
  reviewImportMsg: ""
};
const videoEls = { before: null, after: null };
const stillEls = { before: null, after: null };
const videoMeta = {
  before: { frames: 0, stateId: null, video: null, pendingSeek: null, ready: false, failed: false },
  after: { frames: 0, stateId: null, video: null, pendingSeek: null, ready: false, failed: false }
};
const overlayCtx = { before: null, after: null };
const overlayCanvas = { before: null, after: null };
const trackFrameMaps = {};
const trackImages = {};
let overlayRaf = null;
let tintCanvas = null;
let dragState = null;
let toastTimer = null;

/* ---------------- utilities ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function cap(s) { s = String(s || "").replace(/[_-]+/g, " ").trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""; }
function fmt(x, n = 2) { return (x === null || x === undefined || Number.isNaN(Number(x))) ? "—" : Number(x).toFixed(n); }
function intFmt(x) { return Number(x || 0).toLocaleString("en-US"); }
function fmtDuration(frames) { const sec = Number(frames || 0) / FPS; return sec >= 60 ? `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s` : `${sec.toFixed(sec < 10 ? 1 : 0)}s`; }
function realUrl(rel) { if (!rel) return null; rel = String(rel); if (rel.startsWith("http") || rel.startsWith("/") || rel.startsWith("assets/")) return rel; return "assets/real_render/" + rel; }
function toast(msg) {
  const el = $("#toast"); if (!el) return;
  el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}
function objNameFromObj(o) {
  if (!o) return "Object";
  const generic = new Set(["furniture", "object", "objects", "decoration", "decor", "misc", "other"]);
  if (o.category && !generic.has(String(o.category).toLowerCase())) return cap(o.category);
  if (o.display_name) return String(o.display_name);
  return cap(o.category || o.semantic_role || "Object");
}
function getState(sid) { return S.data.states[sid] || null; }
function getPair(pid) { return (S.data.pairs || []).find(p => p.scene_pair_id === pid) || null; }
function pairsForScene(sceneId) { return (S.data.pairs || []).filter(p => p.scene_id === sceneId); }
function sceneInfo(sceneId) { return (S.data.scene_index || []).find(s => s.scene_id === sceneId) || null; }
function pairShort(pid) { const p = String(pid || "").split("__").pop(); return p || pid; }
function stateIndexLabel(sid) {
  const st = getState(sid); if (st && st.state_index !== undefined) return `State ${st.state_index}`;
  const m = String(sid || "").match(/__S(\d+)/); return m ? `State ${m[1]}` : String(sid || "");
}
function pairIsReal(pair) { return !!(S.data.real_render_available && pair && pair.render_real && pair.render_real.available); }
function objMapForState(stateId) {
  if (!S.pairMaps[stateId]) {
    const st = getState(stateId); const m = new Map();
    if (st) for (const o of (st.objects || [])) m.set(Number(o.stable_id), o);
    S.pairMaps[stateId] = m;
  }
  return S.pairMaps[stateId];
}
function objInfo(sceneId, sid) {
  for (const st of Object.values(S.data.states || {})) {
    if (st.scene_id !== sceneId) continue;
    const o = objMapForState(st.state_id).get(Number(sid));
    if (o) return o;
  }
  return null;
}
function eventObjectInfo(ev, side) {
  const sid = ev[side + "_object_id"]; if (sid === null || sid === undefined) return null;
  const pair = getPair(S.pairId);
  const stateId = pair ? (side === "before" ? pair.state_a_id : pair.state_b_id) : null;
  if (stateId) {
    const o = objMapForState(stateId).get(Number(sid));
    if (o) return o;
  }
  return objInfo(ev.scene_id, sid);
}
function eventType(ev) { return ev.change_type || "addition"; }
function typeTag(type) {
  const m = TYPE_META[type] || { label: type };
  return `<span class="type-tag ${esc(type)}">${esc(m.label || type)}</span>`;
}
function eventNaturalTitle(ev) {
  const ct = eventType(ev);
  const beforeO = eventObjectInfo(ev, "before");
  const afterO = eventObjectInfo(ev, "after");
  if (ct === "state_change") {
    const sub = cap(ev.change_subtype || (afterO || beforeO)?.category || "Object");
    const bs = ev.before_semantic_state ? cap(ev.before_semantic_state) : "";
    const as = ev.after_semantic_state ? cap(ev.after_semantic_state) : "";
    return bs || as ? `${sub} — ${bs || "—"} → ${as || "—"}` : `${sub} — State change`;
  }
  if (ct === "replacement") {
    const a = afterO ? objNameFromObj(afterO) : cap(ev.after_category);
    return `${a} — Replacement`;
  }
  const o = afterO || beforeO;
  const name = o ? objNameFromObj(o) : cap(ev.after_category || ev.before_category || "Object");
  return `${name} — ${TYPE_SHORT[ct] || cap(ct)}`;
}
function eventSubtitle(ev) {
  const ct = eventType(ev);
  if (ct === "relocation") {
    const d = Number(ev.displacement);
    const sub = ev.change_subtype ? cap(ev.change_subtype) : "";
    const sup = (ev.before_support_id !== null && ev.before_support_id === ev.after_support_id) ? "same support" : "";
    return [Number.isFinite(d) ? `Moved ${d.toFixed(2)} m` : "", sub, sup].filter(Boolean).join(" · ");
  }
  if (ct === "replacement") {
    const b = cap(ev.before_category || ""); const a = cap(ev.after_category || "");
    return `${b || "Before"} → ${a || "After"}${ev.change_subtype ? " · " + cap(ev.change_subtype) : ""}`;
  }
  if (ct === "state_change") return [ev.joint_type ? cap(ev.joint_type) + " joint" : "", ev.part_object_id ? "articulated part" : ""].filter(Boolean).join(" · ");
  if (ct === "addition") return "Added in the later visit";
  if (ct === "removal") return "Removed after the earlier visit";
  return cap(ev.change_subtype || ct);
}
function eventVisibility(ev, pair) {
  if (!ev) return null;
  const p = pair || getPair(S.pairId);
  return ev.real_visibility || (p?.render_real?.event_visibility || {})[ev.event_id] || null;
}
function eventRealMedia(ev, pair) {
  if (!ev) return null;
  const p = pair || getPair(S.pairId);
  return ev.real_media || (p?.render_real?.event_media || {})[ev.event_id] || null;
}
function eventStatus(ev, pair) {
  const rv = eventVisibility(ev, pair) || (ev && ev.real_visibility);
  const st = rv ? rv.event_visibility_status : null;
  if (st === "render_validated") return { key: "visible", label: "Visible", full: "Render validated" };
  if (st === "occluded") return { key: "occluded", label: "Occluded", full: "Occluded in rendered visits" };
  if (st === "insufficient_visual_evidence") return { key: "insufficient", label: "Insufficient evidence", full: "Insufficient visual evidence" };
  if (st === "present_but_unobserved") return { key: "insufficient", label: "Not observed", full: "Present but not observed" };
  return { key: "pending", label: "Pending", full: "Visibility pending" };
}
function sideStatusInfo(rv, side) {
  const sm = rv && rv.sides ? rv.sides[side] : null;
  if (!sm || !sm.present_in_state) return { key: "absent", label: "Object Absent", full: "Not present in this visit" };
  const st = sm.status;
  if (st === "render_validated") return { key: "visible", label: "Visible", full: "Render validated" };
  if (st === "occluded") return { key: "occluded", label: "Not Observed", full: "Present in state, occluded in rendered masks" };
  if (st === "present_but_unobserved") return { key: "occluded", label: "Not Observed", full: "Present in state, not observed in rendered masks" };
  if (st === "insufficient_visual_evidence") return { key: "insufficient", label: "Insufficient evidence", full: "Too few visible mask frames / area" };
  if (st === "absent") return { key: "absent", label: "Object Absent", full: "Not present in this visit" };
  return { key: "pending", label: "Pending", full: "Visibility pending" };
}
function pairMedia(pair) { return pair && pair.render_real && pair.render_real.pair_media ? pair.render_real.pair_media : null; }
function realObjectUrl(sceneId, sid) {
  const sc = (S.data.real_object_previews || {})[String(sceneId)] || {};
  const rec = sc[String(sid)];
  if (rec && rec.observed && rec.file) return realUrl(rec.file);
  return null;
}
function assetPreviewForTemplate(tpl) {
  if (!tpl) return null;
  const map = (S.data.asset_previews && S.data.asset_previews.by_template) || {};
  return map[tpl] || null;
}
function objectImage(sceneId, sid, template) {
  const real = (sid !== null && sid !== undefined) ? realObjectUrl(sceneId, sid) : null;
  if (real) return { url: real, isReal: true };
  const asset = assetPreviewForTemplate(template);
  if (asset) return { url: asset, isReal: false };
  return { url: null, isReal: false };
}

/* ---------------- review persistence ---------------- */
function loadReviews() {
  try {
    const raw = localStorage.getItem(REVIEW_KEY);
    if (raw) S.review = JSON.parse(raw) || {};
  } catch (e) { S.review = {}; }
  for (const [pid, rec] of Object.entries(S.review)) {
    if (!rec || typeof rec !== "object") { delete S.review[pid]; continue; }
    if (!Array.isArray(rec.issues)) rec.issues = [];
    if (!Array.isArray(rec.history)) rec.history = rec.timestamp ? [{ status: rec.status || "pending", issues: rec.issues, reviewer: rec.reviewer || "", comment: rec.comment || "", timestamp: rec.timestamp }] : [];
  }
}
function saveReviews() { try { localStorage.setItem(REVIEW_KEY, JSON.stringify(S.review)); } catch (e) { toast("Could not save to localStorage"); } }
function getPairReview(pid) {
  const r = S.review[pid];
  if (!r) return { scene_pair_id: pid, status: "pending", issues: [], reviewer: "", comment: "", timestamp: null, history: [] };
  return { scene_pair_id: pid, status: r.status || "pending", issues: Array.isArray(r.issues) ? r.issues : [], reviewer: r.reviewer || "", comment: r.comment || "", timestamp: r.timestamp || null, history: Array.isArray(r.history) ? r.history : [] };
}
function reviewProgress() {
  const pairs = S.data.pairs || [];
  let reviewed = 0, pending = 0;
  const counts = { accepted: 0, needs_revision: 0, rejected: 0, pending: 0 };
  for (const p of pairs) {
    const st = getPairReview(p.scene_pair_id).status || "pending";
    if (st === "pending") pending++; else reviewed++;
    counts[st] = (counts[st] || 0) + 1;
  }
  return { total: pairs.length, reviewed, pending, counts };
}
function reviewDotClass(pid) { const st = getPairReview(pid).status; return st === "accepted" || st === "needs_revision" || st === "rejected" ? st : ""; }

/* ---------------- stage chrome ---------------- */
function realRenderReady() { return !!(S.data.real_render_available && S.data.real_render_stage && S.data.real_render_stage.available); }
function applyStageChrome() {
  const rs = S.data.real_render_stage || {};
  const real = realRenderReady();
  const pill = $("#render-pill");
  if (real) {
    const rf = rs.final_acceptance?.render_success_failure || {};
    pill.className = "status-pill ok";
    pill.textContent = `Real render · ${Object.keys(S.data.states || {}).length} states · ${rf.new_render_tasks_completed ?? "—"}/${rf.new_render_tasks_total ?? "—"} rendered`;
  } else {
    pill.className = "status-pill warn";
    pill.textContent = "Offline preview · render pending";
  }
}

/* =====================================================================
   OVERVIEW
   ===================================================================== */
function scenePreview(sceneId, sPairs) {
  for (const p of sPairs) {
    const m = p.render_real && p.render_real.pair_media;
    if (m && m.after && m.after.rgb) return realUrl(m.after.rgb);
    if (m && m.before && m.before.rgb) return realUrl(m.before.rgb);
  }
  return null;
}
function renderOverview() {
  const vd = S.data, ds = vd.dataset_summary || {}, rs = vd.real_render_stage || {};
  const scenes = vd.scene_index || [];
  const pairs = vd.pairs || [];
  const review = reviewProgress();
  const totals = ds.five_change_type_totals_across_pairs || {};
  const maxTotal = Math.max(1, ...TYPE_ORDER.map(t => Number(totals[t] || 0)));
  const fa = rs.final_acceptance || {};
  const lg = fa.local_groups_summary || {};
  const realValidGroups = lg.pair_group_reports_visually_valid_total ?? "—";
  const evVis = fa.real_event_visibility?.event_status_counts || {};
  const renderedStates = Object.keys(vd.states || {}).length;
  const reviewedPct = review.total ? Math.round(review.reviewed / review.total * 100) : 0;

  const statCards = [
    { num: scenes.length, label: "Source scenes", detail: "HSSD source environments" },
    { num: renderedStates, label: "Rendered states", detail: realRenderReady() ? "Real full-visit rendered" : "Offline preview only" },
    { num: pairs.length, label: "Scene pairs", detail: "Before / after comparisons" },
    { num: ds.total_pair_event_entries ?? "—", label: "Change events", detail: "Pair-level event entries" },
    { num: realValidGroups, label: "Real-valid local groups", detail: lg.pair_group_reports_strict_offline_total ? `of ${lg.pair_group_reports_strict_offline_total} strict offline groups` : "Scene-level groups" },
    { num: `${review.reviewed} / ${review.total}`, label: "Human review", detail: `${review.pending} pending · local only` }
  ];
  let html = `
  <div class="overview-head">
    <div>
      <h2>Complex Scene Pilot v2</h2>
      <p>Scene-level review of real Habitat-Sim full-visit changes, local context and counterfactual pairs.</p>
    </div>
  </div>
  <div class="overview-stats">
    ${statCards.map(s => `<div class="stat"><div class="num">${esc(s.num)}</div><div class="label">${esc(s.label)}</div><div class="detail">${esc(s.detail)}</div></div>`).join("")}
  </div>
  <div class="overview-grid">
    <section class="card">
      <div class="section-head"><div><h2>Change distribution</h2><div class="sub">Pair-level event entries across the ${pairs.length} scene pairs</div></div></div>
      <div class="bar-chart" role="img" aria-label="Five change type distribution">
        ${TYPE_ORDER.map(t => {
          const val = Number(totals[t] || 0); const h = Math.max(4, Math.round(val / maxTotal * 138));
          const pct = ds.total_pair_event_entries ? (val / ds.total_pair_event_entries * 100) : 0;
          return `<div class="bar-item"><div class="bar-val">${intFmt(val)}</div><div class="bar-track"><div class="bar-fill" style="height:${h}px;background:${TYPE_META[t].color};opacity:.88"></div></div><div class="bar-label">${esc(TYPE_META[t].plural)}<span class="bar-pct">${pct.toFixed(1)}%</span></div></div>`;
        }).join("")}
      </div>
    </section>
    <section class="card">
      <div class="section-head"><div><h2>Review progress</h2><div class="sub">Human scene review remains pending; automatic validation is not human acceptance</div></div></div>
      <div class="review-progress">
        <div>
          <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:5px"><span>${review.reviewed} of ${review.total} pairs reviewed</span><span class="muted">${reviewedPct}%</span></div>
          <div class="progress-bar"><span style="width:${reviewedPct}%"></span></div>
        </div>
        <div class="mini-stats">
          <div class="mini-stat"><div class="v">${evVis.render_validated ?? 0} / ${ds.total_pair_event_entries ?? 0}</div><div class="k">Events render-validated</div></div>
          <div class="mini-stat"><div class="v">${evVis.occluded ?? 0} occluded · ${evVis.insufficient_visual_evidence ?? 0} insufficient</div><div class="k">Events with limited visual evidence</div></div>
          <div class="mini-stat"><div class="v">${fa.counterfactual_summary?.strict_pairs_shared_render_equivalence_verified ?? "—"} / 4</div><div class="k">Counterfactual shared-state equivalence</div></div>
          <div class="mini-stat"><div class="v">${fa.identity_summary?.records_reviewed ?? 76} records</div><div class="k">Identity risks flagged for manual review</div></div>
        </div>
        <p class="note-line">No QA / Question / Answer / grounding / difficulty labels are generated in this viewer. Keyframes are for scene review only.</p>
      </div>
    </section>
  </div>
  <div class="section-head" style="margin-top:4px"><div><h2>Source scenes</h2><div class="sub">Select a scene to open its before / after changes and local context</div></div></div>
  <div class="scene-grid">`;

  for (const sc of scenes) {
    const sPairs = pairsForScene(sc.scene_id);
    const states = Object.values(vd.states || {}).filter(st => st.scene_id === sc.scene_id);
    const frames = states.reduce((a, st) => a + Number(st.trajectory_frames || 0), 0);
    const typeCounts = Object.fromEntries(TYPE_ORDER.map(t => [t, 0]));
    for (const p of sPairs) for (const ev of (p.events || [])) typeCounts[eventType(ev)] = (typeCounts[eventType(ev)] || 0) + 1;
    const preview = scenePreview(sc.scene_id, sPairs);
    const sReviewed = sPairs.filter(p => getPairReview(p.scene_pair_id).status !== "pending").length;
    const reviewText = sReviewed ? `${sReviewed} / ${sPairs.length} reviewed` : "Review pending";
    html += `
    <article class="scene-card" data-scene="${esc(sc.scene_id)}">
      <div class="scene-thumb">
        ${preview ? `<img src="${esc(preview)}" loading="lazy" decoding="async" alt="Real rendered preview — scene ${esc(sc.scene_id)}">` : `<div class="offline-placeholder"><strong>Offline Preview</strong><span>No real render available</span></div>`}
        <span class="badge">${preview ? "Real render preview" : "Offline Preview"}</span>
      </div>
      <div class="scene-body">
        <div class="scene-title"><h3>Scene ${esc(sc.scene_id)}</h3><span class="split">${esc(sc.split || "scene")}</span></div>
        <div class="scene-meta"><span>${states.length} states</span><span>${sPairs.length} pairs</span><span>${intFmt(frames)} frames · ${fmtDuration(frames)}</span></div>
        <div class="scene-types">
          ${TYPE_ORDER.map(t => `<div class="scene-type ${t}"><span class="n">${typeCounts[t]}</span><span class="l">${esc(TYPE_SHORT[t])}</span></div>`).join("")}
        </div>
        <div class="scene-foot">
          <span class="review-state ${sReviewed ? "done" : ""}">${esc(reviewText)}</span>
          <button class="btn small primary" data-open-scene="${esc(sc.scene_id)}">Open scene →</button>
        </div>
      </div>
    </article>`;
  }
  html += `</div>`;
  $("#view-overview").innerHTML = html;
  $$("[data-open-scene]", $("#view-overview")).forEach(btn => btn.addEventListener("click", e => { e.stopPropagation(); openScene(btn.dataset.openScene); }));
  $$(".scene-card", $("#view-overview")).forEach(card => card.addEventListener("click", e => { if (e.target.closest("button")) return; openScene(card.dataset.scene); }));
}

/* =====================================================================
   SCENE EXPLORER
   ===================================================================== */
function initExplorer() {
  if (S.explorerBuilt) return;
  S.explorerBuilt = true;
  const root = $("#view-explorer");
  root.innerHTML = `
  <div class="explorer-shell">
    <aside class="explorer-side">
      <div class="side-card"><div class="side-title">Source scene</div><div class="side-list" id="ex-scene-list"></div></div>
      <div class="side-card"><div class="side-title">Scene pair</div><div class="side-list" id="ex-pair-list"></div></div>
      <div class="side-card"><div class="side-title">Change type</div><div class="filter-list" id="ex-type-filter"></div></div>
    </aside>
    <div class="explorer-main">
      <div class="pair-head" id="ex-pair-head"></div>
      <section class="card workspace">
        <div class="workspace-top">
          <div class="segmented" id="ex-workspace-tabs" role="tablist" aria-label="Workspace view">
            <button data-wmode="video" class="active">Video</button>
            <button data-wmode="layout">Layout</button>
            <button data-wmode="trajectory">Trajectory</button>
          </div>
          <div class="toolbar" id="ex-video-tools">
            <div class="segmented" id="ex-evidence-mode" aria-label="Video display mode">
              <button data-emode="rgb" title="Clean rendered video (no overlay)">RGB</button>
              <button data-emode="overlay" class="active" title="Video + selected change target 2D box and mask on every frame">Overlay</button>
              <button data-emode="mask" title="Selected change target mask + 2D box over dimmed video">Mask</button>
            </div>
            <button class="btn small" id="ex-sync-play">Play both</button>
            <button class="btn small" id="ex-evidence-jump">Evidence frames</button>
            <button class="btn small" id="ex-matched-view">Matched view</button>
          </div>
        </div>
        <div id="ex-video-panel" class="video-grid">
          ${["before", "after"].map(side => `
          <div class="video-pane" data-side="${side}">
            <div class="video-pane-head">
              <div><span class="visit">${side === "before" ? "Visit 0 · Before" : "Visit 1 · After"}</span><span class="state" id="vp-state-${side}"></span></div>
              <span class="vis" id="vp-vis-${side}"></span>
            </div>
            <div class="video-stage">
              <video id="video-${side}" preload="metadata" playsinline muted></video>
              <img id="still-${side}" class="video-still hidden" alt="Rendered fallback frame">
              <canvas id="overlay-${side}" class="video-overlay-canvas" width="512" height="512"></canvas>
              <div id="vp-placeholder-${side}" class="video-placeholder hidden">Offline Preview — no real Visit video available</div>
              <span class="mode-badge hidden" id="vp-mode-${side}"></span>
              <span class="absent-badge hidden" id="vp-absent-${side}">Target absent — comparison frame</span>
              <span class="target-badge hidden" id="vp-target-${side}"></span>
              <button class="fullscreen-btn" data-fullscreen="${side}">Fullscreen</button>
            </div>
            <div class="video-controls">
              <div class="row">
                <button data-play="${side}">Play</button>
                <input type="range" id="slider-${side}" min="0" max="0" value="0" step="1" aria-label="${side} video frame">
                <span class="frame-label" id="frame-label-${side}">Frame 0 / 0</span>
              </div>
            </div>
          </div>`).join("")}
        </div>
        <div id="ex-layout-panel" class="hidden">
          <div class="panel-toolbar">
            <div class="toolbar">
              <div class="segmented" id="ex-side-toggle"><button data-lside="before" class="active">Visit 0 · Before</button><button data-lside="after">Visit 1 · After</button></div>
              <button class="btn small" id="ex-layout-fit-scene">Fit scene</button>
              <button class="btn small" id="ex-layout-fit-group">Fit group</button>
              <button class="btn small" id="ex-layout-zoom-in">＋</button>
              <button class="btn small" id="ex-layout-zoom-out">－</button>
            </div>
          </div>
          <div class="canvas-wrap"><canvas id="layout-canvas" width="1000" height="480"></canvas><div class="canvas-hint">Offline geometry layout · wheel to zoom · drag to pan</div></div>
          <div class="legend-row" id="ex-layout-legend"></div>
        </div>
        <div id="ex-traj-panel" class="hidden">
          <div class="panel-toolbar">
            <div class="toolbar">
              <button class="btn small" id="ex-traj-fit-scene">Fit scene</button>
              <button class="btn small" id="ex-traj-fit-group">Fit group</button>
              <button class="btn small" id="ex-traj-zoom-in">＋</button>
              <button class="btn small" id="ex-traj-zoom-out">－</button>
              <label class="ordinary-toggle"><input type="checkbox" id="ex-traj-risk" checked> Coverage risk events</label>
              <label class="ordinary-toggle"><input type="checkbox" id="ex-traj-rel" checked> Visual relation evidence</label>
            </div>
          </div>
          <div class="canvas-wrap"><canvas id="traj-canvas" width="1000" height="480"></canvas><div class="canvas-hint">Offline top-down trajectories · blue Visit 0 · orange Visit 1 · wheel zoom · drag pan</div></div>
          <div class="legend-row" id="ex-traj-legend"></div>
        </div>
        <p class="note-line" id="ex-workspace-note"></p>
      </section>

      <section class="card events-card">
        <div class="section-head">
          <div><h2>Changes in this pair</h2><div class="sub" id="ex-event-sub"></div></div>
          <div class="chip-row" id="ex-type-chips"></div>
        </div>
        <div id="ex-event-cards" class="event-grid"></div>
      </section>

      <section id="ex-event-detail" class="card event-detail"></section>
      <section id="ex-local-group" class="card local-group"></section>
      <section id="ex-review" class="card review-card"></section>
    </div>
  </div>`;
  $("#ex-workspace-tabs").addEventListener("click", e => { const b = e.target.closest("button[data-wmode]"); if (b) setWorkspaceMode(b.dataset.wmode); });
  $("#ex-evidence-mode").addEventListener("click", e => { const b = e.target.closest("button[data-emode]"); if (b) setEvidenceMode(b.dataset.emode); });
  $("#ex-sync-play").addEventListener("click", toggleSyncPlay);
  $("#ex-evidence-jump").addEventListener("click", jumpVideosToEvent);
  $("#ex-matched-view").addEventListener("click", () => { jumpVideosToEvent(true); toast("Evidence / comparison frames loaded (trajectories are independent)"); });
  $$("#ex-video-panel [data-play]").forEach(b => b.addEventListener("click", () => togglePlaySide(b.dataset.play)));
  $$("#ex-video-panel [data-fullscreen]").forEach(b => b.addEventListener("click", () => requestFullscreenSide(b.dataset.fullscreen)));
  ["before", "after"].forEach(side => {
    videoEls[side] = $("#video-" + side); stillEls[side] = $("#still-" + side);
    overlayCanvas[side] = $("#overlay-" + side);
    overlayCtx[side] = overlayCanvas[side] ? overlayCanvas[side].getContext("2d") : null;
    const sl = $("#slider-" + side);
    const v = videoEls[side];
    sl.addEventListener("input", () => { pauseSide(side); seekSide(side, Number(sl.value), true); });
    v.addEventListener("loadedmetadata", () => { videoMeta[side].ready = true; videoMeta[side].failed = false; if (videoMeta[side].pendingSeek !== null) { const f = videoMeta[side].pendingSeek; videoMeta[side].pendingSeek = null; seekSide(side, f, true); } updateOverlaySide(side); });
    v.addEventListener("timeupdate", () => onVideoTime(side));
    v.addEventListener("seeked", () => onVideoTime(side));
    v.addEventListener("play", () => { ensureOverlayLoop(); updatePlayLabels(); });
    v.addEventListener("pause", () => { updateOverlaySide(side); updatePlayLabels(); });
    v.addEventListener("ended", () => { updatePlayLabels(); onVideoTime(side); });
    v.addEventListener("error", () => { videoMeta[side].failed = true; updateVideoPlaceholder(side); updateVideoStill(side); updateOverlaySide(side); });
  });
  $("#ex-event-cards").addEventListener("click", e => { const card = e.target.closest(".event-card"); if (card) selectEvent(Number(card.dataset.eidx), { jump: true }); });
  $("#ex-type-chips").addEventListener("click", e => { const b = e.target.closest("button[data-type]"); if (b) setTypeFilter(b.dataset.type); });
  $("#ex-type-filter").addEventListener("click", e => { const b = e.target.closest("button[data-type]"); if (b) setTypeFilter(b.dataset.type); });
  $("#ex-scene-list").addEventListener("click", e => { const b = e.target.closest("button[data-scene]"); if (b) openScene(b.dataset.scene); });
  $("#ex-pair-list").addEventListener("click", e => { const b = e.target.closest("button[data-pair]"); if (b) openPair(b.dataset.pair); });
  $("#ex-side-toggle").addEventListener("click", e => { const b = e.target.closest("button[data-lside]"); if (b) { S.layoutSide = b.dataset.lside; $$("#ex-side-toggle button").forEach(x => x.classList.toggle("active", x === b)); drawLayout(); } });
  $("#ex-layout-fit-scene").addEventListener("click", () => { S.layoutFit = "scene"; S.layoutView = null; drawLayout(); });
  $("#ex-layout-fit-group").addEventListener("click", () => { S.layoutFit = "group"; S.layoutView = null; drawLayout(); });
  $("#ex-layout-zoom-in").addEventListener("click", () => zoomCanvasView("layout", 0.8));
  $("#ex-layout-zoom-out").addEventListener("click", () => zoomCanvasView("layout", 1.25));
  $("#ex-traj-fit-scene").addEventListener("click", () => { S.trajFit = "scene"; S.trajView = null; drawTrajectory(); });
  $("#ex-traj-fit-group").addEventListener("click", () => { S.trajFit = "group"; S.trajView = null; drawTrajectory(); });
  $("#ex-traj-zoom-in").addEventListener("click", () => zoomCanvasView("traj", 0.8));
  $("#ex-traj-zoom-out").addEventListener("click", () => zoomCanvasView("traj", 1.25));
  $("#ex-traj-risk").addEventListener("change", e => { S.trajShowRisk = e.target.checked; drawTrajectory(); });
  $("#ex-traj-rel").addEventListener("change", e => { S.trajShowRel = e.target.checked; drawTrajectory(); });
  bindCanvasInteractions($("#layout-canvas"), "layout");
  bindCanvasInteractions($("#traj-canvas"), "traj");
  $("#ex-local-group").addEventListener("change", e => {
    if (e.target.id === "group-context-select") { S.contextObjId = Number(e.target.value); S.groupId = null; renderLocalGroup(); }
    if (e.target.id === "group-select") { S.groupId = e.target.value; renderLocalGroup(); }
    if (e.target.id === "show-ordinary") { S.showOrdinary = e.target.checked; drawGroupCanvas(); }
  });
  $("#ex-local-group").addEventListener("click", e => {
    const b = e.target.closest("[data-seek-group-side]");
    if (b) { if (S.workspaceMode !== "video") setWorkspaceMode("video"); if (S.evidenceMode === "rgb") setEvidenceMode("overlay"); seekSide(b.dataset.seekGroupSide, Number(b.dataset.frame), true); }
  });
  $("#ex-review").addEventListener("click", handleReviewClick);
  $("#ex-review").addEventListener("change", handleReviewChange);
  $("#ex-event-detail").addEventListener("click", e => {
    const seek = e.target.closest("[data-seek-side]");
    if (seek) { if (S.workspaceMode !== "video") setWorkspaceMode("video"); if (S.evidenceMode === "rgb") setEvidenceMode("overlay"); seekSide(seek.dataset.seekSide, Number(seek.dataset.frame), true); }
    const rel = e.target.closest("[data-related-eidx]");
    if (rel) { const idx = Number(rel.dataset.relatedEidx); if (Number.isInteger(idx)) selectEvent(idx, { jump: true }); }
  });
}

function openScene(sceneId) {
  const scene = sceneInfo(sceneId); if (!scene) return;
  const wasPopulated = S.explorerPopulated;
  S.sceneId = sceneId;
  const pairs = pairsForScene(sceneId);
  if (!S.pairId || !pairs.some(p => p.scene_pair_id === S.pairId)) S.pairId = pairs[0]?.scene_pair_id || null;
  if (!S.explorerBuilt) initExplorer();
  setView("explorer");
  if (wasPopulated) enterPair(S.pairId);
}
function openPair(pairId) {
  const p = getPair(pairId); if (!p) return;
  S.sceneId = p.scene_id; S.pairId = pairId; enterPair(pairId);
}
function enterPair(pairId) {
  const pair = getPair(pairId); if (!pair) return;
  S.explorerPopulated = true;
  S.pairId = pairId; S.sceneId = pair.scene_id;
  S.eventIdx = 0; S.contextObjId = null; S.groupId = null;
  S.layoutView = null; S.layoutFit = "scene"; S.layoutSide = "before";
  S.trajView = null; S.trajFit = "scene";
  S.typeFilter = "all"; S.evidenceMode = "overlay"; S.workspaceMode = "video"; S.showOrdinary = false;
  $$("#ex-evidence-mode button").forEach(b => b.classList.toggle("active", b.dataset.emode === "overlay"));
  $$("#ex-side-toggle button").forEach(b => b.classList.toggle("active", b.dataset.lside === "before"));
  pauseBoth();
  loadPairVideos(pair);
  refreshExplorerRail();
  refreshPairHeader();
  renderEventCards();
  renderEventDetail();
  renderLocalGroup();
  renderReview();
  renderTypeFilterUI();
  if ((pair.events || []).length) selectEvent(0, { jump: true, preserveGroup: true }); else { S.eventIdx = -1; renderEventDetail(); renderLocalGroup(); }
  setWorkspaceMode("video", true);
}
function refreshExplorerRail() {
  const scenes = S.data.scene_index || [];
  $("#ex-scene-list").innerHTML = scenes.map(sc => {
    const ps = pairsForScene(sc.scene_id);
    return `<button class="side-item ${sc.scene_id === S.sceneId ? "active" : ""}" data-scene="${esc(sc.scene_id)}"><span class="name">Scene ${esc(sc.scene_id)}</span><span class="meta">${ps.length} pairs · ${sc.state_count} states</span></button>`;
  }).join("");
  const pair = getPair(S.pairId); const pairs = pair ? pairsForScene(pair.scene_id) : [];
  $("#ex-pair-list").innerHTML = pairs.map(p => {
    const dot = reviewDotClass(p.scene_pair_id);
    return `<button class="side-item ${p.scene_pair_id === S.pairId ? "active" : ""}" data-pair="${esc(p.scene_pair_id)}"><span class="row"><span class="name">${esc(pairShort(p.scene_pair_id))} · ${esc(stateIndexLabel(p.state_a_id))} → ${esc(stateIndexLabel(p.state_b_id))}</span>${dot ? `<span class="review-dot ${dot}"></span>` : ""}</span><span class="meta">${p.event_count} events · ${p.affected_object_count} objects</span></button>`;
  }).join("");
  renderTypeFilterUI();
}
function renderTypeFilterUI() {
  const pair = getPair(S.pairId); if (!pair) return;
  const counts = { all: (pair.events || []).length };
  for (const t of TYPE_ORDER) counts[t] = (pair.events || []).filter(e => eventType(e) === t).length;
  const items = [["all", "All changes"], ...TYPE_ORDER.map(t => [t, TYPE_META[t].label])];
  $("#ex-type-filter").innerHTML = items.map(([t, label]) => {
    const sw = t === "all" ? "#64748b" : TYPE_META[t].color;
    return `<button class="filter-btn ${S.typeFilter === t ? "active" : ""}" data-type="${t}"><span><span class="sw" style="background:${sw}"></span>${esc(label)}</span><span class="muted">${counts[t]}</span></button>`;
  }).join("");
  $("#ex-type-chips").innerHTML = items.map(([t, label]) => `<button class="chip ${S.typeFilter === t ? "active" : ""}" data-type="${t}">${esc(t === "all" ? "All" : TYPE_SHORT[t])} · ${counts[t]}</button>`).join("");
}
function refreshPairHeader() {
  const pair = getPair(S.pairId); if (!pair) return;
  const stA = getState(pair.state_a_id), stB = getState(pair.state_b_id);
  const framesA = stA?.trajectory_frames || 0, framesB = stB?.trajectory_frames || 0;
  const rev = getPairReview(pair.scene_pair_id);
  const revLabel = REVIEW_STATUS[rev.status] || cap(rev.status);
  const real = pairIsReal(pair);
  const vis = pair.render_real?.event_visibility ? Object.values(pair.render_real.event_visibility) : [];
  const validCount = vis.filter(x => x.event_visibility_status === "render_validated").length;
  $("#ex-pair-head").innerHTML = `
    <div class="pair-title">
      <h2>Scene ${esc(pair.scene_id)} · ${esc(pairShort(pair.scene_pair_id))}</h2>
      <div class="pair-sub">
        <span>${esc(stateIndexLabel(pair.state_a_id))} → ${esc(stateIndexLabel(pair.state_b_id))}</span>
        <span>· ${pair.event_count} events / ${pair.affected_object_count} affected objects</span>
        <span>· ${real ? `Real render · ${framesA} / ${framesB} frames` : "Offline preview"}</span>
        ${real && vis.length ? `<span>· ${validCount}/${vis.length} events visually validated</span>` : ""}
      </div>
    </div>
    <div class="pair-actions">
      <span class="status-lite ${esc(rev.status)}">Review: ${esc(revLabel)}</span>
      <button class="btn small" id="ex-jump-review">Open review</button>
    </div>`;
  const jb = $("#ex-jump-review"); if (jb) jb.onclick = () => { const el = $("#ex-review"); if (el) el.scrollIntoView({ block: "start", behavior: "smooth" }); };
}
function setTypeFilter(type) {
  S.typeFilter = type || "all";
  renderTypeFilterUI();
  const visible = visibleEventIndices();
  if (S.eventIdx >= 0 && !visible.includes(S.eventIdx)) {
    S.contextObjId = null; S.groupId = null;
    if (visible.length) selectEvent(visible[0], { jump: false });
    else { S.eventIdx = -1; renderEventDetail(); renderLocalGroup(); }
  }
  renderEventCards();
  if (S.workspaceMode === "layout") drawLayout();
  if (S.workspaceMode === "trajectory") drawTrajectory();
}
function visibleEventIndices() {
  const pair = getPair(S.pairId); if (!pair) return [];
  const out = [];
  (pair.events || []).forEach((ev, i) => { if (S.typeFilter === "all" || eventType(ev) === S.typeFilter) out.push(i); });
  return out;
}
function renderEventCards() {
  const pair = getPair(S.pairId); if (!pair) return;
  const idxs = visibleEventIndices();
  const sub = $("#ex-event-sub"); if (sub) sub.textContent = `${idxs.length} of ${pair.events.length} events shown${S.typeFilter !== "all" ? ` · ${TYPE_SHORT[S.typeFilter]}` : ""} · select a card to inspect evidence and local context`;
  const box = $("#ex-event-cards");
  if (!idxs.length) { box.innerHTML = `<div class="empty">No events for this change type.</div>`; return; }
  box.innerHTML = idxs.map(i => {
    const ev = pair.events[i]; const ct = eventType(ev);
    const active = i === S.eventIdx;
    const sid = ev.after_object_id ?? ev.before_object_id;
    const tpl = ev.after_template || ev.before_template;
    const im = objectImage(pair.scene_id, sid, tpl);
    const hasReal = !!realObjectUrl(pair.scene_id, sid);
    const st = eventStatus(ev);
    return `<button class="event-card ${active ? "active" : ""}" data-eidx="${i}" data-type="${esc(ct)}">
      <span class="stripe"></span>
      <span class="event-thumb ${hasReal ? "" : "asset"}">${im.url ? `<img src="${esc(im.url)}" loading="lazy" decoding="async" alt="${esc(eventNaturalTitle(ev))}" title="${hasReal ? "Real rendered object crop" : "Offline asset preview (not rendered RGB)"}">${hasReal ? '<span class="real-dot"></span>' : '<span class="asset-flag">Asset</span>'}` : `<span class="thumb-fallback">Asset preview</span>`}</span>
      <span class="event-info">
        <span class="event-title">${esc(eventNaturalTitle(ev))}</span>
        <span class="event-sub">${esc(eventSubtitle(ev))}</span>
        <span class="event-badges">${typeTag(ct)}<span class="tag nodot ${st.key}" title="${esc(st.full)}">${esc(st.label)}</span></span>
      </span>
    </button>`;
  }).join("");
}
function selectEvent(idx, opts = {}) {
  const pair = getPair(S.pairId); if (!pair || !(pair.events || []).length) return;
  if (idx < 0 || idx >= pair.events.length) return;
  S.eventIdx = idx;
  if (!opts.preserveGroup) { S.contextObjId = null; S.groupId = null; }
  if (opts.jump !== false) {
    if (S.workspaceMode !== "video") setWorkspaceMode("video", true);
    if (S.evidenceMode === "rgb") setEvidenceMode("overlay");
    jumpVideosToEvent();
  } else updateVideoStillBoth();
  updateActiveEventCards();
  renderEventDetail();
  renderLocalGroup();
  if (S.workspaceMode === "layout") drawLayout();
  if (S.workspaceMode === "trajectory") drawTrajectory();
}
function updateActiveEventCards() { $$("#ex-event-cards .event-card").forEach(c => c.classList.toggle("active", Number(c.dataset.eidx) === S.eventIdx)); }

/* ---------------- video management ---------------- */
function loadPairVideos(pair) {
  ["before", "after"].forEach(side => {
    const st = getState(side === "before" ? pair.state_a_id : pair.state_b_id);
    const v = videoEls[side]; if (!v) return;
    v.pause(); v.preload = "metadata"; v.removeAttribute("src"); v.load();
    videoMeta[side] = { frames: Number(st?.trajectory_frames || 0), stateId: st?.state_id || null, video: st?.render_real?.video || null, pendingSeek: null, ready: false, failed: false };
    const sl = $("#slider-" + side); if (sl) { sl.max = Math.max(0, (videoMeta[side].frames || 1) - 1); sl.value = 0; }
    const stateLabel = $("#vp-state-" + side); if (stateLabel) stateLabel.textContent = `${stateIndexLabel(st?.state_id)} · ${videoMeta[side].frames} frames · ${fmtDuration(videoMeta[side].frames)}`;
    const ph = $("#vp-placeholder-" + side);
    if (videoMeta[side].video) { if (ph) ph.classList.add("hidden"); v.src = videoMeta[side].video; v.load(); }
    else { if (ph) { ph.classList.remove("hidden"); ph.textContent = "Offline Preview — no real Visit video available"; } }
    S.currentFrames[side] = 0;
    updateVideoLabels(side);
    updateVideoPlaceholder(side);
    const vis = $("#vp-vis-" + side); if (vis) vis.textContent = st?.trajectory_index !== undefined ? `trajectory ${st.trajectory_index}` : "";
    const stImg = stillEls[side]; if (stImg) { stImg.classList.add("hidden"); stImg.removeAttribute("src"); }
    if (v) v.classList.remove("hidden");
    $("#vp-mode-" + side)?.classList.add("hidden");
    $("#vp-absent-" + side)?.classList.add("hidden");
  });
  updateSyncPlayLabel();
  updateWorkspaceNote();
  ["before", "after"].forEach(side => { updateVideoStill(side); updateOverlaySide(side); });
}
function updateVideoPlaceholder(side) {
  const ph = $("#vp-placeholder-" + side); if (!ph) return;
  if (!videoMeta[side].video) { ph.classList.remove("hidden"); ph.textContent = "Offline Preview — no real Visit video available"; }
  else if (videoMeta[side].failed) { ph.classList.remove("hidden"); ph.textContent = "Video failed to load"; }
  else ph.classList.add("hidden");
}
function updateVideoLabels(side) {
  const frames = videoMeta[side].frames || 0;
  const f = Math.min(Math.max(0, Math.round(S.currentFrames[side] || 0)), Math.max(0, frames - 1));
  const fl = $("#frame-label-" + side); if (fl) fl.textContent = frames ? `Frame ${f} / ${Math.max(0, frames - 1)} · ${(f / FPS).toFixed(2)}s` : "Frame — / —";
  const sl = $("#slider-" + side); if (sl && document.activeElement !== sl) sl.value = f;
  const play = $(`#ex-video-panel [data-play="${side}"]`);
  if (play) play.textContent = videoEls[side] && !videoEls[side].paused ? "Pause" : "Play";
}
function frameFromVideo(side) {
  const v = videoEls[side]; const frames = videoMeta[side].frames || 0;
  if (!v || !frames || !Number.isFinite(v.currentTime)) return S.currentFrames[side] || 0;
  return Math.min(frames - 1, Math.max(0, Math.floor(v.currentTime * FPS + 1e-6)));
}
function onVideoTime(side) {
  S.currentFrames[side] = frameFromVideo(side);
  updateVideoLabels(side);
  updateOverlaySide(side);
  if (S.workspaceMode === "trajectory") drawTrajectory();
}
function ensureOverlayLoop() { if (!overlayRaf) overlayRaf = requestAnimationFrame(overlayLoop); }
function overlayLoop() {
  overlayRaf = null;
  let any = false;
  ["before", "after"].forEach(side => {
    const v = videoEls[side];
    if (v && !v.paused && !v.ended && !v.seeking) {
      any = true;
      const f = frameFromVideo(side);
      if (f !== S.currentFrames[side]) {
        S.currentFrames[side] = f;
        updateVideoLabels(side);
        updateOverlaySide(side);
        if (S.workspaceMode === "trajectory") drawTrajectory();
      }
    }
  });
  if (any) overlayRaf = requestAnimationFrame(overlayLoop);
}
function seekSide(side, frame, pause = true) {
  const frames = videoMeta[side].frames || 0;
  const f = Math.min(Math.max(0, Number(frame || 0)), Math.max(0, frames - 1));
  S.currentFrames[side] = f;
  const v = videoEls[side]; if (!v) return;
  if (pause) { try { v.pause(); } catch (e) {} updatePlayLabels(); }
  if (videoMeta[side].ready) {
    // seek to the middle of the frame interval so the decoder lands exactly on frame f
    const t = Math.min(Math.max(0, (f + 0.25) / FPS), Math.max(0, (v.duration || frames / FPS) - 0.001));
    try { v.currentTime = t; } catch (e) {}
  } else videoMeta[side].pendingSeek = f;
  updateVideoLabels(side);
  updateOverlaySide(side);
  if (S.workspaceMode === "trajectory") drawTrajectory();
}
function pauseSide(side) { const v = videoEls[side]; if (v && !v.paused) { try { v.pause(); } catch (e) {} } updatePlayLabels(); }
function pauseBoth() { ["before", "after"].forEach(side => { const v = videoEls[side]; if (v && !v.paused) { try { v.pause(); } catch (e) {} } }); updatePlayLabels(); }
function updatePlayLabels() {
  ["before", "after"].forEach(side => { const b = $(`#ex-video-panel [data-play="${side}"]`); if (b) b.textContent = videoEls[side] && !videoEls[side].paused ? "Pause" : "Play"; });
  updateSyncPlayLabel();
}
function updateSyncPlayLabel() { const b = $("#ex-sync-play"); if (!b) return; const anyPlaying = ["before", "after"].some(side => videoEls[side] && !videoEls[side].paused); b.textContent = anyPlaying ? "Pause both" : "Play both"; }
function togglePlaySide(side) {
  if (S.workspaceMode !== "video") setWorkspaceMode("video");
  const v = videoEls[side]; if (!v || !videoMeta[side].video) { toast("No real video available for this visit"); return; }
  if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => toast("Playback could not start")); } else v.pause();
  setTimeout(updatePlayLabels, 50);
}
function toggleSyncPlay() {
  const anyPlaying = ["before", "after"].some(side => videoEls[side] && !videoEls[side].paused);
  if (anyPlaying) { pauseBoth(); return; }
  if (S.workspaceMode !== "video") setWorkspaceMode("video");
  ensureOverlayLoop();
  ["before", "after"].forEach(side => { const v = videoEls[side]; if (v && videoMeta[side].video) { const p = v.play(); if (p && p.catch) p.catch(() => {}); } });
  setTimeout(updatePlayLabels, 50);
}
function requestFullscreenSide(side) { const pane = $(`.video-pane[data-side="${side}"]`); if (!pane) return; if (pane.requestFullscreen) pane.requestFullscreen().catch(() => toast("Fullscreen unavailable")); else toast("Fullscreen unavailable"); }
function setEvidenceMode(mode) {
  if (!["rgb", "overlay", "mask"].includes(mode)) mode = "overlay";
  S.evidenceMode = mode;
  $$("#ex-evidence-mode button").forEach(b => b.classList.toggle("active", b.dataset.emode === mode));
  ["before", "after"].forEach(side => { updateVideoStill(side); updateOverlaySide(side); });
  updateWorkspaceNote();
}
function updateVideoStillBoth() { ["before", "after"].forEach(side => { updateVideoStill(side); updateOverlaySide(side); }); }
function updateVideoStill(side) {
  const pair = getPair(S.pairId); const ev = pair?.events?.[S.eventIdx];
  const st = stillEls[side], v = videoEls[side]; if (!pair || !st || !v) return;
  const hasVideo = !!videoMeta[side].video && !videoMeta[side].failed;
  if (hasVideo) { v.classList.remove("hidden"); st.classList.add("hidden"); st.removeAttribute("src"); return; }
  const media = ev ? eventRealMedia(ev, pair) : null;
  const sideMedia = media ? media[side] : null;
  const pm = pairMedia(pair) ? pairMedia(pair)[side] : null;
  let rel = null;
  if (sideMedia) rel = sideMedia.rgb || sideMedia.event_overlay || null;
  else if (pm) rel = pm.rgb || null;
  if (rel) { st.src = realUrl(rel); st.classList.remove("hidden"); } else { st.removeAttribute("src"); st.classList.add("hidden"); }
  v.classList.add("hidden");
}
function trackerFrameMap(meta) {
  const tid = meta.track_id;
  if (!trackFrameMaps[tid]) {
    const m = new Map(); const fr = meta.frames || [];
    for (let i = 0; i < fr.length; i++) m.set(Number(fr[i]), i);
    trackFrameMaps[tid] = m;
  }
  return trackFrameMaps[tid];
}
function trackSprite(meta, side) {
  const tid = meta.track_id;
  if (!trackImages[tid]) {
    const img = new Image();
    const rec = { img, loaded: false, failed: false };
    rec.onload = () => { rec.loaded = true; updateOverlaySide(side); };
    rec.onerror = () => { rec.failed = true; };
    img.onload = rec.onload; img.onerror = rec.onerror;
    img.src = realUrl(meta.sprite);
    trackImages[tid] = rec;
  }
  return trackImages[tid];
}
function motionTrackFor(ev, side, pair) {
  if (!ev) return null;
  const media = eventRealMedia(ev, pair);
  const sm = media ? media[side] : null;
  const refs = (S.motionData && S.motionData.side_refs) ? S.motionData.side_refs[ev.event_id] : null;
  const tid = (refs && refs[side]) || (sm ? sm.motion_track_id : null);
  if (!tid) return null;
  const tracks = (S.motionData && S.motionData.tracks) || S.data.motion_tracks || {};
  return tracks[tid] || null;
}
function eventTargetLabel(ev, side, pair) {
  if (!ev) return "Target";
  const rv = eventVisibility(ev, pair) || {};
  if (eventType(ev) === "state_change") {
    if (ev.change_subtype) return cap(String(ev.change_subtype).replace(/_/g, " "));
    let pk = rv.sides?.[side]?.part_key || ev.part_key || ev.part_template || ev.part_object_id || "articulated part";
    pk = String(pk).includes("__") ? String(pk).split("__").pop() : String(pk);
    return cap(pk.replace(/_/g, " "));
  }
  const obj = eventObjectInfo(ev, side);
  if (obj) return objNameFromObj(obj);
  return cap(ev[side + "_category"] || ev[side + "_translation"] || "Target");
}
function updateOverlaySide(side) {
  const pair = getPair(S.pairId); const ev = pair?.events?.[S.eventIdx];
  const canvas = overlayCanvas[side]; const ctx = overlayCtx[side];
  const modeBadge = $("#vp-mode-" + side), absentBadge = $("#vp-absent-" + side), targetBadge = $("#vp-target-" + side);
  if (!canvas || !ctx) return;
  const mode = S.evidenceMode;
  if (mode === "rgb") {
    canvas.classList.add("hidden");
    if (modeBadge) modeBadge.classList.add("hidden");
    if (targetBadge) targetBadge.classList.add("hidden");
    if (absentBadge) absentBadge.classList.add("hidden");
    return;
  }
  canvas.classList.remove("hidden");
  ctx.clearRect(0, 0, 512, 512);
  const f = Math.round(Number(S.currentFrames[side] || 0));
  const media = ev ? eventRealMedia(ev, pair) : null;
  const sideMedia = media ? media[side] : null;
  const rv = ev ? eventVisibility(ev, pair) : null;
  const info = ev && rv ? sideStatusInfo(rv, side) : { key: "pending", label: "No event selected", full: "" };
  const meta = ev ? motionTrackFor(ev, side, pair) : null;
  const label = eventTargetLabel(ev, side, pair);
  const color = ev ? (TYPE_META[eventType(ev)]?.color || "#ff9f1c") : "#ff9f1c";
  let cell = -1, bbox = null, visibleHere = false, spriteRec = null;
  if (meta) {
    const fm = trackerFrameMap(meta);
    if (fm.has(f)) { cell = fm.get(f); bbox = meta.bboxes?.[cell] || null; visibleHere = !!bbox; }
    spriteRec = trackSprite(meta, side);
  }
  if (mode === "mask") { ctx.fillStyle = "#06101c"; ctx.fillRect(0, 0, 512, 512); }
  const evFrame = sideMedia ? sideMedia.frame_index : null;
  const isKeyframe = evFrame !== null && evFrame !== undefined && Number(evFrame) === f;
  if (visibleHere && bbox) {
    const [x0, y0, x1, y1] = bbox;
    if (cell >= 0 && spriteRec && spriteRec.loaded) {
      if (!tintCanvas) { tintCanvas = document.createElement("canvas"); tintCanvas.width = 128; tintCanvas.height = 128; }
      const tctx = tintCanvas.getContext("2d");
      const cellSize = Number(meta.cell || 128); const cols = Number(meta.cols || 16);
      const sx = (cell % cols) * cellSize; const sy = Math.floor(cell / cols) * cellSize;
      tctx.clearRect(0, 0, 128, 128);
      tctx.globalCompositeOperation = "source-over";
      tctx.drawImage(spriteRec.img, sx, sy, cellSize, cellSize, 0, 0, 128, 128);
      tctx.globalCompositeOperation = "source-in";
      tctx.fillStyle = color; tctx.fillRect(0, 0, 128, 128);
      tctx.globalCompositeOperation = "source-over";
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = mode === "mask" ? 0.96 : 0.46;
      ctx.drawImage(tintCanvas, 0, 0, 512, 512);
      ctx.restore();
    }
    ctx.save();
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(0,0,0,0.88)"; ctx.lineWidth = 6;
    ctx.strokeRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
    ctx.strokeStyle = color; ctx.lineWidth = 3;
    ctx.strokeRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
    const txt = `${label} · f${f}`;
    ctx.font = "600 15px -apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif";
    const tw = ctx.measureText(txt).width;
    const ly = y0 > 24 ? y0 - 22 : Math.min(512 - 22, y0 + 4);
    const lx = Math.max(2, Math.min(512 - tw - 14, x0));
    ctx.fillStyle = color; ctx.fillRect(lx, ly, tw + 12, 20);
    ctx.fillStyle = "#ffffff"; ctx.textBaseline = "middle"; ctx.fillText(txt, lx + 6, ly + 10);
    ctx.restore();
  } else if (!ev || info.key === "occluded" || info.key === "pending" || info.key === "absent") {
    // no target mask on this frame; no fabricated shape
  }
  if (modeBadge) {
    const tag = mode === "mask" ? "Mask" : "Overlay";
    modeBadge.textContent = isKeyframe ? `${tag} · evidence keyframe f${f}` : `${tag} · frame ${f}`;
    modeBadge.classList.remove("hidden");
  }
  if (absentBadge) {
    absentBadge.classList.toggle("hidden", info.key !== "absent");
    if (info.key === "absent") absentBadge.textContent = isKeyframe ? `Comparison keyframe f${f} — target absent` : "Target absent in this visit";
  }
  if (targetBadge) {
    targetBadge.classList.remove("hidden");
    let txt;
    if (!ev) txt = "Select a change event to highlight its target";
    else if (info.key === "absent") txt = `Target absent — no mask fabricated`;
    else if (info.key === "occluded" || info.key === "pending") txt = `Target present · not observed in rendered masks`;
    else if (info.key === "insufficient") txt = `Insufficient visible target frames`;
    else if (!meta) txt = `${label} · motion track unavailable`;
    else if (visibleHere) txt = `${label} · target visible`;
    else txt = `${label} · not visible at f${f} · visible f${meta.first_frame}–f${meta.last_frame} (${meta.visible_frame_count} frames)`;
    targetBadge.textContent = txt;
    targetBadge.style.borderLeftColor = color;
  }
}
function updateWorkspaceNote() {
  const note = $("#ex-workspace-note"); if (!note) return;
  if (S.workspaceMode === "video") {
    const modeText = S.evidenceMode === "rgb"
      ? "Clean RGB video (no target overlay)."
      : S.evidenceMode === "mask"
        ? "Mask view: selected change target's rendered 2D mask and 2D box, synced to the video timeline."
        : "Overlay: selected change target's rendered 2D mask + 2D box are drawn on the video at every frame (absent visits are labeled, never fabricated).";
    note.textContent = `${modeText} Visit 0 and Visit 1 use different complete official trajectories; equal time indices are not spatially aligned by default.`;
  } else if (S.workspaceMode === "layout") note.textContent = "Layout is offline top-down scene geometry (not rendered RGB). Use wheel to zoom, drag to pan, or fit to the selected local group.";
  else note.textContent = "Trajectory view uses offline top-down coordinates. Blue = Visit 0, orange = Visit 1; relation lines only use events with real co-visible visual evidence.";
}
function jumpVideosToEvent(forceMatched = false) {
  const pair = getPair(S.pairId); if (!pair) return;
  const ev = pair.events?.[S.eventIdx]; if (!ev) return;
  const rv = eventVisibility(ev, pair) || {};
  const media = eventRealMedia(ev, pair);
  ["before", "after"].forEach(side => {
    const sm = rv.sides?.[side] || {}; const med = media?.[side] || null;
    let frame = med?.frame_index;
    if (frame === null || frame === undefined) frame = sm.best_frame_index ?? sm.best_frame_index_comparison ?? 0;
    seekSide(side, Number(frame), true);
  });
  updateVideoStillBoth();
  if (forceMatched) updateWorkspaceNote();
}
function setWorkspaceMode(mode, silent = false) {
  S.workspaceMode = mode;
  $$("#ex-workspace-tabs button").forEach(b => b.classList.toggle("active", b.dataset.wmode === mode));
  $("#ex-video-panel")?.classList.toggle("hidden", mode !== "video");
  $("#ex-layout-panel")?.classList.toggle("hidden", mode !== "layout");
  $("#ex-traj-panel")?.classList.toggle("hidden", mode !== "trajectory");
  $("#ex-video-tools")?.classList.toggle("hidden", mode !== "video");
  if (mode !== "video") pauseBoth();
  updateWorkspaceNote();
  if (mode === "layout") drawLayout();
  if (mode === "trajectory") drawTrajectory();
}

/* ---------------- local group lookup ---------------- */
function selectedEvent() { const pair = getPair(S.pairId); return pair?.events?.[S.eventIdx] || null; }
function getSelectedContextGroup() {
  const pair = getPair(S.pairId); const ev = selectedEvent();
  if (!pair || !ev) return null;
  const targetIds = [ev.before_object_id, ev.after_object_id].filter(x => x !== null && x !== undefined).map(Number);
  const contexts = (pair.changed_object_contexts || []).filter(c => (c.event_ids || []).includes(ev.event_id) || targetIds.includes(Number(c.object_id)));
  if (!contexts.length) return null;
  let ctx = contexts.find(c => Number(c.object_id) === Number(S.contextObjId));
  if (!ctx) { ctx = contexts.find(c => Number(c.object_id) === Number(ev.after_object_id)) || contexts[0]; S.contextObjId = Number(ctx.object_id); }
  const evCtx = (pair.event_local_contexts || []).find(x => x.event_id === ev.event_id) || {};
  const gids = Array.from(new Set([...(ctx.local_group_ids || []), ...(evCtx.local_group_ids || [])]));
  const reports = (pair.local_group_analysis?.group_reports || []).filter(r => gids.includes(r.group_id));
  if (!reports.length) return { contexts, ctx, gids, reports: [], groupId: gids[0] || null, report: null, groupScene: null };
  const chosen = reports.find(r => r.group_id === S.groupId) || reports.find(r => (r.changed_event_ids || []).includes(ev.event_id) && (r.changed_candidate_ids || []).map(Number).includes(Number(ctx.object_id))) || reports[0];
  S.groupId = chosen.group_id;
  const sceneGroups = (S.data.local_groups?.[pair.scene_id]?.groups) || [];
  const groupScene = sceneGroups.find(g => g.group_id === chosen.group_id) || null;
  return { contexts, ctx, gids, reports, groupId: chosen.group_id, report: chosen, groupScene };
}
function groupBBox(groupInfo) {
  const pair = getPair(S.pairId); if (!pair) return null;
  const ids = new Set();
  if (groupInfo?.report) {
    for (const x of (groupInfo.report.member_ids || [])) ids.add(Number(x));
    for (const x of (groupInfo.report.changed_candidate_ids || [])) ids.add(Number(x));
  } else if (groupInfo?.groupScene) for (const x of (groupInfo.groupScene.member_ids || [])) ids.add(Number(x));
  if (groupInfo?.ctx) {
    ids.add(Number(groupInfo.ctx.object_id));
    for (const k of ["same_category_related", "same_function_related", "spatial_reference_objects", "other_real_related_changed_objects"]) {
      for (const c of (groupInfo.ctx[k] || [])) ids.add(Number(c.object_id));
    }
  }
  const stBefore = getState(pair.state_a_id), stAfter = getState(pair.state_b_id);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const st of [stAfter, stBefore]) {
    if (!st) continue;
    for (const o of st.objects || []) {
      if (!ids.has(Number(o.stable_id)) || !o.bbox_3d) continue;
      minX = Math.min(minX, o.bbox_3d.min[0]); maxX = Math.max(maxX, o.bbox_3d.max[0]);
      minZ = Math.min(minZ, o.bbox_3d.min[2]); maxZ = Math.max(maxZ, o.bbox_3d.max[2]);
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minZ, maxZ };
}

/* ---------------- event detail ---------------- */
function spatialChangeSummary(ev) {
  const list = ev.spatial_relation_changes;
  if (!Array.isArray(list) || !list.length) return "None recorded";
  const parts = [];
  for (const r of list.slice(0, 4)) {
    if (!r || typeof r !== "object") continue;
    const rel = cap(r.relation || ""); const ref = cap(r.reference_category || ""); const change = cap(r.change || "");
    if (rel || ref || change) parts.push(`${change || "Changed"}: ${rel}${ref ? " · " + ref : ""}`.trim());
  }
  if (list.length > 4) parts.push(`+${list.length - 4} more`);
  return parts.join("; ") || "None recorded";
}
function renderObjectSide(ev, side, pair) {
  const rv = eventVisibility(ev, pair) || {};
  const info = sideStatusInfo(rv, side);
  const sid = ev[side + "_object_id"];
  const present = info.key !== "absent";
  const obj = eventObjectInfo(ev, side);
  const name = obj ? objNameFromObj(obj) : cap(ev[side + "_category"] || "Object");
  const frame = rv.sides?.[side]?.best_frame_index ?? rv.sides?.[side]?.best_frame_index_comparison;
  let shot = ""; let metaNote = "";
  if (!present) {
    shot = `<div class="placeholder"><strong>Object Absent</strong><br>Not present in this visit.</div>`;
    metaNote = "Object Absent — no target mask is fabricated.";
  } else if (info.key === "occluded" || info.key === "pending") {
    shot = `<div class="placeholder"><strong>${esc(info.label)}</strong><br>Object exists in this state but is not visible in the rendered masks.</div>`;
    metaNote = info.full;
  } else {
    const im = objectImage(pair.scene_id, sid, ev[side + "_template"]);
    if (im.url && im.isReal) { shot = `<img src="${esc(im.url)}" loading="lazy" decoding="async" alt="Real ${side} object crop" data-zoomable="1" data-caption="${esc(name)} — ${side} real rendered object crop">`; metaNote = "Real rendered object crop"; }
    else if (im.url) { shot = `<img src="${esc(im.url)}" loading="lazy" decoding="async" alt="Offline asset preview" data-zoomable="1" data-caption="${esc(name)} — offline asset preview (not rendered RGB)">`; metaNote = "Asset preview (not a rendered observation)"; }
    else { shot = `<div class="placeholder">No image preview</div>`; metaNote = "No object preview available"; }
  }
  const frames40 = rv.sides?.[side]?.metrics?.frames_area_ge_40px;
  const maxPx = rv.sides?.[side]?.metrics?.max_area_px;
  return `<div class="object-side">
    <div class="object-side-head"><span>${side === "before" ? "Visit 0 · Before" : "Visit 1 · After"}</span><span class="tag nodot ${info.key}">${esc(info.label)}</span></div>
    <div class="object-side-body">
      <div class="object-shot lg">${shot}</div>
      <div class="object-meta">
        <div class="name">${esc(present ? (obj?.display_name || name) : "Object Absent")}</div>
        <div class="line"><span class="muted">${esc(cap(ev[side + "_category"] || (obj?.category || "") || "—"))}</span>${obj?.semantic_role ? `<span class="muted">· ${esc(cap(obj.semantic_role))}</span>` : ""}</div>
        <div class="small muted">${esc(metaNote)}</div>
        ${present ? `<div class="line small muted">${frames40 !== undefined ? `${frames40} frames ≥40 px · max ${intFmt(maxPx)} px` : ""}${frame !== undefined && frame !== null ? ` · ${info.key === "absent" ? "comparison" : "evidence"} frame ${frame}` : ""}</div>` : ""}
        ${frame !== undefined && frame !== null ? `<div><button class="btn small" data-seek-side="${side}" data-frame="${Number(frame)}">View frame in video</button></div>` : ""}
      </div>
    </div>
  </div>`;
}
function evidenceImages(ev, pair) {
  const out = [];
  const media = eventRealMedia(ev, pair);
  const rv = eventVisibility(ev, pair) || {};
  for (const side of ["before", "after"]) {
    const sm = media?.[side]; const smInfo = sideStatusInfo(rv, side);
    const label = side === "before" ? "Before" : "After";
    if (!sm) continue;
    const fi = sm.frame_index ?? "—";
    if (sm.target_absent || smInfo.key === "absent") {
      // Absent role: only its comparison keyframe (no target mask fabricated, no unrelated all-changes overlay).
      if (sm.rgb) out.push({ url: realUrl(sm.rgb), cap: `${label} · comparison keyframe f${fi} — target absent (no mask)` });
      continue;
    }
    if (smInfo.key === "visible") {
      if (sm.part_overlay || sm.event_overlay) out.push({ url: realUrl(sm.part_overlay || sm.event_overlay), cap: `${label} · target overlay · keyframe f${fi}` });
      if (sm.part_mask || sm.event_mask) out.push({ url: realUrl(sm.part_mask || sm.event_mask), cap: `${label} · target mask · keyframe f${fi}` });
      if (!sm.part_overlay && !sm.event_overlay && !sm.part_mask && !sm.event_mask && sm.rgb) out.push({ url: realUrl(sm.rgb), cap: `${label} · keyframe f${fi}` });
    } else {
      // occluded / insufficient: show real frame only, explicitly no target mask.
      if (sm.rgb) out.push({ url: realUrl(sm.rgb), cap: `${label} · keyframe f${fi} — target not observed (no mask fabricated)` });
    }
  }
  return out;
}
function relatedEventsFor(ev, pair) {
  const rels = pair.render_real?.relation_visual || [];
  const out = []; const seen = new Set();
  for (const r of rels) {
    if (!r.visual_evidence || !r.path) continue;
    let otherId = null;
    if (r.event_a === ev.event_id) otherId = r.event_b;
    else if (r.event_b === ev.event_id) otherId = r.event_a;
    if (!otherId || seen.has(otherId)) continue;
    const otherIdx = (pair.events || []).findIndex(e => e.event_id === otherId);
    if (otherIdx < 0) continue;
    const otherEv = pair.events[otherIdx];
    seen.add(otherId);
    out.push({ entry: r, otherIdx, otherEv, otherTitle: eventNaturalTitle(otherEv), otherTypeLabel: TYPE_SHORT[eventType(otherEv)] || eventType(otherEv), relationLabel: "co-visible real evidence" });
  }
  return out;
}
function renderEventDetail() {
  const pair = getPair(S.pairId); const box = $("#ex-event-detail"); if (!box) return;
  const ev = selectedEvent();
  if (!pair || !ev) { box.innerHTML = `<div class="empty">Select a change event to inspect details.</div>`; return; }
  const rv = eventVisibility(ev, pair) || {}; const ex = rv.event_extra || {};
  const ct = eventType(ev); const st = eventStatus(ev, pair);
  const beforeO = eventObjectInfo(ev, "before"), afterO = eventObjectInfo(ev, "after");
  const related = relatedEventsFor(ev, pair);
  const facts = [];
  facts.push({ k: "Change", v: `${TYPE_SHORT[ct]}${ev.change_subtype ? " · " + cap(ev.change_subtype) : ""}` });
  if (ct === "relocation") {
    const d = Number(ev.displacement);
    facts.push({ k: "Position change", v: Number.isFinite(d) ? `Moved ${d.toFixed(2)} m${ex.real_position_change_verified === true ? " · rendered shift verified" : ""}` : "Position changed" });
    facts.push({ k: "Support", v: ev.before_support_id !== null && ev.before_support_id === ev.after_support_id ? "Same support" : (ev.before_support_id !== null || ev.after_support_id !== null ? "Support changed" : "Not recorded") });
  } else if (ct === "replacement") {
    facts.push({ k: "Before → After", v: `${cap(ev.before_category || (beforeO?.category) || "—")} → ${cap(ev.after_category || (afterO?.category) || "—")}` });
    facts.push({ k: "Appearance", v: ex.old_new_visually_distinguishable_real === true ? "Old / new visually distinguishable in renders" : ex.old_new_visually_distinguishable_real === false ? "Old / new not visually distinguishable" : "Distinguishability not verified" });
  } else if (ct === "state_change") {
    facts.push({ k: "State", v: `${cap(ev.before_semantic_state || "—")} → ${cap(ev.after_semantic_state || "—")}` });
    facts.push({ k: "Joint / part", v: `${cap(ev.joint_type || "Articulated")}${ev.part_object_id ? " · moving part" : ""}` });
    const shift = ex.rendered_part_world_centroid_shift_m;
    if (shift !== undefined && shift !== null) facts.push({ k: "Rendered part shift", v: `${Number(shift).toFixed(2)} m world centroid` });
  } else if (ct === "removal") {
    facts.push({ k: "Removed", v: "Present in Visit 0, absent in Visit 1" });
    if (ex.removal_original_location_after_visit_in_frustum_frames !== undefined) facts.push({ k: "Original location coverage", v: `Observed in ${ex.removal_original_location_after_visit_in_frustum_frames} frames of Visit 1` });
  } else if (ct === "addition") facts.push({ k: "Added", v: "Absent in Visit 0, present in Visit 1" });
  facts.push({ k: "Visibility", v: st.full });
  const totalFrames = Math.max(rv.sides?.before?.metrics?.frames_total || 0, rv.sides?.after?.metrics?.frames_total || 0);
  if (totalFrames) facts.push({ k: "Rendered full-visit frames", v: `${intFmt(totalFrames)} frames per visit` });
  facts.push({ k: "Spatial relations", v: spatialChangeSummary(ev) });
  const evImgs = evidenceImages(ev, pair);
  const relatedHtml = related.length ? related.map(r => `<button class="related-event" data-related-eidx="${r.otherIdx}">
      ${r.entry.path ? `<img src="${esc(realUrl(r.entry.path))}" loading="lazy" decoding="async" alt="Real co-visible relation evidence">` : `<span class="related-placeholder muted small">No image</span>`}
      <span><span class="r-title">${esc(r.otherTitle)}</span><span class="r-sub">${esc(r.otherTypeLabel)} · co-visible ${r.entry.co_visible_frames_ge16 ?? 0} frames · ${esc(r.relationLabel)}</span></span>
    </button>`).join("") : `<div class="muted small">No co-visible related events for this event. Ordinary co-occurrence pairs are not shown as relation lines.</div>`;
  box.innerHTML = `
    <div class="event-headline">
      <div><h3>${esc(eventNaturalTitle(ev))}</h3><div class="event-subline">${esc(eventSubtitle(ev))} · ${esc(st.full)}</div></div>
      <div class="event-badges">${typeTag(ct)}<span class="tag nodot ${st.key}">${esc(st.label)}</span></div>
    </div>
    <div class="event-detail-grid">
      <div>
        <div class="object-compare">${renderObjectSide(ev, "before", pair)}${renderObjectSide(ev, "after", pair)}</div>
        <div style="margin-top:14px"><h3 style="margin:0 0 7px;font-size:12.5px">${evImgs.length ? "Real change evidence" : "Real change evidence (unavailable)"}</h3>
          ${evImgs.length ? `<div class="evidence-strip">${evImgs.map(im => `<div class="evidence-card"><img src="${esc(im.url)}" loading="lazy" decoding="async" alt="${esc(im.cap)}" data-zoomable="1" data-caption="${esc(im.cap)}"><div class="cap">${esc(im.cap)}</div></div>`).join("")}</div>` : `<div class="muted small">No rendered evidence image for this event.</div>`}
        </div>
      </div>
      <div>
        <div class="fact-list">${facts.map(f => `<div class="fact"><div class="k">${esc(f.k)}</div><div class="v">${esc(f.v)}</div></div>`).join("")}</div>
        <div style="margin-top:14px"><h3 style="margin:0 0 7px;font-size:12.5px">Related events with real visual evidence</h3>${relatedHtml}</div>
      </div>
    </div>`;
}

/* ---------------- local group rendering ---------------- */
function candidateListFromContext(pair, ctx, catKey) {
  const realCtx = pair.render_real?.changed_object_visibility?.[String(ctx.object_id)];
  const realList = realCtx?.candidates?.[catKey] || [];
  const realMap = new Map(realList.map(x => [Number(x.object_id), x]));
  const offlineList = ctx[catKey] || [];
  return offlineList.map(x => ({ ...x, ...(realMap.get(Number(x.object_id)) || {}), _cat: catKey }));
}
function candidateCardMarkup(sceneId, c, opts = {}) {
  const info = objInfo(sceneId, c.object_id);
  const name = info ? objNameFromObj(info) : cap(c.category || "Object");
  const im = objectImage(sceneId, c.object_id, info?.template_name || null);
  const realReady = opts.realReady;
  const changed = c.changed === true;
  const visible = c.observable_weak === true;
  const co = Number(c.co_visible_frames_ge16 || 0);
  const tags = [changed ? `<span class="micro-tag warn">Changed</span>` : `<span class="micro-tag">Unchanged</span>`];
  if (realReady) {
    tags.push(visible ? `<span class="micro-tag ok">Real visible</span>` : `<span class="micro-tag">Not observed</span>`);
    tags.push(co > 0 ? `<span class="micro-tag ok">Co-visible ${co}f</span>` : `<span class="micro-tag">Co-visible 0f</span>`);
  } else tags.push(`<span class="micro-tag">Potential distractor</span>`);
  if (im.isReal) tags.push(`<span class="micro-tag ok">Real crop</span>`);
  else if (im.url) tags.push(`<span class="micro-tag">Asset preview</span>`);
  const meta = [cap(c.category || info?.category || ""), c.semantic_role ? cap(c.semantic_role) : (info?.semantic_role ? cap(info.semantic_role) : "")].filter(Boolean).join(" · ");
  return `<div class="candidate-card ${opts.dim ? "dim" : ""}">
    <div class="cand-thumb">${im.url ? `<img src="${esc(im.url)}" loading="lazy" decoding="async" alt="${esc(name)}" data-zoomable="1" data-caption="${esc(name)} — ${im.isReal ? "real rendered object crop" : "offline asset preview"}">` : `<span class="thumb-fallback">No preview</span>`}</div>
    <div class="cand-info"><div class="cand-name" title="${esc(name)}">${esc(name)}</div><div class="cand-meta">${esc(meta || "Scene object")}</div><div class="cand-tags">${tags.join("")}</div></div>
  </div>`;
}
function prettyGroupId(gid) { if (!gid) return "Group"; const p = String(gid).split("__").pop(); return p ? p.toUpperCase() : String(gid); }
function renderLocalGroup() {
  const box = $("#ex-local-group"); if (!box) return;
  const pair = getPair(S.pairId); const ev = selectedEvent();
  if (!pair || !ev) { box.innerHTML = `<div class="empty">Select an event to inspect its local group.</div>`; return; }
  const info = getSelectedContextGroup();
  if (!info) { box.innerHTML = `<div class="card" style="box-shadow:none;border:0;padding:0"><h2>Local Group</h2><p class="muted small">No local group context recorded for this event.</p></div>`; return; }
  const { contexts, ctx, reports, report, groupId } = info;
  const realReady = pairIsReal(pair) && !!pair.render_real?.changed_object_visibility?.[String(ctx.object_id)];
  const gv = (pair.render_real?.group_visual_validation || {})[groupId] || null;
  const groupTypes = (report?.complex_scene_types || []).map(t => STAGE_TYPE_LABEL[t] || t);
  const realValid = gv ? gv.visually_valid_group === true : false;
  const contextOptions = contexts.length > 1 ? contexts.map(c => `<option value="${Number(c.object_id)}" ${Number(c.object_id) === Number(ctx.object_id) ? "selected" : ""}>${esc(cap(c.category || (objInfo(pair.scene_id, c.object_id)?.category) || "Object"))}${c.side_existence ? " · " + esc(cap(c.side_existence)) : ""}</option>`).join("") : "";
  const contextsList = contexts.length > 1 ? `<label class="ordinary-toggle">Object <select id="group-context-select">${contextOptions}</select></label>` : "";
  const groupOptions = reports.length > 1 ? reports.map(r => `<option value="${esc(r.group_id)}" ${r.group_id === groupId ? "selected" : ""}>${esc(prettyGroupId(r.group_id))} · ${(r.changed_event_ids || []).length} changed events</option>`).join("") : "";
  const groupSelector = reports.length > 1 ? `<label class="ordinary-toggle">Group <select id="group-select">${groupOptions}</select></label>` : "";
  const sameCat = candidateListFromContext(pair, ctx, "same_category_related");
  const sameFunc = candidateListFromContext(pair, ctx, "same_function_related");
  const otherChanged = candidateListFromContext(pair, ctx, "other_real_related_changed_objects");
  const spatialRefs = candidateListFromContext(pair, ctx, "spatial_reference_objects");
  const ordinary = candidateListFromContext(pair, ctx, "ordinary_context_objects");
  const unchanged = []; const seenUn = new Set();
  for (const arr of [sameCat, sameFunc, spatialRefs, otherChanged]) for (const c of arr) if (c.changed === false && !seenUn.has(Number(c.object_id))) { seenUn.add(Number(c.object_id)); unchanged.push(c); }
  const section = (title, list, note = "") => {
    if (!list.length) return "";
    return `<div class="candidate-section"><h4>${esc(title)} <span class="count">${list.length}${note ? " · " + esc(note) : ""}</span></h4><div class="candidate-grid">${list.map(c => candidateCardMarkup(pair.scene_id, c, { realReady })).join("")}</div></div>`;
  };
  const realImages = pairMedia(pair);
  const beforeImg = realImages?.before?.rgb ? realUrl(realImages.before.rgb) : null;
  const afterImg = realImages?.after?.rgb ? realUrl(realImages.after.rgb) : null;
  const validationBadge = gv ? (realValid ? `<span class="tag nodot visible">Real-valid group</span>` : `<span class="tag nodot insufficient">Offline-only · not visually supported</span>`) : `<span class="tag nodot pending">${realReady ? "Group validation unavailable" : "Offline preview · visibility pending"}</span>`;
  const realStats = gv ? `<span class="muted small">${gv.events_render_validated_count ?? 0}/${(gv.changed_event_ids || []).length} events validated${gv.any_context_co_visible_related ? " · co-visible context" : ""}</span>` : "";
  box.innerHTML = `
    <div class="group-head">
      <div>
        <h2>Local Group <span class="muted" style="font-weight:400">· ${esc(prettyGroupId(groupId))}</span></h2>
        <div class="sub">Related objects around the selected change. Candidates are scene-level evidence, not QA hard negatives.</div>
        <div class="group-meta">${validationBadge}${realStats}${groupTypes.slice(0, 4).map(t => `<span class="chip">${esc(t)}</span>`).join("")}</div>
      </div>
      <div class="group-controls">${contextsList}${groupSelector}<label class="ordinary-toggle"><input type="checkbox" id="show-ordinary" ${S.showOrdinary ? "checked" : ""}> Show ordinary context</label></div>
    </div>
    <div class="local-grid">
      <div>
        <div class="local-real-row">
          <div class="local-real">${beforeImg ? `<img src="${esc(beforeImg)}" loading="lazy" decoding="async" alt="Real Visit 0 keyframe" data-zoomable="1" data-caption="Real Visit 0 keyframe (full scene)">` : `<div class="placeholder">Offline Preview</div>`}<div class="cap">Real Visit 0 keyframe · full scene</div></div>
          <div class="local-real">${afterImg ? `<img src="${esc(afterImg)}" loading="lazy" decoding="async" alt="Real Visit 1 keyframe" data-zoomable="1" data-caption="Real Visit 1 keyframe (full scene)">` : `<div class="placeholder">Offline Preview</div>`}<div class="cap">Real Visit 1 keyframe · full scene</div></div>
        </div>
        <div class="local-canvas-panel"><canvas id="group-canvas" width="980" height="420"></canvas></div>
        <div class="legend-row">
          <span><i class="legend-sw" style="background:#1d4ed8"></i>Selected change</span>
          <span><i class="legend-sw" style="background:#15803d"></i>Same category</span>
          <span><i class="legend-sw" style="background:#0284c7"></i>Same function</span>
          <span><i class="legend-sw" style="background:#b45309"></i>Spatial reference</span>
          <span><i class="legend-sw" style="background:#6d28d9"></i>Other related changed</span>
          <span><i class="legend-sw" style="background:#94a3b8"></i>Unchanged / context</span>
        </div>
      </div>
      <div class="side-facts">
        <div class="fact"><div class="k">Selected changed object</div><div>${esc(cap(ctx.category || objInfo(pair.scene_id, ctx.object_id)?.category || "Object"))} ${ctx.semantic_role ? "· " + esc(cap(ctx.semantic_role)) : ""}</div></div>
        <div class="fact"><div class="k">Local context</div><div>${ctx.full_local_context_member_count ?? (report?.member_ids?.length ?? "—")} objects in local group · ${ctx.effective_related_count ?? ctx.effective_related_object_ids?.length ?? "—"} effective related candidates</div></div>
        <div class="fact"><div class="k">Real visibility</div><div>${gv ? `${gv.contexts_count ?? "—"} changed contexts · ${gv.any_context_co_visible_related ? "co-visible related objects present" : "no co-visible related objects"}` : "Real validation pending"}</div></div>
        <div class="fact"><div class="k">Group types</div><div>${groupTypes.length ? groupTypes.map(t => esc(t)).join(" · ") : "No strict complex type"}</div></div>
        ${ctx.target_isolation ? `<div class="fact"><div class="k">Context note</div><div>Target isolation: no strongly related local object recorded.</div></div>` : ""}
      </div>
    </div>
    ${sameCat.length ? section("Same category", sameCat) : ""}
    ${sameFunc.length ? section("Same function", sameFunc) : ""}
    ${otherChanged.length ? section("Other related changed objects", otherChanged) : ""}
    ${spatialRefs.length ? section("Spatial reference objects", spatialRefs) : ""}
    ${unchanged.length ? section("Unchanged related objects", unchanged) : ""}
    ${!sameCat.length && !sameFunc.length && !otherChanged.length && !spatialRefs.length && !unchanged.length ? `<div class="muted small" style="margin-top:12px">No related local candidates recorded for this object — retained as a basic/background change.</div>` : ""}
    ${ordinary.length ? `<details class="fold ordinary-box" ${S.showOrdinary ? "open" : ""}><summary>Ordinary context objects · ${ordinary.length} (weakened background context)</summary><div class="fold-body"><div class="candidate-grid">${ordinary.map(c => candidateCardMarkup(pair.scene_id, c, { realReady, dim: true })).join("")}</div></div></details>` : ""}
    <p class="note-line">${realReady ? "Real visibility uses rendered instance masks: visible = ≥2 frames with ≥16 px; co-visible = common frames with both masks ≥16 px. Invisible objects are not counted as valid candidates." : "Offline Preview: related objects are shown as potential distractors; real-visibility validation has not been applied."}</p>`;
  requestAnimationFrame(drawGroupCanvas);
}

/* ---------------- review rendering ---------------- */
function ISSUE_LABEL(k) { return (ISSUE_OPTIONS.find(x => x[0] === k) || [k, cap(k)])[1]; }
function renderReview() {
  const pair = getPair(S.pairId); const box = $("#ex-review"); if (!pair || !box) return;
  const rec = getPairReview(pair.scene_pair_id);
  const key = pair.scene_pair_id;
  if (!S.draft[key]) S.draft[key] = { status: rec.status, issues: new Set(rec.issues || []), reviewer: rec.reviewer || "reviewer", comment: rec.comment || "" };
  const d = S.draft[key];
  box.innerHTML = `
    <div class="section-head"><div><h2>Scene Review</h2><div class="sub">Local review record for this pair · saved in browser only; template remains pending</div></div>
      <span class="status-lite ${esc(rec.status)}">Current: ${esc(REVIEW_STATUS[rec.status] || cap(rec.status))}</span></div>
    <div class="review-grid">
      <div>
        <div class="review-status-row" role="group" aria-label="Review status">
          ${Object.entries(REVIEW_STATUS).map(([k, v]) => `<button type="button" class="review-status-btn ${d.status === k ? "active" : ""}" data-status="${k}">${esc(v)}</button>`).join("")}
        </div>
        <div style="margin-top:10px"><div class="small muted">Issue categories (optional)</div><div class="issue-grid">${ISSUE_OPTIONS.map(([k, label]) => `<label class="issue-check"><input type="checkbox" data-issue="${k}" ${d.issues.has(k) ? "checked" : ""}>${esc(label)}</label>`).join("")}</div></div>
        <div class="review-fields">
          <label for="review-reviewer">Reviewer</label><input id="review-reviewer" type="text" value="${esc(d.reviewer)}" placeholder="Reviewer name">
          <label for="review-comment">Notes</label><textarea id="review-comment" placeholder="Notes for scene review: is the change natural? are local distractors sufficient? are events associated? visibility / identity / trajectory issues?">${esc(d.comment)}</textarea>
        </div>
        <div class="review-actions">
          <button class="btn primary" id="review-save">Save review</button>
          <button class="btn" id="review-export">Export JSON</button>
          <label class="btn" style="cursor:pointer">Import JSON<input id="review-import" type="file" accept="application/json,.json" class="sr-only"></label>
          <span class="muted small" id="review-msg">${esc(S.reviewImportMsg || "Human review pending unless explicitly saved locally.")}</span>
        </div>
      </div>
      <div class="review-history">
        <h4>Review history</h4>
        ${rec.history && rec.history.length ? rec.history.slice().reverse().slice(0, 8).map(h => `<div class="history-item"><div class="h-top"><span>${esc(REVIEW_STATUS[h.status] || cap(h.status))}${h.issues?.length ? " · " + h.issues.map(k => esc(ISSUE_LABEL(k))).join(", ") : ""}</span><span>${esc((h.timestamp || "").replace("T", " ").slice(0, 19))}</span></div><div>${esc(h.comment || "—")}${h.reviewer ? ` · ${esc(h.reviewer)}` : ""}</div></div>`).join("") : `<div class="muted small">No saved local review for this pair yet. Default status: Pending.</div>`}
      </div>
    </div>`;
}
function handleReviewChange(e) {
  const pair = getPair(S.pairId); if (!pair) return;
  const key = pair.scene_pair_id;
  if (!S.draft[key]) S.draft[key] = { status: "pending", issues: new Set(), reviewer: "reviewer", comment: "" };
  const d = S.draft[key];
  if (e.target.id === "review-reviewer") d.reviewer = e.target.value;
  if (e.target.id === "review-comment") d.comment = e.target.value;
  if (e.target.matches("input[data-issue]")) { if (e.target.checked) d.issues.add(e.target.dataset.issue); else d.issues.delete(e.target.dataset.issue); }
  if (e.target.id === "review-import") importReviewFile(e.target.files?.[0]);
}
function handleReviewClick(e) {
  const pair = getPair(S.pairId); if (!pair) return;
  const key = pair.scene_pair_id;
  if (!S.draft[key]) S.draft[key] = { status: "pending", issues: new Set(), reviewer: "reviewer", comment: "" };
  const d = S.draft[key];
  const sync = () => {
    const rev = $("#review-reviewer")?.value; const com = $("#review-comment")?.value;
    if (rev !== undefined) d.reviewer = rev.trim() || "reviewer";
    if (com !== undefined) d.comment = com.trim();
  };
  const st = e.target.closest("[data-status]");
  if (st) { sync(); d.status = st.dataset.status; renderReview(); return; }
  if (e.target.id === "review-save") {
    sync();
    const now = new Date().toISOString(); const issues = Array.from(d.issues);
    const rec = getPairReview(pair.scene_pair_id);
    const history = Array.isArray(rec.history) ? rec.history.slice() : [];
    history.push({ status: d.status, issues, reviewer: d.reviewer, comment: d.comment, timestamp: now });
    S.review[pair.scene_pair_id] = { scene_pair_id: pair.scene_pair_id, status: d.status, issues, reviewer: d.reviewer, comment: d.comment, timestamp: now, history: history.slice(-30), source: "local_scene_viewer_localStorage" };
    saveReviews(); S.reviewImportMsg = "Saved locally — this does not modify the review template or auto-accept the scene.";
    renderReview(); refreshPairHeader(); refreshExplorerRail(); toast("Review saved locally");
    return;
  }
  if (e.target.id === "review-export") { exportReviews(); return; }
}
function exportReviews() {
  const payload = { schema_version: "hssd_complex_scene_review_export_redesign_v1", exported_at: new Date().toISOString(), reviews: S.review };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "complex_scene_review_export.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  S.reviewImportMsg = "Exported review JSON."; renderReview();
}
function importReviewFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || "{}"));
      const incoming = parsed.reviews && typeof parsed.reviews === "object" ? parsed.reviews : (parsed && typeof parsed === "object" ? parsed : null);
      if (!incoming) throw new Error("No reviews object");
      let count = 0;
      for (const [pid, rec] of Object.entries(incoming)) {
        if (!rec || typeof rec !== "object") continue;
        S.review[pid] = { scene_pair_id: pid, status: rec.status || "pending", issues: Array.isArray(rec.issues) ? rec.issues : [], reviewer: rec.reviewer || "", comment: rec.comment || "", timestamp: rec.timestamp || new Date().toISOString(), history: Array.isArray(rec.history) ? rec.history : (rec.timestamp ? [{ status: rec.status || "pending", issues: rec.issues || [], reviewer: rec.reviewer || "", comment: rec.comment || "", timestamp: rec.timestamp }] : []), source: rec.source || "imported_json" };
        count++;
      }
      saveReviews(); S.draft = {}; S.reviewImportMsg = `Imported ${count} review records (local only).`;
      renderReview(); refreshPairHeader(); refreshExplorerRail(); toast(`Imported ${count} review records`);
    } catch (err) { S.reviewImportMsg = "Import failed: invalid review JSON."; renderReview(); toast("Import failed"); }
  };
  reader.readAsText(file);
}

/* =====================================================================
   CANVAS LAYOUT / TRAJECTORY / LOCAL GROUP
   ===================================================================== */
function canvasSize(canvas, cssH) {
  const cssW = Math.max(320, Math.floor(canvas.clientWidth || canvas.parentElement?.clientWidth || 900));
  const h = Math.round(cssH || Math.min(560, Math.max(380, cssW * 0.46)));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(h * dpr);
  canvas.style.height = h + "px";
  const ctx = canvas.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: cssW, h };
}
function fitWorldView(bounds, w, h, padding = 34) {
  if (!bounds) return { cx: 0, cz: 0, halfW: 5, halfH: 5 };
  const dx = Math.max(0.4, bounds.maxX - bounds.minX), dz = Math.max(0.4, bounds.maxZ - bounds.minZ);
  const padX = dx * 0.12 + 0.25, padZ = dz * 0.12 + 0.25;
  const cx = (bounds.minX + bounds.maxX) / 2, cz = (bounds.minZ + bounds.maxZ) / 2;
  const halfW = (dx + padX * 2) / 2, halfH = (dz + padZ * 2) / 2;
  const aspect = (w - padding * 2) / Math.max(1, h - padding * 2);
  if (halfW / halfH > aspect) return { cx, cz, halfW, halfH: halfW / aspect };
  return { cx, cz, halfW: halfH * aspect, halfH };
}
function worldToScreen(view, w, h, x, z, pad = 34) { return [pad + ((x - (view.cx - view.halfW)) / (view.halfW * 2)) * (w - pad * 2), pad + ((z - (view.cz - view.halfH)) / (view.halfH * 2)) * (h - pad * 2)]; }
function screenToWorld(view, w, h, sx, sy, pad = 34) { return [(view.cx - view.halfW) + ((sx - pad) / (w - pad * 2)) * view.halfW * 2, (view.cz - view.halfH) + ((sy - pad) / (h - pad * 2)) * view.halfH * 2]; }
function sceneBounds(pair, state, groupMode = false) {
  if (groupMode) { const b = groupBBox(getSelectedContextGroup()); if (b) return b; }
  if (!state) return null;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const o of state.objects || []) {
    if (!o.bbox_3d) continue;
    minX = Math.min(minX, o.bbox_3d.min[0]); maxX = Math.max(maxX, o.bbox_3d.max[0]);
    minZ = Math.min(minZ, o.bbox_3d.min[2]); maxZ = Math.max(maxZ, o.bbox_3d.max[2]);
  }
  return Number.isFinite(minX) ? { minX, maxX, minZ, maxZ } : null;
}
function eventTypeMapForPair(pair) {
  if (S.eventCache && S.eventCache.pid === pair.scene_pair_id) return S.eventCache;
  const before = new Map(), after = new Map();
  (pair.events || []).forEach(ev => {
    const ct = eventType(ev); const bid = ev.before_object_id, aid = ev.after_object_id;
    if (ct === "addition") { if (aid !== null) after.set(Number(aid), ct); }
    else if (ct === "removal") { if (bid !== null) before.set(Number(bid), ct); }
    else if (ct === "relocation" || ct === "replacement") { if (bid !== null) before.set(Number(bid), ct); if (aid !== null) after.set(Number(aid), ct); }
    else if (ct === "state_change") { if (bid !== null) before.set(Number(bid), ct); if (aid !== null) after.set(Number(aid), ct); }
  });
  S.eventCache = { pid: pair.scene_pair_id, before, after };
  return S.eventCache;
}
function drawLayout() {
  const canvas = $("#layout-canvas"); if (!canvas) return;
  const pair = getPair(S.pairId); if (!pair) return;
  const stateId = S.layoutSide === "before" ? pair.state_a_id : pair.state_b_id;
  const state = getState(stateId); if (!state) return;
  const { ctx, w, h } = canvasSize(canvas, Math.min(540, Math.max(380, (canvas.clientWidth || 900) * 0.44)));
  ctx.clearRect(0, 0, w, h); ctx.fillStyle = "#fbfcfe"; ctx.fillRect(0, 0, w, h);
  const bounds = sceneBounds(pair, state, S.layoutFit === "group");
  if (!S.layoutView) S.layoutView = fitWorldView(bounds, w, h);
  const view = S.layoutView;
  const [x0, y0] = worldToScreen(view, w, h, view.cx - view.halfW, view.cz - view.halfH);
  const [x1, y1] = worldToScreen(view, w, h, view.cx + view.halfW, view.cz + view.halfH);
  ctx.strokeStyle = "#e8edf4"; ctx.lineWidth = 1;
  for (let i = 0; i <= 10; i++) { const gx = x0 + (x1 - x0) * i / 10; ctx.beginPath(); ctx.moveTo(gx, y0); ctx.lineTo(gx, y1); ctx.stroke(); const gy = y0 + (y1 - y0) * i / 10; ctx.beginPath(); ctx.moveTo(x0, gy); ctx.lineTo(x1, gy); ctx.stroke(); }
  const tmap = eventTypeMapForPair(pair)[S.layoutSide];
  const selectedEv = selectedEvent();
  const selIds = new Set([selectedEv?.before_object_id, selectedEv?.after_object_id].filter(x => x !== null && x !== undefined).map(Number));
  const groupInfo = getSelectedContextGroup();
  const groupIds = new Set(groupInfo?.report?.member_ids || groupInfo?.groupScene?.member_ids || []);
  const groupObjIds = new Set();
  if (groupInfo?.ctx) for (const k of ["same_category_related", "same_function_related", "spatial_reference_objects", "other_real_related_changed_objects"]) for (const c of (groupInfo.ctx[k] || [])) groupObjIds.add(Number(c.object_id));
  const objs = (state.objects || []).filter(o => o.bbox_3d).slice().sort((a, b) => {
    const sa = selIds.has(Number(a.stable_id)) ? 3 : (tmap.has(Number(a.stable_id)) ? 2 : 1);
    const sb = selIds.has(Number(b.stable_id)) ? 3 : (tmap.has(Number(b.stable_id)) ? 2 : 1);
    return sa - sb;
  });
  for (const o of objs) {
    const sid = Number(o.stable_id); const b = o.bbox_3d;
    const [x, y] = worldToScreen(view, w, h, b.min[0], b.min[2]);
    const [x2, y2] = worldToScreen(view, w, h, b.max[0], b.max[2]);
    const rw = Math.max(1.5, x2 - x), rh = Math.max(1.5, y2 - y);
    const ct = tmap.get(sid); const isChanged = !!ct; const typeOk = S.typeFilter === "all" || S.typeFilter === ct;
    let fill = "#e4eaf2", stroke = "#cfd9e6", alpha = 0.9;
    if (isChanged) { if (typeOk) { fill = TYPE_META[ct].color; alpha = 0.22; stroke = TYPE_META[ct].color; } else { fill = "#edf1f6"; alpha = 0.45; stroke = "#d7dfe9"; } }
    else if (groupIds.has(sid) || groupObjIds.has(sid)) { fill = "#dbe7f7"; stroke = "#a9bfdc"; }
    ctx.globalAlpha = alpha; ctx.fillStyle = fill; ctx.fillRect(x, y, rw, rh); ctx.globalAlpha = 1;
    ctx.strokeStyle = stroke; ctx.lineWidth = isChanged && typeOk ? 1.4 : 0.8; ctx.strokeRect(x, y, rw, rh);
    if (selIds.has(sid)) { ctx.strokeStyle = "#0f2744"; ctx.lineWidth = 2.6; ctx.strokeRect(x - 2, y - 2, rw + 4, rh + 4); }
    if ((isChanged && typeOk) || selIds.has(sid)) {
      ctx.fillStyle = "#15263d"; ctx.font = `${selIds.has(sid) ? "600 " : ""}10px sans-serif`;
      ctx.fillText((o.category || "object").slice(0, 22), x + 2, Math.max(12, y - 3));
    }
  }
  const lg = $("#ex-layout-legend");
  if (lg) lg.innerHTML = `<span class="muted">Offline geometry only — not rendered RGB · ${stateIndexLabel(stateId)} · ${S.layoutFit === "group" ? "fitted to local group" : "scene view"}</span>` + TYPE_ORDER.map(t => `<span><i class="legend-sw" style="background:${TYPE_META[t].color}"></i>${esc(TYPE_SHORT[t])}</span>`).join("") + `<span><i class="legend-sw" style="background:#0f2744"></i>Selected event</span>`;
}
function drawTrajectory() {
  const canvas = $("#traj-canvas"); if (!canvas) return;
  const pair = getPair(S.pairId); if (!pair) return;
  const { ctx, w, h } = canvasSize(canvas, Math.min(540, Math.max(380, (canvas.clientWidth || 900) * 0.44)));
  ctx.clearRect(0, 0, w, h); ctx.fillStyle = "#fbfcfe"; ctx.fillRect(0, 0, w, h);
  const stA = getState(pair.state_a_id), stB = getState(pair.state_b_id);
  const trajPaths = S.data.trajectory_paths?.[pair.scene_id] || {};
  const pathA = trajPaths[String(stA?.trajectory_index ?? 0)] || [];
  const pathB = trajPaths[String(stB?.trajectory_index ?? 1)] || [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const pts of [pathA, pathB]) for (const p of pts) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  const groupInfo = getSelectedContextGroup();
  if (S.trajFit === "group") { const gb = groupBBox(groupInfo); if (gb) { minX = Math.min(minX, gb.minX); maxX = Math.max(maxX, gb.maxX); minZ = Math.min(minZ, gb.minZ); maxZ = Math.max(maxZ, gb.maxZ); } }
  const bounds = { minX, maxX, minZ, maxZ };
  if (!S.trajView) S.trajView = fitWorldView(bounds, w, h);
  const view = S.trajView;
  const [x0, y0] = worldToScreen(view, w, h, view.cx - view.halfW, view.cz - view.halfH);
  const [x1, y1] = worldToScreen(view, w, h, view.cx + view.halfW, view.cz + view.halfH);
  ctx.strokeStyle = "#e8edf4"; ctx.lineWidth = 1;
  for (let i = 0; i <= 10; i++) { const gx = x0 + (x1 - x0) * i / 10; ctx.beginPath(); ctx.moveTo(gx, y0); ctx.lineTo(gx, y1); ctx.stroke(); const gy = y0 + (y1 - y0) * i / 10; ctx.beginPath(); ctx.moveTo(x0, gy); ctx.lineTo(x1, gy); ctx.stroke(); }
  const gb = groupBBox(groupInfo);
  if (gb) {
    const [gx0, gy0] = worldToScreen(view, w, h, gb.minX, gb.minZ);
    const [gx1, gy1] = worldToScreen(view, w, h, gb.maxX, gb.maxZ);
    ctx.save(); ctx.strokeStyle = "#3b82f6"; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.4; ctx.strokeRect(gx0, gy0, gx1 - gx0, gy1 - gy0); ctx.fillStyle = "rgba(59,130,246,.05)"; ctx.fillRect(gx0, gy0, gx1 - gx0, gy1 - gy0); ctx.restore();
    ctx.fillStyle = "#2563eb"; ctx.font = "10px sans-serif"; ctx.fillText("selected local group", gx0 + 3, gy0 - 4);
  }
  const drawPath = (pts, color) => {
    if (!pts.length) return;
    ctx.beginPath(); const step = Math.max(1, Math.floor(pts.length / 2500)); let first = true;
    for (let i = 0; i < pts.length; i += step) { const [sx, sy] = worldToScreen(view, w, h, pts[i][0], pts[i][1]); if (first) { ctx.moveTo(sx, sy); first = false; } else ctx.lineTo(sx, sy); }
    const last = pts[pts.length - 1]; const [ex, ey] = worldToScreen(view, w, h, last[0], last[1]); ctx.lineTo(ex, ey);
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.globalAlpha = .9; ctx.stroke(); ctx.globalAlpha = 1;
  };
  drawPath(pathA, "#2563eb"); drawPath(pathB, "#ea580c");
  const drawMarker = (pts, frame, color, label) => {
    if (!pts.length) return;
    const idx = Math.min(pts.length - 1, Math.max(0, Math.round(frame || 0)));
    const [sx, sy] = worldToScreen(view, w, h, pts[idx][0], pts[idx][1]);
    ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = "#0f172a"; ctx.font = "10px sans-serif"; ctx.fillText(label, sx + 8, sy - 6);
  };
  drawMarker(pathA, S.currentFrames.before, "#2563eb", "Visit 0 camera");
  drawMarker(pathB, S.currentFrames.after, "#ea580c", "Visit 1 camera");
  const selEv = selectedEvent();
  const selCenter = (side) => { if (!selEv) return null; const bbox = selEv[side + "_bbox_3d"]; if (!bbox) return null; return [(bbox.min[0] + bbox.max[0]) / 2, (bbox.min[2] + bbox.max[2]) / 2]; };
  if (selCenter("before")) { const [cx, cy] = selCenter("before"); const [sx, sy] = worldToScreen(view, w, h, cx, cy); ctx.strokeStyle = "#0f2744"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, 5, 0, Math.PI * 2); ctx.stroke(); }
  if (selCenter("after")) { const [cx, cy] = selCenter("after"); const [sx, sy] = worldToScreen(view, w, h, cx, cy); ctx.fillStyle = "#0f2744"; ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2); ctx.fill(); }
  if (S.trajShowRisk) {
    for (const ev of (pair.events || [])) {
      const rv = eventVisibility(ev, pair); if (!rv || rv.event_visibility_status === "render_validated") continue;
      const bbox = ev.after_bbox_3d || ev.before_bbox_3d; if (!bbox) continue;
      const cx = (bbox.min[0] + bbox.max[0]) / 2, cz = (bbox.min[2] + bbox.max[2]) / 2;
      const [sx, sy] = worldToScreen(view, w, h, cx, cz);
      ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2); ctx.fillStyle = rv.event_visibility_status === "occluded" ? "rgba(154,91,6,.75)" : "rgba(82,100,122,.65)"; ctx.fill();
    }
  }
  if (S.trajShowRel && selEv) {
    for (const r of relatedEventsFor(selEv, pair)) {
      const oev = r.otherEv; const c1 = selCenter("after") || selCenter("before");
      const bb2 = oev.after_bbox_3d || oev.before_bbox_3d; if (!bb2 || !c1) continue;
      const c2 = [(bb2.min[0] + bb2.max[0]) / 2, (bb2.min[2] + bb2.max[2]) / 2];
      const [sx1, sy1] = worldToScreen(view, w, h, c1[0], c1[1]); const [sx2, sy2] = worldToScreen(view, w, h, c2[0], c2[1]);
      ctx.save(); ctx.strokeStyle = "#0f2744"; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(sx1, sy1); ctx.lineTo(sx2, sy2); ctx.stroke(); ctx.restore();
      ctx.beginPath(); ctx.arc(sx2, sy2, 4, 0, Math.PI * 2); ctx.fillStyle = TYPE_META[eventType(oev)]?.color || "#334155"; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = "#1e293b"; ctx.font = "10px sans-serif"; ctx.fillText((oev.after_category || oev.before_category || "related").slice(0, 18), sx2 + 6, sy2 - 4);
    }
  }
  const lg = $("#ex-traj-legend");
  if (lg) lg.innerHTML = `<span><i class="legend-sw" style="background:#2563eb"></i>Visit 0 trajectory (${pathA.length} frames)</span><span><i class="legend-sw" style="background:#ea580c"></i>Visit 1 trajectory (${pathB.length} frames)</span><span><i class="legend-sw" style="background:#0f2744"></i>Selected event object</span><span><i class="legend-sw" style="background:#9a5b06"></i>Occluded / limited visual evidence event</span><span class="muted">Relation lines: real co-visible evidence only</span>`;
}
function bindCanvasInteractions(canvas, kind) {
  if (!canvas) return;
  canvas.addEventListener("wheel", e => {
    e.preventDefault();
    const viewState = kind === "layout" ? S.layoutView : S.trajView; if (!viewState) return;
    const rect = canvas.getBoundingClientRect();
    const sx = (e.clientX - rect.left) * (canvas.clientWidth / rect.width);
    const sy = (e.clientY - rect.top) * (canvas.clientHeight / rect.height);
    const w = canvas.clientWidth, h = parseFloat(canvas.style.height) || canvas.clientHeight;
    const [wx, wz] = screenToWorld(viewState, w, h, sx, sy);
    const factor = e.deltaY > 0 ? 1.12 : 0.88;
    viewState.cx = wx + (viewState.cx - wx) * factor; viewState.cz = wz + (viewState.cz - wz) * factor;
    viewState.halfW *= factor; viewState.halfH *= factor;
    if (kind === "layout") { S.layoutFit = "custom"; S.layoutView = viewState; drawLayout(); }
    else { S.trajFit = "custom"; S.trajView = viewState; drawTrajectory(); }
  }, { passive: false });
  canvas.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    const viewState = kind === "layout" ? S.layoutView : S.trajView; if (!viewState) return;
    canvas.setPointerCapture?.(e.pointerId);
    dragState = { kind, x: e.clientX, y: e.clientY, view: { ...viewState } };
    canvas.style.cursor = "grabbing";
  });
  canvas.addEventListener("pointermove", e => {
    if (!dragState || dragState.kind !== kind) return;
    const canvasW = canvas.clientWidth, canvasH = parseFloat(canvas.style.height) || canvas.clientHeight;
    const dx = e.clientX - dragState.x, dy = e.clientY - dragState.y;
    const view = kind === "layout" ? S.layoutView : S.trajView; if (!view) return;
    const availW = Math.max(1, canvasW - 68), availH = Math.max(1, canvasH - 68);
    view.cx = dragState.view.cx - dx / availW * dragState.view.halfW * 2;
    view.cz = dragState.view.cz - dy / availH * dragState.view.halfH * 2;
    view.halfW = dragState.view.halfW; view.halfH = dragState.view.halfH;
    if (kind === "layout") { S.layoutFit = "custom"; S.layoutView = view; drawLayout(); }
    else { S.trajFit = "custom"; S.trajView = view; drawTrajectory(); }
  });
  const endDrag = () => { if (dragState && dragState.kind === kind) { dragState = null; canvas.style.cursor = "grab"; } };
  canvas.addEventListener("pointerup", endDrag); canvas.addEventListener("pointercancel", endDrag); canvas.style.cursor = "grab";
}
function zoomCanvasView(kind, factor) {
  const viewState = kind === "layout" ? S.layoutView : S.trajView; if (!viewState) return;
  viewState.halfW *= factor; viewState.halfH *= factor;
  if (kind === "layout") { S.layoutFit = "custom"; drawLayout(); } else { S.trajFit = "custom"; drawTrajectory(); }
}
function hexA(hex, a) { const h = String(hex).replace("#", ""); if (h.length !== 6) return `rgba(100,116,139,${a})`; return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; }
function drawGroupCanvas() {
  const canvas = $("#group-canvas"); if (!canvas) return;
  const pair = getPair(S.pairId); if (!pair) return;
  const info = getSelectedContextGroup(); if (!info) return;
  const { ctx, w, h } = canvasSize(canvas, 420);
  ctx.clearRect(0, 0, w, h); ctx.fillStyle = "#fbfcfe"; ctx.fillRect(0, 0, w, h);
  const selCtx = info.ctx, report = info.report, groupScene = info.groupScene;
  const memberIds = new Set((report?.member_ids || groupScene?.member_ids || []).map(Number));
  const ordinaryIds = new Set((report?.ordinary_context_member_ids || []).map(Number));
  const catMap = { same_category_related: "#15803d", same_function_related: "#0284c7", spatial_reference_objects: "#b45309", other_real_related_changed_objects: "#6d28d9" };
  const relatedMap = new Map();
  for (const k of Object.keys(catMap)) for (const x of (selCtx[k] || [])) if (!relatedMap.has(Number(x.object_id))) relatedMap.set(Number(x.object_id), k);
  const focusIds = new Set([Number(selCtx.object_id), ...Array.from(relatedMap.keys())]);
  const bounds = groupBBox(info) || sceneBounds(pair, getState(pair.state_a_id), false) || { minX: 0, maxX: 1, minZ: 0, maxZ: 1 };
  const pad = 14, panelGap = 16, panelW = (w - pad * 2 - panelGap) / 2, panelH = h - 38;
  for (const [idx, side] of [[0, "before"], [1, "after"]]) {
    const stId = side === "before" ? pair.state_a_id : pair.state_b_id;
    const st = getState(stId);
    const px = pad + idx * (panelW + panelGap), py = 28;
    ctx.fillStyle = "#f3f6fa"; ctx.strokeStyle = "#dbe3ee"; ctx.lineWidth = 1; ctx.fillRect(px, py, panelW, panelH); ctx.strokeRect(px, py, panelW, panelH);
    ctx.fillStyle = "#15263d"; ctx.font = "600 11px sans-serif"; ctx.fillText(side === "before" ? `Visit 0 · ${stateIndexLabel(stId)}` : `Visit 1 · ${stateIndexLabel(stId)}`, px + 8, 18);
    const view = fitWorldView(bounds, panelW - 8, panelH - 8, 8);
    const mapX = x => px + 4 + ((x - (view.cx - view.halfW)) / (view.halfW * 2)) * (panelW - 8);
    const mapY = z => py + 4 + ((z - (view.cz - view.halfH)) / (view.halfH * 2)) * (panelH - 8);
    for (const o of (st?.objects || [])) {
      if (!o.bbox_3d) continue;
      const sid = Number(o.stable_id);
      const isOrd = ordinaryIds.has(sid) && !memberIds.has(sid) && !focusIds.has(sid);
      if (isOrd && !S.showOrdinary) continue;
      if (!memberIds.has(sid) && !focusIds.has(sid) && !S.showOrdinary) continue;
      const b = o.bbox_3d; const x = mapX(b.min[0]), y = mapY(b.min[2]); const x2 = mapX(b.max[0]), y2 = mapY(b.max[2]);
      const rw = Math.max(2, x2 - x), rh = Math.max(2, y2 - y);
      let fill = "#e3eaf3", stroke = "#cfd9e6", lw = 1; const isSel = sid === Number(selCtx.object_id); const relCat = relatedMap.get(sid);
      if (isSel) { fill = "rgba(29,78,216,.24)"; stroke = "#1d4ed8"; lw = 2.2; }
      else if (relCat) { fill = hexA(catMap[relCat], .22); stroke = catMap[relCat]; lw = 1.8; }
      else if (memberIds.has(sid)) { fill = "rgba(148,163,184,.18)"; stroke = "#94a3b8"; lw = 1; }
      ctx.fillStyle = fill; ctx.fillRect(x, y, rw, rh); ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.strokeRect(x, y, rw, rh);
      if (isSel || relCat || (memberIds.has(sid) && S.showOrdinary && isOrd)) {
        ctx.fillStyle = "#15263d"; ctx.font = `${lw > 1.5 ? "600 " : ""}10px sans-serif`;
        ctx.fillText((o.category || "object").slice(0, 16), x + 2, Math.max(py + 12, y - 3));
      }
    }
  }
  ctx.fillStyle = "#65758b"; ctx.font = "10px sans-serif"; ctx.fillText("Local group auto-fit · offline geometry · labels show selected & related objects" + (S.showOrdinary ? " · ordinary context shown" : " · ordinary context hidden"), pad, h - 8);
}

/* =====================================================================
   COUNTERFACTUALS
   ===================================================================== */
function cfPairs() { return [...(S.data.counterfactual_pairs?.pairs || []), ...(S.data.counterfactual_pairs?.controls || [])]; }
function cfMeta(id) { return cfPairs().find(p => (p.pair_id || p.source_pair_id) === id) || null; }
function cfTypeLabel(t) {
  return ({ same_final_state_different_history: "Same final state · different history", same_initial_state_different_outcome: "Same initial state · different outcome", same_scene_pair_different_language_query: "Language control · same scene pair", same_scene_state_different_camera_trajectory: "No-change trajectory control" })[t] || cap(t || "Counterfactual pair");
}
function cfGroup(id) { return String(id).startsWith("CF_T") ? "Controls · trajectory" : (String(id).startsWith("CF_L") ? "Controls · language" : "Strict counterfactual pairs"); }
function initCounterfactuals() {
  const root = $("#view-counterfactuals");
  root.innerHTML = `<div class="cf-head"><div><h2>Counterfactuals</h2><p>Paired scene states for history / outcome contrasts and diagnostic controls.</p></div><div id="cf-mode-switch" class="segmented"><button data-cfmode="real" class="active">Real images</button><button data-cfmode="layout">Offline layout</button></div></div>
    <div class="cf-tabs" id="cf-tabs"></div>
    <div class="card" id="cf-card"></div>`;
  $("#cf-mode-switch").addEventListener("click", e => { const b = e.target.closest("button[data-cfmode]"); if (b) { S.cfMode = b.dataset.cfmode; $$("#cf-mode-switch button").forEach(x => x.classList.toggle("active", x === b)); renderCFDetail(); } });
  $("#cf-tabs").addEventListener("click", e => { const b = e.target.closest("button[data-cf]"); if (b) { S.cfId = b.dataset.cf; renderCounterfactuals(); } });
}
function renderCounterfactuals() {
  const pairs = cfPairs(); if (!pairs.length) { $("#view-counterfactuals").innerHTML = `<div class="empty">No counterfactual pairs recorded.</div>`; return; }
  if (!pairs.some(p => (p.pair_id || p.source_pair_id) === S.cfId)) S.cfId = pairs[0].pair_id || pairs[0].source_pair_id;
  $("#cf-tabs").innerHTML = pairs.map(p => { const id = p.pair_id || p.source_pair_id; return `<button class="cf-tab ${id === S.cfId ? "active" : ""}" data-cf="${esc(id)}"><span class="t">${esc(id)}</span><span class="s">${esc(cfGroup(id))}</span></button>`; }).join("");
  $$("#cf-mode-switch button").forEach(b => b.classList.toggle("active", b.dataset.cfmode === S.cfMode));
  renderCFDetail();
}
function renderCFDetail() {
  const box = $("#cf-card"); if (!box) return;
  const id = S.cfId; const meta = cfMeta(id) || {};
  const layout = S.data.counterfactual_scene_layouts?.[id] || null;
  const rec = S.data.real_render_stage?.counterfactual_records?.[id] || null;
  const asset = S.data.real_render_stage?.counterfactual_assets?.[id] || null;
  const type = meta.pair_type || layout?.pair_type || rec?.pair_type;
  const isTraj = type === "same_scene_state_different_camera_trajectory";
  const isLang = type === "same_scene_pair_different_language_query";
  const sourceScene = meta.source_scene_id || layout?.source_scene_id || rec?.source_scene_id || "";
  const sharedSides = rec?.shared_state_sides || layout?.shared_state_sides || [];
  const sharedOk = rec?.render_equivalence_verified === true;
  const targetOk = rec?.all_expected_targets_visible_strong_both_visits;
  const noChangeOk = rec?.extra?.no_change_control_valid === true;
  const emptyMaskOk = rec?.extra?.binary_change_mask_empty_verified === true;
  const sceneIdentity = (S.data.real_render_stage?.identity?.records || []).filter(x => String(x.pair_id || "").startsWith(String(sourceScene) + "__"));
  const statusBadges = [];
  if (isTraj) {
    statusBadges.push(`<span class="tag nodot visible">Same state verified</span>`);
    statusBadges.push(`<span class="tag nodot visible">Different full trajectories</span>`);
    statusBadges.push(`<span class="tag nodot ${noChangeOk ? "visible" : "pending"}">No-change control ${noChangeOk ? "valid" : "pending"}</span>`);
    statusBadges.push(`<span class="tag nodot ${emptyMaskOk ? "visible" : "pending"}">Binary change mask ${emptyMaskOk ? "empty" : "pending"}</span>`);
  } else {
    statusBadges.push(`<span class="tag nodot ${sharedOk ? "visible" : "pending"}">Shared State ${sharedOk ? "Verified" : "Pending"}</span>`);
    statusBadges.push(`<span class="tag nodot ${sharedOk ? "visible" : "pending"}">Render Equivalence ${sharedOk ? "Passed" : "Pending"}</span>`);
    if (!isLang && targetOk === false) statusBadges.push(`<span class="tag nodot occluded">Target visual evidence insufficient</span>`);
    else if (!isLang && targetOk === true) statusBadges.push(`<span class="tag nodot visible">Expected targets visible</span>`);
  }
  statusBadges.push(`<span class="tag nodot ${sceneIdentity.length ? "occluded" : "pending"}">Identity Risk: ${sceneIdentity.length ? sceneIdentity.length + " scene records (manual review)" : "none recorded"}</span>`);
  let visualHtml = "";
  const useReal = S.cfMode === "real" && !!asset;
  if (useReal) {
    const imgs = asset.images || {};
    if (isTraj) {
      visualHtml = `<div class="cf-control-grid">
        ${[["A", imgs.member_a_visit, "Control Visit A"], ["B", imgs.member_b_visit, "Control Visit B"]].map(([m, im, label]) => im ? `<div class="cf-panel shared"><div class="cf-img-wrap"><img src="${esc(realUrl(im.file))}" loading="lazy" decoding="async" alt="Real rendered ${label}" data-zoomable="1" data-caption="${label} — real rendered keyframe"><span class="cf-badge">Same state · trajectory ${esc(im.trajectory_index ?? "—")}</span></div><div class="cf-label"><span>${esc(label)}</span><span class="sub">real rendered keyframe · frame ${esc(im.frame_index ?? "—")}</span></div></div>` : "").join("")}
      </div>`;
    } else {
      const order = [["A_state_00", "Member A — Before", "A", "state_00"], ["A_state_01", "Member A — After", "A", "state_01"], ["B_state_00", "Member B — Before", "B", "state_00"], ["B_state_01", "Member B — After", "B", "state_01"]];
      visualHtml = `<div class="cf-grid">${order.map(([key, label, m, side]) => {
        const im = imgs[key]; if (!im) return ""; const isShared = sharedSides.includes(side);
        return `<div class="cf-panel ${isShared ? "shared" : "diff"}"><div class="cf-img-wrap"><img src="${esc(realUrl(im.file))}" loading="lazy" decoding="async" alt="${esc(label)}" data-zoomable="1" data-caption="${esc(label)} — real rendered keyframe"><span class="cf-badge">${isShared ? "Shared state" : "Different side"}</span></div><div class="cf-label"><span>${esc(label)}</span><span class="sub">${isShared ? "shared visit · identical across members" : "member-specific state"} · frame ${esc(im.frame_index ?? "—")}</span></div></div>`;
      }).join("")}</div>`;
    }
  } else if (layout) {
    visualHtml = `<div class="local-canvas-panel"><canvas id="cf-layout-canvas" width="1000" height="620"></canvas></div><p class="note-line">Offline Layout Preview — not rendered RGB. This mode shows frozen scene state geometry; switch to “Real images” for rendered keyframes.</p>`;
  } else {
    visualHtml = `<div class="note-box"><div class="k">Offline layout</div><div>Offline layout geometry is recorded for the four counterfactual pairs and two language controls. This trajectory control has no offline layout; use “Real images” for its rendered keyframes.</div></div>`;
  }
  const memA = layout?.members?.A, memB = layout?.members?.B;
  const objDesc = (member, side, oid) => {
    if (!member || oid === null || oid === undefined) return "—";
    const st = member.states?.[side] || member.states?.state_00 || member.states?.state_01; const o = (st?.objects || []).find(x => Number(x.stable_id) === Number(oid));
    return o ? `${objNameFromObj(o)} (${cap(o.category || "object")})` : `Object ${oid}`;
  };
  const targetA = memA?.expected_target_object_id ?? null, targetB = memB?.expected_target_object_id ?? null;
  const ta = targetA !== null ? objDesc(memA, "state_01", targetA) : "—";
  const tb = targetB !== null ? objDesc(memB, "state_01", targetB) : "—";
  const diffIds = layout?.diff_object_ids_by_state || {};
  const diffNames = [];
  for (const side of ["state_00", "state_01"]) for (const oid of (diffIds[side] || [])) { const nm = objDesc(memA, side, oid); if (nm && !diffNames.includes(nm)) diffNames.push(nm); }
  const notes = [];
  if (isTraj) {
    notes.push({ k: "Control design", v: "Members share an identical scene state but use two different complete official trajectories. Rendered views differ by trajectory; no object-level change events exist." });
    notes.push({ k: "Binary change mask", v: "Empty (all-zero) verified via identical rendered stable_id sets and zero change events." });
  } else if (isLang) {
    notes.push({ k: "Control design", v: "Members share both scene states; the control differs only in reference / language conditions. No QA text is stored in this viewer." });
    notes.push({ k: "Shared state sides", v: sharedSides.length ? sharedSides.join(", ") : "—" });
  } else {
    notes.push({ k: type === "same_final_state_different_history" ? "History contrast" : "Outcome contrast", v: type === "same_final_state_different_history" ? "Both members reach the same final state through different histories." : "Both members start from the same initial state and diverge to different outcomes." });
    notes.push({ k: "Shared state sides", v: sharedSides.length ? sharedSides.join(", ") : "—" });
  }
  if (!isTraj && targetOk === false) notes.push({ k: "Visual evidence warning", v: "Expected target(s) were not observed in rendered instance masks on both visits (occluded / zero mask pixels). Shared-state equivalence is verified, but target visual evidence is insufficient.", warn: true });
  if (diffNames.length) notes.push({ k: "Member differences", v: diffNames.slice(0, 6).join("; ") + (diffNames.length > 6 ? ` (+${diffNames.length - 6})` : "") });
  box.innerHTML = `
    <div class="section-head"><div><h2>${esc(id)} · ${esc(cfTypeLabel(type))}</h2><div class="sub">Source scene ${esc(sourceScene)} · ${esc(cfGroup(id))}</div></div>
      <div class="cf-summary">${statusBadges.join("")}</div></div>
    ${visualHtml}
    <div class="cf-notes">${notes.map(n => `<div class="note-box ${n.warn ? "warn" : ""}"><div class="k">${esc(n.k)}</div><div>${esc(n.v)}</div></div>`).join("")}</div>
    ${!isTraj ? `<div class="cf-notes"><div class="note-box"><div class="k">Member A expected target</div><div>${esc(ta)}</div></div><div class="note-box"><div class="k">Member B expected target</div><div>${esc(tb)}</div></div></div>` : ""}
    ${!isTraj ? `<div class="note-line">Shared side panels are rendered once and verified by state, trajectory, camera and rendered-asset equality. Different-side panels use member-specific states.</div>` : ""}
    ${renderCfTechDetails(id, meta, layout, rec, asset)}`;
  if (!useReal && layout) requestAnimationFrame(drawCFLayout);
}
function renderCfTechDetails(id, meta, layout, rec, asset) {
  const v2 = layout?.v2_verification || meta.complex_scene_v2_verification || {};
  const rows = [];
  if (layout?.legacy_shared_state_hash) rows.push(["legacy_shared_state_hash", layout.legacy_shared_state_hash]);
  if (layout?.shared_state_hashes) rows.push(["shared_state_hashes", JSON.stringify(layout.shared_state_hashes)]);
  if (v2.legacy_hash_matches_canonical_recompute !== undefined) rows.push(["legacy_hash_matches_canonical_recompute", String(v2.legacy_hash_matches_canonical_recompute)]);
  if (v2.v2_renderable_hash_equal_between_members !== undefined) rows.push(["v2_renderable_hash_equal_between_members", String(v2.v2_renderable_hash_equal_between_members)]);
  if (v2.state_files_byte_identical !== undefined) rows.push(["state_files_byte_identical", String(v2.state_files_byte_identical)]);
  if (v2.hash_mismatch_cause) rows.push(["hash_mismatch_cause", String(v2.hash_mismatch_cause)]);
  if (rec) { rows.push(["real_validation_status", String(rec.real_validation_status || "—")]); rows.push(["shared_checks", JSON.stringify(rec.shared_checks || {}, null, 1)]); rows.push(["extra", JSON.stringify(rec.extra || {}, null, 1)]); if (rec.member_visits) rows.push(["member_visits", JSON.stringify(rec.member_visits)]); }
  if (asset) rows.push(["real_assets", JSON.stringify(asset)]);
  return `<details class="fold cf-details"><summary>Technical details · hashes, shared-state checks and asset paths</summary><div class="fold-body">
    <table class="tech-table">${rows.map(([k, v]) => `<tr><th style="width:190px">${esc(k)}</th><td><div class="code-block" style="max-height:160px">${esc(v)}</div></td></tr>`).join("")}</table>
    <p class="note-line">Hashes / file paths are hidden from the normal review view and kept here for auditability. No data is removed.</p>
  </div></details>`;
}
function drawCFLayout() {
  const canvas = $("#cf-layout-canvas"); if (!canvas) return;
  const layout = S.data.counterfactual_scene_layouts?.[S.cfId]; if (!layout) return;
  const { ctx, w, h } = canvasSize(canvas, 560);
  ctx.clearRect(0, 0, w, h); ctx.fillStyle = "#fbfcfe"; ctx.fillRect(0, 0, w, h);
  const A = layout.members?.A, B = layout.members?.B; if (!A || !B) return;
  const diffIds = new Set([...(layout.diff_object_ids_by_state?.state_00 || []), ...(layout.diff_object_ids_by_state?.state_01 || [])].map(Number));
  const targetIds = new Set([A.expected_target_object_id, B.expected_target_object_id].filter(x => x !== null && x !== undefined).map(Number));
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const side of ["state_00", "state_01"]) for (const M of [A, B]) for (const o of (M.states?.[side]?.objects || [])) { if (!o.bbox_3d) continue; minX = Math.min(minX, o.bbox_3d.min[0]); maxX = Math.max(maxX, o.bbox_3d.max[0]); minZ = Math.min(minZ, o.bbox_3d.min[2]); maxZ = Math.max(maxZ, o.bbox_3d.max[2]); }
  if (!Number.isFinite(minX)) return;
  const bounds = { minX, maxX, minZ, maxZ };
  const gap = 12, top = 28, panelW = (w - gap * 3) / 2, panelH = (h - top - gap * 2) / 2;
  const shared = new Set(layout.shared_state_sides || []);
  const panels = [["A", "state_00", "Member A — Before", 0, 0], ["A", "state_01", "Member A — After", 1, 0], ["B", "state_00", "Member B — Before", 0, 1], ["B", "state_01", "Member B — After", 1, 1]];
  for (const [mk, side, label, col, row] of panels) {
    const M = mk === "A" ? A : B; const px = gap + col * (panelW + gap), py = top + row * (panelH + gap); const isShared = shared.has(side);
    ctx.fillStyle = "#f1f5fa"; ctx.fillRect(px, py, panelW, panelH);
    ctx.strokeStyle = isShared ? "#3b9b6b" : "#c0448c"; ctx.lineWidth = isShared ? 2.4 : 1.6; ctx.strokeRect(px, py, panelW, panelH);
    ctx.fillStyle = isShared ? "#157347" : "#a12f73"; ctx.font = "600 10.5px sans-serif"; ctx.fillText(`${label} · ${isShared ? "SHARED" : "DIFF"}`, px + 6, py + 15);
    const view = fitWorldView(bounds, panelW - 6, panelH - 22, 5);
    const mapX = x => px + 3 + ((x - (view.cx - view.halfW)) / (view.halfW * 2)) * (panelW - 6);
    const mapY = z => py + 20 + ((z - (view.cz - view.halfH)) / (view.halfH * 2)) * (panelH - 22);
    const diffSide = new Set((layout.diff_object_ids_by_state?.[side] || []).map(Number));
    for (const o of (M.states?.[side]?.objects || [])) {
      if (!o.bbox_3d) continue; const sid = Number(o.stable_id); const b = o.bbox_3d;
      const x = mapX(b.min[0]), y = mapY(b.min[2]), x2 = mapX(b.max[0]), y2 = mapY(b.max[2]); const rw = Math.max(1.5, x2 - x), rh = Math.max(1.5, y2 - y);
      const isDiff = diffSide.has(sid) || diffIds.has(sid); const isTarget = targetIds.has(sid);
      ctx.fillStyle = isTarget ? "rgba(180,83,9,.32)" : (isDiff ? "rgba(192,68,140,.28)" : "rgba(148,163,184,.16)"); ctx.fillRect(x, y, rw, rh);
      ctx.strokeStyle = isTarget ? "#b45309" : (isDiff ? "#a12f73" : "#cbd5e1"); ctx.lineWidth = isTarget ? 2 : 0.8; ctx.strokeRect(x, y, rw, rh);
      if (isDiff || isTarget) { ctx.fillStyle = "#15263d"; ctx.font = "9px sans-serif"; ctx.fillText((o.category || "object").slice(0, 14), x + 1, Math.max(py + 28, y - 2)); }
    }
  }
}

/* =====================================================================
   TECHNICAL DETAILS DRAWER
   ===================================================================== */
function openTechDrawer() {
  renderTechDrawer();
  const d = $("#tech-drawer"); d.classList.add("open"); d.setAttribute("aria-hidden", "false");
  $("#tech-open")?.setAttribute("aria-expanded", "true");
  document.body.style.overflow = "hidden";
}
function closeTechDrawer() {
  const d = $("#tech-drawer"); d.classList.remove("open"); d.setAttribute("aria-hidden", "true");
  $("#tech-open")?.setAttribute("aria-expanded", "false");
  document.body.style.overflow = "";
}
function renderTechDrawer() {
  const vd = S.data; const rs = vd.real_render_stage || {}; const fa = rs.final_acceptance || {}; const rf = fa.render_success_failure || {};
  const pair = getPair(S.pairId); const ev = selectedEvent();
  const rows = [
    ["Viewer data schema", vd.schema_version], ["Generated at", vd.generated_at],
    ["Source scenes / states / pairs", `${vd.dataset_summary?.source_scene_count} / ${vd.dataset_summary?.independent_house_state_count} / ${vd.dataset_summary?.effective_comparison_pair_count}`],
    ["Pair-level event entries", vd.dataset_summary?.total_pair_event_entries],
    ["Independent physical operations", vd.dataset_summary?.independent_physical_operations_total],
    ["Real render available", String(vd.real_render_available)], ["Render job id", fa.job_id || "—"],
    ["New render tasks completed / total", `${rf.new_render_tasks_completed ?? "—"} / ${rf.new_render_tasks_total ?? "—"}`],
    ["New rendered frames", rf.new_rendered_frames_completed ?? "—"], ["Strictly reused frames / visits", `${rf.reused_existing_frames ?? "—"} / ${rf.reused_existing_visits ?? "—"}`],
    ["GPU job elapsed (seconds)", rf.actual_gpu_job_elapsed_seconds ?? "—"], ["CPU postprocess elapsed (seconds)", rf.cpu_postprocess_elapsed_seconds ?? "—"],
    ["Human scene review status", fa.honesty_and_scope?.human_scene_review_status || "pending"], ["Formal valid", String(fa.honesty_and_scope?.formal_valid ?? false)], ["No QA generated", String(fa.honesty_and_scope?.no_QA_generated ?? true)]
  ];
  const truth = {
    event_status_counts: fa.real_event_visibility?.event_status_counts, side_status_counts: fa.real_event_visibility?.side_status_counts,
    by_change_type: fa.real_event_visibility?.by_change_type ? Object.fromEntries(Object.entries(fa.real_event_visibility.by_change_type).map(([k, v]) => [k, v.event_status_counts])) : null,
    five_types_summary: fa.five_types_summary, independent_operations_summary: fa.independent_operations_summary,
    local_groups_summary: fa.local_groups_summary, identity_summary: fa.identity_summary, counterfactual_summary: fa.counterfactual_summary,
    type_a_to_i_real_visual_validity: fa.type_a_to_i_real_visual_validity
  };
  let pairSection = "";
  if (pair) {
    const evIdList = (pair.events || []).map(ev => ev.event_id || "—");
    const rawPair = { scene_pair_id: pair.scene_pair_id, state_a_id: pair.state_a_id, state_b_id: pair.state_b_id, event_count: pair.event_count, affected_object_ids: pair.affected_object_ids, visibility_summary: pair.visibility_summary, inter_event_relations_summary: pair.inter_event_relations_summary, trajectory_manifest: pair.trajectory_manifest };
    pairSection = `<h3>Selected pair · raw technical fields</h3>
      <p class="small muted">Current pair: ${esc(pair.scene_pair_id)} · events ${pair.event_count} · selected event: ${esc(ev?.event_id || "—")}</p>
      <details class="fold" open><summary>Selected pair technical snapshot</summary><div class="fold-body"><div class="code-block">${esc(JSON.stringify(rawPair, null, 1))}</div>
        <button class="btn small" id="tech-download-pair">Download selected pair JSON</button>
        <button class="btn small" id="tech-download-event">Download selected event JSON</button></div></details>
      <details class="fold"><summary>Full event IDs in selected pair (${evIdList.length})</summary><div class="fold-body"><div class="code-block">${esc(evIdList.join("\n"))}</div></div></details>
      <details class="fold"><summary>Full strict inter-event relation records (${(pair.inter_event_relations || []).length}) · co-occurrence summary</summary><div class="fold-body"><p class="small muted">Co-occurrence pairs are retained in source data but not rendered as normal review relation lines. Summary: ${esc(JSON.stringify(pair.inter_event_relations_summary || {}))}</p><div class="code-block">${esc(JSON.stringify((pair.inter_event_relations || []).slice(0, 80), null, 1))}</div></div></details>`;
  }
  const cfRows = cfPairs().map(p => {
    const id = p.pair_id || p.source_pair_id; const lay = vd.counterfactual_scene_layouts?.[id] || {}; const v2 = lay.v2_verification || p.complex_scene_v2_verification || {}; const rec = rs.counterfactual_records?.[id];
    return `<tr><td class="mono">${esc(id)}</td><td>${esc(p.pair_type || "")}</td><td>${esc(v2.legacy_shared_state_hash || lay.legacy_shared_state_hash || "—")}</td><td>${esc(String(v2.legacy_hash_matches_canonical_recompute))}</td><td>${esc(String(v2.v2_renderable_hash_equal_between_members))}</td><td>${esc(String(v2.state_files_byte_identical))}</td><td>${esc(rec?.real_validation_status || "—")}</td></tr>`;
  }).join("");
  const identityRecords = rs.identity?.records || [];
  const cfHashRaw = { counterfactual_hash_details: (vd.counterfactual_pairs?.pairs || []).map(p => ({ pair_id: p.pair_id, verification: p.complex_scene_v2_verification, render_equivalence_verified: p.render_equivalence_verified })) };
  $("#tech-content").innerHTML = `
    <h3>Render &amp; validation summary</h3>
    <table class="tech-table">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(String(v ?? "—"))}</td></tr>`).join("")}</table>
    <h3>Raw validation metrics</h3>
    <details class="fold"><summary>Event visibility, five types, operations and local-group summaries</summary><div class="fold-body"><div class="code-block">${esc(JSON.stringify(truth, null, 1))}</div></div></details>
    ${pairSection}
    <h3>Counterfactual hash audit</h3>
    <table class="tech-table"><thead><tr><th>Pair</th><th>Type</th><th>Legacy shared hash</th><th>Legacy canonical</th><th>V2 equal</th><th>State bytes</th><th>Real status</th></tr></thead><tbody>${cfRows}</tbody></table>
    <details class="fold"><summary>Counterfactual raw hash/verification JSON</summary><div class="fold-body"><div class="code-block">${esc(JSON.stringify(cfHashRaw, null, 1))}</div></div></details>
    <h3>Identity ambiguity review (${identityRecords.length} records)</h3>
    <details class="fold"><summary>Identity review summary and raw status counts</summary><div class="fold-body"><div class="code-block">${esc(JSON.stringify(rs.identity?.summary || {}, null, 1))}</div><div class="code-block" style="max-height:220px;margin-top:8px">${esc(JSON.stringify(identityRecords.slice(0, 12).map(r => ({ pair_id: r.pair_id, event_id: r.event_id, target: r.target_object_id, peer: r.peer_object_id, status: r.real_identity_status, reason: r.reason })), null, 1))}</div></div></details>
    <h3>Files, reports &amp; raw data index</h3>
    <div class="file-list">
      <span>Raw viewer data: <a href="data/viewer_data.json" target="_blank">data/viewer_data.json</a> · <button class="link-btn" id="tech-download-data">Download JSON</button></span>
      <span class="path-line">outputs/hssd_complex_scene_pilot_v2_render/quality_reports/quality_report_real_scene_validation.md</span>
      <span class="path-line">docs/HSSD_COMPLEX_SCENE_RENDER_VALIDATION.md</span>
      <span class="path-line">outputs/hssd_complex_scene_pilot_v2_render/validation/final_acceptance_summary.json</span>
      <span class="path-line">outputs/hssd_complex_scene_pilot_v2_render/validation/real_event_visibility.json</span>
      <span class="path-line">outputs/hssd_complex_scene_pilot_v2_render/validation/real_local_group_validation.json</span>
      <span class="path-line">outputs/hssd_complex_scene_pilot_v2_render/validation/identity_ambiguity_real_review.json</span>
      <span class="path-line">outputs/hssd_complex_scene_pilot_v2_render/validation/counterfactual_and_control_real_validation.json</span>
      <span class="path-line">outputs/hssd_complex_scene_pilot_v2_render/validation/failed_invisible_pending_lists.json</span>
      <span class="path-line">outputs/hssd_complex_scene_pilot_v2_render/preflight/trajectory_geometry_validation.json</span>
    </div>
    <h3>Stage boundaries &amp; honesty notes</h3>
    <ul class="small muted">${(vd.honesty_notes || []).map(x => `<li>${esc(x)}</li>`).join("")}</ul>
    <h3>Selected raw structures</h3>
    <details class="fold"><summary>Scene index, asset preview manifest and render stage snapshot</summary><div class="fold-body"><div class="code-block">${esc(JSON.stringify({ scene_index: (vd.scene_index || []).map(s => ({ scene_id: s.scene_id, split: s.split, state_count: s.state_count, pair_count: s.pair_count, object_count_total: s.object_count_total })), asset_previews: { count: vd.asset_previews?.count, preview_kind: vd.asset_previews?.preview_kind }, real_object_previews_scene_counts: Object.fromEntries(Object.entries(vd.real_object_previews || {}).map(([k, v]) => [k, Object.keys(v).length])) }, null, 1))}</div></div></details>`;
  $("#tech-download-data")?.addEventListener("click", () => downloadJson(vd, "viewer_data.json"));
  $("#tech-download-pair")?.addEventListener("click", () => { const p = getPair(S.pairId); if (p) downloadJson(p, `pair_${pairShort(p.scene_pair_id)}.json`); });
  $("#tech-download-event")?.addEventListener("click", () => { const e = selectedEvent(); if (e) downloadJson(e, "selected_event.json"); });
}
function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

/* =====================================================================
   VIEW SWITCH / GLOBAL EVENTS / BOOT
   ===================================================================== */
function setView(view) {
  S.view = view;
  $$("#main-nav button").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  $$(".view").forEach(el => el.classList.toggle("active", el.id === "view-" + view));
  if (view !== "explorer") pauseBoth();
  if (view === "overview") renderOverview();
  if (view === "explorer") {
    if (!S.explorerBuilt) initExplorer();
    if (!S.pairId) { const first = (S.data.pairs || [])[0]; if (first) { S.sceneId = first.scene_id; S.pairId = first.scene_pair_id; } }
    if (!S.explorerPopulated && S.pairId) enterPair(S.pairId);
    else if (S.explorerBuilt) {
      requestAnimationFrame(() => {
        if (S.workspaceMode === "layout") drawLayout();
        if (S.workspaceMode === "trajectory") drawTrajectory();
        if ($("#group-canvas")) drawGroupCanvas();
      });
    }
  }
  if (view === "counterfactuals") { if (!$("#cf-tabs")) initCounterfactuals(); renderCounterfactuals(); }
  closeLightbox();
}
function openLightbox(src, caption) {
  const lb = $("#lightbox"); const img = $("#lightbox-img"); const cap = $("#lightbox-caption"); if (!lb || !img || !src) return;
  img.src = src; img.alt = caption || ""; if (cap) cap.textContent = caption || "";
  lb.classList.add("open"); lb.setAttribute("aria-hidden", "false");
}
function closeLightbox() { const lb = $("#lightbox"); if (!lb) return; lb.classList.remove("open"); lb.setAttribute("aria-hidden", "true"); $("#lightbox-img")?.removeAttribute("src"); }

let resizeTimer = null;
function bindGlobal() {
  $("#main-nav").addEventListener("click", e => { const b = e.target.closest("button[data-view]"); if (b) setView(b.dataset.view); });
  $("#brand-home").addEventListener("click", () => setView("overview"));
  $("#tech-open").addEventListener("click", openTechDrawer);
  $("#footer-tech").addEventListener("click", openTechDrawer);
  $("#tech-close").addEventListener("click", closeTechDrawer);
  $$("[data-close-drawer]").forEach(el => el.addEventListener("click", closeTechDrawer));
  document.addEventListener("keydown", e => { if (e.key === "Escape") { closeLightbox(); if ($("#tech-drawer")?.classList.contains("open")) closeTechDrawer(); } });
  $("#lightbox")?.addEventListener("click", e => { if (e.target.id === "lightbox" || e.target.classList.contains("lightbox-close") || e.target.id === "lightbox-img") closeLightbox(); });
  document.addEventListener("click", e => { const img = e.target.closest("img[data-zoomable]"); if (img && !e.target.closest(".lightbox")) openLightbox(img.src, img.dataset.caption || img.alt || ""); });
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (S.view === "explorer") { if (S.workspaceMode === "layout") drawLayout(); if (S.workspaceMode === "trajectory") drawTrajectory(); if ($("#group-canvas")) drawGroupCanvas(); }
      if (S.view === "counterfactuals" && S.cfMode === "layout") drawCFLayout();
    }, 140);
  });
}

async function boot() {
  loadReviews();
  bindGlobal();
  try {
    const resp = await fetch("data/viewer_data.json", { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    S.data = await resp.json();
  } catch (err) { $("#loading").innerHTML = `<div class="loading-box">Failed to load dataset: ${esc(err.message || err)}</div>`; return; }
  try {
    const mtResp = await fetch("data/motion_tracks.json", { cache: "no-store" });
    if (mtResp.ok) {
      const mt = await mtResp.json();
      S.motionData = { tracks: mt.tracks || {}, side_refs: mt.side_refs || {}, summary: mt.summary || {} };
    }
  } catch (err) { S.motionData = { tracks: {}, side_refs: {} }; }
  applyStageChrome();
  S.sceneId = (S.data.scene_index || [])[0]?.scene_id || null;
  const firstPair = (S.data.pairs || [])[0];
  if (firstPair) { S.pairId = firstPair.scene_pair_id; S.sceneId = firstPair.scene_id; S.eventIdx = 0; }
  S.cfId = (cfPairs()[0]?.pair_id) || "CF_H1";
  renderOverview();
  initExplorer();
  initCounterfactuals();
  $("#loading").classList.add("done");
  document.body.dataset.appReady = "1";
}
window.addEventListener("DOMContentLoaded", boot);
})();
