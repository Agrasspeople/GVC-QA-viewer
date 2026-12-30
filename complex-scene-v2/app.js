(() => {
"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const COLORS = {
  addition: "#16a34a", removal: "#dc2626", relocation: "#2563eb",
  replacement: "#7c3aed", state_change: "#f59e0b", unchanged: "#94a3b8"
};
const TYPE_ZH = {addition:"Addition 新增", removal:"Removal 移除", relocation:"Relocation 移动", replacement:"Replacement 替换", state_change:"State Change 状态变化"};
const state = { data: null, pairId: null, groupId: null, eventId: null, review: {} };

async function load() {
  const resp = await fetch("data/viewer_data.json", {cache:"no-store"});
  state.data = await resp.json();
  const s = state.data.dataset_summary || {};
  $("tab-overview").innerHTML = renderOverview(s);
  setupTabs();
  initStates(); initGroups(); initEvents(); initCounterfactual(); initTrajectory(); initReview();
  const saved = localStorage.getItem("hssd_complex_scene_review_v2");
  if (saved) { try { state.review = JSON.parse(saved); } catch(_) {} }
  updateReviewList();
  document.body.dataset.appReady = "1";
}

function setupTabs() {
  document.querySelectorAll("#tabs button").forEach(btn => btn.addEventListener("click", () => {
    document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === "tab-" + btn.dataset.tab));
    if (btn.dataset.tab === "states") drawStates();
    if (btn.dataset.tab === "groups") drawGroups();
    if (btn.dataset.tab === "events") drawEvents();
    if (btn.dataset.tab === "trajectory") drawTrajectory();
  }));
}

function badge(text, cls="") { return `<span class="badge ${cls}">${esc(text)}</span>`; }
function fmt(x, n=2) { return (x === null || x === undefined) ? "—" : (typeof x === "number" ? Number(x).toFixed(n) : String(x)); }

function renderOverview(s) {
  const resource = state.data.resource_estimation || {};
  const cf = state.data.counterfactual_pairs || {};
  const scenes = state.data.scene_index || [];
  const pairs = state.data.pairs || [];
  const caveat = `<div class="note"><strong>Offline Scene Planning Preview（非真实 Habitat-Sim 渲染）：</strong>本页仅展示离线场景状态、事件规划、局部群组、反事实元数据与轨迹规划；所有 AABB/支撑/轨迹检查均为离线启发式，<code>mesh_validated</code>/<code>navmesh_validated</code>/<code>physics_validated</code>/<code>render_validated</code>/<code>human_scene_reviewed</code> 均为 <code>null/pending</code>。本阶段未生成任何 Question / Answer / QA 矩阵 / 难度标注 / VLM Baseline / 3D Grounding；原 126 条 GVC-QA 与 Pilot v1 保留未改。</div>`;
  const stats = [
    ["源房屋", s.source_scene_count, "6 个已下载 HSSD 源场景"],
    ["独立房屋状态", s.independent_house_state_count, "每场景 3 个状态（复用）"],
    ["有效状态对", s.effective_comparison_pair_count, "每场景 3 对，3-state 复用"],
    ["Pair 事件条目", s.total_pair_event_entries, "五类变化（事件与受影响对象分开统计）"],
    ["Pair 受影响对象(平均)", fmt(s.mean_affected_objects_per_pair, 2), "event target union"],
    ["局部群组(总)", (state.data.local_group_statistics?.aggregate?.groups_total), "含局部同类/同功能候选"],
    ["反事实正样本对", cf.counts?.strict_positive_pairs, "复用冻结场景状态；无问答文本"],
    ["反事实/无变化控制", cf.counts?.control_pairs, "controls 分支"],
    ["独立状态渲染视频", resource.state_visit_videos_to_render, "三状态复用（非 pair 独立渲染）"],
    ["预计完整帧数", resource.total_unique_state_render_frames, "所有状态访问帧合计"],
    ["保守 GPU 估计(h)", resource.estimated_gpu_hours_conservative, "仅规划估算，未提交 GPU"],
    ["状态审查", "pending", "human_scene_review_status"],
  ];
  let html = caveat + `<div class="stat-grid">` + stats.map(x => `<div class="stat-card"><div class="stat-num">${esc(x[1])}</div><div class="stat-label">${esc(x[0])} · ${esc(x[2])}</div></div>`).join("") + `</div>`;
  const types = s.five_change_type_totals_across_pairs || {};
  html += `<div class="card"><h3>五类变化事件分布（pair 级事件条目）</h3><table><thead><tr><th>变化类型</th><th>数量</th><th>出现该类型的 pair 数</th></tr></thead><tbody>` +
    Object.keys(TYPE_ZH).map(k => `<tr><td>${TYPE_ZH[k]}</td><td>${types[k] ?? 0}</td><td>${s.five_change_type_pair_presence?.[k] ?? 0}</td></tr>`).join("") +
    `</tbody></table><p class="muted">事件数量与受影响对象数量分别统计；Replacement 为一个事件对应新旧对象；Articulated State Change 涉及同一对象的一个或多个部件。</p></div>`;
  html += `<div class="card"><h3>Scene State / Pair 概览</h3><table><thead><tr><th>Scene</th><th>Split(provisional)</th><th>原始物体</th><th>状态数</th><th>Pair 数</th><th>自适应预算</th><th>局部群组</th><th>状态对事件数</th><th>复杂类型覆盖</th><th>隔离事件</th><th>ID歧义风险</th><th>审查</th></tr></thead><tbody>` +
    scenes.map(sc => {
      const p = pairs.filter(x => x.scene_id === sc.scene_id);
      const typesCovered = new Set(); p.forEach(x => (x.pair_complex_scene_type_coverage || []).forEach(t => typesCovered.add(t)));
      const evs = p.map(x => x.event_count).join(", ");
      const iso = p.reduce((a, x) => a + (x.isolated_event_count || 0), 0);
      const risk = p.reduce((a, x) => a + (x.id_only_ambiguity_risk_count || 0), 0);
      return `<tr><td class="mono">${esc(sc.scene_id)}</td><td>${esc(sc.split)}</td><td>${sc.object_count_total}</td><td>${sc.state_count}</td><td>${sc.pair_count}</td><td>${JSON.stringify(sc.adaptive_budget || {})}</td><td>${sc.local_group_statistics?.group_count ?? "—"} / complex ${sc.local_group_statistics?.complex_local_group_count ?? "—"}</td><td>${esc(evs)}</td><td>${typesCovered.size} types</td><td>${iso}</td><td>${risk}</td><td>${badge("pending","warn")}</td></tr>`;
    }).join("") + `</tbody></table></div>`;
  html += `<div class="card"><h3>诚实性与阶段边界</h3><ul>${(state.data.honesty_notes || []).map(x => `<li>${esc(x)}</li>`).join("")}</ul><p>本地数据：<code>outputs/hssd_complex_scene_pilot_v2/</code>；P0 审计：<code>docs/HSSD_ORIGINAL_CHANGE_DENSITY_AUDIT.md</code>；机器统计：<code>change_density_statistics.json</code>。</p></div>`;
  return html;
}

