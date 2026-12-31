(() => {
"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const COLORS = {addition:"#16a34a", removal:"#dc2626", relocation:"#2563eb", replacement:"#7c3aed", state_change:"#f59e0b", unchanged:"#94a3b8"};
const TYPE_ZH = {addition:"Addition 新增", removal:"Removal 移除", relocation:"Relocation 移动", replacement:"Replacement 替换", state_change:"State Change 状态变化"};
const REL_COLORS = {same_category:"#16a34a", same_function:"#0284c7", spatial_ref:"#d97706", other_changed:"#7c3aed", ordinary:"#94a3b8"};
const state = { data:null, pairId:null, groupId:null, eventId:null, groupObjId:null, cfPairId:null, cfMode:"focus", review:{} };

async function load() {
  const resp = await fetch("data/viewer_data.json", {cache:"no-store"});
  state.data = await resp.json();
  applyStageBanner();
  $("tab-overview").innerHTML = renderOverview();
  setupTabs();
  initStates(); initGroups(); initEvents(); initCounterfactual(); initTrajectory(); initReview();
  const saved = localStorage.getItem("hssd_complex_scene_review_v2");
  if (saved) { try { state.review = JSON.parse(saved); } catch(_) {} }
  updateReviewList();
  document.body.dataset.appReady = "1";
}

function applyStageBanner() {
  const ra = !!(state.data && state.data.real_render_stage && state.data.real_render_stage.available);
  if (!ra) return;
  const banner = document.querySelector(".offline-banner");
  if (banner) {
    banner.innerHTML = 'Offline 场景结构 + Real Habitat-Sim Full Visit 渲染（自动验证完成）<br><span class="banner-sub">真实渲染 512×512 / 30 FPS · Human scene review pending · 无 QA 生成</span>';
    banner.style.background = "#bbf7d0"; banner.style.color = "#14532d"; banner.style.whiteSpace = "normal"; banner.style.maxWidth = "460px";
  }
  const foot = document.querySelector("footer.footer");
  if (foot) foot.innerHTML = '离线场景结构 + 真实 Habitat-Sim Full Visit RGB/Depth/Instance/Part 渲染（自动验证） · 关键帧仅供场景审核，不作未来普通 QA 模型默认输入 · 人工场景审核 pending · 本页不生成任何 Question / Answer / QA Grounding / 难度标注。<a href="../human_scene_review_template.json" target="_blank">场景审核模板</a>';
}
function setupTabs() {
  document.querySelectorAll("#tabs button").forEach(btn => btn.addEventListener("click", () => {
    document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === "tab-" + btn.dataset.tab));
    if (btn.dataset.tab === "states") drawStates();
    if (btn.dataset.tab === "groups") drawGroups();
    if (btn.dataset.tab === "events") drawEvents();
    if (btn.dataset.tab === "counterfactual") drawCounterfactual();
    if (btn.dataset.tab === "trajectory") drawTrajectory();
  }));
}
function badge(text, cls="") { return `<span class="badge ${cls}">${esc(text)}</span>`; }
function fmt(x, n=2) { return (x === null || x === undefined) ? "—" : (typeof x === "number" ? Number(x).toFixed(n) : String(x)); }
function pct(x, n=1) { return (x === null || x === undefined) ? "—" : (Number(x)*100).toFixed(n) + "%"; }
function assetImg(template, cls="asset-thumb") {
  const p = state.data.asset_previews?.by_template?.[template];
  if (!p) return `<span class="chip ord" title="No preview">no preview</span>`;
  return `<img class="${cls}" src="${esc(p)}" loading="lazy" alt="offline GLB geometry preview" title="Offline GLB geometry preview (NOT Habitat-Sim RGB render)" onerror="this.style.display='none'">`;
}
function realRenderAvailable() { return !!(state.data && state.data.real_render_stage && state.data.real_render_stage.available); }
function realAssetUrl(rel) { return rel ? "assets/real_render/" + rel : null; }
function realObjectPreview(sceneId, sid) {
  const sc = (state.data.real_object_previews || {})[String(sceneId)] || {};
  const rec = sc[String(sid)];
  if (rec && rec.observed && rec.file) return realAssetUrl(rec.file);
  return null;
}
function objectThumb(pair, oid, template, cls="asset-thumb") {
  const sceneId = pair ? pair.scene_id : null;
  const real = sceneId ? realObjectPreview(sceneId, oid) : null;
  if (real) {
    const off = assetImg(template, cls + " offline-preview");
    return `<span class="thumb-pair"><img class="${cls} real-object-thumb" src="${esc(real)}" alt="real rendered object crop" title="Real rendered crop from full visit (${esc(sceneId)} stable_id ${esc(oid)})">${off}</span>`;
  }
  return assetImg(template, cls);
}
function realMediaImg(eventId, side, mode, cls="real-keyframe") {
  const media = state._currentEventMedia && state._currentEventMedia[eventId];
  const rel = media && media[side] ? media[side][mode] : null;
  if (!rel) return "";
  return `<img class="${cls}" src="${esc(realAssetUrl(rel))}" alt="real render ${esc(side)} ${esc(mode)}">`;
}
function realEventMediaForPair(pair, eid) { return (pair && pair.render_real && pair.render_real.event_media) ? pair.render_real.event_media[eid] : null; }
function objFromState(pair, oid) {
  if (oid === null || oid === undefined) return null;
  const seen = new Set();
  for (const sid of [pair.state_a_id, pair.state_b_id]) {
    if (seen.has(sid)) continue; seen.add(sid);
    const st = getState(sid); if (!st) continue;
    const o = (st.objects || []).find(x => x.stable_id === Number(oid));
    if (o) return o;
  }
  return null;
}
function objDisplay(pair, oid) {
  const o = objFromState(pair, oid);
  if (o) return {template:o.template_name, name:o.display_name || o.category || "unknown", category:o.category, role:o.semantic_role, role_conf:o.role_confidence, object:o};
  for (const ev of (pair.events || [])) {
    if (ev.before_object_id === Number(oid)) return {template:ev.before_template, name:ev.before_template || "?", category:ev.before_category, role:null};
    if (ev.after_object_id === Number(oid)) return {template:ev.after_template, name:ev.after_template || "?", category:ev.after_category, role:null};
  }
  return {template:null, name:"?", category:"?", role:null};
}
function pairOptions(select, includeAll=true) {
  const pairs = state.data.pairs || [];
  select.innerHTML = (includeAll ? `<option value="">全部 / 仅按 Scene</option>` : "") + pairs.map(p => `<option value="${esc(p.scene_pair_id)}">${esc(p.scene_pair_id)} · ${esc(p.scene_id)} · ${p.event_count} events</option>`).join("");
}
function getPair(id) { return (state.data.pairs || []).find(p => p.scene_pair_id === id) || null; }
function getState(id) { return (state.data.states || {})[id] || null; }
function getGroups(sceneId) { return ((state.data.local_groups || {})[sceneId] || {}).groups || []; }