function pairOptions(select, includeAll=true) {
  const pairs = state.data.pairs || [];
  select.innerHTML = (includeAll ? `<option value="">全部 / 仅按 Scene</option>` : "") + pairs.map(p => `<option value="${esc(p.scene_pair_id)}">${esc(p.scene_pair_id)} · ${esc(p.scene_id)} · ${p.event_count} events</option>`).join("");
}
function getPair(id) { return (state.data.pairs || []).find(p => p.scene_pair_id === id) || null; }
function getState(id) { return (state.data.states || {})[id] || null; }
function getGroups(sceneId) { return ((state.data.local_groups || {})[sceneId] || {}).groups || []; }

// ---------------- Scene State Comparison ----------------
function initStates() {
  $("states-controls").innerHTML = `<label>Scene Pair <select id="states-pair"></select></label><button id="states-reset">重置查看</button>`;
  pairOptions($("states-pair"));
  $("states-pair").addEventListener("change", e => { state.pairId = e.target.value || null; drawStates(); });
  $("states-reset").addEventListener("click", () => { $("states-pair").value = ""; state.pairId = null; drawStates(); });
  state.pairId = (state.data.pairs || [])[0]?.scene_pair_id || null;
  $("states-pair").value = state.pairId || "";
  $("states-legend").innerHTML = Object.entries(COLORS).map(([k,c]) => `<span><i class="sw" style="background:${c}"></i>${TYPE_ZH[k] || k}</span>`).join("");
  drawStates();
}
function eventTypeMap(pair) {
  const before = {}, after = {};
  for (const e of (pair.events || [])) {
    const ct = e.change_type;
    if (ct === "addition") after[e.after_object_id] = ct;
    else if (ct === "removal") before[e.before_object_id] = ct;
    else if (ct === "relocation") { before[e.before_object_id] = ct; after[e.after_object_id] = ct; }
    else if (ct === "replacement") { before[e.before_object_id] = ct; after[e.after_object_id] = ct; }
    else if (ct === "state_change") { before[e.before_object_id] = ct; after[e.after_object_id] = ct; }
  }
  return {before, after};
}
function allObjectsForPair(pair) {
  const a = getState(pair.state_a_id), b = getState(pair.state_b_id);
  return [a, b];
}
function drawTopdownPair(canvas, pair, opts={}) {
  const ctx = canvas.getContext("2d"); const W = canvas.width, H = canvas.height;
  ctx.clearRect(0,0,W,H); ctx.fillStyle="#fbfdff"; ctx.fillRect(0,0,W,H);
  if (!pair) { ctx.fillStyle="#64748b"; ctx.font="14px sans-serif"; ctx.textAlign="center"; ctx.fillText("请选择 Scene Pair", W/2, H/2); return; }
  const sa = getState(pair.state_a_id), sb = getState(pair.state_b_id);
  if (!sa || !sb) { ctx.fillStyle="#64748b"; ctx.fillText("状态数据缺失", W/2, H/2); return; }
  const maps = eventTypeMap(pair);
  const colorOf = (side, o) => {
    const m = side === "a" ? maps.before : maps.after;
    if (m[o.stable_id]) return COLORS[m[o.stable_id]];
    if (opts.highlightGroup) {
      if (opts.highlightGroup.has(o.stable_id)) return side === "a" ? "#0ea5e9" : "#0284c7";
      return "#e2e8f0";
    }
    return COLORS.unchanged;
  };
  const objsA = sa.objects || [], objsB = sb.objects || [];
  const boxes = [];
  for (const o of objsA) if (o.bbox_3d) boxes.push(o.bbox_3d);
  for (const o of objsB) if (o.bbox_3d) boxes.push(o.bbox_3d);
  if (!boxes.length) return;
  let minX = Math.min(...boxes.map(b=>b.min[0])), maxX = Math.max(...boxes.map(b=>b.max[0]));
  let minZ = Math.min(...boxes.map(b=>b.min[2])), maxZ = Math.max(...boxes.map(b=>b.max[2]));
  let spanX = Math.max(maxX-minX, .5), spanZ = Math.max(maxZ-minZ, .5);
  minX -= spanX*.04; maxX += spanX*.04; minZ -= spanZ*.04; maxZ += spanZ*.04; spanX = maxX-minX; spanZ = maxZ-minZ;
  const gap = 22, panelW = (W - gap*3)/2, panelH = H - 50, top = 34;
  const scale = Math.min(panelW/spanX, panelH/spanZ);
  const drawPanel = (objs, colorMap, side, x0, title) => {
    const ox = x0 + (panelW - spanX*scale)/2, oy = top + (panelH - spanZ*scale)/2;
    const tx = x => ox + (x-minX)*scale, tz = z => oy + (maxZ-z)*scale;
    ctx.save(); ctx.strokeStyle="#cbd5e1"; ctx.lineWidth=1; ctx.strokeRect(x0, top, panelW, panelH);
    ctx.fillStyle="#eef2f7"; ctx.fillRect(x0, top, panelW, panelH);
    for (const o of objs) {
      if (!o.bbox_3d) continue;
      const b = o.bbox_3d; const c = colorMap(o);
      const x = tx(b.min[0]), y = tz(b.max[2]), w = Math.max(2, (b.max[0]-b.min[0])*scale), h = Math.max(2, (b.max[2]-b.min[2])*scale);
      ctx.globalAlpha = c === COLORS.unchanged ? 0.42 : 0.78;
      ctx.fillStyle = c; ctx.fillRect(x,y,w,h);
      ctx.globalAlpha = 1; ctx.strokeStyle = c === COLORS.unchanged ? "#cbd5e1" : "rgba(15,23,42,.65)"; ctx.lineWidth = c === COLORS.unchanged ? .5 : 1.1; ctx.strokeRect(x,y,w,h);
      if (opts.labelChanged && c !== COLORS.unchanged) {
        ctx.fillStyle = "#0f172a"; ctx.font = "10px sans-serif"; ctx.fillText(`${o.stable_id} ${o.category || ""}`, x, Math.max(top+9, y-2));
      }
    }
    ctx.fillStyle="#10233f"; ctx.font="bold 14px sans-serif"; ctx.fillText(title, x0+8, 22);
    ctx.restore();
  };
  drawPanel(objsA, o => colorOf("a", o), "a", gap, `Before: ${pair.state_a_id} (${objsA.length} objects)`);
  drawPanel(objsB, o => colorOf("b", o), "b", gap*2+panelW, `After: ${pair.state_b_id} (${objsB.length} objects)`);
  ctx.fillStyle = "#64748b"; ctx.font = "11px sans-serif"; ctx.textAlign="center"; ctx.fillText("Offline Scene Planning Preview — top-down X–Z, equal scale; NOT Habitat-Sim rendered RGB", W/2, H-8);
  return {sa, sb};
}
function drawStates() {
  const pairs = state.data.pairs || [];
  const pair = state.pairId ? getPair(state.pairId) : null;
  if (!state.pairId) {
    // all pair mini view: select first if none
    const first = pairs[0];
    if (first && !pair) { state.pairId = first.scene_pair_id; $("states-pair").value = state.pairId; return drawStates(); }
  }
  drawTopdownPair($("states-canvas"), pair, {labelChanged:true});
  const box = $("states-details");
  if (!pair) { box.innerHTML = `<p class="muted">暂无状态对。</p>`; return; }
  const sa = getState(pair.state_a_id), sb = getState(pair.state_b_id);
  const counts = pair.event_counts_by_type || {};
  const objRows = [];
  for (const e of (pair.events || [])) {
    objRows.push(`<tr><td>${esc(e.event_id)}</td><td>${badge(e.change_type, "type")}</td><td>${esc(e.before_category||"—")} / ${esc(e.after_category||"—")}</td><td class="mono">${esc(e.before_object_id ?? "—")} → ${esc(e.after_object_id ?? "—")}</td><td>${esc(e.before_support_id ?? "—")} → ${esc(e.after_support_id ?? "—")}</td><td>${fmt(e.displacement,3)}</td></tr>`);
  }
  const stateInfo = (s, title) => s ? `<div><strong>${title}</strong>: <span class="mono">${esc(s.state_id)}</span> · objects ${s.objects.length} · traj #${s.trajectory_index} · ${s.trajectory_frames} frames<br><span class="muted">renderable hash:</span> <span class="mono">${esc(s.renderable_state_hash||"")}</span></div>` : "";
  box.innerHTML = `<h3>Scene Pair <span class="mono">${esc(pair.scene_pair_id)}</span></h3>
    ${stateInfo(sa,"Before")}${stateInfo(sb,"After")}
    <p>${badge("scene_review: pending","warn")} ${badge("offline_heuristic_passed=" + pair.validation?.offline_heuristic_passed, pair.validation?.offline_heuristic_passed ? "ok":"bad")} ${badge("mesh/navmesh/physics/render/human: pending","warn")}</p>
    <div class="kv"><div>事件数量 / 受影响对象</div><div>${pair.event_count} events / ${pair.affected_object_count} objects</div>
    <div>变化比例(/原始物体)</div><div>${(pair.change_ratio_vs_original*100).toFixed(2)}%</div>
    <div>未变化对象 / 比例</div><div>${pair.unchanged_object_count} / ${(pair.unchanged_ratio_vs_original*100).toFixed(2)}%</div>
    <div>五类变化</div><div>${Object.keys(TYPE_ZH).map(k=>`${badge(TYPE_ZH[k], "type")} ${counts[k]||0}`).join(" ")}</div>
    <div>复杂场景类型覆盖</div><div>${(pair.pair_complex_scene_type_coverage||[]).map(x=>badge(x,"type")).join("") || "—"}</div>
    <div>隔离事件 / ID视觉风险</div><div>${pair.isolated_event_count ?? "—"} / ${pair.id_only_ambiguity_risk_count ?? "—"}</div>
    <div>自适应预算</div><div>${esc(JSON.stringify(pair.budget || {}))}</div><div>本地局部群组</div><div>${pair.local_groups_with_changed_events ?? "—"} 个含变化（共 ${pair.local_groups_total ?? "—"}）</div></div>
    <p class="muted">对象列表同时包含类别、Stable ID、支撑关系、位移；相关资产/模板名称见下方事件表和局部群组页。离线场景仅提供资产模板元数据，不伪装真实渲染预览。</p>
    <h3>事件列表</h3><div style="max-height:240px;overflow:auto"><table><thead><tr><th>Event</th><th>Type</th><th>Category before/after</th><th>Stable ID</th><th>Support</th><th>Δm</th></tr></thead><tbody>${objRows.join("")}</tbody></table></div>`;
}

// ---------------- Local Group Viewer ----------------
function initGroups() {
  $("groups-controls").innerHTML = `<label>Scene Pair <select id="groups-pair"></select></label><label>Local Group <select id="groups-group"></select></label>`;
  pairOptions($("groups-pair"));
  $("groups-pair").addEventListener("change", e => { state.pairId = e.target.value || null; updateGroupOptions(); drawGroups(); });
  $("groups-group").addEventListener("change", e => { state.groupId = e.target.value || null; drawGroups(); });
  state.pairId = (state.data.pairs || [])[0]?.scene_pair_id || null;
  $("groups-pair").value = state.pairId || "";
  updateGroupOptions(); drawGroups();
}
function updateGroupOptions() {
  const pair = getPair(state.pairId); if (!pair) return;
  const groups = getGroups(pair.scene_id);
  const reports = new Map((pair.local_group_analysis?.group_reports || []).map(g => [g.group_id, g]));
  const sorted = [...groups].sort((a,b) => (reports.has(b.group_id)?1:0)-(reports.has(a.group_id)?1:0));
  $("groups-group").innerHTML = sorted.map(g => `<option value="${esc(g.group_id)}">${esc(g.group_id)} · ${g.member_count} objs${reports.has(g.group_id) ? " · CHANGED (" + (reports.get(g.group_id).changed_event_ids||[]).length + " ev)" : ""}</option>`).join("");
  state.groupId = sorted.find(g => reports.has(g.group_id))?.group_id || sorted[0]?.group_id || null;
  $("groups-group").value = state.groupId || "";
}
function drawGroups() {
  const pair = getPair(state.pairId); if (!pair) return;
  const scenes = state.data.local_groups?.[pair.scene_id] || {};
  const groups = scenes.groups || [];
  if (!state.groupId || !groups.find(g=>g.group_id===state.groupId)) updateGroupOptions();
  const group = groups.find(g => g.group_id === state.groupId) || groups[0];
  const report = (pair.local_group_analysis?.group_reports || []).find(g => g.group_id === group?.group_id);
  const hl = new Set(group ? group.member_ids : []);
  drawTopdownPair($("groups-canvas"), pair, {highlightGroup: hl, labelChanged:false});
  $("groups-list").innerHTML = groups.map(g => {
    const r = (pair.local_group_analysis?.group_reports || []).find(x=>x.group_id===g.group_id);
    return `<div class="list-item ${g.group_id===state.groupId?"active":""}" data-gid="${esc(g.group_id)}">${esc(g.group_id)} · ${esc((g.group_types||[]).join(","))} · members ${g.member_count}${r ? ` · ${badge("changed " + (r.changed_event_ids||[]).length + " ev","type")}` : ""}</div>`;
  }).join("");
  $("groups-list").querySelectorAll(".list-item").forEach(el => el.onclick = () => { state.groupId = el.dataset.gid; $("groups-group").value = state.groupId; drawGroups(); });
  const box = $("groups-details");
  if (!group) { box.innerHTML = `<p class="muted">无局部群组数据。</p>`; return; }
  const memberRows = (group.members || []).map(m => {
    const gid = m.stable_id; const changed = report?.changed_candidate_ids?.includes(gid);
    const evs = (pair.events || []).filter(e => e.before_object_id === gid || e.after_object_id === gid).map(e => e.change_type);
    return `<tr><td class="mono">${gid}</td><td>${esc(m.category)}</td><td>${esc(m.semantic_role||"—")}</td><td>${esc(m.display_name||"")}</td><td>${changed?badge([...new Set(evs)].join("/")||"changed","type"):badge("unchanged","ok")}</td><td>${m.support_parent_stable_id ?? "—"}</td><td>${m.potential_distractor ? "yes" : "—"}</td></tr>`;
  }).join("");
  let repHtml = `<p class="muted">该群组在当前 pair 中未检测到变化事件（可查看结构中同类别/同功能候选，但不标为 QA hard negative）。</p>`;
  if (report) {
    const checks = report.cross_time_potential_checks || {};
    repHtml = `<p>${badge("complex_scene_types: " + (report.complex_scene_types||[]).join(" | "), "type")}</p>
      <div class="kv"><div>变化候选 IDs</div><div class="mono">${esc((report.changed_candidate_ids||[]).join(", "))}</div>
      <div>未变化候选 IDs</div><div class="mono">${esc((report.unchanged_candidate_ids||[]).join(", "))}</div>
      <div>同类/同功能局部干扰</div><div>${esc((report.same_category_peer_of_changed_ids||[]).join(",") || "—")} / ${esc((report.same_function_peer_of_changed_ids||[]).join(",") || "—")}</div>
      <div>同类/同功能未变化 peers</div><div>${esc((report.unchanged_similar_peer_ids||[]).join(", ") || "—")}</div>
      <div>空间关系变化事件</div><div>${esc((report.spatial_relation_changed_event_ids||[]).join(", ") || "—")}</div>
      <div>支撑父对象变化事件</div><div>${esc((report.support_parent_changed_event_ids||[]).join(", ") || "—")}</div>
      <div>潜在跨时间推理检查</div><div>${Object.entries(checks).map(([k,v])=>`${v?"✅":"▫️"} ${k}`).join("<br>")}</div></div>
      <p class="muted">以上为场景级结构潜力（非未来 QA 难度/唯一性/单访问捷径验证；无任何 Question/Answer）。Hard negative 必须在后续独立 QA 阶段结合具体问题与真实渲染可见性判定。</p>`;
  }
  box.innerHTML = `<h3>Local Group <span class="mono">${esc(group.group_id)}</span></h3>
    <p>${badge("formation: " + group.formation,"type")} ${badge("room: unavailable (未伪造)","warn")} ${badge("visual duplicates: " + (Object.keys(group.same_template_duplicate_groups||{}).length),"warn")}</p>
    <div class="kv"><div>局部区域标签</div><div>${esc(group.local_area_label)}</div><div>Anchor</div><div>${esc(group.anchor_stable_id ?? "—")} ${esc(group.anchor_category||"")}</div>
    <div>同类别组</div><div>${esc(JSON.stringify(group.same_category_groups||{}))}</div><div>同功能组</div><div>${esc(JSON.stringify(group.same_function_groups||{}))}</div>
    <div>潜在干扰对象数</div><div>${group.potential_distractor_object_count}</div><div>潜在共同可见性</div><div>离线预检查见 Trajectory 页；已标记 pending real render</div></div>
    ${repHtml}<h3>群组成员（Before/After 解析）</h3><table><thead><tr><th>Stable ID</th><th>Category</th><th>Function</th><th>Asset template/name</th><th>State</th><th>Support</th><th>Potential distractor</th></tr></thead><tbody>${memberRows}</tbody></table>`;
}