// ---------------- Overview ----------------
function renderOverview() {
  const ds = state.data.dataset_summary || {};
  const ba = state.data.review_corrections_summary || {};
  const cf = state.data.counterfactual_pairs || {};
  const scenes = state.data.scene_index || [];
  const pairs = state.data.pairs || [];
  const ls = ds.local_group_stats || {};
  const afterG = ls.after || {}, beforeG = ls.before || {};
  const ca = ds.cross_event_associations || {};
  const ida = ds.identity_ambiguity || {};
  const vis = ds.visibility_summary || {};
  const clr = ds.trajectory_clearance_summary || {};
  const eff = ds.effective_candidate_stats || {};
  const ops = ds.independent_physical_operations_total;
  const stc = ds.strict_type_pair_coverage || {};
  const sem = ds.semantic_mapping_summary || {};
  const stats = [
    ["源房屋 / 独立状态 / 状态对", `${ds.source_scene_count ?? "—"} / ${ds.independent_house_state_count ?? "—"} / ${ds.effective_comparison_pair_count ?? "—"}`, "结构冻结未改；3-state 复用"],
    ["Pair 级事件条目", ds.total_pair_event_entries, "比较差异描述符（非独立物理操作数）"],
    ["独立物理变化操作", ops ?? "—", "18 个状态从源场景构造时实际应用的操作；与 416 pair 条目口径不同"],
    ["局部群组（原始/去重）", `${afterG.scene_level_raw_groups_total ?? "—"} / ${afterG.scene_level_unique_member_set_groups_total ?? "—"}`, `重复 ${afterG.scene_level_duplicate_group_records_total ?? 0}；跨 pair 去重含变化群组 ${afterG.dedup_scene_member_set_changed_groups_across_pairs ?? "—"}`],
    ["严格复杂群组（pair 表现）", `${beforeG.pair_level_complex_groups_with_changes_manifestations_total ?? "—"} → ${afterG.pair_level_strict_complex_groups_with_changes_manifestations_total ?? "—"}`, "修正前粗群组共现 → 修正后严格 Type A–H 规则"],
    ["严格 Type F 关联", `${ca.after?.strict_type_f_relation_count ?? "—"} / ${ca.after?.event_pairs_evaluated ?? "—"}`, `仅共现不计数 ${ca.after?.co_occurrence_only_count ?? "—"}；旧 Type F group manifestations ${stc.type_group_manifestations_before?.["Type F Cross-event Relationships"] ?? "—"} → ${stc.type_group_manifestations_after?.["Type F Cross-event Relationships"] ?? "—"}`],
    ["有效局部相关候选/对象", `${fmt(eff.mean,2)} (median ${fmt(eff.median,1)})`, `changed objects ${eff.changed_object_count ?? "—"}; zero-related ${eff.objects_with_zero_related ?? "—"}；仅场景级潜在候选非 QA hard negative`],
    ["身份歧义审计", `${ida.after?.original_q11_flag_records_total ?? "—"} flags`, `history ${ida.after?.classified_counts?.distinguishable_by_change_history ?? 0} / appearance ${ida.after?.classified_counts?.distinguishable_by_appearance ?? 0} / spatial-only residual ${ida.after?.classified_counts?.distinguishable_by_spatial_location_only ?? 0} / unresolved stable_id-only ${ida.after?.unresolved_only_stable_id_count ?? 0}`],
    ["完整轨迹覆盖（dense 启发式）", `${vis.event_count ?? "—"} events`, `insufficient ${vis.potentially_insufficient_coverage_event_count ?? 0}; occlusion-high ${vis.occlusion_high_risk_heuristic_event_count ?? 0}; moderate ${vis.occlusion_moderate_risk_heuristic_event_count ?? 0}; ok ${vis.potential_coverage_ok_pending_render_event_count ?? 0}（离线启发式；真实渲染结果见下方真实渲染区）`],
    ["轨迹 AABB 间隙审计", `${clr.visits_checked ?? "—"} visits`, `min ${fmt(clr.min_clearance_overall_m,4)}m; <0.05m ${clr["visits_with_min_clearance_lt_0.05m"] ?? "—"} visits; pose-inside-AABB ${clr.camera_pose_inside_any_object_aabb_count_total ?? "—"} frames（changed/part ${clr.camera_pose_inside_changed_object_aabb_count_total ?? 0}）`],
    ["语义/功能映射修正", `${sem.changed_template_count ?? "—"} templates`, "修正 dishwasher→appliance、counter→table_surface、picture→decor 等；低置信度不计入有效候选"],
    ["反事实严格正样本 / 控制", `${cf.counts?.strict_positive_pairs ?? "—"} / ${cf.counts?.control_pairs ?? "—"}`, "共享状态 byte-identical；legacy canonical hash vs v2 renderable hash 差异已解释；无 actual state change"],
    ["人工场景审核", "pending", "自动检查 ≠ 人工接受；人工场景审核 pending；无 QA 生成"],
  ];
  const rsAvail = !!(state.data.real_render_stage && state.data.real_render_stage.available);
  const realNote = rsAvail
    ? "下方独立「真实完整场景渲染与视觉质量验证」区展示真实 Habitat-Sim Full Visit 渲染、真实 Instance/Part Mask 可见性、局部群组/身份/反事实自动验证结果；人工场景审核仍为 <code>pending</code>。"
    : "真实 Habitat-Sim 渲染仍为 <code>pending</code>；当前仅展示离线结构。";
  let html = `<div class="note"><strong>Offline Scene Planning Preview（非真实 Habitat-Sim 渲染）· 审核后针对性修正 / 离线结构统计区（与下方真实渲染区分）：</strong>本区统计均为离线场景规划结构，不是真实渲染结果：本地群组按每个变化对象拆分同类/同功能/空间参考/其他真实关联变化对象/普通上下文；语义功能映射修正；跨事件关系区分 co-occurrence / local / semantic / spatial-event dependency；身份歧义原 flag 保留并分类；反事实 legacy-vs-v2 hash 差异澄清；P01 与全量完整轨迹 dense frustum/pixel-area/occlusion 与 modified-state AABB clearance 审计。${realNote}<strong>未生成任何 Question/Answer/QA 矩阵/难度标注/VLM/3D Grounding。</strong></div>`;
  html += `<div class="stat-grid">` + stats.map(x => `<div class="stat-card"><div class="stat-num" style="font-size:${String(x[1]).length>18?"16px":"20px"}">${esc(x[1])}</div><div class="stat-label">${esc(x[0])} · ${esc(x[2])}</div></div>`).join("") + `</div>`;
  html += `<div class="two-col"><div class="card"><h3>修正前后对比（保留历史统计）</h3><table><thead><tr><th>指标</th><th>修正前（快照）</th><th>修正后</th></tr></thead><tbody>
    <tr><td>pair 级含变化群组</td><td>${beforeG.pair_level_groups_with_changed_events_manifestations_total ?? "—"}</td><td>${afterG.pair_level_groups_with_changed_events_manifestations_total ?? "—"}</td></tr>
    <tr><td>pair 级复杂/严格复杂群组</td><td>${beforeG.pair_level_complex_groups_with_changes_manifestations_total ?? "—"}</td><td>${afterG.pair_level_strict_complex_groups_with_changes_manifestations_total ?? "—"}</td></tr>
    <tr><td>去重含变化群组（scene+member set）</td><td>${beforeG.legacy_dedup_scene_member_set_changed_groups_across_pairs ?? "—"}</td><td>${afterG.dedup_scene_member_set_changed_groups_across_pairs ?? "—"}</td></tr>
    <tr><td>严格 Type F 关系数 / 评估事件对</td><td>legacy 仅布尔共现（4051 关系记录）</td><td>${ca.after?.strict_type_f_relation_count ?? "—"} / ${ca.after?.event_pairs_evaluated ?? "—"}（co-occurrence-only ${ca.after?.co_occurrence_only_count ?? "—"}）</td></tr>
    <tr><td>原始 q11/visual duplicate flags</td><td>${ida.before?.original_q11_flag_records_total ?? "—"}</td><td>${ida.after?.original_q11_flag_records_total ?? "—"}（保留未清除；unresolved stable_id-only ${ida.after?.unresolved_only_stable_id_count ?? 0}）</td></tr>
    <tr><td>类型 pair 覆盖（A–H）</td><td>${Object.entries(stc.before||{}).map(([k,v])=>`${k.split(" ")[1]}:${v}`).join(" ")}</td><td>${Object.entries(stc.after||{}).map(([k,v])=>`${k.split(" ")[1]}:${v}`).join(" ")}</td></tr>
  </tbody></table><p class="muted">历史快照：<code>outputs/hssd_complex_scene_pilot_v2_pre_correction/</code>；修正后统计：<code>quality_reports/review_corrections_summary.json</code>。Scene states/events/state reuse/full-visit trajectories 未改。</p></div>
  <div class="card"><h3>严格复杂类型 group 呈现（修正后）</h3><table><thead><tr><th>Scene-type</th><th>pair 覆盖</th><th>group manifestations（旧 → 新）</th></tr></thead><tbody>` +
    Object.keys(stc.after || {}).map(t => `<tr><td>${esc(t)}</td><td>${stc.after[t]}/18</td><td>${stc.type_group_manifestations_before?.[t] ?? "—"} → ${stc.type_group_manifestations_after?.[t] ?? "—"}</td></tr>`).join("") +
    `</tbody></table><p class="muted">Type I Counterfactual Scene Pairs 单独见 Counterfactual 页与 <code>quality_reports/counterfactual_hash_audit.json</code>；所有类型均为场景级结构覆盖，不代表 QA 难度/唯一性/单访问捷径已通过。</p></div></div>`;
  html += `<div class="card"><h3>各源场景变化与修正统计</h3><table><thead><tr><th>Scene</th><th>Split</th><th>原始物体</th><th>状态 / 状态访问帧</th><th>Pair 事件条目 / 均值</th><th>受影响对象均值</th><th>独立状态构造操作</th><th>局部群组（原始 / 去重含变化）</th><th>严格 / 旧复杂群组 manifestations</th><th>严格 Type F</th><th>覆盖不足 / occlusion-high events</th><th>最小 clearance</th><th>审查</th></tr></thead><tbody>` +
    scenes.map(sc => {
      const pd = (ba.per_source_scene_change_density || {})[sc.scene_id] || {};
      const dd = pd.local_group_dedup || {};
      return `<tr><td class="mono">${esc(sc.scene_id)}</td><td>${esc(sc.split)}</td><td>${pd.source_object_count ?? sc.object_count_total}</td><td>${pd.state_count ?? sc.state_count} / ${pd.state_trajectory_frames_total ?? "—"}</td><td>${pd.pair_level_event_entries_total ?? "—"} / ${fmt(pd.pair_event_count_mean,2)}</td><td>${fmt(pd.pair_affected_object_count_mean,2)}</td><td>${pd.independent_state_construction_physical_operations_total ?? "—"}</td><td>${dd.raw_group_records ?? "—"} / ${pd.strict_complex_groups_with_changes_manifestations_total != null ? "<span class='muted'>—</span>" : "—"}</td><td>${pd.strict_complex_groups_with_changes_manifestations_total ?? "—"} / ${pd.legacy_complex_groups_with_changes_manifestations_total ?? "—"}</td><td>${pd.strict_type_f_relation_count ?? "—"}</td><td>${pd.potential_coverage_insufficient_event_count ?? 0} / ${pd.occlusion_high_risk_heuristic_event_count ?? 0}</td><td>${fmt(pd.min_trajectory_clearance_m,4)} m</td><td>${badge("pending","warn")}</td></tr>`;
    }).join("") + `</tbody></table></div>`;
  html += `<div class="card"><h3>五类变化分布与阶段边界</h3><div class="two-col"><div><table><thead><tr><th>变化类型</th><th>pair 事件条目</th><th>出现 pair 数</th></tr></thead><tbody>` +
    Object.keys(TYPE_ZH).map(k => `<tr><td>${TYPE_ZH[k]}</td><td>${ds.five_change_type_totals_across_pairs?.[k] ?? 0}</td><td>${ds.five_change_type_pair_presence?.[k] ?? 0}</td></tr>`).join("") +
    `</tbody></table></div><div><p><strong>质量报告：</strong></p><ul><li><code>quality_reports/review_corrections_summary.json</code>（修正前后统计）</li><li><code>quality_reports/trajectory_coverage_audit.json</code>（全量 dense visibility + clearance）</li><li><code>quality_reports/p01_targeted_trajectory_coverage_audit.json</code>（P01 左侧新增画作/移除物体/状态变化部件定向审计）</li><li><code>quality_reports/identity_ambiguity_audit.json</code>（178 flags 分类，保留不清理）</li><li><code>quality_reports/counterfactual_hash_audit.json</code>（legacy vs v2 hash 解释）</li><li><code>quality_reports/semantic_function_mapping_audit.json</code>（语义/功能映射修正）</li></ul></div></div></div>`;
  html += renderRealOverviewHtml();
  let honesty = (state.data.honesty_notes || []).slice();
  if (rsAvail) {
    const realNotes = [
      "阶段区分：离线结构构造阶段（历史）已完成并冻结；真实 Habitat-Sim GPU Full Visit 渲染与自动视觉质量验证在独立渲染阶段完成（Job 8520，2026-12-31）。",
      "真实渲染自动验证结果：19/19 新渲染 tasks + 16 个严格复用 full visits（32,941 帧）；416 pair 事件中 301 render_validated、111 occluded、4 insufficient；真实有效局部群组 578/745；AABB 启发式 high-risk 侧误报 266/422。",
      "真实渲染自动验证不是人工场景接受；人工场景审核仍为 pending，所有场景/事件 formal_valid=false；未生成任何 Question/Answer/QA Grounding/难度标注；关键帧仅供场景审核，不作未来普通 QA 模型默认输入。"
    ];
    honesty = realNotes.concat(honesty.map(x => x.startsWith("Only offline planning") ? "离线阶段记录（历史）：" + x : x.startsWith("Strict counterfactual") ? "离线阶段记录（历史）：共享状态渲染等价性已在真实渲染阶段自动验证；" + x : "离线阶段记录：" + x));
  }
  html += `<div class="card"><h3>诚实性与阶段边界</h3><ul>${honesty.map(x => `<li>${esc(x)}</li>`).join("")}</ul><p class="muted">本地数据：<code>outputs/hssd_complex_scene_pilot_v2/</code>；真实渲染数据：<code>outputs/hssd_complex_scene_pilot_v2_render/</code>；历史快照：<code>outputs/hssd_complex_scene_pilot_v2_pre_correction/</code> 与 <code>outputs/hssd_complex_scene_pilot_v2_pre_real_render_snapshot/</code>。资产缩略图分两种：离线 GLB 几何预览（trimesh+PIL flat shading）与真实 Habitat-Sim 渲染裁剪（标注 real）。</p></div>`;
  return html;
}
function renderRealOverviewHtml() {
  const rs = state.data.real_render_stage || {};
  if (!rs.available) {
    return `<div class="card"><h3>真实完整场景渲染与视觉质量验证</h3><p class="muted">真实渲染验证数据尚未生成（GPU 批次未完成）。当前页面仍为离线规划审核版本；所有真实渲染/可见性状态 pending。</p></div>`;
  }
  const f = rs.final_acceptance || {};
  const rf = f.render_success_failure || {};
  const evs = f.real_event_visibility || {};
  const hc = f.aabb_heuristic_misjudgment || {};
  const lg = f.local_groups_summary || {};
  const fv = f.five_types_summary || {};
  const cf = f.counterfactual_summary || {};
  const idr = f.identity_summary || {};
  const pf = (rs.preflight || {}).summary || {};
  const ti = f.type_a_to_i_real_visual_validity || {};
  const cards = [
    ["真实渲染任务", `${rf.new_render_tasks_completed ?? "—"}/${rf.new_render_tasks_total ?? "—"}`, `失败 ${rf.new_render_tasks_failed ?? "—"} · 未运行 ${rf.new_render_tasks_not_run ?? "—"}`],
    ["实际 GPU job 时间", `${fmt(rf.actual_gpu_job_elapsed_seconds,1)} s (${fmt(rf.actual_gpu_job_elapsed_hours,3)} h)`, `Job ${f.job_id ?? "—"}`],
    ["新增 / 复用渲染帧", `${rf.new_rendered_frames_completed ?? "—"} / ${rf.reused_existing_frames ?? "—"}`, `总需求 ${rf.unique_required_frames_total ?? "—"} 帧；复用 ${rf.visual_asset_reuse?.reused_visits ?? "—"} visits（${fmt((rf.visual_asset_reuse?.reuse_ratio_frames || 0)*100,1)}%）`],
    ["416 事件真实可见性", `${evs.event_status_counts?.render_validated ?? "—"} / ${f.real_event_visibility?.event_count ?? 416}`, `render_validated ${evs.event_status_counts?.render_validated ?? 0} · occluded ${evs.event_status_counts?.occluded ?? 0} · insufficient ${evs.event_status_counts?.insufficient_visual_evidence ?? 0}`],
    ["AABB 启发式误判", `${hc.high_risk_sides_that_are_real_render_validated ?? "—"}/${hc.high_risk_sides_total ?? "—"} high-risk 侧真实可见`, `FP率 ${fmt((hc.high_risk_side_false_positive_rate || 0)*100,1)}%；offline-ok 侧真实未验证 ${hc.offline_ok_sides_that_are_not_real_render_validated ?? "—"}/${hc.offline_ok_sides_total ?? "—"}`],
    ["真实有效局部群组", `${lg.pair_group_reports_visually_valid_total ?? "—"} / ${lg.pair_group_reports_strict_offline_total ?? "—"} strict offline`, `去重严格 ${lg.strict_offline_dedup_scene_member_set_groups ?? "—"} → 真实有效 ${lg.visually_valid_dedup_scene_member_set_groups ?? "—"}；历史 497 群组中视觉有效 ${lg.legacy_497_scene_complex_groups_audit_counts?.visually_valid_active_group ?? 0}`],
    ["真实有效五类变化事件", `${fv.real_render_validated_pair_events ?? "—"} / ${fv.pair_event_entries_total ?? "—"}`, `Add ${fv.addition_render_validated}/${fv.addition_events_total} · Rem ${fv.removal_render_validated}/${fv.removal_events_total} · Reloc ${fv.relocation_render_validated_both_positions}/${fv.relocation_events_total} · Repl ${fv.replacement_both_sides_visible}/${fv.replacement_events_total} · State ${fv.state_change_render_validated}/${fv.state_change_events_total}`],
    ["独立操作 / 去重有效对象", `${f.independent_operations_summary?.real_validated_independent_operations ?? "—"} / ${f.independent_operations_summary?.independent_physical_operations_reconstructed_total ?? "—"} ops`, `pair events 416 vs independent ops 210；有效对象 ${fv.dedup_real_valid_changed_objects ?? "—"}；joints ${fv.real_valid_independent_joints ?? "—"}`],
    ["反事实 / 控制真实验证", `${cf.strict_pairs_shared_render_equivalence_verified ?? "—"}/4 shared eq`, `targets visible both ${cf.strict_pairs_targets_visible_both_visits ?? "—"}/4；no-change controls ${cf.trajectory_no_change_controls_valid ?? "—"}/2，empty mask ${cf.trajectory_no_change_controls_empty_binary_change_mask ?? "—"}/2`],
    ["身份歧义真实复核（76）", `${idr.records_reviewed ?? "—"} records`, `insufficient ${idr.status_counts?.insufficient_visual_evidence ?? 0} · uncertain manual review ${idr.status_counts?.appearance_similarity_uncertain_manual_review ?? 0} · distinguishable ${idr.visually_distinguishable_by_rendered_appearance ?? 0} · multi-view ${idr.records_with_multi_view_coverage ?? 0}`],
    ["渲染前轨迹几何验证", `min mesh ${fmt(pf.real_mesh_min_clearance_overall_m,4)} m`, `base navmesh violation visits ${pf.base_official_navmesh_violation_visit_count ?? 0}；真实碰撞 <0.02m visits ${(pf["real_mesh_min_clearance_lt_0.02m_visits"] || []).length}；AABB inside changed/part 真碰撞 ${pf.aabb_inside_confirmed_real_mesh_collision_frames ?? 0}/${(pf.aabb_inside_changed_or_part_frame_audit || []).length}；轨迹修正 107734158 S0↔S1`],
    ["人工场景审核", "pending", "自动验证 ≠ 人工接受；全部 formal_valid=false；无 QA 生成"],
  ];
  let h = `<div class="card" id="real-render-overview-card"><h3>真实完整场景渲染与视觉质量验证（Habitat-Sim 真实渲染 · 非 QA 阶段）</h3><p class="note"><strong>真实渲染完成，人工审核 pending：</strong>所有可见性/局部群组/身份/反事实验证均基于真实渲染的 Instance Mask / Part Mask / RGB / Depth / Camera 内外参；关键帧仅供场景审核，不作未来普通 QA 模型默认输入；本阶段未生成任何 Question/Answer/QA Grounding/难度标注，未自动接受任何场景。</p><div class="stat-grid">` +
    cards.map(x => `<div class="stat-card"><div class="stat-num" style="font-size:${String(x[1]).length>22?"14px":"18px"}">${esc(x[1])}</div><div class="stat-label">${esc(x[0])} · ${esc(x[2])}</div></div>`).join("") + `</div>`;
  h += `<div class="two-col"><div><h3>Type A–I 真实视觉有效性</h3><pre class="mono" style="white-space:pre-wrap;max-height:260px;overflow:auto">${esc(JSON.stringify(ti, null, 1))}</pre><p class="muted">Type A–H = 真实现实对象可见/共可见/事件 render_validated 后的局部群组类型覆盖；Type I = 反事实对共享状态渲染等价与 target 可见验证。全部为自动验证，非人工接受。</p></div><div><h3>质量报告与失败清单</h3><p class="small">真实渲染报告：<code>outputs/hssd_complex_scene_pilot_v2_render/quality_reports/quality_report_real_scene_validation.md</code></p><p class="small">逐事件记录：<code>validation/real_event_visibility.json</code>；AABB vs 真实：<code>validation/aabb_heuristic_vs_real_visibility.json</code>；局部群组：<code>validation/real_local_group_validation.json</code>；身份：<code>validation/identity_ambiguity_real_review.json</code>；反事实/控制：<code>validation/counterfactual_and_control_real_validation.json</code>；独立操作：<code>validation/independent_operations_real_validation.json</code>；预渲染几何：<code>preflight/trajectory_geometry_validation.json</code>。</p><p class="small">不可见/证据不足事件数：<strong>${(evs.failed_or_invisible_events || []).length}</strong>（完整 ID 列表在报告/JSON；不视为正式可观察变化）。</p><p class="small">渲染前轨迹修正：真实 mesh 验证发现 107734158__S0 打开 Display_Cabinet0001_door01 与官方轨迹间隙 0.015m，交换同场景 S0↔S1 的完整官方轨迹（S2 不变），保持全 visit 覆盖与 pair 内轨迹互异，最小间隙提升至 0.0495m；无 QA/目标导向调整。</p></div></div></div>`;
  return h;
}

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
function drawTopdownPair(canvas, pair, opts={}) {
  const ctx = canvas.getContext("2d"); const W = canvas.width, H = canvas.height; ctx.textAlign="left"; ctx.textBaseline="alphabetic";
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
  const drawPanel = (objs, side, x0, title) => {
    const ox = x0 + (panelW - spanX*scale)/2, oy = top + (panelH - spanZ*scale)/2;
    const tx = x => ox + (x-minX)*scale, tz = z => oy + (maxZ-z)*scale;
    ctx.save(); ctx.strokeStyle="#cbd5e1"; ctx.lineWidth=1; ctx.strokeRect(x0, top, panelW, panelH);
    ctx.fillStyle="#eef2f7"; ctx.fillRect(x0, top, panelW, panelH);
    for (const o of objs) {
      if (!o.bbox_3d) continue;
      const b = o.bbox_3d; const c = colorOf(side, o);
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
  drawPanel(objsA, "a", gap, `Before: ${pair.state_a_id} (${objsA.length} objects)`);
  drawPanel(objsB, "b", gap*2+panelW, `After: ${pair.state_b_id} (${objsB.length} objects)`);
  ctx.fillStyle = "#64748b"; ctx.font = "11px sans-serif"; ctx.textAlign = "center"; ctx.fillText("Offline Scene Planning Preview — top-down X–Z, equal scale; NOT Habitat-Sim rendered RGB", W/2, H-8);
  return {sa, sb};
}
function drawStates() {
  const pairs = state.data.pairs || [];
  const pair = state.pairId ? getPair(state.pairId) : null;
  if (!state.pairId) {
    const first = pairs[0];
    if (first && !pair) { state.pairId = first.scene_pair_id; $("states-pair").value = state.pairId; return drawStates(); }
  }
  drawTopdownPair($("states-canvas"), pair, {labelChanged:true});
  const box = $("states-details");
  if (!pair) { box.innerHTML = `<p class="muted">暂无状态对。</p>`; return; }
  const sa = getState(pair.state_a_id), sb = getState(pair.state_b_id);
  const counts = pair.event_counts_by_type || {};
  const legacy = pair.review_corrections?.legacy_pre_correction_summary || {};
  const objRows = [];
  for (const e of (pair.events || [])) {
    objRows.push(`<tr><td class="mono">${esc(e.event_id)}</td><td>${badge(e.change_type, "type")}</td><td>${esc(e.before_category||"—")} / ${esc(e.after_category||"—")}</td><td class="mono">${esc(e.before_object_id ?? "—")} → ${esc(e.after_object_id ?? "—")}</td><td>${esc(e.before_support_id ?? "—")} → ${esc(e.after_support_id ?? "—")}</td><td>${fmt(e.displacement,3)}</td></tr>`);
  }
  const stateInfo = (s, title) => s ? `<div><strong>${title}</strong>: <span class="mono">${esc(s.state_id)}</span> · objects ${s.objects.length} · traj #${s.trajectory_index} · ${s.trajectory_frames} frames<br><span class="muted">renderable hash:</span> <span class="mono">${esc(s.renderable_state_hash||"")}</span></div>` : "";
  box.innerHTML = `<h3>Scene Pair <span class="mono">${esc(pair.scene_pair_id)}</span></h3>
    ${stateInfo(sa,"Before")}${stateInfo(sb,"After")}
    <p>${badge("scene_review: pending","warn")} ${badge("offline_heuristic_passed=" + pair.validation?.offline_heuristic_passed, pair.validation?.offline_heuristic_passed ? "ok":"bad")} ${badge("real render auto-validation separate; physics/human: pending","warn")}</p>
    <div class="kv"><div>事件数量 / 受影响对象</div><div>${pair.event_count} events / ${pair.affected_object_count} objects</div>
    <div>变化比例(/原始物体)</div><div>${(pair.change_ratio_vs_original*100).toFixed(2)}%</div>
    <div>未变化对象 / 比例</div><div>${pair.unchanged_object_count} / ${(pair.unchanged_ratio_vs_original*100).toFixed(2)}%</div>
    <div>五类变化</div><div>${Object.keys(TYPE_ZH).map(k=>`${badge(TYPE_ZH[k], "type")} ${counts[k]||0}`).join(" ")}</div>
    <div>修正后严格复杂场景类型覆盖</div><div>${(pair.pair_complex_scene_type_coverage||[]).map(x=>badge(x,"type")).join("") || "—"}</div>
    <div>修正前复杂类型覆盖</div><div>${(legacy.pair_complex_scene_type_coverage||[]).map(x=>badge(x,"type")).join("") || "—"}</div>
    <div>复杂群组 / 隔离事件 / ID flags</div><div>${pair.complex_local_groups_with_changes ?? "—"}（旧 ${legacy.complex_local_groups_with_changes ?? "—"}） / ${pair.isolated_event_count ?? "—"}（旧 ${legacy.isolated_event_count ?? "—"}） / ${pair.id_only_ambiguity_risk_count ?? "—"}（unresolved ${pair.unresolved_only_stable_id_count ?? 0}）</div>
    <div>有效局部候选均值</div><div>${fmt(pair.local_group_analysis?.effective_local_related_candidate_stats?.mean,2)}（0相关对象 ${pair.local_group_analysis?.effective_local_related_candidate_stats?.objects_with_zero_related ?? "—"}）</div>
    <div>严格 Type F 关系</div><div>${pair.inter_event_relations_summary?.strict_type_f_relation_count ?? "—"} / ${pair.inter_event_relations_summary?.event_pair_total ?? "—"}（co-occurrence only ${pair.inter_event_relations_summary?.co_occurrence_only_count ?? "—"}）</div>
    <div>轨迹覆盖/间隙</div><div>insufficient ${pair.visibility_summary?.potentially_insufficient_coverage_event_count ?? 0}; occlusion-high ${pair.visibility_summary?.occlusion_high_risk_heuristic_event_count ?? 0}; moderate ${pair.visibility_summary?.occlusion_moderate_risk_heuristic_event_count ?? 0}; min clearance ${fmt(pair.trajectory_clearance_summary?.min_clearance_m_visit_a,4)} / ${fmt(pair.trajectory_clearance_summary?.min_clearance_m_visit_b,4)} m</div>
    <div>自适应预算</div><div>${esc(JSON.stringify(pair.budget || {}))}</div></div>
    <p class="muted">对象列表含类别、Stable ID、支撑关系、位移；事件详情见 Multi-event / Local Group 页；所有资产图为离线 GLB 几何预览，不伪装 Habitat-Sim RGB。</p>
    <h3>事件列表</h3><div class="scroll-box"><table><thead><tr><th>Event</th><th>Type</th><th>Category before/after</th><th>Stable ID</th><th>Support</th><th>Δm</th></tr></thead><tbody>${objRows.join("")}</tbody></table></div>
    ${renderPairRealMediaHtml(pair)}`;
}
function renderPairRealMediaHtml(pair) {
  const rr = pair && pair.render_real;
  if (!rr || !rr.available) return `<div class="note">真实渲染数据尚未就绪（pending GPU batch）；当前仅显示离线规划。</div>`;
  const pm = rr.pair_media || {};
  const sa = getState(pair.state_a_id), sb = getState(pair.state_b_id);
  const va = sa?.render_real?.video, vb = sb?.render_real?.video;
  let h = `<div class="candidate-block"><h3>真实渲染 Before / After（Habitat-Sim full-visit 关键帧）</h3><div class="grid2">`;
  for (const [side, label] of [["before", "Visit A (Before)"], ["after", "Visit B (After)"]]) {
    const m = pm[side];
    if (!m) continue;
    h += `<div><h4>${label} · 真实渲染 frame ${m.frame_index} · visit ${esc(m.visit_id)}</h4>
      <div class="two-col"><img class="real-keyframe" src="${esc(realAssetUrl(m.rgb))}" title="Real RGB"><img class="real-keyframe" src="${esc(realAssetUrl(m.changes_overlay))}" title="Real All-Changes overlay"></div>
      <div class="muted small">changed object IDs 在此时状态: ${esc((m.changed_ids||[]).join(", ")||"none")} · <a target="_blank" href="${esc(realAssetUrl(m.rgb))}">RGB</a> / <a target="_blank" href="${esc(realAssetUrl(m.instance_preview))}">Instance preview</a></div></div>`;
  }
  h += `</div>`;
  if (va || vb) {
    h += `<h4>完整双访问视频（正式 Full Visit 全帧，30 FPS；渲染分辨率 512×512，查看器视频为完整帧序列）</h4><div class="grid2">` +
      (va ? `<div><video controls preload="none" class="real-video" src="${esc(va)}"></video><div class="small muted">Visit A ${esc(pair.state_a_id)} · ${esc(va)}</div></div>` : "") +
      (vb ? `<div><video controls preload="none" class="real-video" src="${esc(vb)}"></video><div class="small muted">Visit B ${esc(pair.state_b_id)} · ${esc(vb)}</div></div>` : "") + `</div>`;
  }
  h += `<p class="muted small">真实渲染 RGB/Depth/Instance/Part 均由 Habitat-Sim GPU 全帧渲染；此处关键帧仅用于场景审核展示，不作为未来普通 QA 模型默认输入；人工场景审核 pending。</p></div>`;
  return h;
}

// ---------------- Local Group Viewer ----------------
function initGroups() {
  $("groups-controls").innerHTML = `<label>Scene Pair <select id="groups-pair"></select></label><label>Local Group <select id="groups-group"></select></label><label>逐变化对象候选 <select id="groups-object"></select></label><label><input type="checkbox" id="groups-show-ordinary" checked> 显示普通上下文</label><label><input type="checkbox" id="groups-show-rels" checked> 显示事件关联线</label>`;
  pairOptions($("groups-pair"));
  $("groups-pair").addEventListener("change", e => { state.pairId = e.target.value || null; state.groupId = null; updateGroupOptions(); drawGroups(); });
  $("groups-group").addEventListener("change", e => { state.groupId = e.target.value || null; state.groupObjId = null; updateGroupObjectOptions(); drawGroups(); });
  $("groups-object").addEventListener("change", e => { state.groupObjId = e.target.value || null; drawGroups(); });
  $("groups-show-ordinary").addEventListener("change", drawGroups);
  $("groups-show-rels").addEventListener("change", drawGroups);
  state.pairId = (state.data.pairs || [])[0]?.scene_pair_id || null;
  $("groups-pair").value = state.pairId || "";
  updateGroupOptions(); drawGroups();
}
function updateGroupOptions() {
  const pair = getPair(state.pairId); if (!pair) return;
  const groups = getGroups(pair.scene_id);
  const reports = new Map((pair.local_group_analysis?.group_reports || []).map(g => [g.group_id, g]));
  const sorted = [...groups].sort((a,b) => (reports.has(b.group_id)?1:0)-(reports.has(a.group_id)?1:0));
  $("groups-group").innerHTML = sorted.map(g => {
    const r = reports.get(g.group_id);
    return `<option value="${esc(g.group_id)}">${esc(g.group_id)} · ${g.member_count} objs${r ? " · CHANGED (" + (r.changed_event_ids||[]).length + " ev, " + (r.complex_scene_types||[]).length + " strict types)" : ""}</option>`;
  }).join("");
  if (!state.groupId || !sorted.find(g => g.group_id === state.groupId)) {
    state.groupId = sorted.find(g => reports.has(g.group_id))?.group_id || sorted[0]?.group_id || null;
  }
  $("groups-group").value = state.groupId || "";
  updateGroupObjectOptions();
}
function groupChangedContexts(pair, report) {
  return (pair.changed_object_contexts || []).filter(c =>
    (report?.changed_object_ids || []).includes(c.object_id) ||
    (report?.changed_candidate_ids || []).includes(c.object_id) ||
    (c.event_ids || []).some(eid => (report?.changed_event_ids || []).includes(eid)));
}
function updateGroupObjectOptions() {
  const pair = getPair(state.pairId); if (!pair) return;
  const report = (pair.local_group_analysis?.group_reports || []).find(g => g.group_id === state.groupId);
  const bks = report ? groupChangedContexts(pair, report) : [];
  $("groups-object").innerHTML = bks.map(b => `<option value="${b.object_id}">${b.object_id} · ${esc(b.category||"?")} · ${esc((b.change_types||[]).join("/"))}</option>`).join("");
  if (!state.groupObjId || !bks.find(b => String(b.object_id) === String(state.groupObjId))) {
    state.groupObjId = bks[0] ? String(bks[0].object_id) : "";
  }
  $("groups-object").value = state.groupObjId || "";
}
function groupObjectContext(pair, ctx, key) {
  const list = ctx?.[key] || [];
  return list;
}
function candidateCategorySets(ctx) {
  const m = new Map();
  for (const x of (ctx?.other_real_related_changed_objects || [])) m.set(x.object_id, {key:"other_changed", label:"其他真实关联变化对象"});
  for (const x of (ctx?.spatial_reference_objects || [])) m.set(x.object_id, {key:"spatial_ref", label:"空间参考物体"});
  for (const x of (ctx?.same_function_related || [])) m.set(x.object_id, {key:"same_function", label:"同功能局部物体"});
  for (const x of (ctx?.same_category_related || [])) m.set(x.object_id, {key:"same_category", label:"同类局部物体"});
  if ($("groups-show-ordinary")?.checked) for (const x of (ctx?.ordinary_context_objects || [])) if (!m.has(x.object_id)) m.set(x.object_id, {key:"ordinary", label:"普通上下文"});
  return m;
}
function centerOfBBox(b) { return b ? [(b.min[0]+b.max[0])/2, (b.min[1]+b.max[1])/2, (b.min[2]+b.max[2])/2] : null; }
function eventCenters(ev) {
  return {before: ev.before_bbox_3d ? centerOfBBox(ev.before_bbox_3d) : (ev.before_translation || null),
          after: ev.after_bbox_3d ? centerOfBBox(ev.after_bbox_3d) : (ev.after_translation || null)};
}
function computeGroupViewBox(pair, group, report) {
  const pts = []; const boxes = [];
  if (group?.bbox_3d) boxes.push(group.bbox_3d);
  const evIds = new Set(report?.changed_event_ids || []);
  for (const ev of (pair.events || [])) {
    if (!evIds.has(ev.event_id)) continue;
    if (ev.before_bbox_3d) boxes.push(ev.before_bbox_3d);
    if (ev.after_bbox_3d) boxes.push(ev.after_bbox_3d);
    if (ev.before_part_bbox_3d) boxes.push(ev.before_part_bbox_3d);
    if (ev.after_part_bbox_3d) boxes.push(ev.after_part_bbox_3d);
  }
  if (!boxes.length) return null;
  let minX = Math.min(...boxes.map(b=>b.min[0])), maxX = Math.max(...boxes.map(b=>b.max[0]));
  let minZ = Math.min(...boxes.map(b=>b.min[2])), maxZ = Math.max(...boxes.map(b=>b.max[2]));
  const pad = Math.max(0.45, Math.max(maxX-minX, maxZ-minZ) * 0.12);
  minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
  const minSpan = 1.6;
  if (maxX - minX < minSpan) { const c=(minX+maxX)/2; minX=c-minSpan/2; maxX=c+minSpan/2; }
  if (maxZ - minZ < minSpan) { const c=(minZ+maxZ)/2; minZ=c-minSpan/2; maxZ=c+minSpan/2; }
  return {minX,maxX,minZ,maxZ,spanX:maxX-minX,spanZ:maxZ-minZ};
}
function drawZoomPanel(canvas, pair, side, group, report, ctx, view, showOrd, showRels) {
  const ctx2 = canvas.getContext("2d"); const W = canvas.width, H = canvas.height; ctx2.textAlign="left"; ctx2.textBaseline="alphabetic";
  ctx2.clearRect(0,0,W,H); ctx2.fillStyle="#fbfdff"; ctx2.fillRect(0,0,W,H);
  if (!view) return {tx:()=>0,tz:()=>0};
  const st = getState(side === "before" ? pair.state_a_id : pair.state_b_id);
  if (!st) return;
  const margin = {l:16, r:16, t:44, b:22}, pw = W-margin.l-margin.r, ph = H-margin.t-margin.b;
  const scale = Math.min(pw/view.spanX, ph/view.spanZ);
  const ox = margin.l + (pw - view.spanX*scale)/2, oy = margin.t + (ph - view.spanZ*scale)/2;
  const tx = x => ox + (x - view.minX)*scale, tz = z => oy + (view.maxZ - z)*scale;
  ctx2.fillStyle="#eef2f7"; ctx2.fillRect(margin.l, margin.t, pw, ph); ctx2.strokeStyle="#cbd5e1"; ctx2.strokeRect(margin.l, margin.t, pw, ph);
  const maps = eventTypeMap(pair);
  const sideKey = side === "before" ? "before" : "after";
  const cmap = side === "before" ? maps.before : maps.after;
  const groupSet = new Set(group?.member_ids || []);
  const cats = candidateCategorySets(ctx);
  const objs = (st.objects || []).filter(o => o.bbox_3d);
  const drawList = [];
  for (const o of objs) {
    const b = o.bbox_3d;
    const inView = !(b.max[0] < view.minX || b.min[0] > view.maxX || b.max[2] < view.minZ || b.min[2] > view.maxZ);
    const inGroup = groupSet.has(o.stable_id);
    const isTarget = ctx && o.stable_id === Number(ctx.object_id);
    const catInfo = cats.get(o.stable_id);
    if (!inView && !inGroup && !isTarget) continue;
    const changed = !!cmap[o.stable_id];
    drawList.push({o, b, inView, inGroup, isTarget, catInfo, changed});
  }
  drawList.sort((a,b) => (b.inGroup?1:0)-(a.inGroup?1:0));
  const ctxRecord = []; const labelQueue = [];
  for (const it of drawList) {
    const {o,b,inGroup,isTarget,catInfo,changed} = it;
    const x = tx(b.min[0]), y = tz(b.max[2]), w = Math.max(2, (b.max[0]-b.min[0])*scale), h = Math.max(2, (b.max[2]-b.min[2])*scale);
    let fill = COLORS.unchanged, alpha = it.inView ? 0.18 : 0.08, stroke = "#cbd5e1", lw = 0.7;
    if (inGroup && !changed) { fill = "#94a3b8"; alpha = 0.42; stroke = "#64748b"; lw = 0.9; }
    if (changed) { fill = COLORS[cmap[o.stable_id]] || "#2563eb"; alpha = 0.72; stroke = "#1e293b"; lw = 1.2; }
    if (catInfo) { stroke = REL_COLORS[catInfo.key] || "#475569"; lw = 2.8; }
    if (isTarget) { stroke = "#facc15"; lw = 4.2; }
    if (!inGroup && !changed && !catInfo && !isTarget) alpha = Math.min(alpha, 0.08);
    ctx2.save(); ctx2.globalAlpha = alpha; ctx2.fillStyle = fill; ctx2.fillRect(x,y,w,h); ctx2.globalAlpha = 1;
    ctx2.strokeStyle = stroke; ctx2.lineWidth = lw; if (catInfo?.key === "ordinary") ctx2.setLineDash([4,3]);
    ctx2.strokeRect(x,y,w,h); ctx2.setLineDash([]); ctx2.restore();
    if ((changed || isTarget || catInfo) && w > 5 && h > 5) {
      let pr = 9;
      if (isTarget) pr = 0; else if (changed) pr = 1; else if (catInfo) pr = ({same_category:2, same_function:3, spatial_ref:4, other_changed:5, ordinary:6}[catInfo.key] || 7);
      labelQueue.push({text:`${o.stable_id} ${o.category || ""}`, x:x+2, y:Math.max(margin.t+11, y-2), pr, bold:isTarget});
    }
    if (catInfo) ctxRecord.push({o, catInfo, isTarget});
  }
  // draw labels with simple collision avoidance (selected target highest priority)
  const placed = [];
  labelQueue.sort((a,b) => a.pr - b.pr);
  for (const lb of labelQueue) {
    ctx2.font = (lb.bold ? "bold " : "") + "9.5px sans-serif";
    const tw = ctx2.measureText(lb.text).width;
    const rect = [lb.x-1, lb.y-10, lb.x+tw+3, lb.y+2];
    if (!lb.bold && placed.some(r => !(rect[2] < r[0] || rect[0] > r[2] || rect[3] < r[1] || rect[1] > r[3]))) continue;
    placed.push(rect);
    ctx2.fillStyle = "rgba(251,253,255,.82)"; ctx2.fillRect(rect[0], rect[1], rect[2]-rect[0], rect[3]-rect[1]);
    ctx2.fillStyle = lb.bold ? "#7c2d12" : "#0f172a"; ctx2.fillText(lb.text, lb.x, lb.y);
  }
  // displacement arrows for relocations in group events
  const evById = new Map((pair.events || []).map(e => [e.event_id, e]));
  for (const evId of (report?.changed_event_ids || [])) {
    const ev = evById.get(evId); if (!ev) continue;
    if (ev.change_type === "relocation") {
      const c = eventCenters(ev); if (!c.before || !c.after) continue;
      const x1=tx(c.before[0]), y1=tz(c.before[2]), x2=tx(c.after[0]), y2=tz(c.after[2]);
      const ghost = side === "before" ? c.after : c.before, gx=tx(ghost[0]), gy=tz(ghost[2]);
      ctx2.save(); ctx2.strokeStyle="#2563eb"; ctx2.lineWidth=2.3; ctx2.setLineDash(side==="before"?[5,3]:[]);
      ctx2.beginPath(); ctx2.moveTo(x1,y1); ctx2.lineTo(x2,y2); ctx2.stroke(); ctx2.setLineDash([]);
      const ang=Math.atan2(y2-y1,x2-x1); ctx2.fillStyle="#2563eb"; ctx2.beginPath(); ctx2.moveTo(x2,y2);
      ctx2.lineTo(x2-8*Math.cos(ang-0.4), y2-8*Math.sin(ang-0.4)); ctx2.lineTo(x2-8*Math.cos(ang+0.4), y2-8*Math.sin(ang+0.4)); ctx2.closePath(); ctx2.fill();
      ctx2.beginPath(); ctx2.arc(gx,gy,4,0,Math.PI*2); ctx2.stroke();
      ctx2.fillStyle="#1d4ed8"; ctx2.font="bold 10px sans-serif"; ctx2.fillText(`${ev.before_object_id} Δ${fmt(ev.displacement,2)}m`, (x1+x2)/2+4, (y1+y2)/2-4);
      ctx2.restore();
    } else if (ev.change_type === "state_change") {
      const pb = ev.before_part_bbox_3d, pa = ev.after_part_bbox_3d;
      const bbp = side === "before" ? pb : pa;
      if (bbp) {
        const x=tx(bbp.min[0]), y=tz(bbp.max[2]), w=Math.max(3,(bbp.max[0]-bbp.min[0])*scale), h=Math.max(3,(bbp.max[2]-bbp.min[2])*scale);
        ctx2.save(); ctx2.strokeStyle="#b45309"; ctx2.lineWidth=2.4; ctx2.setLineDash([5,3]); ctx2.fillStyle="rgba(245,158,11,.18)"; ctx2.fillRect(x,y,w,h); ctx2.strokeRect(x,y,w,h); ctx2.setLineDash([]);
        ctx2.fillStyle="#7c2d12"; ctx2.font="bold 10px sans-serif"; ctx2.fillText(`part ${ev.part_object_id||""} (${side})`, x, Math.max(margin.t+11, y-3)); ctx2.restore();
      }
    } else if (ev.change_type === "replacement") {
      if (side === "before" && ev.before_bbox_3d) {
        const bb = ev.before_bbox_3d, x=tx(bb.min[0]), y=tz(bb.max[2]), w=Math.max(3,(bb.max[0]-bb.min[0])*scale), h=Math.max(3,(bb.max[2]-bb.min[2])*scale);
        ctx2.save(); ctx2.strokeStyle="#be185d"; ctx2.lineWidth=2.4; ctx2.setLineDash([4,3]); ctx2.strokeRect(x,y,w,h); ctx2.setLineDash([]); ctx2.fillStyle="#9d174d"; ctx2.font="bold 10px sans-serif"; ctx2.fillText(`OLD ${ev.before_object_id} ${ev.before_category||""}`, x, Math.max(margin.t+11,y-3)); ctx2.restore();
      }
      if (side === "after" && ev.after_bbox_3d) {
        const bb = ev.after_bbox_3d, x=tx(bb.min[0]), y=tz(bb.max[2]), w=Math.max(3,(bb.max[0]-bb.min[0])*scale), h=Math.max(3,(bb.max[2]-bb.min[2])*scale);
        ctx2.save(); ctx2.strokeStyle="#7c3aed"; ctx2.lineWidth=2.4; ctx2.setLineDash([4,3]); ctx2.strokeRect(x,y,w,h); ctx2.setLineDash([]); ctx2.fillStyle="#5b21b6"; ctx2.font="bold 10px sans-serif"; ctx2.fillText(`NEW ${ev.after_object_id} ${ev.after_category||""}`, x, Math.max(margin.t+11,y-3)); ctx2.restore();
      }
    }
  }
  // strict event relation lines
  if (showRels) {
    for (const r of (report?.strict_inter_event_relations_in_group || [])) {
      const ea = evById.get(r.events?.[0] || r.event_a), eb = evById.get(r.events?.[1] || r.event_b);
      if (!ea || !eb) continue;
      const ca = eventCenters(ea), cb = eventCenters(eb);
      const pa = (side === "before" ? ca.before : ca.after) || ca.after || ca.before;
      const pb = (side === "before" ? cb.before : cb.after) || cb.after || cb.before;
      if (!pa || !pb) continue;
      ctx2.save(); ctx2.strokeStyle="#7c3aed"; ctx2.lineWidth=1.7; ctx2.setLineDash([6,4]);
      ctx2.beginPath(); ctx2.moveTo(tx(pa[0]),tz(pa[2])); ctx2.lineTo(tx(pb[0]),tz(pb[2])); ctx2.stroke(); ctx2.setLineDash([]);
      const dep = (r.dependency_types||[]).join(",") || (r.semantic_association?"semantic":"local");
      ctx2.fillStyle="#5b21b6"; ctx2.font="10px sans-serif"; ctx2.fillText(`F: local+${r.semantic_association?"semantic":"dependency"}`, (tx(pa[0])+tx(pb[0]))/2+4, (tz(pa[2])+tz(pb[2]))/2-4);
      ctx2.restore();
    }
  }
  ctx2.fillStyle="#10233f"; ctx2.font="bold 13px sans-serif";
  ctx2.fillText(`${side === "before" ? "Before" : "After"}: ${pair.state_a_id && side==="before" ? pair.state_a_id : pair.state_b_id} · group ${group?.group_id || ""} zoom`, margin.l, 24);
  ctx2.fillStyle="#64748b"; ctx2.font="10.5px sans-serif";
  ctx2.fillText("Offline X–Z top-down zoom (same coordinate frame); NOT Habitat-Sim RGB", margin.l, H-6);
  return {tx,tz};
}
function candidateListHtml(pair, list, kind, realList) {
  if (!list || !list.length) return `<span class="muted small">无</span>`;
  const byId = new Map((realList || []).map(x => [String(x.object_id), x]));
  return list.map(x => {
    const od = objDisplay(pair, x.object_id);
    const rv = byId.get(String(x.object_id));
    const reasons = (x.evidence?.before || x.evidence?.after) ? `relation: ${(x.evidence.before?.relation_labels||[]).join(",") || "—"} / ${(x.evidence.after?.relation_labels||[]).join(",") || "—"}` :
      (x.reasons ? x.reasons.map(r=>r.reason).join(",") : (x.ordinary_context_reasons ? x.ordinary_context_reasons.join(",") : (x.related_event_ids ? "related events " + x.related_event_ids.join(",") : "")));
    const realBadges = rv ? `${rv.observable_weak ? badge("real visible","ok") : badge("real not visible","warn")} ${rv.visually_related_with_target ? badge("real co-visible " + rv.co_visible_frames_ge16 + "f","ok") : `<span class="chip ord">real co-visible 0f</span>`} ${rv.observable_weak ? `<span class="muted small">area max ${rv.best_frame_area_px ?? "—"}px</span>` : ""}` : "";
    return `<div class="cand-row"><span class="cand-id">${esc(x.object_id)}</span>${objectThumb(pair, x.object_id, od.template)}<span>${esc(x.category || od.category || "?")}</span><span class="muted">${esc(x.semantic_role || od.role || "—")}${x.role_confidence ? " ("+esc(x.role_confidence)+")" : ""}</span>${x.changed ? badge("changed","bad") : badge("unchanged","ok")}${x.existence ? `<span class="chip">${esc(x.existence)}</span>` : ""}${realBadges}<span class="muted small">${esc(reasons).slice(0,150)}</span></div>`;
  }).join("");
}
function renderContextBreakdown(pair, ctx) {
  if (!ctx) return `<p class="muted">该对象在修正后上下文中未找到。</p>`;
  const counts = ctx.counts_by_category || {};
  const cu = ctx.counts_by_category_changed_unchanged || {};
  const rc = pair.render_real?.changed_object_visibility?.[String(ctx.object_id)];
  const rcand = rc?.candidates || {};
  const countBadge = (label, key, cls) => {
    const rkk = {same_category_related:"same_category",same_function_related:"same_function",spatial_reference_objects:"spatial_reference",other_real_related_changed_objects:"other_changed",ordinary_context_objects:"ordinary"}[key];
    const rr = rc?.counts_by_category?.[rkk];
    return `<span class="chip ${cls}">${label}: offline ${counts[key] ?? 0}（变化 ${cu[key]?.[0] ?? 0} / 未变化 ${cu[key]?.[1] ?? 0}）${rr ? ` · real visible ${rr.visible} / co-visible ${rr.co_visible}` : ""}</span>`;
  };
  const rvline = rc ? `<p class="small"><strong>真实渲染可见性复核：</strong>${rc.target_observable_weak ? badge("target real visible (weak)","ok") : badge("target not real visible","warn")} ${rc.target_observable_strong ? badge("strong visible (>=2f,>=40px)","ok") : ""} ${badge("real observable related = " + rc.visually_observable_related_count,"ok")} ${badge("real co-visible related = " + rc.co_visible_related_count, rc.co_visible_related_count>0?"ok":"warn")} ${rc.offline_zero_related ? badge("offline zero-related: basic change/background candidate","warn") : ""}</p>` : "";
  let h = `<div class="candidate-block"><h4>目标对象 ${esc(ctx.object_id)} · ${esc(ctx.category||"?")} · ${esc(ctx.semantic_role||"—")} ${ctx.semantic_role_confidence ? `(${esc(ctx.semantic_role_confidence)})` : ""} · ${esc((ctx.change_types||[]).join("/"))}</h4>
    <div>${objectThumb(pair, ctx.object_id, objDisplay(pair,ctx.object_id).template, "asset-thumb lg")}<span class="small muted">existence ${esc(ctx.side_existence)} · in local group ${ctx.in_local_group ? "yes" : "no"} (${esc((ctx.local_group_ids||[]).join(", ")||"—")}) · members ${ctx.full_local_context_member_count}</span></div>
    <p>${ctx.target_isolation ? badge("TARGET ISOLATION: effective related = 0","bad") : badge("effective related = " + ctx.effective_related_count + " (changed " + ctx.effective_related_changed_count + " / unchanged " + ctx.effective_related_unchanged_count + ")", "ok")} <span class="muted small">场景级潜在候选（非 QA hard negative / 非难度/唯一性验证）</span></p>
    <p>${countBadge("同类局部","same_category_related","cat")} ${countBadge("同功能局部","same_function_related","func")} ${countBadge("空间参考","spatial_reference_objects","spat")} ${countBadge("其他真实关联变化对象","other_real_related_changed_objects","rel")} ${countBadge("普通上下文","ordinary_context_objects","ord")}</p>${rvline}</div>`;
  h += `<div class="candidate-block"><h4 style="color:#166534">同类局部相关（same_category_related）</h4>${candidateListHtml(pair, ctx.same_category_related, "same_category", rcand.same_category_related)}</div>`;
  h += `<div class="candidate-block"><h4 style="color:#0369a1">同功能局部相关（same_function_related）</h4>${candidateListHtml(pair, ctx.same_function_related, "same_function", rcand.same_function_related)}</div>`;
  h += `<div class="candidate-block"><h4 style="color:#b45309">空间参考物体（spatial_reference_objects）</h4>${candidateListHtml(pair, ctx.spatial_reference_objects, "spatial_ref", rcand.spatial_reference_objects)}</div>`;
  h += `<div class="candidate-block"><h4 style="color:#6d28d9">其他真实关联变化对象（other_real_related_changed_objects）</h4>${candidateListHtml(pair, ctx.other_real_related_changed_objects, "other_changed", rcand.other_real_related_changed_objects)}</div>`;
  h += `<details><summary>普通上下文对象（ordinary context）· ${ctx.ordinary_context_count} 个（changed ${ctx.ordinary_context_changed_count} / unchanged ${ctx.ordinary_context_unchanged_count}）— 与硬候选分开显示</summary>${candidateListHtml(pair, ctx.ordinary_context_objects, "ordinary", rcand.ordinary_context_objects)}</details>`;
  return h;
}
function drawGroups() {
  const pair = getPair(state.pairId); if (!pair) return;
  const sceneData = state.data.local_groups?.[pair.scene_id] || {};
  const groups = sceneData.groups || [];
  if (!state.groupId || !groups.find(g=>g.group_id===state.groupId)) updateGroupOptions();
  const group = groups.find(g => g.group_id === state.groupId) || groups[0];
  const report = (pair.local_group_analysis?.group_reports || []).find(g => g.group_id === group?.group_id);
  const ctxs = report ? groupChangedContexts(pair, report) : [];
  if (!state.groupObjId || !ctxs.find(c => String(c.object_id) === String(state.groupObjId))) {
    state.groupObjId = ctxs[0] ? String(ctxs[0].object_id) : "";
  }
  if ($("groups-object")) $("groups-object").value = state.groupObjId || "";
  const selectedCtx = ctxs.find(c => String(c.object_id) === String(state.groupObjId)) || null;
  const hl = new Set(group ? group.member_ids : []);
  drawTopdownPair($("groups-canvas"), pair, {highlightGroup: hl, labelChanged:false});
  const showOrd = !!$("groups-show-ordinary")?.checked;
  const showRels = !!$("groups-show-rels")?.checked;
  const view = computeGroupViewBox(pair, group, report);
  drawZoomPanel($("groups-zoom-a"), pair, "before", group, report, selectedCtx, view, showOrd, showRels);
  drawZoomPanel($("groups-zoom-b"), pair, "after", group, report, selectedCtx, view, showOrd, showRels);
  $("groups-zoom-a-label").textContent = `Before ${pair.state_a_id} · 放大到群组/变化对象 bbox + padding`;
  $("groups-zoom-b-label").textContent = `After ${pair.state_b_id} · 同一坐标/比例（位移箭头与 part bbox 可跨两面板对照）`;
  $("groups-zoom-legend").innerHTML = `<span><i class="sw" style="background:#facc15"></i>选中变化对象</span>` +
    Object.entries(REL_COLORS).map(([k,c]) => `<span><i class="sw" style="background:${c}"></i>${{same_category:"同类相关",same_function:"同功能相关",spatial_ref:"空间参考",other_changed:"其他关联变化对象",ordinary:"普通上下文（虚线）"}[k]}</span>`).join("") +
    `<span><i class="sw" style="background:#94a3b8"></i>群组未变化成员</span><span><i class="sw" style="background:#2563eb"></i>Relocation 位移箭头</span><span><i class="sw" style="background:#b45309"></i>Articulated part 状态</span><span><i class="sw" style="background:#be185d"></i>Replacement old/new</span><span class="muted">资产图为离线 GLB 几何预览；布局为离线 X–Z 非真实 RGB</span>`;
  $("groups-list").innerHTML = groups.map(g => {
    const r = (pair.local_group_analysis?.group_reports || []).find(x=>x.group_id===g.group_id);
    return `<div class="list-item ${g.group_id===state.groupId?"active":""}" data-gid="${esc(g.group_id)}">${esc(g.group_id)} · ${esc((g.group_types||[]).join(","))} · members ${g.member_count}${r ? ` · ${badge("changed " + (r.changed_event_ids||[]).length + " ev","type")} ${badge("strict types " + (r.complex_scene_types||[]).length,"ok")}` : ""}</div>`;
  }).join("");
  $("groups-list").querySelectorAll(".list-item").forEach(el => el.onclick = () => { state.groupId = el.dataset.gid; $("groups-group").value = state.groupId; state.groupObjId = null; updateGroupObjectOptions(); drawGroups(); });
  // zoom details: movement / replacement / state_change comparison cards + relations + context
  let zoomDetails = "";
  if (report) {
    const evById = new Map((pair.events || []).map(e => [e.event_id, e]));
    const groupEvs = (report.changed_event_ids || []).map(id => evById.get(id)).filter(Boolean);
    const mov = groupEvs.filter(e => e.change_type === "relocation");
    const repl = groupEvs.filter(e => e.change_type === "replacement");
    const scEv = groupEvs.filter(e => e.change_type === "state_change");
    zoomDetails += `<div class="two-col">`;
    zoomDetails += `<div class="candidate-block"><h4>位移对比（Before → After）</h4>${mov.length ? mov.map(e => { const c = eventCenters(e); const d = e.displacement ?? (c.before&&c.after ? Math.hypot(c.after[0]-c.before[0], c.after[1]-c.before[1], c.after[2]-c.before[2]) : null); return `<div class="cand-row"><span class="cand-id">${esc(e.before_object_id)} ${esc(e.before_category||"")}</span>${assetImg(e.before_template)}<span>Δ ${fmt(d,3)} m · ${esc(e.change_subtype||"")}</span><span class="muted small">before ${esc(JSON.stringify(e.before_translation||[]))} → after ${esc(JSON.stringify(e.after_translation||[]))}</span></div>`; }).join("") : `<span class="muted">本群组无 relocation 事件</span>`}</div>`;
    zoomDetails += `<div class="candidate-block"><h4>替换对比（Old vs New）</h4>${repl.length ? repl.map(e => `<div class="cand-row"><span class="cand-id">OLD ${esc(e.before_object_id)}</span>${assetImg(e.before_template)}<span>${esc(e.before_category||"")}</span><span>→</span><span class="cand-id">NEW ${esc(e.after_object_id)}</span>${assetImg(e.after_template)}<span>${esc(e.after_category||"")}</span><span class="muted small">${esc(e.change_subtype||"")} · ${esc(String(e.before_template||"").slice(0,10))} → ${esc(String(e.after_template||"").slice(0,10))}</span></div>`).join("") : `<span class="muted">本群组无 replacement 事件</span>`}</div>`;
    zoomDetails += `</div><div class="candidate-block"><h4>Articulated 部件/关节状态对比</h4>${scEv.length ? scEv.map(e => `<div class="cand-row"><span class="cand-id">${esc(e.articulated_object_id)}</span>${assetImg(e.before_template)}<span>${esc(e.after_category||e.before_category||"")}</span><span class="chip spat">joint ${esc(e.joint_id||"—")} · ${esc(e.joint_type||"")}</span><span class="chip">position ${esc(e.before_joint_position)} → ${esc(e.after_joint_position)}</span><span class="chip">${esc(e.before_semantic_state||"")} → ${esc(e.after_semantic_state||"")}</span><span class="muted small">part ${esc(e.part_object_id||"—")} · before/after part bbox ${e.before_part_bbox_3d?"✓":"—"} / ${e.after_part_bbox_3d?"✓":"—"}</span></div>`).join("") : `<span class="muted">本群组无 state_change 事件</span>`}</div>`;
    const rels = report.strict_inter_event_relations_in_group || [];
    const relVisual = pair.render_real?.relation_visual || [];
    zoomDetails += `<div class="candidate-block"><h4>真实跨事件关联线与真实视觉证据（严格 Type F 证据 · ${rels.length} 条；co-occurrence-only ${report.co_occurrence_only_relation_count ?? (report.co_occurrence_only_relations_in_group?.length || 0)} 条不画线/不计 F）</h4>${rels.length ? rels.map(r => {
      const ea = r.event_a || r.events?.[0], eb = r.event_b || r.events?.[1];
      const rv = relVisual.find(x => (x.event_a === ea && x.event_b === eb) || (x.event_a === eb && x.event_b === ea));
      const img = rv && rv.visual_evidence && rv.path ? `<img class="rel-evidence" src="${esc(realAssetUrl(rv.path))}" title="Real cross-event co-visibility evidence">` : `<span class="chip ord">real co-visibility evidence: ${rv ? "none (no co-visible frames >=2)" : "not built"}</span>`;
      return `<div class="cand-row"><span class="cand-id">${esc(ea)} ↔ ${esc(eb)}</span><span class="chip rel">local=${r.local_association} semantic=${r.semantic_association} dependency=${r.spatial_event_dependency}</span><span class="muted small">deps: ${esc((r.dependency_types||[]).join(",")||"—")}; before ${esc((r.before_relation?.relation_labels||[]).join(",")||"—")} → after ${esc((r.after_relation?.relation_labels||[]).join(",")||"—")}; Δcenter ${fmt(r.center_distance_delta_m,3)}m</span>${img}</div>`;
    }).join("") : `<span class="muted">无严格跨事件关联</span>`}</div>`;
    let mediaHtml = `<div class="candidate-block"><h4>真实渲染关键帧对比（group events；RGB / Event overlay / Part overlay）</h4><div class="two-col">`;
    let anyMedia = false;
    for (const eid of (report.changed_event_ids || [])) {
      const ev = evById.get(eid); if (!ev) continue;
      const { m } = realEventMediaForPair ? { m: pair.render_real?.event_media?.[eid] } : { m: null };
      if (!m) continue;
      anyMedia = true;
      mediaHtml += `<div class="media-mini-card"><div class="small"><span class="mono">${esc(eid)}</span> ${badge(ev.change_type,"type")} ${badge(((pair.render_real?.event_visibility?.[eid]?.event_visibility_status) || "pending"), ((pair.render_real?.event_visibility?.[eid]?.event_visibility_status) === "render_validated") ? "ok" : "warn")}</div><div class="two-col">`;
      for (const [side, label] of [["before","Before"],["after","After"]]) {
        const sm = m[side]; if (!sm) continue;
        const src = sm.event_overlay || sm.rgb;
        const p2 = sm.part_overlay || sm.event_overlay || sm.rgb;
        mediaHtml += `<div><div class="small muted">${label} frame ${sm.frame_index}${sm.target_absent ? " · target absent (comparison keyframe)" : ""}</div><img class="media-mini" src="${esc(realAssetUrl(src))}" title="Real ${label} event overlay"><div class="muted small">${sm.part_overlay ? `<a target="_blank" href="${esc(realAssetUrl(p2))}">Part overlay</a>` : ""} <a target="_blank" href="${esc(realAssetUrl(sm.rgb))}">RGB</a></div></div>`;
      }
      mediaHtml += `</div></div>`;
    }
    mediaHtml += `</div>${anyMedia ? "" : `<span class="muted">该群组事件真实渲染媒体尚未就绪或未匹配。</span>`}</div>`;
    zoomDetails += mediaHtml;
  }
  $("groups-zoom-details").innerHTML = zoomDetails;
  // side details
  const box = $("groups-details");
  if (!group) { box.innerHTML = `<p class="muted">无局部群组数据。</p>`; return; }
  const memberRows = (group.members || []).map(m => {
    const gid = m.stable_id; const changed = report?.member_changed_candidate_ids?.includes(gid) || report?.changed_candidate_ids?.includes(gid);
    const evs = (pair.events || []).filter(e => e.before_object_id === gid || e.after_object_id === gid).map(e => e.change_type);
    const cat = selectedCtx ? candidateCategorySets(selectedCtx).get(gid) : null;
    const roles = m.semantic_role ? `${m.semantic_role}${m.semantic_role_confidence ? " ("+m.semantic_role_confidence+")" : ""}` : "—";
    const legacyRole = (m.legacy_semantic_role && m.legacy_semantic_role !== m.semantic_role) ? `<br><span class="muted small">legacy: ${esc(m.legacy_semantic_role)}</span>` : "";
    return `<tr><td class="mono">${gid}</td><td>${esc(m.category)}</td><td>${esc(roles)}${legacyRole}</td><td><div class="asset-cell">${objectThumb(pair, gid, m.template_name)}<div class="nm">${esc(m.display_name||"")}</div></div></td><td>${changed?badge([...new Set(evs)].join("/")||"changed","bad"):badge("unchanged","ok")}</td><td>${cat ? `<span class="chip" style="border-color:${REL_COLORS[cat.key]};color:${REL_COLORS[cat.key]}">${esc(cat.label)}</span>` : (report?.ordinary_context_member_ids?.includes(gid) ? `<span class="muted small">ordinary context</span>` : `<span class="muted">—</span>`)}</td><td>${m.support_parent_stable_id ?? "—"}</td></tr>`;
  }).join("");
  let repHtml = `<p class="muted">该群组在当前 pair 中未检测到变化事件。</p>`;
  if (report) {
    const checks = report.cross_time_potential_checks || {};
    const passedTypes = (report.complex_scene_types || []);
    const evidenceHtml = Object.entries(report.type_evidence || {}).filter(([k,v]) => v.passed).map(([k,v]) => `<details><summary>${esc(k)} · evidence</summary><pre class="mono" style="white-space:pre-wrap;max-height:220px;overflow:auto">${esc(JSON.stringify(v.evidence, null, 1)).slice(0,3500)}</pre></details>`).join("");
    repHtml = `<p>${badge("strict complex_scene_types: " + (passedTypes.join(" | ") || "none"), "type")}</p>
      <div class="kv compact"><div>变化候选 IDs</div><div class="mono">${esc((report.changed_candidate_ids||[]).join(", "))}</div>
      <div>未变化成员 IDs</div><div class="mono">${esc((report.unchanged_candidate_ids||[]).join(", "))}</div>
      <div>同类别/同功能局部 peers (targets)</div><div>${esc((report.same_category_peer_of_changed_ids||[]).join(",") || "—")} / ${esc((report.same_function_peer_of_changed_ids||[]).join(",") || "—")}</div>
      <div>未变化相似 peers</div><div>${esc((report.unchanged_similar_peer_ids||[]).join(", ") || "—")}</div>
      <div>普通上下文成员（排除 changed targets）</div><div class="mono">${esc((report.ordinary_context_member_ids||[]).join(", ") || "—")}</div>
      <div>严格跨事件关联数</div><div>${report.strict_inter_event_relations_in_group?.length || 0} strict / ${report.co_occurrence_only_relation_count ?? (report.co_occurrence_only_relations_in_group?.length || 0)} co-occurrence-only</div>
      <div>空间关系变化事件</div><div>${esc((report.spatial_relation_changed_event_ids||[]).join(", ") || "—")}</div>
      <div>支撑父对象变化事件</div><div>${esc((report.support_parent_changed_event_ids||[]).join(", ") || "—")}</div>
      <div>跨时间结构潜力检查</div><div>${Object.entries(checks).map(([k,v])=>`${v?"✅":"▫️"} ${k}`).join("<br>")}</div></div>
      ${evidenceHtml}
      <p class="muted">严格类型仅统计有对象/空间证据的 Type A–H；普通上下文与有效相关候选分开；不宣称 QA 难度/唯一性/单访问捷径已通过。</p>`;
  }
  const ctxHtml = selectedCtx ? renderContextBreakdown(pair, selectedCtx) : `<p class="muted">该群组无变化对象上下文（可选择其他 group 或 pair）。</p>`;
  box.innerHTML = `<h3>Local Group <span class="mono">${esc(group.group_id)}</span></h3>
    <p>${badge("formation: " + group.formation,"type")} ${badge("members " + group.member_count,"ok")} ${badge("visual duplicate groups: " + (Object.keys(group.same_template_duplicate_groups||{}).length || 0),"warn")} ${badge("scene review pending","warn")}</p>
    <div class="kv compact"><div>局部区域标签</div><div>${esc(group.local_area_label)}</div><div>Anchor</div><div>${esc(group.anchor_stable_id ?? "—")} ${esc(group.anchor_category||"")}</div>
    <div>已修正语义角色</div><div class="small">见成员表；修正记录在 <code>local_groups.review_correction_metadata</code></div></div>
    ${repHtml}
    ${renderGroupRealValidationHtml(pair, group)}
    <h3>逐变化对象局部候选拆分（选择对象）</h3>
    <p class="muted small">选择上方“逐变化对象候选”下拉或成员表对象；放大视图会高亮该对象的有效相关候选、变化/未变化与普通上下文。</p>
    ${ctxHtml}
    <h3>群组成员（Before/After 解析 · 修正语义角色 · 资产几何预览）</h3>
    <div class="scroll-box"><table><thead><tr><th>Stable ID</th><th>Category</th><th>Function (corrected)</th><th>Asset preview / name</th><th>State</th><th>本对象视角</th><th>Support</th></tr></thead><tbody>${memberRows}</tbody></table></div>`;
}

function renderGroupRealValidationHtml(pair, group) {
  const gv = pair.render_real?.group_visual_validation?.[group.group_id];
  if (!gv) return `<div class="candidate-block"><h4>真实渲染局部群组验证</h4><p class="muted small">该群组在当前 pair 无真实渲染复核记录或数据尚未就绪。</p></div>`;
  return `<div class="candidate-block"><h4>真实渲染局部群组验证（Instance Mask 可见性）</h4>
    <p>${gv.visually_valid_group ? badge("real visually valid group","ok") : badge("offline strict only / not visually valid","warn")} ${badge("events render_validated " + (gv.events_render_validated_count ?? 0) + "/" + (gv.changed_event_ids||[]).length, (gv.events_render_validated_count||0)>0?"ok":"warn")} ${badge("contexts co-visible " + (gv.any_context_co_visible_related ? "yes":"no"), gv.any_context_co_visible_related?"ok":"warn")} ${badge("strict relations both events validated = " + (gv.strict_relations_both_events_render_validated ?? 0), "ok")}</p>
    <div class="kv compact"><div>严格离线类型</div><div>${(gv.strict_offline_complex_scene_types||[]).map(x=>badge(x,"type")).join("")||"—"}</div>
    <div>真实视觉有效类型</div><div>${(gv.real_visually_valid_complex_scene_types||[]).map(x=>badge(x,"ok")).join("")||"—"}</div>
    <div>未 render_validated 事件</div><div class="mono small">${esc((gv.events_not_render_validated||[]).join(", ")||"—")}</div>
    <div>未通过原因</div><div>${esc((gv.not_visually_valid_reasons||[]).join("；")||"—")}</div></div>
    <p class="muted small">真实有效群组要求：严格离线类型成立 + 至少一个变化事件 render_validated + 至少一组目标与局部分类候选在同一真实渲染 visit 中 co-visible（或严格关联两事件均 render_validated）。不可见对象不计入有效视觉候选；不生成 QA。</p></div>`;
}

// ---------------- Multi-event Viewer ----------------
function initEvents() {
  $("events-controls").innerHTML = `<label>Scene Pair <select id="events-pair"></select></label><label>Event <select id="events-event"></select></label>`;
  pairOptions($("events-pair"));
  $("events-pair").addEventListener("change", e => { state.pairId = e.target.value || null; state.eventId = null; updateEventOptions(); drawEvents(); });
  $("events-event").addEventListener("change", e => { state.eventId = e.target.value || null; drawEvents(); });
  state.pairId = (state.data.pairs || [])[0]?.scene_pair_id || null;
  $("events-pair").value = state.pairId || "";
  $("events-legend").innerHTML = Object.entries(COLORS).map(([k,c]) => `<span><i class="sw" style="background:${c}"></i>${TYPE_ZH[k]||k}</span>`).join("") + `<span><i class="sw" style="background:#facc15"></i>当前事件目标</span>`;
  updateEventOptions(); drawEvents();
}
function updateEventOptions() {
  const pair = getPair(state.pairId); if (!pair) return;
  $("events-event").innerHTML = (pair.events || []).map(e => `<option value="${esc(e.event_id)}">${esc(e.event_id)} · ${e.change_type}</option>`).join("");
  if (!state.eventId || !(pair.events||[]).find(e=>e.event_id===state.eventId)) state.eventId = pair.events?.[0]?.event_id || null;
  $("events-event").value = state.eventId || "";
}
function drawEventCanvas(canvas, pair, ev) {
  const ctx = canvas.getContext("2d"); const W = canvas.width, H = canvas.height; ctx.textAlign="left"; ctx.textBaseline="alphabetic";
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
  const targetIds = ev ? [ev.before_object_id, ev.after_object_id].filter(x=>x!==null&&x!==undefined).map(Number) : [];
  const drawPanel = (objs, side, x0, title) => {
    const ox = x0+(panelW-spanX*scale)/2, oy=top+(panelH-spanZ*scale)/2;
    const tx=x=>ox+(x-minX)*scale, tz=z=>oy+(maxZ-z)*scale;
    ctx.save(); ctx.fillStyle="#eef2f7"; ctx.fillRect(x0,top,panelW,panelH); ctx.strokeStyle="#cbd5e1"; ctx.strokeRect(x0,top,panelW,panelH);
    for (const o of objs) {
      if (!o.bbox_3d) continue; const b=o.bbox_3d;
      const m = side==="a"?maps.before:maps.after; const c = COLORS[m[o.stable_id] || "unchanged"];
      const isT = targetIds.includes(o.stable_id);
      const x=tx(b.min[0]), y=tz(b.max[2]), w=Math.max(2,(b.max[0]-b.min[0])*scale), h=Math.max(2,(b.max[2]-b.min[2])*scale);
      ctx.globalAlpha = isT ? .95 : (c===COLORS.unchanged ? .22 : .6);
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
  if (ev) {
    const c = eventCenters(ev);
    if (ev.change_type === "relocation" && c.before && c.after) {
      const p1a=pa.tx(c.before[0]), q1a=pa.tz(c.before[2]), p2a=pa.tx(c.after[0]), q2a=pa.tz(c.after[2]);
      const p1b=pb.tx(c.before[0]), q1b=pb.tz(c.before[2]), p2b=pb.tx(c.after[0]), q2b=pb.tz(c.after[2]);
      for (const [x1,y1,x2,y2,ghost] of [[p1a,q1a,p2a,q2a,true],[p1b,q1b,p2b,q2b,false]]) {
        ctx.save(); ctx.strokeStyle="#2563eb"; ctx.lineWidth=2.4; ctx.setLineDash([5,3]); ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke(); ctx.setLineDash([]);
        const ang=Math.atan2(y2-y1,x2-x1); ctx.fillStyle="#2563eb"; ctx.beginPath(); ctx.moveTo(x2,y2); ctx.lineTo(x2-9*Math.cos(ang-0.4),y2-9*Math.sin(ang-0.4)); ctx.lineTo(x2-9*Math.cos(ang+0.4),y2-9*Math.sin(ang+0.4)); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.arc(x2,y2,4,0,Math.PI*2); ctx.fill(); ctx.stroke();
        ctx.fillStyle="#1d4ed8"; ctx.font="bold 10px sans-serif"; ctx.fillText(`Δ ${fmt(ev.displacement,3)} m`, (x1+x2)/2+4, (y1+y2)/2-4); ctx.restore();
      }
    }
    if (ev.change_type === "replacement") {
      const ops = [
        [ev.before_bbox_3d, pa, "#be185d", `OLD ${ev.before_object_id} ${ev.before_category||""}`],
        [ev.after_bbox_3d, pb, "#7c3aed", `NEW ${ev.after_object_id} ${ev.after_category||""}`],
      ];
      for (const [bb, mp, col, label] of ops) {
        if (!bb) continue;
        const x=mp.tx(bb.min[0]), y=mp.tz(bb.max[2]), w=Math.max(3,(bb.max[0]-bb.min[0])*scale), h=Math.max(3,(bb.max[2]-bb.min[2])*scale);
        ctx.save(); ctx.strokeStyle=col; ctx.lineWidth=3; ctx.setLineDash([5,3]); ctx.strokeRect(x,y,w,h); ctx.setLineDash([]);
        ctx.fillStyle=col; ctx.font="bold 11px sans-serif"; ctx.fillText(label, x, Math.max(top+12,y-3)); ctx.restore();
      }
    }
    if (ev.change_type === "state_change") {
      const draws = [[ev.before_part_bbox_3d, pa, "before"], [ev.after_part_bbox_3d, pb, "after"]];
      for (const [bb, mp, side] of draws) {
        if (!bb) continue;
        const x=mp.tx(bb.min[0]), y=mp.tz(bb.max[2]), w=Math.max(3,(bb.max[0]-bb.min[0])*scale), h=Math.max(3,(bb.max[2]-bb.min[2])*scale);
        ctx.save(); ctx.strokeStyle="#b45309"; ctx.lineWidth=2.6; ctx.setLineDash([5,3]); ctx.fillStyle="rgba(245,158,11,.18)"; ctx.fillRect(x,y,w,h); ctx.strokeRect(x,y,w,h); ctx.setLineDash([]);
        ctx.fillStyle="#7c2d12"; ctx.font="bold 10px sans-serif"; ctx.fillText(`part ${ev.part_object_id||""} (${side})`, x, Math.max(top+12,y-3)); ctx.restore();
      }
    }
    // draw selected event strict relation lines to related events
    const rels = (pair.inter_event_relations || []).filter(r => r.strict_type_f_relation && (r.event_a === ev.event_id || r.event_b === ev.event_id));
    for (const r of rels.slice(0, 8)) {
      const otherId = r.event_a === ev.event_id ? r.event_b : r.event_a;
      const other = (pair.events || []).find(e => e.event_id === otherId); if (!other) continue;
      const oc = eventCenters(other);
      const p1 = c.after || c.before, p2b = oc.after || oc.before;
      if (!p1 || !p2b) continue;
      const x1 = pb.tx(p1[0]), y1 = pb.tz(p1[2]), x2 = pb.tx(p2b[0]), y2 = pb.tz(p2b[2]);
      ctx.save(); ctx.strokeStyle="#7c3aed"; ctx.lineWidth=1.5; ctx.setLineDash([5,4]); ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle="#5b21b6"; ctx.font="9.5px sans-serif"; ctx.fillText(`F: ${r.semantic_association?"sem":"dep"}`, (x1+x2)/2+3, (y1+y2)/2-3); ctx.restore();
    }
  }
  ctx.fillStyle="#64748b"; ctx.font="11px sans-serif"; ctx.textAlign="center"; ctx.fillText("Offline Scene Planning Preview — support/spatial relations & events; NOT Habitat-Sim RGB", W/2, H-8);
}
function renderEventVisibility(pair, ev) {
  const ve = (pair.visibility_precheck?.events || []).find(r => r.event_id === ev.event_id);
  if (!ve) return `<p class="muted">无修正后 visibility precheck 数据。</p>`;
  const sideRow = (label, m) => `<tr><td>${label}</td><td>${m.present_in_state ? esc(m.target_kind||"—") : badge("absent","warn")}</td><td>${m.trajectory_frames_total ?? "—"}</td><td>${m.frames_with_projected_bbox_area_ge_min_threshold ?? "—"}</td><td>${fmt(m.estimated_bbox_area_px_max,1)}</td><td>${fmt(m.occlusion_fraction_heuristic,3)}</td><td>${visBadge(m.potential_coverage_status)}</td></tr>`;
  return `<p>${visBadge(ve.object_coverage_status)} ${badge("pending real render", "warn")} ${ve.potentially_insufficient_coverage ? badge("potential coverage insufficient", "bad") : ""} ${ve.occlusion_high_risk_heuristic ? badge("occlusion high-risk heuristic","bad") : ""} ${ve.occlusion_moderate_risk_heuristic ? badge("occlusion moderate-risk heuristic","warn") : ""}</p>
    <table><thead><tr><th>Visit side</th><th>Target kind</th><th>Full-visit frames</th><th>Area≥40px frames</th><th>Max area px</th><th>AABB LOS blocked frac</th><th>Heuristic status</th></tr></thead><tbody>${sideRow("Before visit A", ve.before)}${sideRow("After visit B", ve.after)}</tbody></table>
    <p class="muted small">完整官方轨迹全帧 frustum + 27点 bbox 像素面积 + 采样 AABB LOS 启发式（离线）；真实可见性以 Habitat-Sim 渲染 Instance/Part Mask 为准，见本页真实渲染区。</p>`;
}
function visBadge(st) {
  if (!st) return `<span class="chip">—</span>`;
  const ss = String(st);
  if (ss === "render_validated") return `<span class="vis-ok">render_validated</span>`;
  if (ss === "present_but_unobserved" || ss === "occluded") return `<span class="vis-high">${esc(ss)}</span>`;
  if (ss === "insufficient_visual_evidence") return `<span class="vis-ins">${esc(ss)}</span>`;
  if (ss.includes("insufficient")) return `<span class="vis-ins">${esc(ss)}</span>`;
  if (ss.includes("high")) return `<span class="vis-high">${esc(ss)}</span>`;
  if (ss.includes("moderate")) return `<span class="vis-mod">${esc(ss)}</span>`;
  if (ss.includes("absent")) return `<span class="chip ord">${esc(ss)}</span>`;
  return `<span class="vis-ok">${esc(ss)}</span>`;
}
const REAL_MEDIA_MODES = [["rgb","Real RGB"],["all_changes_overlay","All Changes Overlay"],["all_changes_mask","All Changes Mask"],["event_overlay","Selected Event Overlay"],["event_mask","Selected Event Mask"],["instance_preview","Instance Mask (colorized)"],["part_overlay","Part Overlay"],["part_mask","Part Mask"]];
function renderEventRealHtml(pair, ev) {
  const rr = pair.render_real; const rv = rr?.event_visibility?.[ev.event_id]; const media = rr?.event_media?.[ev.event_id];
  if (!rr || !rr.available) return `<div class="candidate-block"><h4>真实渲染验证</h4><p class="muted">真实渲染数据尚未就绪（pending GPU batch）。</p></div>`;
  if (!rv) return `<div class="candidate-block"><h4>真实渲染验证</h4><p class="muted">该事件无真实渲染验证记录。</p></div>`;
  let h = `<div class="candidate-block" id="event-real-section"><h4>真实渲染事件可见性（Habitat-Sim Instance/Part Mask）</h4>
    <p>${visBadge(rv.event_visibility_status)} ${badge("Before side: " + rv.before_side_status, rv.before_side_status==="render_validated"?"ok":"warn")} ${badge("After side: " + rv.after_side_status, rv.after_side_status==="render_validated"?"ok":"warn")} ${badge("真实渲染 frame: before " + (rv.sides?.before?.best_frame_index ?? "—") + " / after " + (rv.sides?.after?.best_frame_index ?? "—"), "type")}</p>`;
  const rows = [];
  for (const [side,label] of [["before","Before (visit A)"],["after","After (visit B)"]]) {
    const sm = rv.sides?.[side] || {}; const m = sm.metrics || {};
    const heur = rr.heuristic_by_event_side?.[ev.event_id]?.[side];
    rows.push(`<tr><td>${label}</td><td>${visBadge(sm.status)}</td><td>${sm.present_in_state ? esc(sm.target_kind || "—") : badge("absent","warn")}</td><td>${m.frames_area_ge_1px ?? "—"} / ${m.frames_area_ge_16px ?? "—"} / ${m.frames_area_ge_40px ?? "—"}</td><td>${fmt(m.max_area_px,0)} / ${fmt(m.median_area_visible_px,1)}</td><td>${m.longest_run_ge40_frames ?? "—"} f (${m.longest_run_start ?? "—"}–${m.longest_run_end ?? "—"})</td><td>${m.distinct_view_azimuth_bins_8 ?? "—"} / ${m.distinct_camera_grid_cells_0_5m ?? "—"}</td><td>${heur ? esc(heur.offline_class) + " → " + (heur.real_observable ? "real visible" : "real not validated") : "—"}</td></tr>`);
  }
  h += `<table><thead><tr><th>Side</th><th>Real status</th><th>Target kind</th><th>Frames area>=1/16/40px</th><th>Max / median px</th><th>Longest run >=40px</th><th>View bins / cam cells</th><th>Offline heuristic → real</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  const ex = rv.event_extra || {};
  const noteItems = [];
  if (ex.removal_original_location_after_visit_in_frustum_frames !== undefined) noteItems.push(`removal original location after-visit frustum frames: ${ex.removal_original_location_after_visit_in_frustum_frames}`);
  if (ex.addition_before_visit_region_center_in_frustum_frames !== undefined) noteItems.push(`addition before-visit region frustum frames: ${ex.addition_before_visit_region_center_in_frustum_frames}`);
  if (ex.old_new_appearance_comparison) noteItems.push(`replacement appearance: ${JSON.stringify(ex.old_new_appearance_comparison)}; real distinguishable=${ex.old_new_visually_distinguishable_real}`);
  if (ex.joint_id) noteItems.push(`state_change joint=${ex.joint_id} (${ex.joint_type}) ${JSON.stringify(ex.joint_before_after)} ${JSON.stringify(ex.semantic_state_before_after)}; rendered part centroid shift=${ex.rendered_part_world_centroid_shift_m ?? "—"}m (offline bbox shift ${ex.offline_part_bbox_center_shift_m ?? "—"}m)`);
  if ((rv.notes||[]).length) noteItems.push(`notes: ${rv.notes.join("; ")}`);
  if (noteItems.length) h += `<p class="small muted">${esc(noteItems.join(" | "))}</p>`;
  if (media) {
    h += `<h4>真实渲染关键帧与 Mask（Before / After）</h4><div class="grid2">`;
    for (const [side,label] of [["before","Before"],["after","After"]]) {
      const sm = media[side]; if (!sm) continue;
      const modes = REAL_MEDIA_MODES.filter(([k]) => sm[k]);
      const defaultMode = (sm.event_overlay ? "event_overlay" : "rgb");
      h += `<div class="media-viewer" data-side="${side}"><div class="small"><strong>${label}</strong> · frame ${sm.frame_index} · visit <span class="mono">${esc(sm.visit_id)}</span>${sm.target_absent ? ` ${badge("target absent — comparison keyframe","warn")}` : ""}</div><div class="media-buttons">` +
        modes.map(([k,label2]) => `<button type="button" class="media-btn ${k===defaultMode?"active":""}" data-mode="${k}">${esc(label2)}</button>`).join("") + `</div><img class="real-keyframe media-main" src="${esc(realAssetUrl(sm[defaultMode]))}" data-side="${side}" title="Real ${label} ${defaultMode}"><div class="muted small">${sm.part_overlay ? `<a target="_blank" href="${esc(realAssetUrl(sm.part_overlay))}">Part overlay full</a> · ` : ""}<a target="_blank" href="${esc(realAssetUrl(sm.rgb))}">RGB full</a></div></div>`;
    }
    h += `</div>`;
  }
  // full dual-visit videos
  const sa = getState(pair.state_a_id), sb = getState(pair.state_b_id);
  const va = sa?.render_real?.video, vb = sb?.render_real?.video;
  if (va || vb) {
    h += `<details><summary>完整双访问视频（正式 Full Visit 全帧；playback 视频）</summary><div class="grid2">` +
      (va ? `<div><video controls preload="none" class="real-video" src="${esc(va)}"></video><div class="small muted">Visit A ${esc(pair.state_a_id)}</div></div>` : "") +
      (vb ? `<div><video controls preload="none" class="real-video" src="${esc(vb)}"></video><div class="small muted">Visit B ${esc(pair.state_b_id)}</div></div>` : "") + `</div></details>`;
  }
  h += `<p class="muted small">真实可见性定义：render_validated = required side >=2 frames 且 >=40px mask（removal 还需 after 原位置 frustum 覆盖；replacement 需 old/new 真实外观可辨；state_change 需 part masks 两侧可见）。absent/present_but_unobserved/occluded/insufficient_visual_evidence 明确区分；关键帧仅供场景审核，不作 QA 模型默认输入。</p></div>`;
  return h;
}
function attachEventMediaHandlers(box) {
  box.querySelectorAll(".media-viewer").forEach(v => {
    const side = v.dataset.side; const img = v.querySelector("img.media-main");
    v.querySelectorAll(".media-btn").forEach(btn => btn.addEventListener("click", () => {
      v.querySelectorAll(".media-btn").forEach(b => b.classList.toggle("active", b === btn));
      const rel = state._currentEventMedia && state._currentEventMedia[side] ? state._currentEventMedia[side][btn.dataset.mode] : null;
      if (rel) img.src = realAssetUrl(rel);
    }));
  });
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
  const strictRels = (pair.inter_event_relations || []).filter(r => r.strict_type_f_relation && (r.event_a === ev.event_id || r.event_b === ev.event_id));
  const coCount = (pair.inter_event_relations || []).filter(r => !r.strict_type_f_relation && (r.event_a === ev.event_id || r.event_b === ev.event_id)).length;
  const targetIds = [ev.before_object_id, ev.after_object_id].filter(x=>x!==null&&x!==undefined);
  const ctxs = (pair.changed_object_contexts || []).filter(c => targetIds.includes(c.object_id));
  const beforeT = ev.before_template ? `<div class="cand-row"><span class="cand-id">before ${ev.before_object_id ?? "absent"} · ${esc(ev.before_category||"—")}</span>${ev.before_template ? assetImg(ev.before_template) : ""}<span class="muted small">${esc(ev.before_template||"")}</span></div>` : `<div class="muted small">before: absent (addition)</div>`;
  const afterT = ev.after_template ? `<div class="cand-row"><span class="cand-id">after ${ev.after_object_id ?? "absent"} · ${esc(ev.after_category||"—")}</span>${assetImg(ev.after_template)}<span class="muted small">${esc(ev.after_template||"")}</span></div>` : `<div class="muted small">after: absent (removal)</div>`;
  let ctxHtml = "";
  if (ctxs.length) ctxHtml = ctxs.map(c => renderContextBreakdown(pair, c)).join("");
  else if (ev.before_object_id !== null && ev.after_object_id !== null && ev.before_object_id !== ev.after_object_id) {
    // replacement new old context fallback
    const alt = (pair.changed_object_contexts || []).find(c => (c.event_ids||[]).includes(ev.event_id));
    ctxHtml = alt ? renderContextBreakdown(pair, alt) : "";
  }
  const relRows = strictRels.map(r => `<tr><td class="mono">${esc(r.event_a === ev.event_id ? r.event_b : r.event_a)}</td><td>${esc(r.change_type_a)}↔${esc(r.change_type_b)}</td><td>${badge("local="+r.local_association, r.local_association?"ok":"warn")} ${badge("sem="+r.semantic_association)} ${badge("dep="+r.spatial_event_dependency)}</td><td class="small">${esc((r.shared_categories||[]).join(",")||"—")} / ${esc((r.shared_function_roles||[]).join(",")||"—")}</td><td class="small">${esc((r.before_relation?.relation_labels||[]).join(",")||"—")} → ${esc((r.after_relation?.relation_labels||[]).join(",")||"—")} · Δ${fmt(r.center_distance_delta_m,3)}m</td><td class="small">${esc((r.dependency_types||[]).join(",")||"—")}</td></tr>`).join("");
  state._currentEventMedia = pair.render_real?.event_media || {};
  box.innerHTML = `<h3>Event <span class="mono">${esc(ev.event_id)}</span></h3>
    <p>${badge(TYPE_ZH[ev.change_type] || ev.change_type, "type")} ${badge("subtype: " + (ev.change_subtype||"—"))} ${badge("scene: " + pair.scene_id)} ${badge("scene review pending","warn")}</p>
    <div class="candidate-block"><h4>资产模板对比（离线 GLB 几何预览）</h4>${beforeT}${afterT}</div>
    <div class="kv compact"><div>Before / After object</div><div class="mono">${esc(ev.before_object_id ?? "—")} ${esc(ev.before_category||"")} → ${esc(ev.after_object_id ?? "—")} ${esc(ev.after_category||"")}</div>
    <div>Support before→after</div><div>${esc(ev.before_support_id ?? "—")} → ${esc(ev.after_support_id ?? "—")}</div>
    <div>Displacement / rotation delta</div><div>${fmt(ev.displacement,3)} m / ${fmt(ev.rotation_delta,2)}°</div>
    ${ev.change_type==="state_change"?`<div>Articulated joint / part</div><div>${esc(ev.joint_id)} · ${esc(ev.joint_type)} · ${esc(ev.before_joint_position)} → ${esc(ev.after_joint_position)} (${esc(ev.before_semantic_state)} → ${esc(ev.after_semantic_state)}); part ${esc(ev.part_object_id||"—")}; part bbox ${ev.before_part_bbox_3d?"before ✓":"—"} / ${ev.after_part_bbox_3d?"after ✓":"—"}</div>`:""}
    <div>Local group IDs</div><div class="mono">${esc((ctxs[0]?.local_group_ids||[]).join(", ")||"—")}</div>
    <div>Spatial relation changes</div><div class="mono">${esc(JSON.stringify(ev.spatial_relation_changes||[]).slice(0,800))}</div>
    <div>Evidence / dependency</div><div class="mono">${esc(JSON.stringify(ev.evidence_summary||ev.evidence||{}).slice(0,700))}</div>
    <div>Validation layer</div><div>offline_heuristic_passed=${pair.validation?.offline_heuristic_passed}; real render auto-validation in separate section; physics/human pending; scene_review=pending</div></div>
    ${renderEventRealHtml(pair, ev)}
    <h3>该事件目标轨迹覆盖（修正后 dense 全轨迹启发式）</h3>${renderEventVisibility(pair, ev)}
    <h3>严格跨事件关联（${strictRels.length} strict；另有 ${coCount} 对仅共现/非严格，不计 Type F）</h3>
    ${strictRels.length ? `<div class="scroll-box"><table><thead><tr><th>Related Event</th><th>Types</th><th>Association</th><th>Shared category/role</th><th>Relation before→after</th><th>Dependency types</th></tr></thead><tbody>${relRows}</tbody></table></div>` : `<p class="muted">该事件没有 strict Type F 关联；共现关系保留在 inter_event_relations.json 中但不计为 Type F。</p>`}
    <h3>该事件目标的逐对象局部候选拆分</h3>${ctxHtml || `<p class="muted">无 changed_object_context（可能为替换后的新对象，见群组页）。</p>`}
    <p class="muted">Multi-event 结果来自完整状态 diff + 显式 replacement lineage + 修正后 strict 关系；真实渲染验证见上方自动检查；人工场景审核 pending。</p>`;
  attachEventMediaHandlers(box);
}

// ---------------- Counterfactual Viewer ----------------
function initCounterfactual() {
  const layouts = state.data.counterfactual_scene_layouts || {};
  const cf = state.data.counterfactual_pairs || {};
  const ids = Object.keys(layouts);
  if (!state.cfPairId || !layouts[state.cfPairId]) state.cfPairId = ids[0] || null;
  let html = `<div class="note"><strong>Counterfactual Viewer（修正后）：</strong>四面板 = Member A Before/After + Member B Before/After；共享状态面板绿色高亮（验证 shared state byte-identical / renderable 等价）；成员间差异对象品红高亮。legacy <code>shared_state_hash</code> 与 v2 <code>renderable_state_hash</code> 的差异仅为 hash 算法/字段规范化版本差异，H1/H2/O1/O2 成员共享状态文件 byte-identical，无实际状态改变；历史 hash 保留。离线场景复制与真实渲染验证分区展示：真实共享状态渲染等价性见下方「真实渲染反事实验证」；人工审核 pending，本阶段不生成任何问题/答案。</div>`;
  html += `<div class="controls"><label>Counterfactual Pair <select id="cf-pair"></select></label><label>布局范围 <select id="cf-mode"><option value="focus">差异对象邻域放大</option><option value="full">全场景俯视</option></select></label><button id="cf-refresh" class="primary">重绘</button></div>`;
  html += `<div class="card"><h3>四面板场景布局（Offline Scene State Replication — 非 Habitat-Sim RGB）</h3><canvas id="cf-canvas" width="1200" height="760"></canvas><div class="cf-panel-label">Panels: <strong>Member A — Before (state_00)</strong> · <strong>Member A — After (state_01)</strong> · <strong>Member B — Before (state_00)</strong> · <strong>Member B — After (state_01)</strong>（绿色边框 = SHARED 共享状态面板；品红 = 成员间差异对象）</div><div class="legend"><span><span class="tag-shared">SHARED</span> 共享状态面板</span><span><span class="tag-diff">DIFF</span> 成员间差异对象</span><span><i class="sw" style="background:#ec4899"></i>差异对象</span><span><i class="sw" style="background:#dbeafe"></i>共享/未变化对象</span><span><i class="sw" style="background:#facc15"></i>目标期望对象</span><span class="muted">全场景布局包含所有对象；差异邻域自动放大差异对象并保留上下文</span></div><div id="cf-details"></div></div>`;
  html += `<div class="card"><h3>严格反事实正样本场景对（${(cf.pairs||[]).length}）</h3><table><thead><tr><th>Pair</th><th>Type</th><th>Scene</th><th>Shared visit / legacy hash</th><th>Legacy hash matches canonical</th><th>V2 renderable hash equal</th><th>Hash mismatch cause</th><th>State files byte-identical</th><th>Diff object counts</th></tr></thead><tbody>` +
    (cf.pairs||[]).map(p => { const v = p.complex_scene_v2_verification || {}; const lay = layouts[p.pair_id||p.source_pair_id] || {}; return `<tr><td class="mono">${esc(p.pair_id || p.source_pair_id)}</td><td>${esc(p.pair_type)}</td><td>${esc(p.source_scene_id)}</td><td class="mono">${esc(p.shared_visit_id||"")}<br>${esc((p.shared_state_hash||"").slice(0,24))}…</td><td>${badge(String(v.legacy_hash_matches_canonical_recompute), v.legacy_hash_matches_canonical_recompute?"ok":"warn")}</td><td>${badge(String(v.v2_renderable_hash_equal_between_members), v.v2_renderable_hash_equal_between_members?"ok":"bad")}</td><td class="small">${esc(v.hash_mismatch_cause||"—")}</td><td>${badge(String(v.state_files_byte_identical), v.state_files_byte_identical?"ok":"bad")}</td><td>${esc(JSON.stringify(lay.diff_object_count_by_state||{}))}</td></tr>`; }).join("") +
    `</tbody></table><p class="muted">反事实正样本仅提供场景状态配对（same final/different history, same initial/different outcome）；无语言问题文本。stable_id 无关 renderable 等价 + 配对状态复核见上。真实渲染等价性见下方反事实真实渲染验证区（自动检查）；人工审核 pending。</p></div>`;
  html += `<div class="card"><h3>Controls / 诊断控制（${(cf.controls||[]).length}）</h3><table><thead><tr><th>Pair</th><th>Pair type</th><th>Scene</th><th>Shared hash / per-side hashes</th><th>V2 verification</th><th>Diff counts</th></tr></thead><tbody>` +
    (cf.controls||[]).map(p => { const lay = layouts[p.pair_id||p.source_pair_id] || {}; const v = p.complex_scene_v2_verification || {}; return `<tr><td class="mono">${esc(p.pair_id || p.source_pair_id)}</td><td>${esc(p.pair_type)}</td><td>${esc(p.source_scene_id)}</td><td class="mono small">${esc((p.shared_state_hash||"").slice(0,24))}…<br>${esc(JSON.stringify(p.shared_state_hashes||{}))}</td><td class="small">${esc(JSON.stringify({equivalent:v.equivalent, legacy_matches_canonical:v.legacy_hash_matches_canonical_recompute, v2_equal:v.v2_renderable_hash_equal_between_members, mismatch_cause:v.hash_mismatch_cause, byte_identical:v.state_files_byte_identical}))}</td><td>${esc(JSON.stringify(lay.diff_object_count_by_state||{}))}</td></tr>`; }).join("") +
    `</tbody></table><p class="muted">Additional control metadata records: ${cf.counts?.additional_control_metadata ?? 0}；仅场景级控制元数据，无问答文本。语言对照对共享双侧状态且 shared_state_hash 指向 state_01（按侧 shared_state_hashes 逐侧核对）。</p></div>`;
  html += `<div id="cf-details-extra"></div>`;
  $("tab-counterfactual").innerHTML = html;
  $("cf-pair").innerHTML = ids.map(id => `<option value="${esc(id)}">${esc(id)} · ${esc(layouts[id].pair_type)}</option>`).join("");
  $("cf-pair").value = state.cfPairId || "";
  $("cf-mode").value = state.cfMode;
  $("cf-pair").addEventListener("change", e => { state.cfPairId = e.target.value; drawCounterfactual(); });
  $("cf-mode").addEventListener("change", e => { state.cfMode = e.target.value; drawCounterfactual(); });
  $("cf-refresh").onclick = () => drawCounterfactual();
  drawCounterfactual();
}
function drawCounterfactual() {
  const canvas = $("cf-canvas"); if (!canvas) return;
  const layouts = state.data.counterfactual_scene_layouts || {};
  const lay = layouts[state.cfPairId]; const ctx = canvas.getContext("2d"); const W = canvas.width, H = canvas.height; ctx.textAlign="left"; ctx.textBaseline="alphabetic";
  ctx.clearRect(0,0,W,H); ctx.fillStyle="#fbfdff"; ctx.fillRect(0,0,W,H);
  if (!lay) { ctx.fillStyle="#64748b"; ctx.font="14px sans-serif"; ctx.textAlign="center"; ctx.fillText("暂无 counterfactual scene layout", W/2, H/2); return; }
  const A = lay.members.A, B = lay.members.B;
  const sharedSides = new Set(lay.shared_state_sides || []);
  const diffIdsAll = new Set([...(lay.diff_object_ids_by_state?.state_00 || []), ...(lay.diff_object_ids_by_state?.state_01 || [])]);
  const targetIds = new Set([A.expected_target_object_id, B.expected_target_object_id].filter(x=>x!==null&&x!==undefined).map(Number));
  // compute view
  let boxes = [];
  for (const side of ["state_00","state_01"]) for (const M of [A,B]) for (const o of (M.states[side].objects||[])) {
    if (!o.bbox_3d) continue;
    if (state.cfMode === "focus" && diffIdsAll.size && !diffIdsAll.has(o.stable_id) && !targetIds.has(o.stable_id)) continue;
    boxes.push(o.bbox_3d);
  }
  if (!boxes.length) for (const side of ["state_00","state_01"]) for (const M of [A,B]) for (const o of (M.states[side].objects||[])) if (o.bbox_3d) boxes.push(o.bbox_3d);
  if (!boxes.length) return;
  let minX = Math.min(...boxes.map(b=>b.min[0])), maxX = Math.max(...boxes.map(b=>b.max[0]));
  let minZ = Math.min(...boxes.map(b=>b.min[2])), maxZ = Math.max(...boxes.map(b=>b.max[2]));
  const pad = state.cfMode === "focus" ? Math.max(0.8, Math.max(maxX-minX,maxZ-minZ)*0.35) : Math.max(0.5, Math.max(maxX-minX,maxZ-minZ)*0.04);
  minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
  const minSpan = state.cfMode === "focus" ? 2.2 : 1.0;
  if (maxX-minX<minSpan){const c=(minX+maxX)/2;minX=c-minSpan/2;maxX=c+minSpan/2;}
  if (maxZ-minZ<minSpan){const c=(minZ+maxZ)/2;minZ=c-minSpan/2;maxZ=c+minSpan/2;}
  const spanX=maxX-minX, spanZ=maxZ-minZ;
  const gap=14, pw=(W-gap*3)/2, ph=300, top0=38, top1=top0+ph+46;
  const scale = Math.min(pw/spanX, ph/spanZ);
  const panels = [
    {member:"A", label:`Member A — Before (${A.member_id} · state_00)`, side:"state_00", x0:gap, top:top0},
    {member:"A", label:`Member A — After (${A.member_id} · state_01)`, side:"state_01", x0:gap*2+pw, top:top0},
    {member:"B", label:`Member B — Before (${B.member_id} · state_00)`, side:"state_00", x0:gap, top:top1},
    {member:"B", label:`Member B — After (${B.member_id} · state_01)`, side:"state_01", x0:gap*2+pw, top:top1},
  ];
  ctx.fillStyle="#10233f"; ctx.font="bold 15px sans-serif"; ctx.fillText(`${lay.pair_id} · ${lay.pair_type} · shared=${(lay.shared_state_sides||[]).join(",")} · diff objects by state ${JSON.stringify(lay.diff_object_count_by_state)}`, 14, 22);
  const diffBySide = lay.diff_object_ids_by_state || {};
  for (const p of panels) {
    const M = p.member === "A" ? A : B;
    const objs = M.states[p.side].objects || [];
    const isShared = sharedSides.has(p.side);
    const ox = p.x0 + (pw - spanX*scale)/2, oy = p.top + 26 + (ph-26 - spanZ*scale)/2;
    const tx = x => ox + (x-minX)*scale, tz = z => oy + (maxZ-z)*scale;
    ctx.save(); ctx.fillStyle="#eef2f7"; ctx.fillRect(p.x0,p.top,pw,ph);
    ctx.strokeStyle = isShared ? "#16a34a" : "#cbd5e1"; ctx.lineWidth = isShared ? 3 : 1.2; ctx.strokeRect(p.x0,p.top,pw,ph);
    ctx.fillStyle="#10233f"; ctx.font="bold 12px sans-serif"; ctx.fillText(p.label, p.x0+7, p.top+17);
    if (isShared) { ctx.fillStyle="#dcfce7"; ctx.fillRect(p.x0+pw-88, p.top+4, 82, 18); ctx.fillStyle="#14532d"; ctx.font="bold 11px sans-serif"; ctx.fillText("SHARED STATE", p.x0+pw-84, p.top+17); }
    else { ctx.fillStyle="#fce7f3"; ctx.fillRect(p.x0+pw-64, p.top+4, 58, 18); ctx.fillStyle="#831843"; ctx.font="bold 11px sans-serif"; ctx.fillText("DIFF SIDE", p.x0+pw-60, p.top+17); }
    const diffSet = new Set(diffBySide[p.side] || []);
    const drawList = objs.filter(o => o.bbox_3d && !(o.bbox_3d.max[0]<minX||o.bbox_3d.min[0]>maxX||o.bbox_3d.max[2]<minZ||o.bbox_3d.min[2]>maxZ));
    drawList.sort((a,b)=> (diffSet.has(a.stable_id)?1:0)-(diffSet.has(b.stable_id)?1:0));
    for (const o of drawList) {
      const b=o.bbox_3d, x=tx(b.min[0]), y=tz(b.max[2]), w=Math.max(2,(b.max[0]-b.min[0])*scale), h=Math.max(2,(b.max[2]-b.min[2])*scale);
      const isDiff = diffSet.has(o.stable_id); const isT = targetIds.has(o.stable_id);
      ctx.globalAlpha = isDiff ? 0.92 : (isShared ? 0.38 : 0.25);
      ctx.fillStyle = isDiff ? "#ec4899" : (isShared ? "#93c5fd" : "#cbd5e1");
      ctx.fillRect(x,y,w,h); ctx.globalAlpha = 1;
      ctx.strokeStyle = isT ? "#b45309" : (isDiff ? "#9d174d" : "#cbd5e1"); ctx.lineWidth = isT ? 2.4 : (isDiff ? 1.8 : 0.5);
      if (isDiff) ctx.setLineDash([3,2]); ctx.strokeRect(x,y,w,h); ctx.setLineDash([]);
      if (isDiff || isT) { ctx.fillStyle="#0f172a"; ctx.font=(isT?"bold ":"")+"10px sans-serif"; ctx.fillText(`${o.stable_id} ${o.category||""}`, x+2, Math.max(p.top+32,y-2)); }
    }
    ctx.restore();
  }
  ctx.fillStyle="#64748b"; ctx.font="11px sans-serif"; ctx.textAlign="center"; ctx.fillText("Offline frozen state geometry replication — top-down X–Z, same scale across 4 panels; NOT Habitat-Sim RGB; real render equivalence validated separately below", W/2, H-10);
  // details
  const v2 = lay.v2_verification || {};
  const detail = `<div class="two-col"><div class="candidate-block"><h4>共享状态与 hash 审计</h4><div class="kv compact">
    <div>Pair / Type</div><div>${esc(lay.pair_id)} · ${esc(lay.pair_type)}</div>
    <div>Shared sides</div><div>${(lay.shared_state_sides||[]).map(x=>`<span class="tag-shared">${esc(x)}</span>`).join(" ")}</div>
    <div>Shared visit id</div><div>${esc(lay.shared_visit_id||"—")}</div>
    <div>Legacy shared hash</div><div class="mono">${esc(lay.legacy_shared_state_hash||"—")}</div>
    <div>Per-side hashes</div><div class="mono small">${esc(JSON.stringify(lay.shared_state_hashes||{}))}</div>
    <div>Legacy canonical match</div><div>${esc(String(v2.legacy_hash_matches_canonical_recompute))}</div>
    <div>Legacy vs v2 renderable match</div><div>${esc(String(v2.legacy_hash_matches_v2_renderable_recompute))}</div>
    <div>V2 renderable equal</div><div>${badge(String(v2.v2_renderable_hash_equal_between_members), v2.v2_renderable_hash_equal_between_members?"ok":"bad")}</div>
    <div>State files byte-identical</div><div>${badge(String(v2.state_files_byte_identical), v2.state_files_byte_identical?"ok":"bad")}</div>
    <div>Actual state changed?</div><div>${badge(String(v2.actual_scene_state_changed_between_members), v2.actual_scene_state_changed_between_members?"bad":"ok")}</div>
    <div>Hash mismatch cause</div><div class="small">${esc(v2.hash_mismatch_cause||"—")}</div>
    <div>Explanation</div><div class="small">${esc(v2.matches_existing_shared_hash_explanation||"—")}</div>
    <div>Render equivalence</div><div>${badge("real render auto-validation in separate section; human pending", "ok")}</div></div></div>
    <div class="candidate-block"><h4>成员差异对象（按状态）</h4><div class="kv compact"><div>state_00 diff IDs</div><div class="mono">${esc((lay.diff_object_ids_by_state?.state_00||[]).join(", ")||"none")}</div>
    <div>state_01 diff IDs</div><div class="mono">${esc((lay.diff_object_ids_by_state?.state_01||[]).join(", ")||"none")}</div>
    <div>Member A target</div><div>${esc(A.expected_target_object_id ?? "—")} · ${esc((A.target_visits||[]).join(","))}</div>
    <div>Member B target</div><div>${esc(B.expected_target_object_id ?? "—")} · ${esc((B.target_visits||[]).join(","))}</div>
    <div>Member A state files</div><div class="mono small">${esc(JSON.stringify(Object.fromEntries(Object.entries(A.states).map(([k,v])=>[k,v.state_file]))))}</div>
    <div>Member B state files</div><div class="mono small">${esc(JSON.stringify(Object.fromEntries(Object.entries(B.states).map(([k,v])=>[k,v.state_file]))))}</div></div>
    <p class="muted small">${esc(lay.note||"")}</p></div></div>`;
  const cfReal = state.data.real_render_stage?.counterfactual_records?.[lay.pair_id];
  const cfAsset = state.data.real_render_stage?.counterfactual_assets?.[lay.pair_id];
  let realHtml = "";
  if (state.data.real_render_stage?.available) {
    if (cfReal) {
      const sc = cfReal.shared_checks || {};
      const isTrajControl = cfReal.pair_type === "same_scene_state_different_camera_trajectory";
      const sharedRows = Object.entries(sc).map(([side, v]) => isTrajControl
        ? `<tr><td>${esc(side)}</td><td>${badge("state file sha equal=" + v.state_file_sha_equal, v.state_file_sha_equal?"ok":"warn")} ${badge("trajectory frames sha equal=" + v.trajectory_frames_sha_equal, v.trajectory_frames_sha_equal?"warn":"ok")} ${badge("rendered views differ by trajectory=" + v.rendered_views_differ_by_trajectory, v.rendered_views_differ_by_trajectory?"ok":"warn")} ${badge("state equivalence under different full trajectories=" + v.state_equivalence_render_verified_as_same_state_under_different_full_trajectories, v.state_equivalence_render_verified_as_same_state_under_different_full_trajectories?"ok":"warn")}</td><td class="small">same state, distinct full trajectories (no-change trajectory control)</td></tr>`
        : `<tr><td>${esc(side)}</td><td>${badge("state sha equal=" + v.state_file_sha_equal_across_members, v.state_file_sha_equal_across_members?"ok":"warn")} ${badge("traj sha equal=" + v.trajectory_frames_sha_equal_across_members)} ${badge("camera equal=" + v.camera_intrinsics_extrinsics_sha_equal_across_members)} ${badge("render asset hash equal=" + v.rgb_depth_instance_camera_trajectory_hash_equal, v.rgb_depth_instance_camera_trajectory_hash_equal?"ok":"warn")}</td><td>${esc(JSON.stringify(v.rendered_asset_hash_by_member || {}))}</td></tr>`).join("");
      const targetHtml = Object.entries(cfReal.expected_target_visibility || {}).map(([mid, t]) => `<tr><td>${esc(mid)}</td><td>${(t.target_object_ids||[]).join(", ")}</td><td class="small">${JSON.stringify(t.sides || {})}</td></tr>`).join("");
      realHtml = `<div class="candidate-block"><h4>真实渲染反事实验证</h4><p>${visBadge(cfReal.real_validation_status)} ${badge("render_equivalence_verified=" + cfReal.render_equivalence_verified, cfReal.render_equivalence_verified?"ok":"warn")} ${isTrajControl ? "" : badge("all targets visible both visits=" + cfReal.all_expected_targets_visible_strong_both_visits, cfReal.all_expected_targets_visible_strong_both_visits?"ok":"warn")}</p>
        ${cfAsset && cfAsset.four_panel ? `<div class="two-col"><div><img class="real-fourpanel" src="${esc(realAssetUrl(cfAsset.four_panel))}" title="Real comparison"></div><div class="muted small">${isTrajControl ? "同一状态 + 两条不同官方完整轨迹（no-change trajectory control）；二值变化 Mask 为空；两侧真实渲染帧视图不同。" : "四面板 = Member A Before/After + Member B Before/After；绿色边框 = SHARED STATE（同一渲染 visit 资产哈希验证）；品红 = DIFF SIDE（成员状态不同）。"}</div></div>` : ""}
        <table><thead><tr><th>${isTrajControl ? "Control check" : "Shared side"}</th><th>Hash / trajectory checks</th><th>${isTrajControl ? "Note" : "Asset hashes"}</th></tr></thead><tbody>${sharedRows}</tbody></table>
        ${targetHtml ? `<table><thead><tr><th>Member</th><th>Expected target IDs</th><th>Real visibility sides</th></tr></thead><tbody>${targetHtml}</tbody></table>` : ""}
        ${cfReal.extra && cfReal.extra.binary_change_mask_empty_verified !== undefined ? `<p>${badge("no-change control binary mask empty=" + cfReal.extra.binary_change_mask_empty_verified, cfReal.extra.binary_change_mask_empty_verified?"ok":"bad")} ${badge("state object sets equal=" + cfReal.extra.state_object_sets_equal)} ${badge("binary nonempty frames=" + cfReal.extra.binary_change_mask_nonzero_frames)}</p>` : ""}
        ${cfReal.extra && cfReal.extra.state_diff_changed_object_ids ? `<p class="small">语言控制对 state diff changed object IDs: <span class="mono">${esc((cfReal.extra.state_diff_changed_object_ids||[]).join(", "))}</span>（非 no-change 控制）</p>` : ""}
        ${cfAsset && cfAsset.four_panel ? `<p class="small"><a target="_blank" href="${esc(realAssetUrl(cfAsset.four_panel))}">打开真实四面板大图</a></p>` : ""}
        <p class="muted small">${isTrajControl ? "no-change trajectory control：成员 A/B 状态文件完全一致，但使用两条不同的官方完整轨迹（非共享 visit 复用）；二值变化 Mask 为空；自动验证完成，人工场景审核仍 pending，未生成 QA。" : "共享状态执行一次真实渲染并被成员 A/B 严格复用；RGB/Depth/Instance/camera/trajectory 文件哈希相等；反事实渲染等价性自动验证，但人工场景审核仍 pending，未生成 QA。"}</p></div>`;
    } else {
      realHtml = `<div class="candidate-block"><h4>真实渲染反事实验证</h4><p class="muted">该 pair 无真实渲染验证记录。</p></div>`;
    }
  }
  $("cf-details").innerHTML = detail + realHtml;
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
  const pair = getPair(state.pairId); const canvas = $("trajectory-canvas"); const ctx = canvas.getContext("2d"); const W=canvas.width,H=canvas.height; ctx.textAlign="left"; ctx.textBaseline="alphabetic";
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
  Object.entries(paths).forEach(([ti, pts]) => { if (Number(ti)!==tA && Number(ti)!==tB) drawPath(pts, "#cbd5e1", `traj_${ti} (unused)`, 1.2); });
  drawPath(ptsA, "#2563eb", `Visit A state ${pair.state_a_id} · traj_${tA} (${ptsA.length} frames)`, 2.6);
  drawPath(ptsB, "#ea580c", `Visit B state ${pair.state_b_id} · traj_${tB} (${ptsB.length} frames)`, 2.6);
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
  const vis = pair.visibility_precheck || {};
  const vsum = vis.summary || pair.visibility_summary || {};
  const clr = pair.trajectory_clearance || {};
  const sceneSummary = (state.data.scene_index || []).find(s=>s.scene_id===sceneId) || {};
  const assignment = sceneSummary.trajectory_assignment || {};
  const visitA = clr.visits?.visit_a || {}, visitB = clr.visits?.visit_b || {};
  const cc = (v) => v?.all_objects_clearance || {};
  $("trajectory-details").innerHTML = `<h3>Trajectory Manifest</h3>
    <div class="kv compact"><div>Visit A state / traj</div><div>${esc(pair.state_a_id)} · official trajectory_${tA} · ${tm.visit_a?.frames ?? "—"} frames</div>
    <div>Visit B state / traj</div><div>${esc(pair.state_b_id)} · official trajectory_${tB} · ${tm.visit_b?.frames ?? "—"} frames</div>
    <div>Distinct trajectories</div><div>${badge(String(tm.distinct_visit_trajectories), tm.distinct_visit_trajectories?"ok":"bad")}</div>
    <div>Visit type</div><div>${esc(tm.visit_type)} (${esc(tm.full_visit_spec_version||"")})</div>
    <div>Target-directed?</div><div>${badge("false", "ok")} · 无目标导向短窗口/下采样/重复帧</div>
    <div>State asset reuse</div><div>${badge(String(tm.reuses_state_visit_assets), "ok")} · 每个独立状态渲染一次，多个 pair 复用</div>
    <div>Dense visibility events</div><div>${esc(vsum.event_count ?? "—")} · insufficient ${vsum.potentially_insufficient_coverage_event_count ?? 0} · high ${vsum.occlusion_high_risk_heuristic_event_count ?? 0} · moderate ${vsum.occlusion_moderate_risk_heuristic_event_count ?? 0} · ok ${vsum.potential_coverage_ok_event_count ?? 0}</div>
    <div>Clearance Visit A</div><div>min ${fmt(cc(visitA).min_clearance_m,4)} m · inside-AABB ${cc(visitA).camera_pose_inside_any_object_aabb_count ?? 0} frames (changed ${cc(visitA).camera_pose_inside_changed_object_aabb_count ?? 0}, part ${cc(visitA).camera_pose_inside_articulated_part_aabb_count ?? 0})</div>
    <div>Clearance Visit B</div><div>min ${fmt(cc(visitB).min_clearance_m,4)} m · inside-AABB ${cc(visitB).camera_pose_inside_any_object_aabb_count ?? 0} frames (changed ${cc(visitB).camera_pose_inside_changed_object_aabb_count ?? 0}, part ${cc(visitB).camera_pose_inside_articulated_part_aabb_count ?? 0})</div>
    <div>Clearance status</div><div>${badge("offline AABB heuristic only; real mesh preflight + real render validated separately; human review pending","warn")}</div>
    <div>Visibility status</div><div>${badge("offline heuristic; real render visibility see below","warn")}</div></div>
    <p class="note">完整轨迹来自官方 default_trajectory_00/01/02（512×512, 30 FPS, 全帧）；按场景级 AABB 间隙启发式分配不同轨迹给三个状态，非目标/QA 导向。Dense frustum/pixel-area/AABB-LOS 与 clearance 均为离线启发式；真实可见性、mesh/navmesh/physics 与渲染在人工场景审核后进行。</p>
    <details><summary>修正前 trajectory assignment / coarse clearance scores（历史记录）</summary><pre class="mono" style="white-space:pre-wrap;max-height:220px;overflow:auto">${esc(JSON.stringify(assignment, null, 1)).slice(0,4000)}</pre></details>`;
  // visibility card
  const events = vis.events || [];
  let vhtml = `<h3>完整轨迹覆盖审计（修正后 dense 全帧启发式）</h3>`;
  if (pair.scene_pair_id === "102344022__P01" && state.data.p01_targeted_trajectory_coverage_audit) {
    const pa = state.data.p01_targeted_trajectory_coverage_audit;
    vhtml += `<div class="note"><strong>P01 定向审计：</strong>选中左侧新增画作（${pa.selected_event_ids?.filter(x=>x.includes("__addition__")).join(", ")}）、移除对象与 articulated state-change 部件。下表完整列出 Before/After 帧投影覆盖、最大像素面积与 AABB LOS occlusion（离线启发式）；真实渲染可见性见本页真实渲染区。</div>`;
  }
  vhtml += `<div class="scroll-box"><table><thead><tr><th>Event</th><th>Type</th><th>Target (before→after)</th><th>Before visit: frames / area≥40px / max px / occ / status</th><th>After visit: frames / area≥40px / max px / occ / status</th><th>Object coverage status</th></tr></thead><tbody>` +
    events.map(r => {
      const sideTxt = m => m.present_in_state ? `${m.trajectory_frames_total ?? "—"} / ${m.frames_with_projected_bbox_area_ge_min_threshold ?? "—"} / ${fmt(m.estimated_bbox_area_px_max,1)} / ${fmt(m.occlusion_fraction_heuristic,2)} / ${visBadge(m.potential_coverage_status)}` : `<span class="chip ord">absent on this visit</span>`;
      return `<tr><td class="mono small">${esc(r.event_id)}</td><td>${badge(r.change_type,"type")}</td><td class="mono">${esc(r.before_object_id ?? "—")} → ${esc(r.after_object_id ?? "—")}${r.target_kind_before ? `<br><span class="muted small">${esc(r.target_kind_before)} / ${esc(r.target_kind_after||"—")}</span>` : ""}</td><td class="small">${sideTxt(r.before)}</td><td class="small">${sideTxt(r.after)}</td><td>${visBadge(r.object_coverage_status)}</td></tr>`;
    }).join("") + `</tbody></table></div>`;
  // clearance details changed-inside
  const cInside = [...(clr.visits?.visit_a?.all_objects_clearance?.inside_object_aabb_counts_top || []), ...(clr.visits?.visit_b?.all_objects_clearance?.inside_object_aabb_counts_top || [])].filter(x => x.is_changed_object);
  vhtml += `<h3>修正状态对官方完整轨迹的影响（AABB clearance）</h3><p>Visit A min ${fmt(cc(visitA).min_clearance_m,4)}m (${esc(cc(visitA).min_clearance_nearest_object?.label_short || "—")}); Visit B min ${fmt(cc(visitB).min_clearance_m,4)}m (${esc(cc(visitB).min_clearance_nearest_object?.label_short || "—")}). 口径为相机点相对所有对象 AABB + articulated part AABB 的间隙，并非 mesh 碰撞/navmesh 可通行性。</p>` +
    (cInside.length ? `<table><thead><tr><th>Inside part/object</th><th>Kind</th><th>Changed</th><th>Frames pose inside AABB</th></tr></thead><tbody>${cInside.map(x=>`<tr><td class="mono">${esc(x.label_short||x.object_id)}</td><td>${esc(x.kind)}</td><td>${x.is_changed_object?badge("changed","bad"):badge("unchanged")}</td><td>${x.frames_pose_inside_aabb}</td></tr>`).join("")}</tbody></table><p class="warnline small">修正状态引入/打开的 articulated 部件 AABB 与官方轨迹相机点相交（仅离线 AABB 启发式；真实 mesh 预检发现 107734158 S0 打开柜门 mesh 间隙 0.015m 并交换 S0↔S1 完整官方轨迹；其余低净空为粗 AABB 误报；未针对目标修改轨迹）。</p>` : `<p class="muted">本 pair 两个 visit 的相机点未进入 changed/articulated-part AABB；仍可能存在未变化对象 AABB 相交（如门/植物等结构 AABB，见上方 clearance 计数）或小间隙；离线 AABB 启发式，真实 mesh 预检/真实渲染与人工审核分别记录。</p>`);
  vhtml += `<p class="muted small">全量统计见 <code>quality_reports/trajectory_coverage_audit.json</code>；P01 定向审计见 <code>quality_reports/p01_targeted_trajectory_coverage_audit.json</code>。</p>`;
  vhtml += renderTrajectoryRealHtml(pair);
  $("trajectory-visibility-card").innerHTML = vhtml;
}

function renderTrajectoryRealHtml(pair) {
  const rs = state.data.real_render_stage;
  if (!rs || !rs.available) return `<div class="candidate-block"><h4>真实渲染轨迹/可见性验证</h4><p class="muted">真实渲染数据尚未就绪。</p></div>`;
  let h = `<div class="candidate-block"><h4>预渲染真实几何验证（Navmesh / Mesh Raycast / 轨迹修正）</h4>`;
  const pf = rs.preflight || {}; const s = pf.summary || {};
  h += `<p>基础官方 navmesh 违规 visits：<strong>${s.base_official_navmesh_violation_visit_count ?? 0}</strong>（107734158 3 states 各 2–3 帧 off-navmesh，官方轨迹边界，non-systemic）；state-specific navmesh (agent-radius inflated heuristic) 标记 visits：<strong>${s.state_specific_navmesh_violation_visits_count ?? 0}</strong>（仅启发式，非真实碰撞）；真实 mesh 最小净空：<strong>${fmt(s.real_mesh_min_clearance_overall_m,4)} m</strong>；<0.02m hard collision visits：<strong>${(s["real_mesh_min_clearance_lt_0.02m_visits"]||[]).length}</strong>；<0.05m：${(s["real_mesh_min_clearance_lt_0.05m_visits"]||[]).join(", ") || "none"}；AABB inside changed/part 帧真实 mesh 碰撞：${s.aabb_inside_confirmed_real_mesh_collision_frames ?? 0}/${(pf.aabb_inside_changed_or_part_frame_audit||[]).length}（其余为粗 AABB 误报）。</p>`;
  for (const [side, stid] of [["Visit A", pair.state_a_id], ["Visit B", pair.state_b_id]]) {
    const v = (pf.visits || {})[stid];
    if (!v) continue;
    h += `<p class="small"><strong>${side} ${esc(stid)}</strong> · trajectory_${v.trajectory_index} · ${v.trajectory_frames} frames · mesh min clearance ${fmt(v.mesh_min_real_clearance_m,4)}m @frame ${v.mesh_min_clearance_frame_index ?? "—"} (${esc(v.mesh_min_clearance_hit?.label || "—")}) · base nav notnav ${v.base_official_navmesh?.frames_not_navigable ?? "—"} / snap>0.05m ${v.base_official_navmesh?.["frames_off_navmesh_snap_gt_0.05m"] ?? "—"} · state-nav heuristic notnav ${v.state_specific_navmesh?.frames_not_navigable ?? "—"}</p>`;
  }
  const tc = (pf.trajectory_corrections || {}).records || [];
  if (tc.length) h += `<p class="warnline small">轨迹修正（真实 mesh 发现 107734158__S0 与打开 Display_Cabinet0001_door01 mesh 间隙 0.015m；交换 S0↔S1 完整官方轨迹，保持全 visit 覆盖且 pair 轨迹互异，最小净空 0.0495m；无目标/QA 导向修改）：${tc.map(x => `${esc(x.state_id)} traj ${x.from_index}→${x.to_index}`).join("；")}</p>`;
  else h += `<p class="small muted">预渲染验证未发现需修改轨迹的 hard collision（<0.02m）。</p>`;
  h += `<p class="muted small">以上为真实 mesh raycast/导航网格离线 CPU 几何检查；不是人工审核；真实渲染已完成，自动可见性见下表。</p></div>`;
  const rr = pair.render_real;
  if (rr && rr.available) {
    const evs = (pair.events || []).map(ev => rr.event_visibility?.[ev.event_id]).filter(Boolean);
    const cnt = {}; evs.forEach(r => cnt[r.event_visibility_status] = (cnt[r.event_visibility_status]||0)+1);
    h += `<div class="candidate-block"><h4>真实渲染事件可见性（本 pair）</h4><p>${Object.entries(cnt).map(([k,v]) => visBadge(k) + " " + v).join(" ")}</p><div class="scroll-box"><table><thead><tr><th>Event</th><th>Type</th><th>Before side</th><th>After side</th><th>Event status</th><th>Before real frames>=40 / maxpx</th><th>After real frames>=40 / maxpx</th></tr></thead><tbody>` +
      evs.map(r => `<tr><td class="mono small">${esc(r.event_id)}</td><td>${badge(r.change_type,"type")}</td><td>${visBadge(r.before_side_status)}</td><td>${visBadge(r.after_side_status)}</td><td>${visBadge(r.event_visibility_status)}</td><td>${r.sides?.before?.metrics?.frames_area_ge_40px ?? "—"} / ${fmt(r.sides?.before?.metrics?.max_area_px,0)}</td><td>${r.sides?.after?.metrics?.frames_area_ge_40px ?? "—"} / ${fmt(r.sides?.after?.metrics?.max_area_px,0)}</td></tr>`).join("") +
      `</tbody></table></div><p class="muted small">Event status 定义：render_validated（required side >=2 frames 且 >=40px mask，含 removal/replacement/state_change 附加规则）、absent、present_but_unobserved、occluded、insufficient_visual_evidence；不可见事件不得作为正式可观察变化。</p></div>`;
  }
  return h;
}

// ---------------- Scene Review ----------------
function initReview() {
  const tpl = state.data.human_scene_review_template || {};
  const dims = tpl.reviews?.[0]?.review_correction_dimensions || tpl.reviews?.[0]?.review_dimensions || [];
  $("tab-review").innerHTML = `<div class="note"><strong>人工场景审核（全部 pending）：</strong>自动检查（真实渲染链/实例映射/关节 part mask/几何净空/真实事件可见性/局部群组真实可见性/身份真实外观复核/反事实共享状态 hash 等）与人工场景审核必须分开记录；本页只保存到浏览器 localStorage 并导出 JSON，不会自动写入/修改模板或宣称已通过人工审核。修正后审核维度：${esc(dims.join(" / "))}</div>
    <div class="card"><div class="review-box">
      <label>Scene Pair <select id="review-pair"></select></label>
      <label>审核状态 <select id="review-status"><option value="pending">pending</option><option value="accepted">accepted</option><option value="needs_revision">needs_revision</option><option value="rejected">rejected</option><option value="basic_control">basic_control</option><option value="ambiguous_control">ambiguous_control</option></select></label>
      <label>审核人 <input id="review-reviewer" type="text" placeholder="reviewer" value="advisor"></label>
      <textarea id="review-comment" rows="4" placeholder="场景评审意见：修正语义映射、局部候选是否真实不过度膨胀、严格跨事件关系、身份歧义分类、反事实共享状态一致性、完整轨迹覆盖/间隙、是否可进入真实渲染…"></textarea>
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