// ---------------- Multi-event Viewer ----------------
function initEvents() {
  $("events-controls").innerHTML = `<label>Scene Pair <select id="events-pair"></select></label><label>Event <select id="events-event"></select></label>`;
  pairOptions($("events-pair"));
  $("events-pair").addEventListener("change", e => { state.pairId = e.target.value || null; updateEventOptions(); drawEvents(); });
  $("events-event").addEventListener("change", e => { state.eventId = e.target.value || null; drawEvents(); });
  state.pairId = (state.data.pairs || [])[0]?.scene_pair_id || null;
  $("events-pair").value = state.pairId || "";
  updateEventOptions(); drawEvents();
}
function updateEventOptions() {
  const pair = getPair(state.pairId); if (!pair) return;
  $("events-event").innerHTML = (pair.events || []).map(e => `<option value="${esc(e.event_id)}">${esc(e.event_id)} · ${e.change_type}</option>`).join("");
  state.eventId = pair.events?.[0]?.event_id || null; $("events-event").value = state.eventId || "";
}
function drawEventCanvas(canvas, pair, ev) {
  const ctx = canvas.getContext("2d"); const W = canvas.width, H = canvas.height;
  ctx.clearRect(0,0,W,H); ctx.fillStyle="#fbfdff"; ctx.fillRect(0,0,W,H);
  if (!pair) return;
  const sa = getState(pair.state_a_id), sb = getState(pair.state_b_id);
  if (!sa || !sb) return;
  const maps = eventTypeMap(pair);
  const objsA = sa.objects || [], objsB = sb.objects || [];
  const boxes = [...objsA, ...objsB].map(o=>o.bbox_3d).filter(Boolean);
  if (!boxes.length) return;
  let minX = Math.min(...boxes.map(b=>b.min[0])), maxX = Math.max(...boxes.map(b=>b.max[0]));
  let minZ = Math.min(...boxes.map(b=>b.min[2])), maxZ = Math.max(...boxes.map(b=>b.max[2]));
  let spanX = Math.max(maxX-minX,.5), spanZ = Math.max(maxZ-minZ,.5);
  minX -= spanX*.04; maxX += spanX*.04; minZ -= spanZ*.04; maxZ += spanZ*.04; spanX=maxX-minX; spanZ=maxZ-minZ;
  const gap=22, panelW=(W-gap*3)/2, panelH=H-52, top=34;
  const scale = Math.min(panelW/spanX, panelH/spanZ);
  const targetIds = ev ? [ev.before_object_id, ev.after_object_id].filter(x=>x!==null&&x!==undefined) : [];
  const drawPanel = (objs, side, x0, title) => {
    const ox = x0+(panelW-spanX*scale)/2, oy=top+(panelH-spanZ*scale)/2;
    const tx=x=>ox+(x-minX)*scale, tz=z=>oy+(maxZ-z)*scale;
    ctx.save(); ctx.fillStyle="#eef2f7"; ctx.fillRect(x0,top,panelW,panelH); ctx.strokeStyle="#cbd5e1"; ctx.strokeRect(x0,top,panelW,panelH);
    for (const o of objs) {
      if (!o.bbox_3d) continue; const b=o.bbox_3d;
      const m = side==="a"?maps.before:maps.after; const c = COLORS[m[o.stable_id] || "unchanged"];
      const isT = targetIds.includes(o.stable_id);
      const x=tx(b.min[0]), y=tz(b.max[2]), w=Math.max(2,(b.max[0]-b.min[0])*scale), h=Math.max(2,(b.max[2]-b.min[2])*scale);
      ctx.globalAlpha = isT ? .95 : (c===COLORS.unchanged ? .25 : .65);
      ctx.fillStyle = isT ? "#facc15" : c; ctx.fillRect(x,y,w,h);
      ctx.globalAlpha = 1; ctx.strokeStyle = isT ? "#b45309" : (c===COLORS.unchanged ? "#e2e8f0" : "#1e293b"); ctx.lineWidth = isT ? 2.4 : .9; ctx.strokeRect(x,y,w,h);
      if (isT || (ev && (ev.change_type==="state_change" || ev.change_type==="replacement") && c!==COLORS.unchanged)) {
        ctx.fillStyle="#0f172a"; ctx.font="bold 10px sans-serif"; ctx.fillText(`${o.stable_id} ${o.category||""}`, x, Math.max(top+9,y-2));
      }
    }
    ctx.fillStyle="#10233f"; ctx.font="bold 14px sans-serif"; ctx.fillText(title, x0+8, 22); ctx.restore();
    return {tx,tz};
  };
  const pa = drawPanel(objsA, "a", gap, `Before: ${pair.state_a_id}`);
  const pb = drawPanel(objsB, "b", gap*2+panelW, `After: ${pair.state_b_id}`);
  if (ev && (ev.change_type === "relocation" || ev.change_type === "replacement")) {
    const ba = ev.before_object_id !== null && ev.before_object_id !== undefined ? objsA.find(o=>o.stable_id===ev.before_object_id) : null;
    const ab = ev.after_object_id !== null && ev.after_object_id !== undefined ? objsB.find(o=>o.stable_id===ev.after_object_id) : null;
    if (ba && ab && ba.center && ab.center) {
      const p1 = pa.tx(ba.center[0]), q1 = pa.tz(ba.center[2]);
      const p2 = pb.tx(ab.center[0]), q2 = pb.tz(ab.center[2]);
      ctx.save(); ctx.strokeStyle="#2563eb"; ctx.lineWidth=2.2; ctx.beginPath(); ctx.moveTo(p1,q1); ctx.lineTo(p2,q2); ctx.stroke();
      ctx.fillStyle="#2563eb"; ctx.beginPath(); ctx.arc(p2,q2,4,0,Math.PI*2); ctx.fill(); ctx.restore();
    }
  }
  if (ev && ev.change_type === "replacement") {
    // arrow old->new within after panel if old visible; show labels
    ctx.save(); ctx.fillStyle="#5b21b6"; ctx.font="bold 12px sans-serif"; ctx.fillText(`Replacement: old id ${ev.before_object_id} → new id ${ev.after_object_id}`, gap, H-28);
    ctx.restore();
  }
  ctx.fillStyle="#64748b"; ctx.font="11px sans-serif"; ctx.textAlign="center"; ctx.fillText("Offline Scene Planning Preview — support/spatial relations & events; NOT Habitat-Sim RGB", W/2, H-8);
}
function drawEvents() {
  const pair = getPair(state.pairId); if (!pair) return;
  if (!state.eventId || !(pair.events||[]).find(e=>e.event_id===state.eventId)) updateEventOptions();
  const ev = (pair.events || []).find(e=>e.event_id===state.eventId) || (pair.events||[])[0];
  drawEventCanvas($("events-canvas"), pair, ev);
  $("events-list").innerHTML = (pair.events || []).map(e => `<div class="list-item ${e.event_id===state.eventId?"active":""}" data-eid="${esc(e.event_id)}">${badge(e.change_type, "type")} ${esc(e.event_id)}</div>`).join("");
  $("events-list").querySelectorAll(".list-item").forEach(el => el.onclick = () => { state.eventId = el.dataset.eid; $("events-event").value = state.eventId; drawEvents(); });
  const box = $("events-details");
  if (!ev) { box.innerHTML = `<p class="muted">无可显示事件。</p>`; return; }
  const rels = (pair.inter_event_relations || []).filter(r => r.event_a === ev.event_id || r.event_b === ev.event_id);
  const ctx = (pair.event_local_contexts || []).find(c => c.event_id === ev.event_id);
  const rows = (pair.event_spatial_relation_changes || []).filter?.(x=>x.event_id===ev.event_id) || [];
  box.innerHTML = `<h3>Event <span class="mono">${esc(ev.event_id)}</span></h3>
    <p>${badge(TYPE_ZH[ev.change_type] || ev.change_type, "type")} ${badge("subtype: " + (ev.change_subtype||"—"))} ${badge("scene: " + pair.scene_id)}</p>
    <div class="kv"><div>Before / After object</div><div class="mono">${esc(ev.before_object_id ?? "—")} ${esc(ev.before_category||"")} → ${esc(ev.after_object_id ?? "—")} ${esc(ev.after_category||"")}</div>
    <div>Template before/after</div><div class="mono">${esc(ev.before_template||"—")} → ${esc(ev.after_template||"—")}</div>
    <div>Translation before</div><div>${esc(JSON.stringify(ev.before_translation))}</div><div>Translation after</div><div>${esc(JSON.stringify(ev.after_translation))}</div>
    <div>Support before→after</div><div>${esc(ev.before_support_id ?? "—")} → ${esc(ev.after_support_id ?? "—")}</div>
    <div>Displacement / rotation delta</div><div>${fmt(ev.displacement,3)} m / ${fmt(ev.rotation_delta,2)}°</div>
    ${ev.change_type==="state_change"?`<div>Articulated joint</div><div>${esc(ev.joint_id)} · ${esc(ev.joint_type)} · ${esc(ev.before_joint_position)} → ${esc(ev.after_joint_position)} (${esc(ev.before_semantic_state)} → ${esc(ev.after_semantic_state)})</div>`:""}
    <div>Local group IDs</div><div class="mono">${esc((ctx?.local_group_ids||[]).join(", ")||"—")}</div>
    <div>局部同类/同功能候选</div><div class="mono">${esc((ctx?.local_similar_peer_ids||[]).join(", ")||"—")}</div>
    <div>局部未变化相似候选</div><div class="mono">${esc((ctx?.local_unchanged_similar_peer_ids||[]).join(", ")||"—")}</div>
    <div>Spatial relation changes</div><div class="mono">${esc(JSON.stringify(ev.spatial_relation_changes||[]))}</div>
    <div>Evidence / dependency</div><div class="mono">${esc(JSON.stringify(ev.evidence_summary||ev.evidence||{}).slice(0,900))}</div>
    <div>Validation layer</div><div>offline_heuristic_passed=${pair.validation?.offline_heuristic_passed}; mesh/navmesh/physics/render/human=pending; scene_review=pending</div></div>
    <h3>关联事件（同局部组/同类型/跨变化类型）</h3><div style="max-height:180px;overflow:auto"><table><thead><tr><th>Event A</th><th>Event B</th><th>Same group</th><th>Same target</th><th>Same type</th></tr></thead><tbody>${rels.slice(0,80).map(r=>`<tr><td class="mono">${esc(r.event_a)}</td><td class="mono">${esc(r.event_b)}</td><td>${r.same_local_group?"yes":""}</td><td>${r.same_target_object?"yes":""}</td><td>${r.same_change_type?"yes":"different"}</td></tr>`).join("")}</tbody></table></div>
    <p class="muted">Multi-event 结果来自完整状态 diff + 显式 replacement lineage；全部为离线规划/状态一致性检查，尚无真实渲染或人工场景审核。</p>`;
}

// ---------------- Counterfactual Viewer ----------------
function initCounterfactual() {
  const cf = state.data.counterfactual_pairs || {};
  const pairs = cf.pairs || [], controls = cf.controls || [];
  let html = `<div class="note"><strong>Counterfactual Viewer：</strong>复用冻结保留的严格反事实场景状态（已剥离所有 Question/Answer/语言文本）；展示共享状态等价性、stable_id 无关 renderable hash、视觉可辨识性记录与配对关系。渲染等价性/真实视觉验证仍 pending；本阶段不生成反事实问题。</div>`;
  html += `<div class="card"><h3>严格反事实正样本场景对（${pairs.length}）</h3><table><thead><tr><th>Pair</th><th>Type</th><th>Scene</th><th>Shared visit / hash</th><th>State equivalence</th><th>ID-independent</th><th>Strict</th><th>V2 re-verification</th><th>成员状态文件</th></tr></thead><tbody>` +
    pairs.map(p => `<tr><td class="mono">${esc(p.pair_id || p.source_pair_id)}</td><td>${esc(p.pair_type)}</td><td>${esc(p.source_scene_id)}</td><td class="mono">${esc(p.shared_visit_id||"")}<br>${esc((p.shared_state_hash||"").slice(0,20))}…</td><td>${badge("existing=" + p.state_equivalence_verified, p.state_equivalence_verified?"ok":"warn")}</td><td>${badge(String(p.stable_id_independent_state_equivalence_verified))}</td><td>${badge("strict=" + p.strict_construction_verified, p.strict_construction_verified?"ok":"warn")}</td><td>${esc(JSON.stringify(p.complex_scene_v2_verification||{}).slice(0,420))}</td><td class="mono">${(p.pair_members||[]).map(m=>`<div>${esc(m.member_id)}: ${esc(JSON.stringify(m.state_files||{}))}</div>`).join("")}</td></tr>`).join("") +
    `</tbody></table><p class="muted">反事实正样本仅提供场景状态配对（same final/different history, same initial/different outcome）；无语言问题文本。未标识为 ID-only swap 防护已验证（复用冻结记录 + v2 重新等价性检查见上）。</p></div>`;
  html += `<div class="card"><h3>Controls / 诊断控制（${controls.length}）</h3><table><thead><tr><th>Pair</th><th>Pair type</th><th>Scene</th><th>Control branch</th><th>Shared hash</th><th>V2 verification</th></tr></thead><tbody>` +
    controls.map(p => `<tr><td class="mono">${esc(p.pair_id || p.source_pair_id)}</td><td>${esc(p.pair_type)}</td><td>${esc(p.source_scene_id)}</td><td>${badge("control","warn")}</td><td class="mono">${esc((p.shared_state_hash||"").slice(0,24))}…</td><td>${esc(JSON.stringify(p.complex_scene_v2_verification||{}).slice(0,360))}</td></tr>`).join("") +
    `</tbody></table><p class="muted">Additional control metadata records: ${cf.counts?.additional_control_metadata ?? 0}；仅场景级控制元数据，无问答文本。</p></div>`;
  $("tab-counterfactual").innerHTML = html;
}

// ---------------- Trajectory Viewer ----------------
function initTrajectory() {
  $("trajectory-controls").innerHTML = `<label>Scene Pair <select id="trajectory-pair"></select></label>`;
  pairOptions($("trajectory-pair"));
  $("trajectory-pair").addEventListener("change", e => { state.pairId = e.target.value || null; drawTrajectory(); });
  state.pairId = (state.data.pairs || [])[0]?.scene_pair_id || null;
  $("trajectory-pair").value = state.pairId || "";
  drawTrajectory();
}
function drawTrajectory() {
  const pair = getPair(state.pairId); const canvas = $("trajectory-canvas"); const ctx = canvas.getContext("2d"); const W=canvas.width,H=canvas.height;
  ctx.clearRect(0,0,W,H); ctx.fillStyle="#fbfdff"; ctx.fillRect(0,0,W,H);
  if (!pair) return;
  const sceneId = pair.scene_id;
  const paths = state.data.trajectory_paths?.[sceneId] || {};
  const sa = getState(pair.state_a_id), sb = getState(pair.state_b_id);
  const tA = sa?.trajectory_index ?? 0, tB = sb?.trajectory_index ?? 1;
  const ptsA = paths[String(tA)] || [], ptsB = paths[String(tB)] || [];
  const allPts = [...ptsA, ...ptsB];
  const changed = (pair.events||[]).flatMap(e=>[e.before_translation,e.after_translation]).filter(Boolean).map(p=>[p[0],p[2]]);
  const all2 = [...allPts, ...changed];
  let minX=Math.min(...all2.map(p=>p[0])), maxX=Math.max(...all2.map(p=>p[0]));
  let minZ=Math.min(...all2.map(p=>p[1])), maxZ=Math.max(...all2.map(p=>p[1]));
  let spanX=Math.max(maxX-minX,.5), spanZ=Math.max(maxZ-minZ,.5);
  minX-=spanX*.06; maxX+=spanX*.06; minZ-=spanZ*.06; maxZ+=spanZ*.06; spanX=maxX-minX; spanZ=maxZ-minZ;
  const margin={l:50,r:20,t:30,b:45}, pw=W-margin.l-margin.r, ph=H-margin.t-margin.b;
  const scale=Math.min(pw/spanX, ph/spanZ);
  const ox=margin.l+(pw-spanX*scale)/2, oy=margin.t+(ph-spanZ*scale)/2;
  const tx=x=>ox+(x-minX)*scale, tz=z=>oy+(maxZ-z)*scale;
  ctx.fillStyle="#eef2f7"; ctx.fillRect(margin.l,margin.t,pw,ph); ctx.strokeStyle="#cbd5e1"; ctx.strokeRect(margin.l,margin.t,pw,ph);
  const drawPath = (pts,color,label,width=2.4) => {
    if (!pts.length) return;
    ctx.save(); ctx.strokeStyle=color; ctx.lineWidth=width; ctx.beginPath();
    pts.forEach((p,i)=>{const x=tx(p[0]),y=tz(p[1]); if(i===0)ctx.moveTo(x,y); else ctx.lineTo(x,y);}); ctx.stroke();
    ctx.fillStyle=color; ctx.beginPath(); ctx.arc(tx(pts[0][0]),tz(pts[0][1]),4,0,Math.PI*2); ctx.fill();
    ctx.fillStyle="#0f172a"; ctx.font="bold 12px sans-serif"; ctx.fillText(label, tx(pts[0][0])+7, tz(pts[0][1])-6);
    ctx.restore();
  };
  // background other official trajectories of this scene
  Object.entries(paths).forEach(([ti, pts]) => { if (Number(ti)!==tA && Number(ti)!==tB) drawPath(pts, "#cbd5e1", `traj_${ti} (unused)`, 1.2); });
  drawPath(ptsA, "#2563eb", `Visit A state ${pair.state_a_id} · traj_${tA} (${ptsA.length} frames)`, 2.6);
  drawPath(ptsB, "#ea580c", `Visit B state ${pair.state_b_id} · traj_${tB} (${ptsB.length} frames)`, 2.6);
  // changed objects centers before/after
  const maps = eventTypeMap(pair);
  for (const [side, st] of [["before", sa], ["after", sb]]) {
    if (!st) continue;
    for (const o of (st.objects||[])) {
      if (!o.center) continue;
      const ct = maps[side]?.[o.stable_id]; if (!ct) continue;
      ctx.fillStyle = COLORS[ct]; ctx.globalAlpha=.85; ctx.beginPath(); ctx.arc(tx(o.center[0]), tz(o.center[2]), 3.5, 0, Math.PI*2); ctx.fill(); ctx.globalAlpha=1;
    }
  }
  ctx.fillStyle="#10233f"; ctx.font="bold 14px sans-serif"; ctx.fillText(`Scene ${sceneId} — Visit A / Visit B trajectories + changed object positions`, margin.l, 20);
  ctx.fillStyle="#64748b"; ctx.font="11px sans-serif"; ctx.textAlign="center"; ctx.fillText("Official complete Full Visit trajectories; no target-directed paths; offline planning geometry only (NOT rendered RGB)", W/2, H-10);
  $("trajectory-legend").innerHTML = `<span><i class="sw" style="background:#2563eb"></i>Visit A (traj_${tA})</span><span><i class="sw" style="background:#ea580c"></i>Visit B (traj_${tB})</span><span><i class="sw" style="background:#cbd5e1"></i>unused official trajectory</span>` +
    Object.entries(COLORS).filter(([k])=>k!=="unchanged").map(([k,c])=>`<span><i class="sw" style="background:${c}"></i>${TYPE_ZH[k]}</span>`).join("");
  const tm = pair.trajectory_manifest || {};
  const vis = pair.visibility_summary || {};
  const sceneSummary = (state.data.scene_index || []).find(s=>s.scene_id===sceneId) || {};
  const assignment = sceneSummary.trajectory_assignment || {};
  $("trajectory-details").innerHTML = `<h3>Trajectory Manifest</h3>
    <div class="kv"><div>Visit A state / traj</div><div>${esc(pair.state_a_id)} · official trajectory_${tA} · ${tm.visit_a?.frames ?? "—"} frames</div>
    <div>Visit B state / traj</div><div>${esc(pair.state_b_id)} · official trajectory_${tB} · ${tm.visit_b?.frames ?? "—"} frames</div>
    <div>Distinct trajectories</div><div>${badge(String(tm.distinct_visit_trajectories), tm.distinct_visit_trajectories?"ok":"bad")}</div>
    <div>Visit type</div><div>${esc(tm.visit_type)} (${esc(tm.full_visit_spec_version||"")})</div>
    <div>Target-directed?</div><div>${badge("false", "ok")} · 无目标导向短窗口/下采样/重复帧</div>
    <div>State asset reuse</div><div>${badge(String(tm.reuses_state_visit_assets), "ok")} · 每个独立状态渲染一次，多个 pair 复用</div>
    <div>Clearance heuristic</div><div class="mono">${esc(JSON.stringify(assignment.total_pose_inside_aabb_count ?? "—"))} pose-inside-AABB; min clearances ${esc(JSON.stringify(assignment.min_clearances_m || []))}</div>
    <div>Validation layers</div><div>offline AABB clearance heuristic only; navmesh/mesh/physics/render pending; real visibility pending</div>
    <div>Visibility precheck</div><div>${esc(JSON.stringify({status:vis.status, targets:vis.target_object_count, peers:vis.peer_object_count}))}</div></div>
    <p class="note">完整轨迹来自官方 default_trajectory_00/01/02（512×512, 30 FPS, 全帧）；按场景级 AABB 间隙启发式分配不同轨迹给三个状态，非目标/QA 导向。真实渲染与 navmesh 碰撞验证在下一阶段人工场景审核通过后执行。</p>
    <details><summary>Raw trajectory assignment / clearance scores</summary><pre class="mono" style="white-space:pre-wrap;max-height:220px;overflow:auto">${esc(JSON.stringify(assignment, null, 1)).slice(0,4000)}</pre></details>`;
}

// ---------------- Scene Review ----------------
function initReview() {
  const tpl = state.data.human_scene_review_template || {};
  $("tab-review").innerHTML = `<div class="note"><strong>人工场景审核（pending）：</strong>自动检查（AABB/support/状态一致性/隔离事件/类型覆盖等）与人工场景审核必须分开记录；本页只保存到浏览器 localStorage 并导出 JSON，不会自动写入/修改模板或宣称已通过人工审核。审核维度：${esc((tpl.reviews?.[0]?.review_dimensions||[]).join(" / "))}</div>
    <div class="card"><div class="review-box">
      <label>Scene Pair <select id="review-pair"></select></label>
      <label>审核状态 <select id="review-status"><option value="pending">pending</option><option value="accepted">accepted</option><option value="needs_revision">needs_revision</option><option value="rejected">rejected</option><option value="basic_control">basic_control</option><option value="ambiguous_control">ambiguous_control</option></select></label>
      <label>审核人 <input id="review-reviewer" type="text" placeholder="reviewer" value="advisor"></label>
      <textarea id="review-comment" rows="3" placeholder="场景评审意见：变化丰富度、局部同类/功能群组、未变化干扰、空间/语义关联、物理合法性、轨迹覆盖、是否需重规划…"></textarea>
      <div class="review-actions"><button id="review-save" class="primary">保存到本地 localStorage</button><button id="review-export">导出 JSON</button><button id="review-clear">清空本地审核</button><span id="review-msg" class="muted"></span></div>
    </div></div><div id="review-list" class="card"></div>`;
  pairOptions($("review-pair"), false);
  $("review-save").onclick = () => {
    const pid = $("review-pair").value; if (!pid) return;
    state.review[pid] = {scene_pair_id: pid, status: $("review-status").value, reviewer: $("review-reviewer").value.trim()||"unknown",
      comment: $("review-comment").value.trim(), timestamp: new Date().toISOString(), source: "local_scene_viewer_localStorage"};
    localStorage.setItem("hssd_complex_scene_review_v2", JSON.stringify(state.review));
    $("review-msg").textContent = "已保存到本地 localStorage（untracked local export; 非自动接受）"; updateReviewList();
  };
  $("review-export").onclick = () => {
    const blob = new Blob([JSON.stringify({schema_version:"hssd_complex_scene_review_export_v2", reviews:state.review}, null, 2)], {type:"application/json"});
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "hssd_complex_scene_review_local_export.json"; a.click(); URL.revokeObjectURL(a.href);
  };
  $("review-clear").onclick = () => { if (confirm("清空本地场景审核记录？")) { state.review = {}; localStorage.removeItem("hssd_complex_scene_review_v2"); updateReviewList(); } };
  updateReviewList();
}
function updateReviewList() {
  const el = $("review-list"); if (!el) return;
  const keys = Object.keys(state.review);
  el.innerHTML = `<h3>本地审核记录（仅浏览器 localStorage）</h3>` + (keys.length ? `<table><thead><tr><th>Scene Pair</th><th>Status</th><th>Reviewer</th><th>Comment</th><th>Time</th></tr></thead><tbody>${keys.map(k=>{const r=state.review[k];return `<tr><td class="mono">${esc(k)}</td><td>${badge(r.status, r.status==="accepted"?"ok":"warn")}</td><td>${esc(r.reviewer)}</td><td>${esc(r.comment)}</td><td>${esc(r.timestamp)}</td></tr>`;}).join("")}</tbody></table>` : `<p class="muted">尚未保存任何本地审核；所有场景方案保持 pending。</p>`) + `<p class="muted">自动检查不代表人工接受；human_scene_review_template.json 中所有记录仍为 pending。</p>`;
}

window.addEventListener("DOMContentLoaded", () => load().catch(err => { document.body.innerHTML = `<pre style="padding:20px;color:#b91c1c">Viewer load failed: ${esc(err)}</pre>`; }));
})();
