/* HSSD Scene Change Viewer — static review UI (no external dependencies) */
(function () {
  "use strict";

  const REVIEW_KEY = "hssd_scene_change_viewer_reviews_v1";
  const state = {
    data: null,
    branch: "overview",
    selectedId: null,
    filters: {},
    blind: false,
    blindReveal: false,
    selectedEventId: null,
    multiViewMode: "all",
    pairQuestionIdx: 0,
    poolCache: {},
    poolSearch: {},
    side: {
      state_00: { frame: 0, layer: "rgb_change", opacity: 0.55, bbox: true, playing: false, timer: null, token: 0 },
      state_01: { frame: 0, layer: "rgb_change", opacity: 0.55, bbox: true, playing: false, timer: null, token: 0 },
    },
    currentRender: null,
    reviewDraft: {},
    lightboxZoom: 1,
  };

  const BRANCHES = [
    { id: "overview", label: "Overview 总览" },
    { id: "single", label: "Single-event Changes 单事件" },
    { id: "multi", label: "Multi-event Changes 多事件" },
    { id: "qa", label: "GVC-QA" },
    { id: "pairs", label: "Counterfactual Pairs 反事实配对" },
    { id: "controls", label: "Control Samples 控制样本" },
    { id: "quality", label: "Quality Reports 质量报告" },
  ];

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (v) => {
    if (v === null || v === undefined) return "";
    return String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  };
  const fmt = (v, max = 160) => {
    if (v === null || v === undefined) return "N/A";
    if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 10000) / 10000);
    if (typeof v === "object") {
      const s = JSON.stringify(v);
      return s.length > max ? s.slice(0, max) + "…" : s;
    }
    const s = String(v);
    return s.length > max ? s.slice(0, max) + "…" : s;
  };
  const shortHash = (h) => (h ? String(h).slice(0, 14) + "…" : "N/A");
  const fmtBBox = (bb) => {
    if (!bb) return "N/A";
    const mn = bb.min || bb[0]; const mx = bb.max || bb[1];
    if (!mn || !mx) return fmt(bb);
    return `min(${fmt(mn[0])}, ${fmt(mn[1])}, ${fmt(mn[2])}) · max(${fmt(mx[0])}, ${fmt(mx[1])}, ${fmt(mx[2])})`;
  };
  const toast = (msg) => {
    const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), 2400);
  };

  function loadReviews() {
    try { return JSON.parse(localStorage.getItem(REVIEW_KEY) || "{}"); } catch (e) { return {}; }
  }
  function saveReviews(obj) {
    try { localStorage.setItem(REVIEW_KEY, JSON.stringify(obj)); } catch (e) {}
  }
  let reviews = loadReviews();

  async function boot() {
    try {
      const resp = await fetch("data/viewer_data.json", { cache: "no-store" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      state.data = await resp.json();
    } catch (e) {
      $("#main").innerHTML = `<div class="card"><h2>数据加载失败</h2><p class="muted">${esc(e.message)}。请通过本地 HTTP 服务打开页面，而不是直接 file:// 打开。</p></div>`;
      return;
    }
    initFilters();
    bindGlobal();
    renderNav();
    renderHonesty();
    $("#meta-build").textContent = "build " + (state.data.meta.generated_at || "") + " · snap " + String(state.data.meta.code_snapshot_id || "").slice(0, 10);
    renderSidebar();
    renderMain();
  }

  function renderHonesty() {
    const ov = state.data.overview;
    const r = ov.rendered;
    $("#honesty-text").textContent =
      `CPU Offline Passed ${ov.cpu_offline_passed_samples} 项，GPU Rendered ${r.GPU_rendered_events} 个事件，` +
      `Render Validation Passed ${r.render_validation_passed}，Human Review Passed ${ov.human_review_passed}，` +
      `Formal Valid QA ${ov.formal_valid_qa}。状态严格区分，不把离线通过等同于真实渲染或人工审核通过。`;
  }

  function bindGlobal() {
    $("#btn-review-mode").onclick = () => { state.blind = false; state.blindReveal = false; document.body.classList.remove("blind-mode"); updateModeButtons(); renderMain(); renderSidebar(); };
    $("#btn-blind-mode").onclick = () => { state.blind = true; state.blindReveal = false; document.body.classList.add("blind-mode"); updateModeButtons(); renderMain(); renderSidebar(); };
    $("#btn-export-review").onclick = exportReviews;
    $("#lightbox-close").onclick = closeLightbox;
    $("#lightbox").onclick = (e) => { if (e.target.id === "lightbox") closeLightbox(); };
    $("#zoom-in").onclick = () => setZoom(state.lightboxZoom * 1.25);
    $("#zoom-out").onclick = () => setZoom(state.lightboxZoom / 1.25);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeLightbox(); });
  }
  function updateModeButtons() {
    $("#btn-review-mode").classList.toggle("active", !state.blind);
    $("#btn-blind-mode").classList.toggle("active", state.blind);
  }

  function exportReviews() {
    const payload = {
      schema_version: "hssd_scene_change_viewer_human_review_export_v1",
      exported_at: new Date().toISOString(),
      note: "Browser-local human review only. Not automatically counted as formal human review pass unless exported/imported through project workflow.",
      reviewer: $("#reviewer-name") ? $("#reviewer-name").value : "",
      reviews: loadReviews(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "hssd_scene_change_viewer_human_review_export.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("已导出浏览器本地人工审核 JSON");
  }

  function initFilters() {
    for (const b of BRANCHES) {
      state.filters[b.id] = { search: "" };
    }
    state.filters.overview = {};
    state.filters.single = { search: "", change_type: "", change_subtype: "", scene_id: "", render_status: "", human_status: "" };
    state.filters.multi = { search: "", change_type: "", scene_id: "", render_status: "" };
    state.filters.qa = { search: "", query_theme: "", change_type: "", difficulty: "", render_status: "", human_status: "" };
    state.filters.pairs = { search: "", pair_type: "", render_status: "" };
    state.filters.controls = { search: "", subtype: "" };
    state.filters.quality = { search: "" };
  }

  function renderNav() {
    const d = state.data;
    const counts = {
      overview: "",
      single: d.single_events.length,
      multi: d.multi_events.length,
      qa: d.qa_items.length,
      pairs: d.counterfactual_pairs.length,
      controls: d.controls.v1_control_drafts.length + d.controls.v2_no_change_controls.length + d.controls.demoted_same_template_pairs.length + d.controls.demoted_ambiguous_target_qas.length,
      quality: d.overview.rendered.GPU_rendered_events,
    };
    $("#main-nav").innerHTML = BRANCHES.map((b) =>
      `<button data-branch="${b.id}" class="${state.branch === b.id ? "active" : ""}">${esc(b.label)}${counts[b.id] !== "" ? `<span class="nav-count">${counts[b.id]}</span>` : ""}</button>`
    ).join("");
    $$("#main-nav button").forEach((btn) => btn.onclick = () => switchBranch(btn.dataset.branch));
  }

  function switchBranch(branch) {
    stopPlayback();
    state.branch = branch;
    state.selectedId = null;
    state.blindReveal = false;
    state.poolSearch = {};
    renderNav();
    renderSidebar();
    renderMain();
  }

  function allControlItems() {
    const c = state.data.controls;
    return [
      ...c.v1_control_drafts.map((x) => ({ kind: "v1_control", id: x.qa_id, subtype: x.control_subtype, item: x })),
      ...c.v2_no_change_controls.map((x) => ({ kind: "v2_no_change", id: x.qa_id, subtype: x.control_subtype, item: x })),
      ...c.demoted_same_template_pairs.map((x) => ({ kind: "demoted_pair", id: "pair__" + x.pair_id, subtype: x.control_subtype || "ambiguous_target", item: x })),
      ...c.demoted_ambiguous_target_qas.map((x) => ({ kind: "demoted_qa", id: x.qa_id, subtype: x.control_subtype || "ambiguous_target", item: x })),
    ];
  }

  function itemsForBranch(branch) {
    const d = state.data;
    if (branch === "single") return d.single_events;
    if (branch === "multi") return d.multi_events;
    if (branch === "qa") return d.qa_items;
    if (branch === "pairs") return d.counterfactual_pairs;
    if (branch === "controls") return allControlItems();
    if (branch === "quality") return d.rendered_variants.map((v) => ({ ...v, _quality_card: true }));
    return [];
  }
  function itemId(branch, item) {
    if (branch === "single") return item.sample_id;
    if (branch === "multi") return item.scenario_id;
    if (branch === "qa") return item.qa_id;
    if (branch === "pairs") return item.pair_id;
    if (branch === "controls") return item.id;
    if (branch === "quality") return item.render_key;
    return "";
  }

  function filteredItems(branch) {
    const f = state.filters[branch] || {};
    let arr = itemsForBranch(branch);
    const q = (f.search || "").trim().toLowerCase();
    const match = (txt) => !q || String(txt || "").toLowerCase().includes(q);
    if (branch === "single") {
      arr = arr.filter((s) => {
        if (f.change_type && s.change_type !== f.change_type) return false;
        if (f.change_subtype && s.change_subtype !== f.change_subtype) return false;
        if (f.scene_id && s.scene_id !== f.scene_id) return false;
        if (f.render_status && s.render_status !== f.render_status) return false;
        if (f.human_status) {
          const rv = reviews[s.sample_id];
          const hs = rv && rv.status ? rv.status : "pending";
          if (hs !== f.human_status) return false;
        }
        return match(`${s.variant_id} ${s.event_id} ${s.change_type} ${s.change_subtype} ${s.target_category}`);
      });
    } else if (branch === "multi") {
      arr = arr.filter((m) => {
        if (f.change_type && !(m.change_types_present || []).includes(f.change_type)) return false;
        if (f.scene_id && m.scene_id !== f.scene_id) return false;
        if (f.render_status && m.render_status !== f.render_status) return false;
        return match(`${m.scenario_id} ${(m.events || []).map((e) => e.event_id + " " + e.change_type + " " + e.change_subtype).join(" ")}`);
      });
    } else if (branch === "qa") {
      arr = arr.filter((x) => {
        if (f.query_theme && x.query_theme !== f.query_theme) return false;
        if (f.change_type && x.change_type !== f.change_type) return false;
        if (f.difficulty && x.proposed_difficulty !== f.difficulty) return false;
        if (f.render_status && x.grounding.render_status !== f.render_status) return false;
        if (f.human_status) {
          const rv = reviews[x.qa_id];
          const hs = rv && rv.status ? rv.status : "pending";
          if (hs !== f.human_status) return false;
        }
        return match(`${x.qa_id} ${x.question} ${x.short_answer} ${x.full_answer} ${x.source}`);
      });
    } else if (branch === "pairs") {
      arr = arr.filter((p) => {
        if (f.pair_type && p.pair_type !== f.pair_type) return false;
        if (f.render_status && p.render_validation_status !== f.render_status) return false;
        return match(`${p.pair_id} ${p.pair_type} ${p.question_text} ${p.expected_target_ids}`);
      });
    } else if (branch === "controls") {
      arr = arr.filter((c) => {
        if (f.subtype && c.subtype !== f.subtype) return false;
        return match(`${c.id} ${c.subtype} ${c.kind} ${c.item.qa_id || ""} ${c.item.question || ""} ${c.item.pair_id || ""} ${c.item.demoted_reason || ""}`);
      });
    } else if (branch === "quality") {
      arr = arr.filter((v) => match(`${v.render_key} ${v.variant_id} ${v.change_type} ${v.change_subtype} ${v.job_id}`));
    }
    return arr;
  }

  function options(values, current, placeholder = "全部") {
    return `<option value="">${esc(placeholder)}</option>` + values.map(([v, label]) =>
      `<option value="${esc(v)}" ${String(current || "") === String(v) ? "selected" : ""}>${esc(label)}</option>`).join("");
  }

  function renderSidebar() {
    const branch = state.branch;
    const f = state.filters[branch] || {};
    const head = { overview: "数据集总览", single: "Single-event Changes", multi: "Multi-event Changes", qa: "GVC-QA", pairs: "Counterfactual Pairs", controls: "Control Samples", quality: "Quality Reports" }[branch];
    const items = filteredItems(branch);
    $("#sidebar-head").innerHTML = `<h3>${esc(head)} <span class="badge info">${items.length}</span></h3>`;
    const d = state.data;
    let html = "";
    if (branch === "overview") {
      html = `<div class="card-2 small muted">切换上方分支查看：单事件变化、多事件组合、GVC-QA、反事实配对、控制样本、质量报告。所有统计均由真实 manifest / render_summary / quality_report / QA 文件自动计算。</div>`;
    } else if (branch === "single") {
      const cts = [...new Set(d.single_events.map((x) => x.change_type))];
      const subs = [...new Set(d.single_events.map((x) => x.change_subtype).filter(Boolean))];
      const scenes = [...new Set(d.single_events.map((x) => x.scene_id).filter(Boolean))];
      html = `
        <label>搜索<input type="text" data-filter="search" value="${esc(f.search)}" placeholder="variant/event/category"></label>
        <label>Change Type<select data-filter="change_type">${options(cts.map((x) => [x, x]), f.change_type)}</select></label>
        <label>Change Subtype<select data-filter="change_subtype">${options(subs.map((x) => [x, x]), f.change_subtype)}</select></label>
        <label>Scene ID<select data-filter="scene_id">${options(scenes.map((x) => [x, x]), f.scene_id)}</select></label>
        <label>Render Status<select data-filter="render_status">${options([["rendered", "rendered (校验通过)"], ["rendered_failed", "rendered_failed (渲染输出但校验失败)"], ["pending_gpu_render", "pending_gpu_render"]], f.render_status)}</select></label>
        <label>Human Review<select data-filter="human_status">${options([["pending", "pending"], ["Accept", "Accept"], ["Reject", "Reject"], ["Needs Revision", "Needs Revision"]], f.human_status)}</select></label>`;
    } else if (branch === "multi") {
      const cts = [...new Set(d.multi_events.flatMap((m) => m.change_types_present || []))];
      const scenes = [...new Set(d.multi_events.map((x) => x.scene_id).filter(Boolean))];
      html = `
        <label>搜索<input type="text" data-filter="search" value="${esc(f.search)}" placeholder="scenario/event/type"></label>
        <label>Change Type<select data-filter="change_type">${options(cts.map((x) => [x, x]), f.change_type)}</select></label>
        <label>Scene ID<select data-filter="scene_id">${options(scenes.map((x) => [x, x]), f.scene_id)}</select></label>
        <label>Render Status<select data-filter="render_status">${options([["pending_gpu_render", "pending_gpu_render"], ["rendered", "rendered"]], f.render_status)}</select></label>`;
    } else if (branch === "qa") {
      const themes = [...new Set(d.qa_items.map((x) => x.query_theme).filter(Boolean))]
        .map((t) => [t, `${t} ${({ T1: "Basic", T2: "Spatial", T3: "Semantic", T4: "Compositional" }[t] || "")}`]);
      const cts = [...new Set(d.qa_items.map((x) => x.change_type).filter(Boolean))];
      const diffs = ["L2", "L3", "L4"];
      html = `
        <label>搜索<input type="text" data-filter="search" value="${esc(f.search)}" placeholder="qa_id/question/answer"></label>
        <label>Query Theme<select data-filter="query_theme">${options(themes, f.query_theme)}</select></label>
        <label>Change Type<select data-filter="change_type">${options(cts.map((x) => [x, x]), f.change_type)}</select></label>
        <label>Proposed Difficulty<select data-filter="difficulty">${options(diffs.map((x) => [x, x]), f.difficulty)}</select></label>
        <label>Render Status<select data-filter="render_status">${options([["pending_gpu_render", "pending_gpu_render"]], f.render_status)}</select></label>
        <label>Human Review<select data-filter="human_status">${options([["pending", "pending"], ["Accept", "Accept"], ["Reject", "Reject"], ["Needs Revision", "Needs Revision"]], f.human_status)}</select></label>`;
    } else if (branch === "pairs") {
      const types = [...new Set(d.counterfactual_pairs.map((p) => p.pair_type))];
      html = `
        <label>搜索<input type="text" data-filter="search" value="${esc(f.search)}" placeholder="pair_id/question/target"></label>
        <label>Pair Type<select data-filter="pair_type">${options(types.map((x) => [x, x]), f.pair_type)}</select></label>
        <label>Render Status<select data-filter="render_status">${options([["pending_gpu_render", "pending_gpu_render"], ["passed", "passed"]], f.render_status)}</select></label>`;
    } else if (branch === "controls") {
      const subs = [...new Set(allControlItems().map((c) => c.subtype).filter(Boolean))];
      html = `
        <label>搜索<input type="text" data-filter="search" value="${esc(f.search)}" placeholder="control id/question/reason"></label>
        <label>Control Subtype<select data-filter="subtype">${options(subs.map((x) => [x, x]), f.subtype)}</select></label>`;
    } else if (branch === "quality") {
      html = `<label>搜索<input type="text" data-filter="search" value="${esc(f.search)}" placeholder="job/variant/type"></label>`;
    }
    $("#filters").innerHTML = html;
    $$("#filters [data-filter]").forEach((el) => {
      el.oninput = el.onchange = () => {
        state.filters[branch][el.dataset.filter] = el.value;
        renderSidebarList();
        renderMain();
      };
    });
    renderSidebarList();
  }

  function renderSidebarList() {
    const branch = state.branch;
    const items = filteredItems(branch);
    const ids = items.map((it) => itemId(branch, it));
    if (branch !== "overview" && branch !== "quality" && !ids.includes(state.selectedId)) {
      state.selectedId = ids.length ? ids[0] : null;
      state.selectedEventId = null;
    }
    if (branch === "quality" && !ids.includes(state.selectedId)) state.selectedId = ids.length ? ids[0] : null;
    if (branch === "overview") { $("#list").innerHTML = ""; renderMain(); return; }
    if (branch === "quality") {
      $("#list").innerHTML = `<div class="card-2 small muted">主区域展示全部真实渲染、作业溯源、离线质量报告与失败/待处理清单；上方可搜索。</div>` + items.map((v) => `
        <div class="list-card ${state.selectedId === itemId(branch, v) ? "active" : ""}" data-id="${esc(itemId(branch, v))}">
          <div class="list-thumb placeholder">RENDER</div>
          <div><div class="l-title">${esc(v.variant_id)}</div><div class="l-sub">job ${esc(v.job_id)} · ${esc(v.change_type)} / ${esc(v.change_subtype)}</div></div>
        </div>`).join("");
      $$("#list .list-card").forEach((c) => c.onclick = () => { state.selectedId = c.dataset.id; renderSidebarList(); renderMain(); });
      renderMain();
      return;
    }
    if (!items.length) {
      $("#list").innerHTML = `<div class="empty">没有符合筛选条件的样本</div>`;
      renderMain();
      return;
    }
    $("#list").innerHTML = items.map((it) => listCardHtml(branch, it)).join("");
    $$("#list .list-card").forEach((c) => c.onclick = () => {
      stopPlayback();
      state.selectedId = c.dataset.id;
      state.selectedEventId = null;
      state.blindReveal = false;
      state.pairQuestionIdx = 0;
      state.pairQuestionMember = null;
      renderSidebarList();
      renderMain();
    });
    renderMain();
  }

  function listCardHtml(branch, it) {
    const id = itemId(branch, it);
    const active = state.selectedId === id ? "active" : "";
    if (branch === "single") {
      let thumb;
      if (it.render && it.render.review_image_url) {
        // use actual RGB selected frame as thumbnail
        const fi = (it.render.selected_review_frame_pair || {}).state_00 || "00000";
        thumb = `<img class="list-thumb" src="${esc(it.render.side_details.state_00.rgb_rel_dir)}/${fi}.jpg" onerror="this.classList.add('placeholder');this.replaceWith(Object.assign(document.createElement('div'),{className:'list-thumb placeholder',textContent:'No Image'}))">`;
      } else {
        thumb = `<div class="list-thumb placeholder">PENDING<br>RENDER</div>`;
      }
      return `<div class="list-card ${active}" data-id="${esc(id)}">${thumb}
        <div><div class="l-title">${esc(it.change_type_zh)} · ${esc(it.change_subtype_zh || it.change_subtype)}</div>
        <div class="l-sub">${esc(it.target_category || "object")} · ${esc(it.variant_id)}</div>
        <div class="l-sub"><span class="badge ${it.render_status === "rendered" ? "ok" : it.render_status === "rendered_failed" ? "bad" : "warn"}">${it.render_status === "rendered" ? "GPU Rendered" : it.render_status === "rendered_failed" ? "Render Validation Failed" : "Pending Render"}</span></div></div></div>`;
    }
    if (branch === "multi") {
      return `<div class="list-card ${active}" data-id="${esc(id)}"><div class="list-thumb placeholder">MULTI<br>OFFLINE</div>
        <div><div class="l-title">${esc(it.scenario_id)}</div><div class="l-sub">${it.event_count} events · ${esc((it.change_types_present || []).join(", "))}</div>
        <div class="l-sub"><span class="badge warn">Pending Render</span></div></div></div>`;
    }
    if (branch === "qa") {
      const lvl = it.proposed_difficulty || "L?";
      return `<div class="list-card ${active}" data-id="${esc(id)}"><div class="list-thumb placeholder">${esc(it.query_theme || "QA")}<br>${esc(lvl)}</div>
        <div><div class="l-title">${esc(it.qa_id)}</div><div class="l-sub">${esc(it.question_zh || it.question)}</div>
        <div class="l-sub">${esc(it.change_type)} · ${esc(it.source.split(" ")[0])}</div></div></div>`;
    }
    if (branch === "pairs") {
      const pst = it.render_validation_status || "pending_gpu_render";
      const pb = pst === "rendered_validated" ? '<span class="badge ok">Render Validated</span>'
        : (pst === "rendered_failed_or_partial" ? '<span class="badge bad">Render Failed / Partial</span>' : '<span class="badge warn">Render Pending</span>');
      return `<div class="list-card ${active}" data-id="${esc(id)}"><div class="list-thumb placeholder">PAIR<br>${esc(it.expected_target_ids ? it.expected_target_ids.join("/") : "")}</div>
        <div><div class="l-title">${esc(it.pair_id)}</div><div class="l-sub">${esc(it.pair_type)}</div>
        <div class="l-sub">${pb}</div></div></div>`;
    }
    if (branch === "controls") {
      return `<div class="list-card ${active}" data-id="${esc(id)}"><div class="list-thumb placeholder">CTRL</div>
        <div><div class="l-title">${esc((it.item.qa_id || it.item.pair_id || it.id))}</div>
        <div class="l-sub">${esc(it.kind)} · ${esc(it.subtype || "")}</div></div></div>`;
    }
    return "";
  }

  function renderMain() {
    const branch = state.branch;
    const main = $("#main");
    if (branch === "overview") { main.innerHTML = renderOverview(); bindOverview(); return; }
    if (branch === "quality") { main.innerHTML = renderQuality(); bindQuality(); return; }
    const items = filteredItems(branch);
    const item = items.find((it) => itemId(branch, it) === state.selectedId) || items[0] || null;
    if (!item) { main.innerHTML = `<div class="empty">没有可显示的条目</div>`; return; }
    if (branch === "single") { renderSingleMain(main, item); return; }
    if (branch === "multi") { renderMultiMain(main, item); return; }
    if (branch === "qa") { main.innerHTML = qaDetailHtml(item); bindQADetail(item); return; }
    if (branch === "pairs") { main.innerHTML = pairDetailHtml(item); bindPairDetail(item); return; }
    if (branch === "controls") { main.innerHTML = controlDetailHtml(item); bindReviewPanels(item.id, "control"); return; }
  }

  // ---------------- Review panel ----------------
  const REVIEW_CHECKS = [
    ["change_real_reasonable", "变化真实合理"],
    ["no_penetration_floating", "无明显穿模/悬空"],
    ["question_natural", "问题自然"],
    ["answer_unique", "答案唯一"],
    ["must_compare_visits", "必须跨访问比较"],
    ["grounding_correct", "Grounding 正确"],
    ["hard_candidates_valid", "困难候选有效"],
    ["difficulty_reasonable", "拟议难度合理"],
  ];
  function reviewPanelHtml(id, kind) {
    const rv = reviews[id] || {};
    const checks = rv.checks || {};
    return `<div class="review-panel" data-review-id="${esc(id)}" data-review-kind="${esc(kind)}">
      <h3 class="section-title">人工审核（浏览器本地保存，可导出 JSON）<span class="badge warn">Human Review Pending</span></h3>
      <div class="small muted">审核结果仅保存到当前浏览器 localStorage，不会自动标记为正式人工审核通过；请导出 JSON 后归档。</div>
      <div class="review-actions">
        ${["Accept", "Reject", "Needs Revision", "Pending"].map((s) => `<button class="btn small-btn rv-status ${rv.status === s ? "selected" : ""}" data-status="${s}">${s}</button>`).join("")}
        <span class="badge ${rv.status === "Accept" ? "ok" : rv.status === "Reject" ? "bad" : "warn"}">${esc(rv.status || "Pending")}</span>
      </div>
      <div class="review-checks">
        ${REVIEW_CHECKS.map(([k, label]) => `<label><input type="checkbox" data-rv-check="${k}" ${checks[k] ? "checked" : ""}/>${esc(label)}</label>`).join("")}
      </div>
      <div class="small muted">审核备注：</div>
      <textarea class="review-notes" data-rv-notes placeholder="记录问题、修改建议、可疑候选等">${esc(rv.notes || "")}</textarea>
      <div class="review-actions">
        <button class="btn primary rv-save">保存审核状态</button>
        <button class="btn small-btn rv-clear">清除本地记录</button>
        <input id="reviewer-name" class="btn ghost" style="max-width:170px" placeholder="审核者（导出用）" value="${esc(localStorage.getItem('hssd_viewer_reviewer') || '')}"/>
      </div>
    </div>`;
  }
  function bindReviewPanels(id, kind, defaultChecks) {
    const root = $(`.review-panel[data-review-id="${id}"]`);
    if (!root) return;
    let current = reviews[id] || { status: "Pending", checks: defaultChecks || {}, notes: "" };
    $$(".rv-status", root).forEach((btn) => btn.onclick = () => {
      current.status = btn.dataset.status;
      $$(".rv-status", root).forEach((b) => b.classList.toggle("selected", b.dataset.status === current.status));
    });
    $(".rv-save", root).onclick = () => {
      current.checks = {};
      $$("[data-rv-check]", root).forEach((cb) => current.checks[cb.dataset.rvCheck] = cb.checked);
      current.notes = $("[data-rv-notes]", root).value;
      current.reviewer = $("#reviewer-name") ? $("#reviewer-name").value : "";
      current.updated_at = new Date().toISOString();
      current.kind = kind;
      reviews[id] = current;
      if (current.reviewer) localStorage.setItem("hssd_viewer_reviewer", current.reviewer);
      saveReviews(reviews);
      toast("已保存到浏览器本地（人工审核未自动判定通过）");
      renderSidebar();
    };
    $(".rv-clear", root).onclick = () => {
      delete reviews[id]; saveReviews(reviews); toast("已清除本地审核记录");
      renderSidebar(); renderMain();
    };
  }

  // ---------------- Overview ----------------
  function renderOverview() {
    const d = state.data, ov = d.overview, r = ov.rendered;
    const statCards = [
      ["原始场景数量", ov.original_scene_count, `scene(s): ${(ov.original_scenes || []).join(", ") || "N/A"} · 本地源 HSSD train 场景目录 ${ov.source_hssd_train_scene_dirs_present_locally ?? "N/A"}`],
      ["场景变体数量", ov.scene_variants_count.total_offline_variant_manifests, `single ${ov.scene_variants_count.single_event_offline_variants} · multi ${ov.scene_variants_count.multi_event_scenarios} · counterfactual manifests ${ov.scene_variants_count.counterfactual_pair_member_manifests} · rendered variants ${ov.scene_variants_count.rendered_variants}`],
      ["变化类型数量", ov.change_types_supported, (ov.change_types_present || []).join(" / ")],
      ["已生成样例数量", ov.generated_samples.single_event_samples + ov.generated_samples.multi_event_scenarios + ov.generated_samples.draft_qa_items + ov.generated_samples.counterfactual_pairs, `single ${ov.generated_samples.single_event_samples} · multi ${ov.generated_samples.multi_event_scenarios} · QA ${ov.generated_samples.draft_qa_items} · pairs ${ov.generated_samples.counterfactual_pairs}`],
      ["GPU 已渲染样例", r.GPU_rendered_events, `variants ${r.GPU_rendered_variants} · 尝试 ${r.render_attempted} · success ${r.render_success}`],
      ["渲染验证通过 / final_valid", `${r.render_validation_passed} / ${r.final_valid}`, `render_validation_passed / final_valid; failed ${r.render_failed}`],
      ["待渲染样例", r.pending_render_samples_all_branches, `single-event pending ${r.pending_single_event_samples.length}/9`],
      ["待人工审核 / Formal Valid QA", `${ov.human_review_pending_count} / ${ov.formal_valid_qa}`, "Human Review Passed 0；所有 QA 仍为 draft/formal_valid=false"],
      ["CPU Offline Passed", ov.cpu_offline_passed_samples, "单事件离线质量通过；不等于 GPU 渲染或人工审核通过"],
    ];
    const branchCards = [
      ["single", "Single-event Changes 单事件变化", `${d.single_events.length} 个五类代表样例（Addition/Removal/Relocation×3/Replacement×2/State Change×2）`],
      ["multi", "Multi-event Changes 多事件组合", `${d.multi_events.length} 个离线多事件场景 / ${d.multi_events.reduce((a, m) => a + m.event_count, 0)} events`],
      ["qa", "GVC-QA 语言问题与 Grounding", `${d.qa_items.length} 条 draft QA（v2 pair 12 + v1 reanalyzed 11）`],
      ["pairs", "Counterfactual Pairs 反事实配对", `${d.counterfactual_pairs.length} 组配对（history/outcome/language/trajectory control）`],
      ["controls", "Control Samples 控制样本", `${allControlItems().length} 条 controls（含 6 对/12 条 ambiguous_target 降级控制）`],
      ["quality", "Quality Reports 质量报告", `真实渲染校验、失败样例、作业溯源与离线质量报告`],
    ];
    return `
      <h2 class="page-title">HSSD Scene Change Viewer — 数据集总览</h2>
      <div class="muted small" style="margin-bottom:10px">基于实际 manifest / render_summary / quality_report / QA 文件自动统计；未渲染和未生成内容显示 Pending，不伪造结果。</div>
      <div class="stat-grid">${statCards.map(([l, n, s]) => `<div class="stat"><div class="num">${esc(n)}</div><div class="lbl">${esc(l)}</div><div class="sub">${esc(s)}</div></div>`).join("")}</div>
      <h3 class="section-title">状态口径（严格区分）</h3>
      <div class="grid cols-2">${(ov.status_definitions || []).map((x) => `<div class="card-2"><span class="badge lg info">${esc(x.key)}</span><div class="small muted" style="margin-top:5px">${esc(x.meaning)}</div></div>`).join("")}</div>
      <h3 class="section-title">分支入口</h3>
      <div class="branch-cards">${branchCards.map(([id, title, desc]) => `<div class="branch-card" data-goto="${id}"><h4>${esc(title)}</h4><div class="small muted">${esc(desc)}</div><div style="margin-top:8px"><span class="badge info">进入 →</span></div></div>`).join("")}</div>
      <h3 class="section-title">真实渲染状态（按变化类型）</h3>
      <div class="card"><table class="quality-table"><thead><tr><th>Change Type</th><th>attempted</th><th>render_success</th><th>validation_passed</th><th>final_valid</th><th>visible frames</th><th>mask frames</th><th>max mask area</th><th>2D bbox</th><th>part mask</th></tr></thead><tbody>
        ${Object.entries(r.by_change_type || {}).map(([ct, x]) => `<tr><td>${esc(ct)}</td><td>${x.render_attempted}</td><td>${x.render_success}</td><td>${x.render_validation_passed}</td><td>${x.final_valid}</td><td>${x.visible_frame_count}</td><td>${x.valid_mask_frame_count}</td><td>${x.mask_pixel_area_max}</td><td>${x.valid_2d_bbox_count}</td><td>${x.valid_part_mask_count}</td></tr>`).join("") || `<tr><td colspan="10" class="muted">暂无真实渲染输出</td></tr>`}
      </tbody></table></div>
      <h3 class="section-title">诚实性说明</h3>
      <div class="card"><ul>${(d.meta.honesty_notes || []).map((x) => `<li class="small muted">${esc(x)}</li>`).join("")}</ul></div>`;
  }
  function bindOverview() {
    $$("[data-goto]").forEach((el) => el.onclick = () => switchBranch(el.dataset.goto));
  }

  // ---------------- Single-event detail ----------------
  function renderSingleMain(main, sample) {
    stopPlayback();
    const ev = sample.event_json || {};
    const render = sample.render || null;
    state.currentRender = render;
    const typeZh = sample.change_type_zh || sample.change_type;
    const head = `
      <div class="card">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
          <div><h2 class="page-title">${esc(typeZh)} · ${esc(sample.change_subtype_zh || sample.change_subtype)}</h2>
          <div class="muted small">${esc(sample.variant_id)} · event ${esc(sample.event_id)}</div></div>
          <div>
            <span class="badge ${sample.render_status === "rendered" ? "ok" : sample.render_status === "rendered_failed" ? "bad" : "warn"} lg">${sample.render_status === "rendered" ? "GPU Rendered" : sample.render_status === "rendered_failed" ? "GPU Rendered · Validation Failed" : "Pending GPU Render"}</span>
            <span class="badge ${sample.offline_quality_passed ? "ok" : "bad"}">CPU Offline ${sample.offline_quality_passed ? "Passed" : "Failed"}</span>
            <span class="badge warn">Human Review Pending</span>
            <span class="badge gray">Formal Valid: false</span>
          </div>
        </div>
        <div class="kpi-line" style="margin-top:8px">
          <span>Scene <b>${esc(sample.scene_id)}</b></span>
          <span>Target <b>${esc(sample.target_category || ev.before_category || ev.after_category || "N/A")}</b></span>
          <span>Object ID <b>${esc(ev.before_object_id)} → ${esc(ev.after_object_id)}</b></span>
          ${sample.render_status === "rendered" ? `<span>Render Validation <b>${esc(sample.render.render_validation_status_tool)}</b></span><span>final_valid <b>${esc(sample.render.final_valid_tool)}</b></span>` : ""}
        </div>
      </div>`;
    const blindNotice = state.blind ? `<div class="blind-box">Blind Mode 已开启：目标身份/事件标签/GT 信息隐藏（当前样例仍可查看原始双访问渲染）。<button class="btn small-btn" id="blind-reveal-btn">显示 Ground Truth（核对用）</button></div>` : "";
    const compare = render ? buildCompareHtml(render, ev, sample) : `
      <div class="compare-wrap">
        <div class="visit-panel"><div class="visit-title">Visit 0</div><div class="pending-box"><div class="big">Pending GPU Render</div><div>尚未生成该样例的真实 Habitat-Sim 渲染帧/Mask；不显示离线示意图替代。</div><div class="small muted" style="margin-top:5px">离线状态与事件信息仍可在下方查看。</div></div></div>
        <div class="visit-panel"><div class="visit-title">Visit 1</div><div class="pending-box"><div class="big">Pending GPU Render</div><div>真实渲染与 Mask 待对应 Slurm 作业完成后自动接入。</div></div></div>
      </div>`;
    const details = buildEventDetailHtml(ev, sample);
    const offline = sample.offline_quality_checks && sample.offline_quality_checks.length ? `
      <details><summary>CPU 离线质量检查（${sample.offline_quality_checks.length} 项）</summary>
        <table class="quality-table"><thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead><tbody>
        ${sample.offline_quality_checks.map((c) => `<tr><td>${esc(c.name)}</td><td><span class="badge ${c.passed ? "ok" : "bad"}">${c.passed ? "Passed" : "Failed"}</span></td><td>${esc(c.detail || "")}</td></tr>`).join("")}
        </tbody></table>
      </details>` : "";
    const renderQuality = render ? buildRenderChecksHtml(render) : "";
    const versions = (sample.render_versions && sample.render_versions.length) ? sample.render_versions : (render ? [render] : []);
    const versionsHtml = versions.length > 1 ? `<div class="card gt-sensitive"><h3 class="section-title">渲染版本记录（不同作业/版本明确区分）</h3>
      <table class="quality-table"><thead><tr><th>Job</th><th>Render Key</th><th>Tool Validation</th><th>Independent Alignment</th><th>final_valid</th><th>Render Timestamp</th><th>Output Path</th></tr></thead><tbody>
      ${versions.map((rv) => `<tr><td>${esc(rv.job_id)}</td><td class="mono small">${esc(rv.render_key)}</td><td><span class="badge ${rv.render_validation_status_tool === "passed" ? "ok" : "bad"}">${esc(rv.render_validation_status_tool)}</span></td><td><span class="badge ${rv.independent_alignment_checks_passed ? "ok" : "bad"}">${rv.independent_alignment_checks_passed ? "Passed" : "Failed"}</span></td><td><span class="badge ${rv.final_valid_tool ? "ok" : "bad"}">${esc(rv.final_valid_tool)}</span></td><td class="small">${esc(rv.render_timestamp)}</td><td class="small mono">${esc(rv.render_dir_rel)}</td></tr>`).join("")}
      </tbody></table><div class="small muted" style="margin-top:5px">主视图优先展示校验通过的版本；失败或旧版本输出仍保留在 Quality Reports 与版本记录中，不混同为当前版本验证通过。</div></div>` : "";
    const review = reviewPanelHtml(sample.sample_id, "single_event");
    main.innerHTML = head + blindNotice + compare + versionsHtml + renderQuality + sampleQualityTableHtml(sample) + details + `<div class="gt-sensitive">${offline}</div>` + review;
    if (render) bindCompare(render, ev);
    bindBlindReveal();
    bindReviewPanels(sample.sample_id, "single_event");
  }

  function buildCompareHtml(render, ev, sample) {
    const sides = [["state_00", "Visit 0"], ["state_01", "Visit 1"]];
    const isStateChange = sample.change_type === "state_change";
    return `<div class="card" id="compare-root">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <div class="small muted">真实 Habitat-Sim 渲染 · ${esc(render.job_id ? "job " + render.job_id : "")} · ${render.frames} 帧 @ ${render.fps} fps · 分辨率 ${esc((render.resolution || []).join("×"))} · <b>Smoke Frames</b>（短轨迹渲染，非完整长视频）</div>
        <div><button class="btn small-btn" id="btn-fullscreen">全屏对比</button></div>
      </div>
      <div class="compare-wrap" style="margin-top:8px">
        ${sides.map(([side, label]) => `
          <div class="visit-panel" data-side-panel="${side}">
            <div class="visit-head">
              <div class="visit-title">${label} <span class="badge info">${side}</span></div>
              <div class="status-row" data-side-badges="${side}"></div>
            </div>
            <div class="canvas-shell">
              <canvas class="view-canvas" id="canvas-${side}" width="512" height="512"></canvas>
              <div class="canvas-msg hidden" id="msg-${side}"></div>
            </div>
            <div class="layer-bar">
              <select id="layer-${side}" title="图层">
                <option value="rgb">Original RGB</option>
                <option value="depth">Depth Map</option>
                <option value="binary">Binary Change Mask</option>
                <option value="instance">Instance Mask</option>
                <option value="event">Event-level / Object-level Mask</option>
                <option value="part" ${isStateChange ? "" : "disabled"}>Part-level Mask ${isStateChange ? "" : "(Not Applicable)"}</option>
                <option value="rgb_change" selected>RGB + Change Mask Overlay</option>
                <option value="rgb_instance">RGB + Instance Mask Overlay</option>
                <option value="rgb_part" ${isStateChange ? "" : "disabled"}>RGB + Part Mask Overlay ${isStateChange ? "" : "(Not Applicable)"}</option>
              </select>
              <label class="small muted">叠加透明度 <input type="range" id="opacity-${side}" min="0" max="1" step="0.05" value="0.55"/></label>
              <label class="small muted"><input type="checkbox" id="bbox-${side}" checked/> 2D BBox</label>
            </div>
            <div class="frame-bar">
              <button class="btn small-btn" id="prev-${side}">◀ 前一帧</button>
              <button class="btn small-btn" id="play-${side}">▶ 播放</button>
              <button class="btn small-btn" id="next-${side}">后一帧 ▶</button>
              <input type="range" id="frame-slider-${side}" min="0" max="${Math.max(0, render.frames - 1)}" value="0"/>
              <span class="frame-label" id="frame-label-${side}">Frame 0</span>
            </div>
            <div class="frame-bar">
              <button class="btn small-btn" id="jump-review-${side}">关键帧（审核帧）</button>
              <button class="btn small-btn" id="jump-visible-${side}">首个目标可见帧</button>
              <button class="btn small-btn" id="jump-same-${side}" title="${render.dual_trajectory ? "两侧轨迹不同；相同帧号不是同一视角" : "两侧使用同一轨迹；相同帧号对应相同相机位姿"}">${render.dual_trajectory ? "相同帧号跳转（轨迹不同≠同一视角）" : "相同帧号跳转"}</button>
              <button class="btn small-btn" id="step-visible-${side}">下一可见目标帧</button>
            </div>
            <div class="small muted" style="margin-top:5px">${render.dual_trajectory
              ? `Visit 0 与 Visit 1 使用<b>不同相机轨迹</b>：state_00 = ${esc((render.trajectories || {}).state_00 || "")}；state_01 = ${esc((render.trajectories || {}).state_01 || "")}。相同帧号<b>不是同一空间视角</b>，跨访问对应需使用官方 view_match（${esc((render.view_match || {}).note || "view_match 未运行时为近似提示")}）。`
              : `当前渲染为 <b>same-trajectory smoke</b>：两侧使用同一轨迹（${esc(render.trajectory || "")}），相同帧号对应相同相机位姿；这不完全符合官方 Argos-CD-HSSD 发布约定（state_00→trajectory_00，state_01→trajectory_01）。`}</div>
            <details><summary>原始 MP4 视频（Smoke Frames / 渲染输出）</summary>
              <video controls preload="metadata" style="width:100%;max-width:512px;background:#000;border-radius:6px" src="${esc(render.scene_videos[side])}"></video>
              <div class="small muted">真实渲染视频文件：${esc(render.scene_videos[side])}（${render.frames} 帧，30fps 左右）</div>
            </details>
          </div>`).join("")}
      </div>
      <div class="small muted" style="margin-top:7px">图例：instance 颜色由 stable_id 确定性哈希生成；目标事件在 RGB+Change Overlay 中以红色半透明 + 黄色 2D BBox 高亮；未渲染/不可用图层显示 Not Applicable / Pending / Not visible in this frame，不显示虚假结果。</div>
    </div>`;
  }

  function buildRenderChecksHtml(render) {
    const checks = render.checks || [];
    const common = (state.data.rendered_variants || []).find((v) => v.render_key === render.render_key);
    return `<div class="card gt-sensitive">
      <h3 class="section-title">真实渲染对齐与质量校验 <span class="badge ${render.independent_alignment_checks_passed ? "ok" : "bad"}">Independent Alignment ${render.independent_alignment_checks_passed ? "Passed" : "Failed"}</span>
        <span class="badge ${render.render_validation_status_tool === "passed" ? "ok" : "bad"}">Tool Quality ${esc(render.render_validation_status_tool || "N/A")}</span>
        <span class="badge ${render.final_valid_tool ? "ok" : "warn"}">final_valid=${esc(render.final_valid_tool)}</span>
        ${(render.warnings || []).map((w) => `<span class="badge warn">${esc(w)}</span>`).join("")}
      </h3>
      <details><summary>查看逐项检查（${checks.length} 项 event checks + common alignment checks）</summary>
        <table class="quality-table"><thead><tr><th>Check</th><th>Status</th><th>Detail</th></tr></thead><tbody>
          ${(common ? common.common_checks || [] : []).map((c) => `<tr><td>${esc(c.name)}</td><td><span class="badge ${c.passed ? "ok" : "bad"}">${c.passed ? "Passed" : "Failed"}</span></td><td>${esc(fmt(c.detail, 260))}</td></tr>`).join("")}
          ${checks.map((c) => `<tr><td>${esc(c.name)}</td><td><span class="badge ${c.passed ? "ok" : "bad"}">${c.passed ? "Passed" : "Failed"}</span></td><td>${esc(fmt(c.detail, 260))}</td></tr>`).join("")}
        </tbody></table>
      </details>
      <div class="small muted" style="margin-top:6px">工具质量报告与原图/深度/实例掩码/相机帧数独立对齐校验均来自实际渲染文件；Mask 非空本身不单独作为有效依据。</div>
      ${render.review_image_url ? `<div style="margin-top:8px"><a class="btn small-btn" href="${esc(render.review_image_url)}" target="_blank">打开六宫格真实渲染审核图（PNG）</a><div class="small muted" style="margin-top:4px">${esc(render.review_image_url)}</div></div>` : ""}
      ${render.traceability ? `<details class="gt-sensitive"><summary>作业/版本溯源（job ${esc(render.traceability.job_id)} · code snapshot）</summary>
        <table class="info-table"><tbody>
          <tr><th>job_id</th><td>${esc(render.traceability.job_id)} · ${esc(render.traceability.partition)} · ${esc(fmt(render.traceability.job_metadata && render.traceability.job_metadata.slurm_state))}</td></tr>
          <tr><th>code_commit / snapshot</th><td>no_git_repository · snapshot ${esc(shortHash(render.traceability.code_snapshot_id))}</td></tr>
          <tr><th>environment_version</th><td>${esc(JSON.stringify(render.traceability.environment_version && render.traceability.environment_version.habitat_sim))}</td></tr>
          <tr><th>schema_version</th><td>${esc(render.traceability.schema_version)}</td></tr>
          <tr><th>input_manifest</th><td class="mono">${esc(render.traceability.input_manifest)}</td></tr>
          <tr><th>render_output_path</th><td class="mono">${esc(render.traceability.render_output_path)}</td></tr>
          <tr><th>render_timestamp</th><td>${esc(render.traceability.render_timestamp)}</td></tr>
          <tr><th>render_validation_status</th><td>${esc(render.traceability.render_validation_status)} (independent alignment: ${esc(render.render_validation_status_independent)})</td></tr>
        </tbody></table></details>` : ""}
    </div>`;
  }

  function sampleQualityTableHtml(sample) {
    const ev = sample.event_json || {};
    const offline = {};
    for (const c of (sample.offline_quality_checks || [])) offline[c.name] = c;
    const ren = sample.render || null;
    const rc = {};
    if (ren) for (const c of (ren.checks || [])) rc[c.name] = c;
    const trueCommon = !!ren && ren.independent_alignment_checks_passed;
    const sideOK = (side, key) => (sample.render && sample.render.side_details[side] && sample.render.side_metrics[side] && sample.render.side_metrics[side][key]);
    const stBadge = (st) => {
      if (st === "Passed") return `<span class="badge ok">Passed</span>`;
      if (st === "Failed") return `<span class="badge bad">Failed</span>`;
      if (st === "N/A" || st === "Not Applicable") return `<span class="badge gray">Not Applicable</span>`;
      if (st.startsWith("Passed")) return `<span class="badge ok">${esc(st)}</span>`;
      if (st.startsWith("Failed")) return `<span class="badge bad">${esc(st)}</span>`;
      return `<span class="badge warn">Pending</span>`;
    };
    const offOk = (names) => names.map((n) => offline[n]).filter(Boolean).every((x) => x.passed);
    const offExists = (names) => names.some((n) => offline[n]);
    const renderCheck = (suffix) => {
      if (!ren) return { status: "Pending", detail: "Pending GPU Render" };
      const keys = Object.keys(rc).filter((k) => k.includes(suffix));
      if (!keys.length) return { status: "Pending", detail: "no rendered check yet" };
      const passed = keys.every((k) => rc[k].passed);
      return { status: passed ? "Passed (rendered)" : "Failed (rendered)", detail: keys.join(", ") };
    };
    const depthCheck = {
      status: ren ? (["state_00_depth_camera_consistency", "state_01_depth_camera_consistency"].every((k) => rc[k] && rc[k].passed) ? "Passed (rendered)" : "Failed (rendered)") : "Pending",
      detail: ren ? (rc["state_00_depth_camera_consistency"] ? `max|Δd|=${rc["state_00_depth_camera_consistency"].detail.max_abs_diff_m}m; ${rc["state_01_depth_camera_consistency"] ? "max|Δd|=" + rc["state_01_depth_camera_consistency"].detail.max_abs_diff_m + "m" : ""}` : "") : "RGB/Depth/Mask/CameraPose alignment pending real render",
    };
    const rows = [];
    const add = (name, status, detail) => rows.push([name, status, detail]);
    add("物体身份一致性", offExists(["stable_id_and_meta_consistency", "change_type_state_consistency"]) && offOk(["stable_id_and_meta_consistency", "change_type_state_consistency"]) ? "Passed (offline)" : "Pending", "stable_id / state consistency offline check; rendered instance-mask identity checked separately");
    add("场景状态一致性", offExists(["event_matches_state_files"]) && offOk(["event_matches_state_files"]) ? "Passed (offline)" : "Pending", "event vs state files offline check");
    add("碰撞检查", offExists(["no_new_collision_aabb_preliminary"]) ? (offOk(["no_new_collision_aabb_preliminary"]) ? "Passed (AABB preliminary)" : "Failed (AABB preliminary)") : "Pending", "AABB preliminary only; wall-mesh/navmesh collision Pending");
    add("墙体/地板网格与 navmesh 碰撞", "Pending", "not verified by CPU AABB heuristics; pending mesh/navmesh/render validation");
    add("支撑关系检查", ren ? renderCheck("support_parent_matches_support_graph").status : (offOk(["support_consistency_before", "support_consistency_after", "support_consistency"]) ? "Passed (offline)" : "Pending"), ren ? "rendered state support graph verification" : "offline support graph check");
    if (sample.change_type === "state_change") {
      const jointOk = ev.before_joint_position !== null && ev.after_joint_position !== null && Math.abs(Number(ev.after_joint_position) - Number(ev.before_joint_position)) > 1e-4;
      add("真实关节变化", ren && rc["state_change_joint_delta_nonzero"] ? (rc["state_change_joint_delta_nonzero"].passed ? "Passed (rendered)" : "Failed (rendered)") : (jointOk ? "Pending (manifest Δ>0; rendered articulated not verified)" : "Failed"), `joint ${esc(ev.joint_id)} ${esc(ev.before_joint_position)}→${esc(ev.after_joint_position)}`);
      const partTotal = ren ? Object.values(ren.side_details || {}).reduce((a, sd) => a + (sd.part_mask_files || []).length, 0) : 0;
      add("Part Mask 正确性", ren ? (partTotal > 0 ? (trueCommon ? "Passed (rendered)" : "Failed (rendered)") : "Pending") : "Pending", `valid part frames=${ren ? Object.values(ren.side_details || {}).reduce((a, sd) => a + (sd.part_mask_files || []).length, 0) : 0}; Object Mask 不冒充 Part Mask`);
    } else {
      add("真实关节变化", "Not Applicable", "非 State Change 样例");
      add("Part Mask 正确性", "Not Applicable", "非 State Change 样例");
    }
    add("2D BBox 正确性", ren ? renderCheck("2d_bbox").status : "Pending", ren ? "rendered mask 2D bbox from report" : "pending real render");
    add("Instance Mask 正确性", ren ? (trueCommon ? "Passed (rendered)" : "Failed (rendered)") : "Pending", ren ? "event mask == instance_segmentation target id check" : "pending real render");
    add("Event / Object Mask 正确性", ren ? renderCheck("event_object_mask_matches_instance_segmentation").status : "Pending", ren ? "event mask vs instance mask alignment" : "pending real render");
    add("RGB / Depth / Mask / Camera Pose 对齐", depthCheck.status, depthCheck.detail);
    add("目标有效可见帧数量", ren ? (trueCommon ? "Passed (rendered)" : "Failed (rendered)") : "Pending", ren ? JSON.stringify(Object.fromEntries(Object.entries(ren.side_metrics || {}).map(([s, m]) => [s, m.visible_frame_count_report]))) : "offline expected visibility only; rendered pending");
    add("遮挡情况", ren ? "Pending (real mesh raycasting not run)" : "Pending", "rendered visibility uses mask coverage; full mesh occlusion raycasting pending human review");
    add("反事实共享观测一致性", "Not Applicable", "单事件样例；见 Counterfactual Pairs 分支（render pending）");
    const rv = reviews[sample.sample_id] || {};
    add("人工审核状态", rv.status && rv.status !== "Pending" ? rv.status + " (local)" : "Pending", rv.notes || "browser-local review; human review pending");
    return `<div class="card gt-sensitive"><h3 class="section-title">样例质量检查清单（Passed / Failed / Pending 严格区分）</h3>
      <table class="quality-table"><thead><tr><th>检查项</th><th>状态</th><th>说明</th></tr></thead><tbody>
      ${rows.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td>${stBadge(b)}</td><td class="small">${esc(c || "")}</td></tr>`).join("")}
      </tbody></table></div>`;
  }

  function buildEventDetailHtml(ev, sample) {
    const ct = ev.change_type || sample.change_type;
    let typeSpecific = "";
    if (ct === "relocation") {
      typeSpecific = `
        <div class="card-2"><h4>Relocation 专项</h4>
          <div class="kv">
            <div class="k">Before / After stable_id</div><div class="v">${esc(ev.before_object_id)} / ${esc(ev.after_object_id)} <span class="badge ${ev.before_object_id === ev.after_object_id ? "ok" : "bad"}">身份一致=${ev.before_object_id === ev.after_object_id}</span></div>
            <div class="k">Displacement</div><div class="v"><b>${esc(ev.displacement)} m</b>（来自事件 manifest）</div>
            <div class="k">Before / After support</div><div class="v">${esc(ev.before_support_id)} → ${esc(ev.after_support_id)}</div>
            <div class="k">Before pose</div><div class="v">translation ${esc(fmt(ev.before_translation))} · rotation ${esc(fmt(ev.before_rotation))}</div>
            <div class="k">After pose</div><div class="v">translation ${esc(fmt(ev.after_translation))} · rotation ${esc(fmt(ev.after_rotation))}</div>
          </div>
          <div class="small muted" style="margin:6px 0">俯视位置示意（基于事件 3D bbox 中心；箭头只表示 Before→After 状态关联，不是真实观察到的连续运动轨迹）：</div>
          ${relocationSvg(ev)}
        </div>`;
    } else if (ct === "replacement") {
      typeSpecific = `<div class="card-2"><h4>Replacement 专项</h4>
        <div class="grid cols-2">
          <div><b>旧物体 Before</b><div class="kv"><div class="k">stable_id</div><div class="v">${esc(ev.before_object_id)}</div><div class="k">category</div><div class="v">${esc(ev.before_category)}</div><div class="k">template</div><div class="v mono">${esc(ev.before_template)}</div><div class="k">3D bbox</div><div class="v">${esc(fmtBBox(ev.before_bbox_3d))}</div></div></div>
          <div><b>新物体 After</b><div class="kv"><div class="k">stable_id</div><div class="v">${esc(ev.after_object_id)}</div><div class="k">category</div><div class="v">${esc(ev.after_category)}</div><div class="k">template</div><div class="v mono">${esc(ev.after_template)}</div><div class="k">3D bbox</div><div class="v">${esc(fmtBBox(ev.after_bbox_3d))}</div></div></div>
        </div>
        <div class="small muted" style="margin-top:6px">旧/新 stable_id 不同=${ev.before_object_id !== ev.after_object_id}；旧/新模板不同=${ev.before_template !== ev.after_template}；实际渲染两访问目标 Mask 分别对应 ${esc(ev.before_object_id)} / ${esc(ev.after_object_id)}。</div>
      </div>`;
    } else if (ct === "state_change") {
      const bj = ev.before_joint_position, aj = ev.after_joint_position;
      const delta = (bj !== null && bj !== undefined && aj !== null && aj !== undefined) ? Math.abs(Number(aj) - Number(bj)) : null;
      typeSpecific = `<div class="card-2"><h4>State Change / Articulated 专项</h4>
        <div class="kv">
          <div class="k">Body stable_id</div><div class="v">${esc(ev.before_object_id)} → ${esc(ev.after_object_id)} <span class="badge ${ev.before_object_id === ev.after_object_id ? "ok" : "bad"}">主体身份一致</span></div>
          <div class="k">Joint / Link</div><div class="v">${esc(ev.joint_id)} / ${esc(ev.link_id)} (${esc(ev.joint_type)})</div>
          <div class="k">Joint position</div><div class="v">${esc(bj)} → ${esc(aj)} · Δ=${esc(delta !== null ? delta.toFixed(5) : "N/A")}</div>
          <div class="k">Semantic state</div><div class="v">${esc(ev.before_semantic_state)} → ${esc(ev.after_semantic_state)}</div>
          <div class="k">Body translation</div><div class="v">${esc(fmt(ev.before_translation))} → ${esc(fmt(ev.after_translation))}</div>
          <div class="k">Part object</div><div class="v">${esc(ev.part_object_id)} (${esc(ev.part_template || "N/A")})</div>
        </div>
        <div class="small muted" style="margin-top:6px"><b>Object-level vs Part-level：</b>Object-level Mask 对应整个家具主体（stable_id=${esc(ev.before_object_id)}）；Part-level Mask 仅对应发生开合的具体部件（link=${esc(ev.link_id)}）。若 QA 询问 “Which cabinet door has been opened?”，Grounding 目标应是具体柜门（Part Mask），而不是整个柜子（Object Mask）。当前若 Part Mask 未生成则显示 Pending，不把 body mask 冒充 part mask。</div>
      </div>`;
    } else if (ct === "addition") {
      typeSpecific = `<div class="card-2"><h4>Addition 专项</h4><div class="kv">
        <div class="k">Visit 0</div><div class="v"><span class="badge gray">Absent</span> 新增物体在 Visit 0 不存在；缺失侧不伪造目标 Mask</div>
        <div class="k">Visit 1</div><div class="v"><span class="badge ok">Present</span> stable_id=${esc(ev.after_object_id)} · category=${esc(ev.after_category)}</div>
        <div class="k">Support / relations</div><div class="v">support=${esc(ev.after_support_id)} · ${esc((ev.after_spatial_relations || []).map((r) => r.relation + "(" + r.reference_object_id + ")").join(", "))}</div>
        <div class="k">3D bbox</div><div class="v">${esc(fmtBBox(ev.after_bbox_3d))}</div>
      </div></div>`;
    } else if (ct === "removal") {
      typeSpecific = `<div class="card-2"><h4>Removal 专项</h4><div class="kv">
        <div class="k">Visit 0</div><div class="v"><span class="badge ok">Present</span> stable_id=${esc(ev.before_object_id)} · category=${esc(ev.before_category)} · 需有足够可见帧，不能把遮挡/未观察到误判为移除</div>
        <div class="k">Visit 1</div><div class="v"><span class="badge gray">Absent</span> 物体真实不存在；缺失侧不产生错误目标 Mask</div>
        <div class="k">Before support / relations</div><div class="v">support=${esc(ev.before_support_id)} · ${esc((ev.before_spatial_relations || []).map((r) => r.relation + "(" + r.reference_object_id + ")").join(", "))}</div>
        <div class="k">3D bbox</div><div class="v">${esc(fmtBBox(ev.before_bbox_3d))}</div>
      </div></div>`;
    }
    return `<div class="card gt-sensitive">
      <h3 class="section-title">变化事件详细信息</h3>
      <table class="info-table"><tbody>
        <tr><th>Scene ID</th><td>${esc(ev.scene_id || sample.scene_id)}</td></tr>
        <tr><th>Variant ID</th><td>${esc(sample.variant_id)}</td></tr>
        <tr><th>Event ID</th><td class="mono">${esc(ev.event_id || sample.event_id)}</td></tr>
        <tr><th>Change Type / Subtype</th><td>${esc(ct)} / ${esc(ev.change_subtype || sample.change_subtype)}</td></tr>
        <tr><th>Object Category</th><td>Before: ${esc(ev.before_category)} · After: ${esc(ev.after_category)}</td></tr>
        <tr><th>Before / After Object ID</th><td>${esc(ev.before_object_id)} / ${esc(ev.after_object_id)}</td></tr>
        <tr><th>Before / After Translation</th><td>${esc(fmt(ev.before_translation))} / ${esc(fmt(ev.after_translation))}</td></tr>
        <tr><th>Before / After Rotation (wxyz)</th><td>${esc(fmt(ev.before_rotation))} / ${esc(fmt(ev.after_rotation))}</td></tr>
        <tr><th>Before / After 3D BBox</th><td>${esc(fmtBBox(ev.before_bbox_3d))} / ${esc(fmtBBox(ev.after_bbox_3d))}</td></tr>
        <tr><th>Before / After Support</th><td>${esc(ev.before_support_id)} / ${esc(ev.after_support_id)}</td></tr>
        <tr><th>Displacement / Rotation Δ</th><td>${esc(ev.displacement)} m / ${esc(ev.rotation_delta)}</td></tr>
        <tr><th>Before spatial relations</th><td>${esc((ev.before_spatial_relations || []).map((r) => `${r.relation}→#${r.reference_object_id}(${r.reference_category || ""}) d=${r.distance_m}`).join("; ") || "N/A")}</td></tr>
        <tr><th>After spatial relations</th><td>${esc((ev.after_spatial_relations || []).map((r) => `${r.relation}→#${r.reference_object_id}(${r.reference_category || ""}) d=${r.distance_m}`).join("; ") || "N/A")}</td></tr>
      </tbody></table>
      ${typeSpecific}
    </div>`;
  }

  function relocationSvg(ev) {
    try {
      const bc = bboxCenter(ev.before_bbox_3d) || ev.before_translation;
      const ac = bboxCenter(ev.after_bbox_3d) || ev.after_translation;
      if (!bc || !ac) return "";
      const xs = [bc[0], ac[0]], zs = [bc[2], ac[2]];
      const pad = 0.8;
      const minx = Math.min(...xs) - pad, maxx = Math.max(...xs) + pad;
      const minz = Math.min(...zs) - pad, maxz = Math.max(...zs) + pad;
      const W = 400, H = 180, M = 28;
      const sx = (x) => M + (x - minx) / (maxx - minx || 1) * (W - 2 * M);
      const sy = (z) => H - M - (z - minz) / (maxz - minz || 1) * (H - 2 * M);
      const x1 = sx(bc[0]), y1 = sy(bc[2]), x2 = sx(ac[0]), y2 = sy(ac[2]);
      return `<svg class="timeline-svg" viewBox="0 0 ${W} ${H}">
        <defs><marker id="arrowhead" markerWidth="9" markerHeight="7" refX="8" refY="3.5" orient="auto"><polygon points="0 0, 9 3.5, 0 7" fill="#fbbf24"/></marker></defs>
        <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#fbbf24" stroke-width="2" stroke-dasharray="5,4" marker-end="url(#arrowhead)"/>
        <circle cx="${x1}" cy="${y1}" r="7" fill="#38bdf8"/><text x="${x1 + 10}" y="${y1 - 7}" fill="#bae6fd" font-size="11">Before XZ (${fmt(bc[0])}, ${fmt(bc[2])})</text>
        <circle cx="${x2}" cy="${y2}" r="7" fill="#f472b6"/><text x="${x2 + 10}" y="${y2 + 14}" fill="#fbcfe8" font-size="11">After XZ (${fmt(ac[0])}, ${fmt(ac[2])})</text>
        <text x="8" y="14" fill="#8ea0b5" font-size="10">Top-down X–Z (scene frame, meters) · displacement=${escapeHtml(fmt(ev.displacement))}m</text>
      </svg>`;
    } catch (e) { return ""; }
  }
  const escapeHtml = esc;
  function bboxCenter(bb) {
    if (!bb) return null;
    const mn = bb.min || bb[0], mx = bb.max || bb[1];
    if (!mn || !mx) return null;
    return [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
  }

  // ---------------- Compare canvas/frame viewer ----------------
  const imgCache = new Map();
  function loadImg(url) {
    if (imgCache.has(url)) return imgCache.get(url);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url + (url.includes("?") ? "&" : "?") + "v=1";
    });
    imgCache.set(url, p);
    return p;
  }

  function sideStateReset(side, frame) {
    const s = state.side[side];
    s.frame = frame; s.layer = "rgb_change"; s.opacity = 0.55; s.bbox = true; s.playing = false; s.token = (s.token || 0) + 1;
    if (s.timer) { clearInterval(s.timer); s.timer = null; }
  }

  function bindCompare(render, ev) {
    const isStateChange = (ev.change_type === "state_change");
    const frames = render.frames || 0;
    const selected = render.selected_review_frame_pair || {};
    for (const side of ["state_00", "state_01"]) {
      let initFrame = parseInt(selected[side] ?? 0, 10);
      if (isNaN(initFrame)) initFrame = 0;
      sideStateReset(side, initFrame);
      const layerSel = $(`#layer-${side}`);
      const op = $(`#opacity-${side}`);
      const bb = $(`#bbox-${side}`);
      const slider = $(`#frame-slider-${side}`);
      const playBtn = $(`#play-${side}`);
      const canvas = $(`#canvas-${side}`);
      layerSel.value = "rgb_change";
      if (layerSel) layerSel.onchange = () => { state.side[side].layer = layerSel.value; drawSide(render, ev, side); };
      if (op) op.oninput = () => { state.side[side].opacity = parseFloat(op.value); drawSide(render, ev, side); };
      if (bb) bb.onchange = () => { state.side[side].bbox = bb.checked; drawSide(render, ev, side); };
      if (slider) slider.oninput = () => { state.side[side].frame = parseInt(slider.value, 10) || 0; drawSide(render, ev, side); };
      $(`#prev-${side}`).onclick = () => { setFrame(side, state.side[side].frame - 1, frames); drawSide(render, ev, side); };
      $(`#next-${side}`).onclick = () => { setFrame(side, state.side[side].frame + 1, frames); drawSide(render, ev, side); };
      if (playBtn) playBtn.onclick = () => togglePlay(render, ev, side);
      $(`#jump-review-${side}`).onclick = () => { setFrame(side, parseInt(selected[side] ?? 0, 10) || 0, frames); drawSide(render, ev, side); };
      $(`#jump-visible-${side}`).onclick = () => {
        const files = render.side_details[side].mask_files || [];
        if (files.length) { setFrame(side, parseInt(files[0], 10), frames); drawSide(render, ev, side); } else { toast("该访问/当前样例没有目标可见帧（Absent 或 Pending）"); }
      };
      $(`#step-visible-${side}`).onclick = () => {
        const files = (render.side_details[side].mask_files || []).map((x) => parseInt(x, 10)).sort((a, b) => a - b);
        if (!files.length) { toast("没有更多可见目标帧"); return; }
        const cur = state.side[side].frame;
        const next = files.find((f) => f > cur);
        setFrame(side, next !== undefined ? next : files[0], frames);
        drawSide(render, ev, side);
      };
      const other = side === "state_00" ? "state_01" : "state_00";
      $(`#jump-same-${side}`).onclick = () => { setFrame(side, state.side[other].frame, frames); drawSide(render, ev, side); toast(render.dual_trajectory ? "已跳到另一访问相同帧号（两侧轨迹不同，该帧号不是同一视角；跨访问匹配需官方 view_match）" : "已跳到另一访问当前帧号（同轨迹 smoke，帧号对应相同相机位姿）"); };
      canvas.onclick = () => openCanvasLightbox(canvas, `${side} · frame ${String(state.side[side].frame).padStart(5, "0")} · layer ${state.side[side].layer}`);
      drawSide(render, ev, side);
    }
    const fsBtn = $("#btn-fullscreen");
    if (fsBtn) fsBtn.onclick = () => {
      const root = $("#compare-root");
      if (root && root.requestFullscreen) root.requestFullscreen().catch(() => {});
    };
    // preload visible masks? lazily
  }

  function setFrame(side, f, frames) {
    const max = Math.max(0, frames - 1);
    state.side[side].frame = Math.min(max, Math.max(0, f));
    const slider = $(`#frame-slider-${side}`);
    if (slider) slider.value = String(state.side[side].frame);
  }

  function stopPlayback() {
    for (const side of ["state_00", "state_01"]) {
      const s = state.side[side];
      if (s.timer) { clearInterval(s.timer); s.timer = null; }
      s.playing = false;
    }
    $$("#play-state_00, #play-state_01").forEach((b) => { if (b) b.textContent = "▶ 播放"; });
  }

  function togglePlay(render, ev, side) {
    const s = state.side[side];
    if (s.playing) {
      clearInterval(s.timer); s.timer = null; s.playing = false;
      $(`#play-${side}`).textContent = "▶ 播放"; return;
    }
    s.playing = true;
    $(`#play-${side}`).textContent = "⏸ 暂停";
    const fps = render.fps || 30;
    const interval = Math.max(33, Math.round(1000 / fps));
    s.timer = setInterval(() => {
      setFrame(side, (s.frame + 1) % Math.max(1, render.frames), render.frames);
      drawSide(render, ev, side);
    }, interval);
  }

  async function drawSide(render, ev, side) {
    const canvas = $(`#canvas-${side}`);
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const s = state.side[side];
    const sd = render.side_details[side];
    const fi = String(s.frame).padStart(5, "0");
    const token = ++s.token;
    const W = canvas.width, H = canvas.height;
    const msgEl = $(`#msg-${side}`);
    const setMsg = (txt) => { if (!msgEl) return; if (txt) { msgEl.textContent = txt; msgEl.classList.remove("hidden"); } else msgEl.classList.add("hidden"); };
    ctx.fillStyle = "#02050a"; ctx.fillRect(0, 0, W, H);
    const layer = s.layer;
    const rgbUrl = `${sd.rgb_rel_dir}/${fi}.jpg`;
    const depthUrl = `${sd.depth_preview_rel_dir}/${fi}.jpg`;
    const instUrl = `${sd.instance_preview_rel_dir}/${fi}.jpg`;
    const binaryUrl = `${sd.binary_mask_rel_dir}/${fi}.png`;
    const hasObjectMask = (sd.mask_files || []).includes(fi);
    const hasPartMask = (sd.part_mask_files || []).includes(fi);
    const objMaskUrl = `${sd.object_mask_rel_dir}/${fi}.png`;
    const partMaskUrl = `${sd.part_mask_rel_dir}/${fi}.png`;
    const sheets = sd.sheets || {};
    const frameIndex = s.frame;
    let message = "";
    let baseDrawn = false;

    async function loadSheetFrame(spec) {
      if (!spec || !spec.url) return null;
      const img = await loadImg(spec.url);
      if (!img) return null;
      const cols = spec.cols || 8;
      const fw = spec.frame_w || Math.floor(img.width / cols);
      const fh = spec.frame_h || fw;
      const sx = (frameIndex % cols) * fw;
      const sy = Math.floor(frameIndex / cols) * fh;
      const oc = document.createElement("canvas"); oc.width = W; oc.height = H;
      const octx = oc.getContext("2d");
      octx.imageSmoothingEnabled = false;
      octx.drawImage(img, sx, sy, fw, fh, 0, 0, W, H);
      return oc;
    }
    async function loadLayerSource(url, sheetKey) {
      if (sheets[sheetKey] && sheets[sheetKey].url) {
        const fr = await loadSheetFrame(sheets[sheetKey]);
        if (fr) return fr;
      }
      return await loadImg(url);
    }

    async function drawBase(url, label, sheetKey) {
      const img = sheetKey ? await loadLayerSource(url, sheetKey) : await loadImg(url);
      if (token !== s.token) return null;
      if (img) { ctx.imageSmoothingEnabled = true; ctx.drawImage(img, 0, 0, W, H); baseDrawn = true; }
      else message = `${label} 文件缺失或无法加载：${url}`;
      return img;
    }
    async function drawMaskTinted(source, color, opacity) {
      const img = (source && typeof source.getContext === "function") ? source : await loadImg(source);
      if (token !== s.token) return;
      if (!img) return false;
      const off = document.createElement("canvas"); off.width = W; off.height = H;
      const octx = off.getContext("2d", { willReadFrequently: true });
      octx.drawImage(img, 0, 0, W, H);
      // 0/255 grayscale mask PNG is opaque in browsers: convert luminance to alpha itself
      const idata = octx.getImageData(0, 0, W, H);
      const data = idata.data;
      const m = color.match(/^#([0-9a-f]{6})$/i);
      const cr = m ? parseInt(m[1].slice(0, 2), 16) : 255;
      const cg = m ? parseInt(m[1].slice(2, 4), 16) : 40;
      const cb = m ? parseInt(m[1].slice(4, 6), 16) : 40;
      for (let i = 0; i < data.length; i += 4) {
        const lum = Math.max(data[i], data[i + 1], data[i + 2]);
        data[i] = cr; data[i + 1] = cg; data[i + 2] = cb; data[i + 3] = lum;
      }
      octx.putImageData(idata, 0, 0);
      ctx.globalAlpha = opacity;
      ctx.drawImage(off, 0, 0, W, H);
      ctx.globalAlpha = 1;
      return true;
    }
    if (layer === "rgb") {
      await drawBase(rgbUrl, "RGB");
    } else if (layer === "depth") {
      await drawBase(depthUrl, "Depth preview", "depth");
      message = message || "Depth Map 预览（由真实 uint16 mm 深度图归一化着色，0–15m）";
    } else if (layer === "instance") {
      await drawBase(instUrl, "Instance Mask", "instance");
      message = message || "Instance Segmentation（颜色由 stable_id 确定性哈希生成；像素=stable_id+1 的真实实例图着色）";
    } else if (layer === "binary") {
      const img = await loadLayerSource(binaryUrl, "binary");
      if (token === s.token && img) { ctx.imageSmoothingEnabled = false; ctx.drawImage(img, 0, 0, W, H); baseDrawn = true; message = "Binary Change Mask（0/255 PNG，白色为变化目标区域）"; }
      else message = "Binary Change Mask 文件不可用";
    } else if (layer === "event") {
      if (!sd.present_expected) { message = "Absent：该访问中目标真实不存在，不显示/不伪造目标 Mask"; }
      else if (hasObjectMask) {
        const img = await loadLayerSource(objMaskUrl, "event_object");
        if (img) { ctx.imageSmoothingEnabled = false; ctx.drawImage(img, 0, 0, W, H); baseDrawn = true; message = ev.change_type === "state_change" ? "Object-level Mask（整个家具主体）" : "Event-level / Object Mask（目标实例，白色=255）"; }
      } else message = "该帧目标不可见（Occluded / Unobserved），无渲染目标 Mask 文件";
    } else if (layer === "part") {
      if (ev.change_type !== "state_change") { message = "Not Applicable：非 State Change 样例无 Part Mask"; }
      else if (!sd.part_mask_files || !sd.part_mask_files.length) { message = "Pending：该 State Change 尚未产生 Part Mask 文件（不会用 Object Mask 冒充）"; }
      else if (hasPartMask) {
        const img = await loadLayerSource(partMaskUrl, "part");
        if (img) { ctx.imageSmoothingEnabled = false; ctx.drawImage(img, 0, 0, W, H); baseDrawn = true; message = "Part-level Mask（仅发生运动的具体关节部件）"; }
      } else message = "该帧运动部件不可见，无 Part Mask 文件";
    } else if (layer === "rgb_change") {
      await drawBase(rgbUrl, "RGB");
      if (sd.present_expected && hasObjectMask) {
        const src = await loadLayerSource(objMaskUrl, "event_object");
        const ok = src ? await drawMaskTinted(src, "#ff2a2a", s.opacity) : false;
        message = ok ? "RGB + Event/Object Mask Overlay（红色半透明）" : "";
      } else if (!sd.present_expected) message = "Absent：目标在此访问真实不存在，仅显示 RGB";
      else message = "目标在当前帧不可见（Occluded / Unobserved），仅显示 RGB";
    } else if (layer === "rgb_instance") {
      await drawBase(rgbUrl, "RGB");
      const img = await loadLayerSource(instUrl, "instance");
      if (token === s.token && img) {
        ctx.globalAlpha = s.opacity; ctx.drawImage(img, 0, 0, W, H); ctx.globalAlpha = 1;
        message = "RGB + Instance Mask Overlay（颜色按 stable_id 一致性着色）";
      }
    } else if (layer === "rgb_part") {
      if (ev.change_type !== "state_change") message = "Not Applicable：非 State Change 样例无 Part Mask";
      else {
        await drawBase(rgbUrl, "RGB");
        if (!sd.part_mask_files || !sd.part_mask_files.length) message = "Pending：尚无 Part Mask 文件";
        else if (hasPartMask) {
          const src = await loadLayerSource(partMaskUrl, "part");
          const ok = src ? await drawMaskTinted(src, "#00ffcc", Math.max(s.opacity, 0.6)) : false;
          message = ok ? "RGB + Part Mask Overlay（青色，仅运动部件）" : "";
        } else message = "运动部件在当前帧不可见，仅显示 RGB";
      }
    }
    if (token !== s.token) return;
    // BBox
    if (s.bbox) {
      const bb = (sd.bboxes_2d_visible || {})[fi];
      if (bb && bb.bbox_xyxy) {
        const [x0, y0, x1, y1] = bb.bbox_xyxy;
        ctx.strokeStyle = "#ffe100"; ctx.lineWidth = 2;
        ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        ctx.fillStyle = "rgba(5,10,16,0.78)"; ctx.fillRect(x0, Math.max(0, y0 - 16), 148, 15);
        ctx.fillStyle = "#ffe100"; ctx.font = "11px sans-serif";
        ctx.fillText(`target bbox ${x0},${y0},${x1},${y1}`, x0 + 3, Math.max(11, y0 - 4));
      }
    }
    if (!baseDrawn && !message) message = "该图层不可用";
    setMsg(message);
    // badges & labels
    const lbl = $(`#frame-label-${side}`);
    if (lbl) lbl.textContent = `Frame ${fi} / ${String(Math.max(0, (render.frames || 1) - 1)).padStart(5, "0")}`;
    const slider = $(`#frame-slider-${side}`); if (slider) slider.value = String(s.frame);
    const badges = $(`[data-side-badges="${side}"]`);
    if (badges) {
      let status;
      if (!sd.present_expected) status = `<span class="badge gray">Absent 真实不存在</span>`;
      else if (hasObjectMask) status = `<span class="badge ok">Visible 当前帧可见</span>`;
      else status = `<span class="badge warn">Not visible 当前帧遮挡/未观测</span>`;
      badges.innerHTML = status + `<span class="badge ${sd.present_expected ? "info" : "gray"}">${sd.present_expected ? "Present" : "Absent"}</span>` +
        (ev.change_type === "state_change" && sd.present_expected ? `<span class="badge ${hasPartMask ? "ok" : "warn"}">Part ${hasPartMask ? "Visible" : (sd.part_mask_files || []).length ? "not visible" : "Pending/NA"}</span>` : "");
    }
  }

  function bindBlindReveal() {
    const btn = $("#blind-reveal-btn");
    if (btn) btn.onclick = () => { state.blindReveal = true; document.body.classList.remove("blind-mode"); renderMain(); };
  }

  // ---------------- Multi-event detail ----------------
  function renderMultiMain(main, sc) {
    stopPlayback();
    if (!state.selectedEventId || !sc.events.find((e) => e.event_id === state.selectedEventId)) {
      state.selectedEventId = sc.events[0] ? sc.events[0].event_id : null;
    }
    const evs = sc.events || [];
    const selEv = evs.find((e) => e.event_id === state.selectedEventId) || evs[0];
    const linkedQas = sc.qa_ids || [];
    const mr = sc.render;
    const multiRendered = sc.render_status === "rendered" && !!mr;
    const selEr = multiRendered && selEv && mr.event_renders ? mr.event_renders[selEv.event_id] : null;
    const firstLinkedQa = linkedQas.length ? state.data.qa_items.find((q) => q.qa_id === linkedQas[0]) : null;
    const qaTargetEvId = (() => {
      const qa = state.data.qa_items.find((q) => q.qa_id === linkedQas[0]);
      return qa ? qa.target_event_id : null;
    })();
    main.innerHTML = `
      <div class="card">
        <h2 class="page-title">Multi-event Scenario · ${esc(sc.scenario_id)}</h2>
        <div class="muted small">${esc(sc.source)} · Scene ${esc(sc.scene_id)} · ${sc.event_count} events · ${esc((sc.change_types_present || []).join(", "))}</div>
        <div style="margin-top:6px">
          <span class="badge ${sc.passed_offline ? "ok" : "bad"}">CPU Offline ${sc.passed_offline ? "Passed" : "Failed"}</span>
          <span class="badge ${multiRendered ? "ok" : (sc.render_status === "rendered_failed" ? "bad" : "warn")}">${multiRendered ? "GPU Rendered / Validated" : (sc.render_status === "rendered_failed" ? "Render Validation Failed" : "GPU Render Pending")}</span>
          <span class="badge warn">Human Review Pending</span>
          <span class="badge gray">Formal Valid: false</span>
        </div>
      </div>
      <div class="card">
        <h3 class="section-title">事件列表与显示模式</h3>
        <div class="section-nav">
          <button class="btn small-btn ${state.multiViewMode === "all" ? "active" : ""}" data-mv="all">All Changes 所有变化区域</button>
          <button class="btn small-btn ${state.multiViewMode === "selected" ? "active" : ""}" data-mv="selected">Selected Event 仅选中事件</button>
          <button class="btn small-btn ${state.multiViewMode === "qa" ? "active" : ""}" data-mv="qa">QA Target 仅语言问题目标</button>
        </div>
        <div class="small muted">该分支展示 Argos 二值变化检测与 GVC-QA 语言引导定位的区别：All Changes 为所有变化区域；Selected Event 为当前事件；QA Target 为语言问题真正指向的目标实例。${multiRendered ? "该场景已有真实渲染输出：双视频、每事件 Mask/审阅图与 QA Grounding 来自真实渲染。" : "该多事件场景尚无真实渲染，Mask 面板显示 Pending；事件与 Grounding 元数据来自离线 manifest/QA。"}</div>
        <div class="grid cols-2" style="margin-top:9px">
          <div>
            <h4>变化事件（点击选择）</h4>
            <div class="event-list">
              ${evs.map((e) => `<div class="event-row ${e.event_id === state.selectedEventId ? "selected" : ""}" data-eid="${esc(e.event_id)}">
                <div><b>${esc(e.change_type)} / ${esc(e.change_subtype)}</b><div class="small muted">#${esc(e.before_object_id)}→#${esc(e.after_object_id)} · ${esc(e.before_category || e.after_category || "")}</div></div>
                <div><span class="badge info">${esc(e.event_id.split("__").slice(-2).join("__"))}</span></div>
              </div>`).join("")}
            </div>
            <div class="small muted" style="margin-top:6px">Linked QA: ${linkedQas.length ? linkedQas.map((q) => `<a href="#" data-goto-qa="${esc(q)}">${esc(q)}</a>`).join(" · ") : "无"}</div>
          </div>
          <div>
            <h4>选中事件详情</h4>
            ${selEv ? `<div class="card-2 gt-sensitive">${eventBriefTable(selEv)}</div>` : ""}
            ${multiRendered ? `<div class="card-2" style="margin-top:8px">
              <div class="small"><b>当前显示模式：</b>${esc(state.multiViewMode)} · ${state.multiViewMode === "qa" && qaTargetEvId ? `QA Target 事件 = ${esc(qaTargetEvId)}` : (state.multiViewMode === "selected" ? `Selected Event = ${esc(state.selectedEventId)}` : "All Changes 包含全部事件")}</div>
              <div class="grid cols-2" style="margin-top:6px">
                <div><b>Visit 0 双视频</b><video controls preload="metadata" style="width:100%;background:#000;border-radius:6px" src="${esc((mr.scene_videos || {}).state_00 || "")}"></video></div>
                <div><b>Visit 1 双视频</b><video controls preload="metadata" style="width:100%;background:#000;border-radius:6px" src="${esc((mr.scene_videos || {}).state_01 || "")}"></video></div>
              </div>
              ${selEr && selEr.review_image_url ? `<div style="margin-top:7px"><div class="small"><b>选中事件真实审阅图：</b>${esc(selEr.event_id)}</div><img src="${esc(selEr.review_image_url)}" style="width:100%;border-radius:6px;margin-top:4px" alt="multi-event review"/></div>` : ""}
              <div class="small muted" style="margin-top:6px">Real render dir: <span class="mono">${esc(mr.render_dir_rel || "")}</span> · All Changes binary masks: <span class="mono">${esc(((selEr || {}).side_details || {}).state_00 ? ((selEr.side_details.state_00).binary_mask_rel_dir || "") : "")}</span> · Selected Event masks: <span class="mono">${esc(((selEr || {}).side_details || {}).state_00 ? ((selEr.side_details.state_00).object_mask_rel_dir || "") : "")}</span></div>
            </div>` : `<div class="pending-box" style="margin-top:8px"><div class="big">Pending GPU Render</div><div>多事件场景双访问渲染/Mask 尚未生成；不显示虚假 Mask。当前显示模式：${esc(state.multiViewMode)}；${state.multiViewMode === "qa" && qaTargetEvId ? `QA Target 事件 = ${esc(qaTargetEvId)}` : (state.multiViewMode === "selected" ? `Selected Event = ${esc(state.selectedEventId)}` : "All Changes 包含全部事件")}</div></div>`}
          </div>
        </div>
      </div>
      ${linkedQas.length ? `<div class="card"><h3 class="section-title">关联 QA</h3>${linkedQas.map((qid) => {
        const q = state.data.qa_items.find((x) => x.qa_id === qid);
        if (!q) return "";
        return `<div class="card-2" style="margin-bottom:7px"><b>${esc(q.qa_id)}</b> <span class="badge info">${esc(q.query_theme)}</span> <span class="badge ${q.proposed_difficulty === "L4" ? "purple" : "gray"}">${esc(q.proposed_difficulty)}</span> <span class="badge ${q.grounding && q.grounding.render_status === "rendered" ? "ok" : "warn"}">Grounding ${esc(q.grounding && q.grounding.render_status === "rendered" ? "Rendered" : "Pending")}</span>
          <div class="small" style="margin-top:4px">${esc(q.question)}</div><div class="small muted">${esc(q.question_zh)}</div>
          ${q.grounding && q.grounding.render_status === "rendered" && q.grounding.panels_urls && q.grounding.panels_urls.qa_target_overlay ? `<div style="margin-top:5px"><img src="${esc(q.grounding.panels_urls.qa_target_overlay)}" style="width:38%;border-radius:4px" alt="QA target"/>${q.grounding.panels_urls.hard_negative_overlay ? `<img src="${esc(q.grounding.panels_urls.hard_negative_overlay)}" style="width:38%;border-radius:4px;margin-left:4%" alt="hard negative"/>` : ""}${q.grounding.panels_urls.reference_overlay ? `<img src="${esc(q.grounding.panels_urls.reference_overlay)}" style="width:20%;border-radius:4px;margin-left:3%" alt="reference"/>` : ""}<div class="small muted">QA Target${q.grounding.panels_urls.hard_negative_overlay ? " / Hard Negative" : ""}${q.grounding.panels_urls.reference_overlay ? " / Reference" : ""} (real render)</div></div>` : ""}
          <button class="btn small-btn open-qa" data-qa="${esc(q.qa_id)}" style="margin-top:5px">在 GVC-QA 分支查看</button></div>`;
      }).join("")}</div>` : ""}
      ${reviewPanelHtml(sc.scenario_id, "multi_event")}`;
    $$("[data-mv]").forEach((b) => b.onclick = () => { state.multiViewMode = b.dataset.mv; renderMain(); });
    $$("[data-eid]").forEach((row) => row.onclick = () => { state.selectedEventId = row.dataset.eid; renderMain(); });
    $$("[data-goto-qa]").forEach((a) => a.onclick = (e) => { e.preventDefault(); openQAById(a.dataset.gotoQa); });
    $$(".open-qa").forEach((b) => b.onclick = () => openQAById(b.dataset.qa));
    bindReviewPanels(sc.scenario_id, "multi_event");
  }
  function eventBriefTable(ev) {
    return `<table class="info-table"><tbody>
      <tr><th>Event ID</th><td class="mono">${esc(ev.event_id)}</td></tr>
      <tr><th>Change Type / Subtype</th><td>${esc(ev.change_type)} / ${esc(ev.change_subtype)}</td></tr>
      <tr><th>Before / After Object</th><td>${esc(ev.before_object_id)} (${esc(ev.before_category)}) → ${esc(ev.after_object_id)} (${esc(ev.after_category)})</td></tr>
      <tr><th>Displacement</th><td>${esc(ev.displacement)} m</td></tr>
      <tr><th>Before / After Support</th><td>${esc(ev.before_support_id)} / ${esc(ev.after_support_id)}</td></tr>
      <tr><th>Before relations</th><td>${esc((ev.before_spatial_relations || []).map((r) => `${r.relation}→#${r.reference_object_id}`).join(", ") || "N/A")}</td></tr>
      <tr><th>After relations</th><td>${esc((ev.after_spatial_relations || []).map((r) => `${r.relation}→#${r.reference_object_id}`).join(", ") || "N/A")}</td></tr>
    </tbody></table>`;
  }

  // ---------------- QA detail ----------------
  function openQAById(qid) {
    state.branch = "qa"; state.selectedId = qid; state.filters.qa.search = ""; state.blindReveal = false;
    renderNav(); renderSidebar(); renderMain();
  }
  function qaDetailHtml(q) {
    const g = q.grounding || {};
    const groundRendered = g.render_status === "rendered";
    const gPanels = g.panels_urls || {};
    const gMaskPrefix = g.target_mask_url_prefixes || {};
    const gSideMasks = g.target_masks_by_side || {};
    const gFirstFrames = {};
    Object.keys(gSideMasks).forEach((side) => { const fr = (gSideMasks[side] || {}).visible_frames || []; if (fr.length) gFirstFrames[side] = fr[0]; });
    const blindActive = state.blind && !state.blindReveal;
    const lvl = q.proposed_difficulty || "N/A";
    const constraints = q.required_constraints || [];
    const analysis = q.constraint_analysis_v2 || {};
    const loo = (analysis.leave_one_out_ablation || q.constraint_ablation || {});
    const abSets = loo.ablation_candidate_sets || q.constraint_ablation.ablation_candidate_sets || {};
    const abCounts = loo.ablation_candidate_counts || q.constraint_ablation.ablation_candidate_counts || {};
    const multi = (analysis.multi_constraint_ablation || {}).combos || {};
    const minimalSets = analysis.minimal_sufficient_constraint_sets || q.constraint_validation.minimal_sufficient_constraint_sets || [];
    const indNec = analysis.individually_necessary_constraints || q.constraint_validation.individually_necessary_constraints || [];
    const jointGroups = analysis.jointly_necessary_constraint_groups || q.constraint_validation.jointly_necessary_constraint_groups || [];
    const hist = q.history_necessity || analysis.history_necessity || {};
    const sv = q.single_visit_shortcut_check || {};
    const target = q.target_candidate;
    const hard = q.hard_candidates || [];
    const medium = q.medium_candidates || [];
    const blindBox = state.blind ? `<div class="blind-box">${blindActive ? "Blind QA Mode：仅显示问题与原始双访问（当前 QA 尚无真实渲染视频，显示 Pending）；答案、Reference/Supporting 身份、Target 身份、Ground Truth Mask/BBox、候选与约束分析均已隐藏。" : "Blind QA Mode 已揭示 Ground Truth（仅供核对）；审核状态仍需人工独立判断。"}
      ${blindActive ? `<button class="btn small-btn" id="qa-reveal-btn" style="margin-left:8px">独立判断后显示 Ground Truth</button>` : `<button class="btn small-btn" id="qa-hide-btn" style="margin-left:8px">重新隐藏 Ground Truth</button>`}</div>` : "";
    const metadata = `
      <div class="card gt-sensitive">
        <div class="grid cols-3">
          <div class="card-2"><div class="small muted">Query Theme</div><div><b>${esc(q.query_theme)}</b> · ${esc(q.query_theme_name)}</div></div>
          <div class="card-2"><div class="small muted">Change Type</div><div><b>${esc(q.change_type)}</b> · ${esc(q.change_type_zh)}</div></div>
          <div class="card-2"><div class="small muted">Reasoning Subtype</div><div>${esc(q.reasoning_subtype)}</div></div>
          <div class="card-2"><div class="small muted">Proposed Difficulty</div><div><span class="badge ${lvl === "L4" ? "purple" : lvl === "L3" ? "info" : "gray"} lg">${esc(lvl)}</span> <span class="badge warn">difficulty_verified=null</span></div></div>
          <div class="card-2"><div class="small muted">Target Object / Event</div><div>object #${esc(q.target_object_id)} · <span class="mono small">${esc(q.target_event_id)}</span></div></div>
          <div class="card-2"><div class="small muted">Target Visits</div><div>${esc((q.target_visits || []).join(", ") || "N/A")} ${q.target_part_id !== null && q.target_part_id !== undefined ? `· part ${esc(q.target_part_id)}` : ""}</div></div>
          <div class="card-2"><div class="small muted">Supporting Events</div><div>${esc((q.supporting_event_ids || []).join(", ") || "无")}</div></div>
          <div class="card-2"><div class="small muted">Reference Objects</div><div>${esc((q.reference_object_ids || []).join(", ") || "无")}</div></div>
          <div class="card-2"><div class="small muted">Relevant Frame IDs (offline projection estimate)</div><div>${esc((q.relevant_frame_ids || []).join(", ") || "pending render")}</div></div>
        </div>
        <div class="small muted" style="margin-top:7px">角色区分：场景中发生变化的物体（如所有 relocation/addition 事件）≠ 当前语言问题真正指向的 Target Object (#${esc(q.target_object_id)})；Supporting Events 是辅助推理事件；Reference Objects 是空间参考物体。例如 “Which object was moved beside the newly added plant?” 中，被问的是移动物体，新增植物只作为参考/辅助事件。Grounding Mask/BBox 状态：<span class="badge warn">${esc(q.grounding.target_mask_status)}</span>（目标 Mask/BBox 待真实渲染，不伪造）。</div>
      </div>`;
    const candidatesHtml = `
      <div class="card gt-sensitive">
        <h3 class="section-title">真实目标与困难候选（Hard Negative 优先，其次 Medium）<span class="badge warn">候选截图 Pending GPU Render</span></h3>
        <div class="small muted" style="margin-bottom:7px">所有候选数据来自真实 candidate_pool；由于当前 QA 关联场景尚未真实渲染，候选真实截图显示 Pending 占位，不堆放所有场景物体（完整 Candidate Pool 在下方折叠区按需加载搜索）。</div>
        <div class="cand-grid">
          ${target ? candCardHtml(target, "TARGET 正确目标") : `<div class="empty">目标候选缺失</div>`}
          ${hard.slice(0, 24).map((c) => candCardHtml(c, "HARD NEGATIVE")).join("")}
          ${medium.slice(0, 12).map((c) => candCardHtml(c, "MEDIUM NEGATIVE")).join("")}
        </div>
        <div class="small muted" style="margin-top:7px">Hard 数量 ${q.hard_negative_analysis.hard_negative_count ?? hard.length} · Medium 数量 ${q.hard_negative_analysis.medium_negative_count ?? medium.length} · Easy 数量 ${q.hard_negative_analysis.easy_negative_count ?? "N/A"} · 完整候选 ${q.candidate_count} 个。Target 与候选并列展示以检查真实视觉相似性与语义干扰。</div>
        <details id="full-pool-details"><summary>展开完整 Candidate Pool（${q.candidate_count} 个候选，支持搜索）</summary>
          <div class="frame-bar"><input type="text" id="pool-search" placeholder="搜索 candidate_id / stable_id / category / change_type / tier" value="${esc(state.poolSearch[q.qa_id] || "")}" style="flex:1;background:#0a121b;border:1px solid #263547;border-radius:6px;padding:6px;color:#e8eef6"/>
            <span class="small muted" id="pool-count"></span></div>
          <div id="pool-table-wrap" class="small muted">展开后加载候选池…</div>
        </details>
      </div>`;
    const ablationHtml = `
      <div class="card gt-sensitive">
        <h3 class="section-title">语言约束消融分析（CPU 离线规则验证，非实际 VLM 推理）</h3>
        <div class="small muted">点击勾选/取消约束可查看预先计算的删除该约束后的候选变化；多约束组合为预计算组合结果，不进行在线实时约束求解。所有结果均来自离线规则与候选池，VLM 单视频消融未执行。</div>
        <div style="margin-top:7px" id="constraint-list">
          ${constraints.map((c) => `<div class="constraint-row" data-cid="${esc(c.constraint_id)}">
            <input type="checkbox" class="c-toggle" data-cid="${esc(c.constraint_id)}" checked/>
            <div><b>${esc(c.constraint_id)}</b> · ${esc(c.kind)} = ${esc(c.description || c.value || c.relation || "")} ${c.reference_object_id !== undefined && c.reference_object_id !== null ? `(ref #${esc(c.reference_object_id)})` : ""}</div>
            <div class="small muted" id="c-effect-${esc(c.constraint_id)}"></div>
          </div>`).join("")}
        </div>
        <div id="constraint-summary" class="card-2 small" style="margin-top:7px">全部约束下匹配：${esc(q.constraint_validation.full_constraint_candidate_count)} 个候选（${esc((q.constraint_validation.full_constraint_candidate_objects || []).join(", "))}）；唯一目标=${esc(q.constraint_validation.unique)}；target_uniqueness=${esc(q.constraint_validation.target_uniqueness)}</div>
        <div class="grid cols-2" style="margin-top:8px">
          <div class="card-2"><b>必要约束 / 最小充分约束</b>
            <div class="small" style="margin-top:4px">individually necessary: ${esc(JSON.stringify(indNec))}</div>
            <div class="small">minimal sufficient sets (${esc(minimalSets.length)}): ${esc(JSON.stringify(minimalSets))}</div>
            <div class="small">jointly necessary groups: ${esc(JSON.stringify(jointGroups))}</div>
            <div class="small muted">minimal_constraint_count: ${esc(analysis.minimal_constraint_count ?? q.constraint_validation.minimal_constraint_count ?? "N/A")}</div>
          </div>
          <div class="card-2"><b>多约束组合消融（预计算）</b>
            <div class="small" style="margin-top:4px">${Object.entries(multi).map(([k, v]) => `<div>${esc(k)}: retained=${esc((v.retained_constraint_ids || []).join("+"))} → ${esc(v.candidate_count)} candidates ${v.target_present ? "(target present)" : ""}</div>`).join("") || `<span class="muted">N/A</span>`}</div>
          </div>
        </div>
        <div class="grid cols-2" style="margin-top:8px">
          <div class="card-2"><b>单访问捷径分析（离线信息限制）</b>
            <div class="small">只看 Visit 0：${esc(sv.answer_visit0_only || "N/A")} · 只看 Visit 1：${esc(sv.answer_visit1_only || "N/A")} · 必须比较两次访问：${esc(sv.answer_both_visits_required || "N/A")} · required_visit_count=${esc(sv.required_visit_count ?? "N/A")}</div>
            <div class="small muted">visit0 candidates: ${esc((sv.visit0 && sv.visit0.candidate_ids || []).join(", ") || "N/A")} · visit1 candidates: ${esc((sv.visit1 && sv.visit1.candidate_ids || []).join(", ") || "N/A")}</div>
            <div class="small muted">${esc(sv.note || "offline_only; VLM single-video ablation not executed")}</div>
          </div>
          <div class="card-2"><b>History Necessity / 拟议难度依据</b>
            <div class="small">before_history_needed=${esc(hist.before_history_needed_for_uniqueness)} · after_history_needed=${esc(hist.after_history_needed_for_uniqueness)} · change_type_needed=${esc(hist.change_type_needed_for_uniqueness)}</div>
            <div class="small muted">单访问分类：visit0=${esc((hist.single_visit_classification || {}).visit0)} · visit1=${esc((hist.single_visit_classification || {}).visit1)}</div>
            <div class="small" style="margin-top:4px"><b>Proposed ${esc(lvl)}:</b> ${esc((q.difficulty_basis || []).join("; ") || "N/A")}</div>
            <div class="small muted">difficulty_verified=null（仅离线 propose；非人工/VLM 验证）</div>
          </div>
        </div>
      </div>`;
    return `
      ${blindBox}
      <div class="card">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div><h2 class="page-title">${esc(q.qa_id)}</h2><div class="muted small">${esc(q.source)}</div></div>
          <div>${groundRendered ? `<span class="badge ok">Real Grounding Rendered</span>` : `<span class="badge warn">GPU Render Pending</span>`}<span class="badge warn">Human Review Pending</span><span class="badge gray">formal_valid=false</span><span class="badge info">VLM: not_run</span></div>
        </div>
        <div class="card-2" style="margin-top:8px"><div class="small muted">Question</div><div style="font-size:17px;font-weight:700;margin:4px 0">${esc(q.question)}</div><div class="small" style="color:#bae6fd">${esc(q.question_zh)}</div></div>
        <div class="grid cols-2 gt-sensitive" style="margin-top:8px">
          <div class="card-2"><div class="small muted">Short Answer</div><div style="font-weight:600">${esc(q.short_answer)}</div><div class="small" style="color:#bae6fd">${esc(q.short_answer_zh)}</div></div>
          <div class="card-2"><div class="small muted">Full Answer</div><div>${esc(q.full_answer)}</div><div class="small" style="color:#bae6fd">${esc(q.full_answer_zh)}</div></div>
        </div>
        <div class="small muted" style="margin-top:5px">中文翻译为 UI 辅助自动翻译，不是 ground truth；Question/Answer 原文保持英文。</div>
      </div>
      <div class="card gt-sensitive"><h3 class="section-title">Grounding / 双访问视频（${groundRendered ? "真实渲染派生 Grounding" : "Pending GPU Render"}）</h3>
        ${groundRendered ? `<div class="grid cols-2">
          <div class="card-2">
            <div class="small"><span class="badge ok">grounding_status=${esc(g.grounding_status)}</span> <span class="badge gray">render_task=${esc(g.render_task_id || "")}</span></div>
            <div class="small" style="margin-top:5px"><b>Relevant frames (real render):</b> ${esc((g.relevant_frame_ids || []).join(", ") || "none")}<br><span class="muted">${esc(g.relevant_frame_ids_source || "")}</span></div>
            <div class="small" style="margin-top:4px"><b>Representative frame:</b> ${esc(g.representative_frame || "N/A")} · <b>Target 2D bbox:</b> ${esc(fmt(g.target_2d_bbox, 260))}</div>
            <div class="small"><b>Target 3D bbox:</b> ${esc(fmt(g.target_3d_bbox, 260))} · <b>target_part_id:</b> ${esc(q.target_part_id)}</div>
            <div class="small muted" style="margin-top:5px">Grounding mask/bbox 来自真实渲染的实例分割（target_object_id+1）派生，不复用其他目标 Mask；自动推导结果仍需人工审核，QA 仍为 draft / formal_valid=false。</div>
          </div>
          <div class="card-2"><b>真实渲染 Grounding 面板</b>
            ${gPanels.qa_target_overlay ? `<div style="margin-top:4px"><img src="${esc(gPanels.qa_target_overlay)}" style="width:100%;border-radius:6px" alt="QA target overlay"/><div class="small muted">QA Target overlay (real render)</div></div>` : `<div class="small muted">Target overlay 未生成（目标可能不可见）</div>`}
            ${gPanels.hard_negative_overlay ? `<div style="margin-top:5px"><img src="${esc(gPanels.hard_negative_overlay)}" style="width:${gPanels.reference_overlay ? "48%" : "100%"};border-radius:4px" alt="hard negative"/>${gPanels.reference_overlay ? `<img src="${esc(gPanels.reference_overlay)}" style="width:48%;border-radius:4px;margin-left:2%" alt="reference"/>` : ""}<div class="small muted">Hard negative${gPanels.reference_overlay ? " / Reference" : ""} overlay</div></div>` : (gPanels.reference_overlay ? `<div style="margin-top:5px"><img src="${esc(gPanels.reference_overlay)}" style="width:100%;border-radius:4px" alt="reference"/><div class="small muted">Reference overlay</div></div>` : "")}
          </div>
          ${Object.keys(gFirstFrames).length ? `<div class="card-2" style="grid-column:1/-1"><b>Target Mask（真实渲染派生，按侧首帧）</b><div class="small muted">${Object.keys(gFirstFrames).map((side) => `${esc(side)} visible frames=${esc(((gSideMasks[side] || {}).visible_frames || []).length)}`).join(" · ")}</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:5px">${Object.keys(gFirstFrames).map((side) => `<div><img src="${esc(gMaskPrefix[side] || "")}/${esc(gFirstFrames[side])}.png" style="width:110px;border:1px solid #263547;border-radius:4px;background:#000" alt="target mask ${esc(side)}"/><div class="small muted">${esc(side)} f${esc(gFirstFrames[side])}</div></div>`).join("")}</div></div>` : ""}
        </div>` : `<div class="pending-box"><div class="big">Pending GPU Render</div><div>该 QA 关联场景的真实双访问视频、Grounding Mask 与 2D BBox 尚未生成；不显示离线示意图代替。目标状态：Pending Render；候选目标与参考物信息见元数据。</div></div>`}
        <div class="grid cols-2" style="margin-top:8px">
          <div class="card-2"><b>Target Candidate</b><div class="small" style="margin-top:4px">${target ? `#${esc(target.object_id)} · ${esc(target.category)} · ${esc(target.change_type)} · tier=${esc(target.negative_tier)}` : "N/A"}</div></div>
          <div class="card-2"><b>Grounding fields</b><div class="small">target_mask_status=${esc(q.grounding.target_mask_status)} · target_2d_bbox=${esc(fmt(q.grounding.target_2d_bbox))} · target_part_id=${esc(q.target_part_id)}</div></div>
        </div>
      </div>
      ${metadata}
      ${candidatesHtml}
      ${ablationHtml}
      ${reviewPanelHtml(q.qa_id, "qa")}`;
  }

  function candCardHtml(c, roleLabel) {
    const cls = c.negative_tier === "hard" ? "hard" : c.negative_tier === "medium" ? "medium" : c.negative_tier === "target" ? "target" : "";
    const vis = c.expected_after_visibility || c.expected_before_visibility || {};
    return `<div class="cand-card ${cls}">
      <div class="cand-shot">真实截图 Pending GPU Render<br>（不伪造截图；当前 QA 关联场景未真实渲染）</div>
      <div><span class="badge ${c.negative_tier === "hard" ? "warn" : c.negative_tier === "medium" ? "info" : c.negative_tier === "target" ? "ok" : "gray"}">${esc(roleLabel)}</span> <span class="badge gray">${esc(c.negative_tier)}</span></div>
      <div class="kv" style="margin-top:5px">
        <div class="k">Candidate ID</div><div class="v mono">${esc(c.candidate_id)}</div>
        <div class="k">Stable / Object ID</div><div class="v">${esc(c.object_id)}</div>
        <div class="k">Category</div><div class="v">${esc(c.category)}</div>
        <div class="k">Change Type</div><div class="v">${esc(c.change_type)} ${c.change_subtype ? " / " + esc(c.change_subtype) : ""}</div>
        <div class="k">Before / After Pos</div><div class="v">${esc(fmt(c.before_position))} / ${esc(fmt(c.after_position))}</div>
        <div class="k">Satisfied Constraints</div><div class="v">${esc((c.satisfied_constraints || []).join(", ") || "无")}</div>
        <div class="k">Violated Constraints</div><div class="v">${esc((c.violated_constraints || []).join(", ") || "无")}</div>
        <div class="k">Visibility Status</div><div class="v">${esc(vis.expected_status || "pending_render")} (offline heuristic; rendered visibility pending)</div>
        <div class="k">Role</div><div class="v">${c.is_target ? "Target" : "Distractor"}</div>
      </div>
    </div>`;
  }

  function bindQADetail(q) {
    const reveal = $("#qa-reveal-btn");
    if (reveal) reveal.onclick = () => { state.blindReveal = true; document.body.classList.remove("blind-mode"); renderMain(); };
    const hide = $("#qa-hide-btn");
    if (hide) hide.onclick = () => { state.blindReveal = false; document.body.classList.add("blind-mode"); renderMain(); };
    // constraint toggles
    const analysis = q.constraint_analysis_v2 || {};
    const loo = (analysis.leave_one_out_ablation || q.constraint_ablation || {});
    const abSets = loo.ablation_candidate_sets || q.constraint_ablation.ablation_candidate_sets || {};
    const abCounts = loo.ablation_candidate_counts || q.constraint_ablation.ablation_candidate_counts || {};
    $$(".c-toggle").forEach((cb) => {
      cb.onchange = () => {
        const cid = cb.dataset.cid;
        const effect = $(`#c-effect-${cssEscape(cid)}`);
        if (cb.checked) { if (effect) effect.textContent = ""; }
        else {
          const set = abSets[cid];
          const cnt = abCounts[cid];
          if (effect) effect.textContent = `删除该约束后（预计算）：${Array.isArray(set) ? set.length : (cnt !== undefined ? cnt : "N/A")} 个候选 ${set ? "[" + set.join(", ") + "]" : ""}`;
        }
        const active = $$(".c-toggle:checked").map((x) => x.dataset.cid);
        const sum = $("#constraint-summary");
        if (sum) {
          if (active.length === (q.required_constraints || []).length) {
            sum.textContent = `全部约束下匹配：${q.constraint_validation.full_constraint_candidate_count} 个候选（${(q.constraint_validation.full_constraint_candidate_objects || []).join(", ")}）；唯一目标=${q.constraint_validation.unique}；target_uniqueness=${q.constraint_validation.target_uniqueness}`;
          } else {
            const disabled = (q.required_constraints || []).map((c) => c.constraint_id).filter((id) => !active.includes(id));
            const parts = disabled.map((id) => `${id}: ${Array.isArray(abSets[id]) ? abSets[id].length : (abCounts[id] ?? "N/A")} 候选`);
            sum.textContent = `当前关闭约束：${disabled.join(", ")}（预计算单约束删除结果：${parts.join("; ")}）。多约束组合预计算见下方表格；不做在线实时求解。`;
          }
        }
      };
    });
    const details = $("#full-pool-details");
    if (details) details.ontoggle = async () => {
      if (!details.open) return;
      const qid = q.qa_id;
      if (!state.poolCache[qid]) {
        const wrap = $("#pool-table-wrap");
        if (wrap) wrap.textContent = "严格加载完整候选池…";
        try {
          const resp = await fetch(q.candidate_pool_url, { cache: "no-store" });
          state.poolCache[qid] = (await resp.json()).candidates || [];
        } catch (e) { if (wrap) wrap.textContent = "加载失败: " + e.message; return; }
      }
      renderPoolTable(q);
      const inp = $("#pool-search");
      if (inp) inp.oninput = () => { state.poolSearch[q.qa_id] = inp.value; renderPoolTable(q); };
    };
    bindReviewPanels(q.qa_id, "qa");
  }
  function cssEscape(s) { return String(s).replace(/([^a-zA-Z0-9_-])/g, "\\$1"); }
  function renderPoolTable(q) {
    const rows = state.poolCache[q.qa_id] || [];
    const term = (state.poolSearch[q.qa_id] || "").trim().toLowerCase();
    const filtered = rows.filter((c) => !term || `${c.candidate_id} ${c.object_id} ${c.category} ${c.change_type} ${c.negative_tier} ${c.semantic_role}`.toLowerCase().includes(term));
    const wrap = $("#pool-table-wrap"); const cnt = $("#pool-count");
    if (cnt) cnt.textContent = `显示 ${Math.min(filtered.length, 80)} / ${filtered.length} (总计 ${rows.length})`;
    if (!wrap) return;
    wrap.innerHTML = `<div style="max-height:320px;overflow:auto;margin-top:6px"><table class="quality-table"><thead><tr><th>Candidate</th><th>Stable ID</th><th>Category</th><th>Change</th><th>Tier</th><th>Satisfied</th><th>Violated</th></tr></thead><tbody>
      ${filtered.slice(0, 80).map((c) => `<tr><td class="mono">${esc(c.candidate_id)}</td><td>${esc(c.object_id)}</td><td>${esc(c.category)}</td><td>${esc(c.change_type)}${c.change_subtype && c.change_subtype !== c.change_type ? " / " + esc(c.change_subtype) : ""}</td><td>${esc(c.negative_tier)}</td><td class="small">${esc((c.satisfied_constraints || []).join(", "))}</td><td class="small">${esc((c.violated_constraints || []).join(", "))}</td></tr>`).join("")}
    </tbody></table></div>`;
  }

  // ---------------- Pair detail ----------------
  function pairDetailHtml(p) {
    const hver = p.shared_visit_render_hash_verification || {};
    const rvStatus = p.render_validation_status || "pending_gpu_render";
    const rvBadge = rvStatus === "rendered_validated" ? `<span class="badge ok">Render Validated (真实渲染)</span>`
      : (rvStatus === "rendered_failed_or_partial" ? `<span class="badge bad">Render Failed / Partial</span>` : `<span class="badge warn">Render Pending</span>`);
    const hvBadge = hver.verified === true ? `<span class="badge ok">Shared Visit Render Hash Identical (${esc(hver.files_compared)} files)</span>`
      : (hver.verified === false ? `<span class="badge bad">Shared Visit Render Hash FAILED/MISMATCH</span>` : `<span class="badge warn">Shared Visit Render Hash Pending</span>`);
    const info = `
      <div class="card">
        <h2 class="page-title">${esc(p.pair_id)} · ${esc(p.pair_type_label || p.pair_type)}</h2>
        <div class="muted small">${esc(p.source)} · scene ${esc(p.source_scene_id)}</div>
        <div style="margin-top:6px">
          ${rvBadge} ${hvBadge}<span class="badge warn">Human Review Pending</span><span class="badge gray">formal_valid=false</span>
          <span class="badge ${p.state_equivalence_verified ? "ok" : "bad"}">State Equivalence ${p.state_equivalence_verified}</span>
          <span class="badge ${p.stable_id_independent_state_equivalence_verified ? "ok" : "bad"}">Renderable-ID-independent ${p.stable_id_independent_state_equivalence_verified}</span>
          <span class="badge ${p.target_difference_verified ? "ok" : "gray"}">Target Difference ${p.target_difference_verified}</span>
          <span class="badge ${p.strict_construction_verified ? "ok" : "warn"}">Strict Construction ${p.strict_construction_verified}</span>
        </div>
      </div>`;
    const verification = `
      <div class="card gt-sensitive">
        <h3 class="section-title">配对验证信息</h3>
        <table class="info-table"><tbody>
          <tr><th>Pair ID / Type</th><td>${esc(p.pair_id)} · ${esc(p.pair_type)}</td></tr>
          <tr><th>Shared Visit</th><td>${esc(p.shared_visit_id)}</td></tr>
          <tr><th>Shared State Hash</th><td class="mono">${esc(p.shared_state_hash)}</td></tr>
          <tr><th>Question</th><td>${esc(p.question_text)}</td></tr>
          <tr><th>Expected Targets</th><td>${esc(fmt(p.expected_target_ids))}</td></tr>
          <tr><th>Shared Visual Asset Verification / Renderable</th><td>${esc(p.shared_renderable_state_hashes ? JSON.stringify(p.shared_renderable_state_hashes) : "N/A")}</td></tr>
          <tr><th>State Equivalence Validation</th><td>${esc(fmt(p.state_equivalence_details))}</td></tr>
          <tr><th>Target Difference Validation</th><td>${esc(p.target_difference_verified)}</td></tr>
          <tr><th>Visual Identity Distinguishability</th><td>${esc(fmt(p.visual_distinguishability))}</td></tr>
          <tr><th>Hard Negative Count</th><td>${p.members.map((m) => `${esc(m.member_id)}: hard=${esc((m.qa && m.qa.hard_negative_count) ?? "N/A")} (${esc(m.qa && m.qa.short_answer)})`).join(" · ")}</td></tr>
          <tr><th>Single-visit Shortcut Analysis</th><td>${p.members.map((m) => `${esc(m.member_id)}: ${esc(m.qa && m.qa.single_visit_shortcut_check ? `visit0=${m.qa.single_visit_shortcut_check.answer_visit0_only}, visit1=${m.qa.single_visit_shortcut_check.answer_visit1_only}, both=${m.qa.single_visit_shortcut_check.answer_both_visits_required}` : "N/A")}`).join(" · ")}</td></tr>
          <tr><th>Render Validation Status</th><td><span class="badge ${rvStatus === "rendered_validated" ? "ok" : (rvStatus === "rendered_failed_or_partial" ? "bad" : "warn")}">${esc(rvStatus)}</span> · render_equivalence_verified=${esc(p.render_equivalence_verified)} · source=${esc(p.render_validation_status_source || "pair metadata pending")}</td></tr>
          <tr><th>Shared Visit 真实渲染哈希校验</th><td><span class="badge ${hver.verified === true ? "ok" : (hver.verified === false ? "bad" : "warn")}">${esc(hver.status || "pending_render")}</span> · side=${esc(hver.shared_side || "N/A")} · files_compared=${esc(hver.files_compared ?? 0)} · jobs=${esc(fmt(hver.member_jobs))}${hver.differing_files && hver.differing_files.length ? `<div class="small bad">mismatch: ${esc(fmt(hver.differing_files))}</div>` : ""}<div class="small muted">${esc(hver.scope || "")}</div></td></tr>
          <tr><th>成员事件真实渲染</th><td>${p.members.map((m) => { const evs = Object.entries(m.event_renders || {}).map(([eid, rv]) => `<div class="small">• <span class="mono">${esc(eid)}</span> ${eid === m.expected_target_event_id ? '<span class="badge info">expected target</span>' : '<span class="badge gray">counterfactual</span>'} job ${esc(rv.job_id)} · tool ${esc(rv.render_validation_status_tool)} · indep ${rv.independent_alignment_checks_passed} · visible ${esc(fmt(rv.side_metrics))}</div>`).join(""); return `<div><b>${esc(m.member_id)}</b> (expected target #${esc(m.expected_target_object_id)})${evs || '<div class="small muted">Pending</div>'}</div>`; }).join("")}</td></tr>
          <tr><th>成员事件渲染通过</th><td>${esc(fmt(p.member_event_render_status))}</td></tr>
          <tr><th>Changed Constraints</th><td>${esc(fmt(p.changed_constraints))}</td></tr>
          <tr><th>Spatial Reasonableness Summary</th><td>${esc(fmt(p.spatial_reasonableness_summary, 260))}</td></tr>
        </tbody></table>
      </div>`;
    let layout = "";
    const placeholder = (txt) => `<div class="pair-placeholder">Pending GPU Render<br>${esc(txt)}<br><span class="small">不显示虚假视频/Mask</span></div>`;
    if (p.pair_type === "same_final_state_different_history" || p.pair_type === "same_initial_state_different_outcome") {
      const m0 = p.members[0], m1 = p.members[1];
      const isHist = p.pair_type === "same_final_state_different_history";
      const cell = (m, visit, shared) => {
        let preview;
        const side = visit === "Visit 0" ? "state_00" : "state_01";
        if (m.render && m.render.side_details && m.render.side_details[side]) {
          const fi = (m.render.selected_review_frame_pair || {})[side] || "00000";
          const src = `${m.render.side_details[side].rgb_rel_dir}/${fi}.jpg`;
          preview = `<div style="position:relative;background:#000;border:1px solid #263547;border-radius:6px;overflow:hidden"><img src="${esc(src)}" style="width:100%;display:block" alt="rendered preview"/></div>
            <div class="small muted" style="margin-top:4px">真实渲染 frame ${esc(fi)} · job ${esc(m.render.job_id)} · ${esc(m.render.render_validation_status_tool)} ${m.render.review_image_url ? `· <a href="${esc(m.render.review_image_url)}" target="_blank">六宫格审核图</a>` : ""}</div>`;
        } else {
          preview = placeholder(`${m.member_id} ${visit}`);
        }
        return `<div class="pair-cell ${shared ? "shared" : ""}">
        <div><b>${esc(m.member_id)} · ${visit}</b> ${shared ? `<span class="badge info">Shared ${isHist ? "Visit 1" : "Visit 0"}</span>` : `<span class="badge purple">Different ${isHist ? "Visit 0 / History" : "Visit 1 / Outcome"}</span>`}</div>
        ${preview}
        <div class="small" style="margin-top:5px">Target #${esc(m.expected_target_object_id)} · ${esc(m.short_answer || "")}</div>
        <div class="small muted">${esc(m.full_answer || "")}</div>
        <div class="small muted">Question: ${esc(m.question_text)}</div>
      </div>`;
      };
      layout = `<div class="card">
        <h3 class="section-title">${isHist ? "2×2 布局：第一行 Pair A Visit0→Visit1，第二行 Pair B Visit0→Visit1（共享相同 Visit 1）" : "2×2 布局：第一行 Pair A Visit0→Visit1，第二行 Pair B Visit0→Visit1（共享相同 Visit 0）"}</h3>
        <div class="pair-grid">
          ${cell(m0, "Visit 0", !isHist)}
          ${cell(m0, "Visit 1", isHist)}
          ${cell(m1, "Visit 0", !isHist)}
          ${cell(m1, "Visit 1", isHist)}
        </div>
        <div class="card-2" style="margin-top:8px"><b>相同 Question：</b>${esc(p.question_text)}<br><b>不同 Target：</b>${m0.member_id} → #${esc(m0.expected_target_object_id)} (${esc(m0.short_answer || "")}) vs ${m1.member_id} → #${esc(m1.expected_target_object_id)} (${esc(m1.short_answer || "")})</div>
      </div>`;
    } else if (p.pair_type === "same_scene_pair_different_language_query") {
      const activeIdx = state.pairQuestionIdx || 0;
      const m = p.members[activeIdx] || p.members[0];
      layout = `<div class="card">
        <h3 class="section-title">同一 V0/V1 场景对 · Question A/B 切换（视觉输入完全相同）</h3>
        <div class="tabs">
          ${p.members.map((mm, i) => `<button class="btn small-btn ${i === activeIdx ? "active" : ""}" data-pair-q="${i}">Question ${i === 0 ? "A" : "B"} → Target #${esc(mm.expected_target_object_id)}</button>`).join("")}
        </div>
        <div class="pair-grid">
          ${(() => { const cell = (visit, side) => { if (m.render && m.render.side_details && m.render.side_details[side]) { const fi = (m.render.selected_review_frame_pair || {})[side] || "00000"; const src = `${m.render.side_details[side].rgb_rel_dir}/${fi}.jpg`; return `<div class="pair-cell"><b>${visit}（共享，真实渲染）</b><img src="${esc(src)}" style="width:100%;border-radius:6px" alt="shared render"/><div class="small muted">frame ${esc(fi)} · job ${esc(m.render.job_id)}</div></div>`; } return `<div class="pair-cell"><b>${visit}（共享）</b>${placeholder("同一 " + visit + " 场景对")}</div>`; }; return cell("Visit 0", "state_00") + cell("Visit 1", "state_01"); })()}
        </div>
        <div class="card-2 gt-sensitive" style="margin-top:8px">
          <b>${esc(m.question_text)}</b><div class="small" style="color:#bae6fd">${esc((m.qa && m.qa.question_zh) || "")}</div>
          <div class="small" style="margin-top:4px">Short: ${esc(m.short_answer)} · Full: ${esc(m.full_answer)}</div>
          <div class="small muted">切换问题时同步切换 Target Mask/BBox/答案的 Grounding 目标（当前 Mask/BBox Pending GPU Render；目标元数据 Target #${esc(m.expected_target_object_id)}）。视觉输入保持完全一致。</div>
        </div>
      </div>`;
    } else {
      const cr = p.control_render;
      layout = `<div class="card"><h3 class="section-title">Same Scene State, Different Camera Trajectory（场景没有真实变化）</h3>
        ${cr ? `<div class="grid cols-2">
          <div><b>Visit 0 real render</b><video controls preload="metadata" style="width:100%;background:#000;border-radius:6px" src="${esc(cr.scene_videos.state_00)}"></video><div class="small muted">trajectory: ${esc((cr.trajectories || {}).state_00 || "")}</div></div>
          <div><b>Visit 1 real render</b><video controls preload="metadata" style="width:100%;background:#000;border-radius:6px" src="${esc(cr.scene_videos.state_01)}"></video><div class="small muted">trajectory: ${esc((cr.trajectories || {}).state_01 || "")}</div></div>
        </div><div class="small" style="margin-top:5px">Dual trajectories=${esc(cr.dual_trajectory)} · validation=<span class="badge ${cr.tool_render_validation_status === "passed" ? "ok" : "bad"}">${esc(cr.tool_render_validation_status)}</span> · empty_gt_binary_masks=${esc(cr.empty_gt_binary_masks)} · job ${esc(cr.job_id)}</div>` : `<div class="pair-grid">${p.members.map((m) => `<div class="pair-cell"><b>${esc(m.member_id)} · trajectory ${esc(m.trajectory_id)}</b>${placeholder("同场景状态不同相机轨迹")}<div class="small muted" style="margin-top:5px">GT Change Mask 为空（无真实事件）；不把视角/遮挡/可见性变化误标为物体变化。</div></div>`).join("")}</div>`}
        <div class="small muted" style="margin-top:6px">Pair shared state_00 = state_01 hash: ${esc(shortHash(p.shared_state_hash))}；事件列表为空；控制分支。</div>
      </div>`;
    }
    // member QA details collapsible
    const memberQs = p.members.filter((m) => m.qa).map((m) => `<details><summary>${esc(m.member_id)} · QA ${esc(m.qa.qa_id)} · ${esc(m.qa.proposed_difficulty)} · hard=${esc(m.qa.hard_negative_count)}</summary>
      <div class="small">Q: ${esc(m.qa.question)}<br>中文: ${esc(m.qa.question_zh)}<br>A: ${esc(m.qa.short_answer)} / ${esc(m.qa.full_answer)}<br>Difficulty basis: ${esc((m.qa.difficulty_basis || []).join("; "))}</div></details>`).join("");
    return info + layout + `<div class="gt-sensitive">${verification}<div class="card"><h3 class="section-title">成员 QA 摘要</h3>${memberQs || '<span class="muted">无关联 QA</span>'}</div></div>` + reviewPanelHtml(p.pair_id, "counterfactual_pair");
  }
  function bindPairDetail(p) {
    $$("[data-pair-q]").forEach((b) => b.onclick = () => { state.pairQuestionIdx = parseInt(b.dataset.pairQ, 10) || 0; renderMain(); });
    bindReviewPanels(p.pair_id, "counterfactual_pair");
  }

  // ---------------- Control detail ----------------
  function controlDetailHtml(c) {
    const it = c.item || {};
    const kindTitle = { v1_control: "GVC-QA v1 Control", v2_no_change: "GVC-QA v2 No-change Control", demoted_pair: "Demoted Same-template Pair (ambiguous_target)", demoted_qa: "Demoted Pair QA (ambiguous_target)" }[c.kind] || c.kind;
    const rows = [];
    const add = (k, v) => { if (v !== undefined && v !== null && v !== "") rows.push(`<tr><th>${esc(k)}</th><td>${esc(fmt(v, 400))}</td></tr>`); };
    add("Control kind", c.kind); add("Control subtype", it.control_subtype || c.subtype); add("QA / Pair ID", it.qa_id || it.pair_id || c.id);
    if (it.question) add("Question", it.question);
    if (it.question_zh) add("Question (中文)", it.question_zh);
    if (it.short_answer) add("Short Answer", it.short_answer);
    if (it.full_answer) add("Full Answer", it.full_answer);
    add("Demoted reason", it.demoted_reason);
    add("Old pair type", it.old_pair_type); add("Old targets", it.input_targets);
    add("Identity associability status", it.identity_associability_status);
    add("Status", it.status); add("Formal valid", it.formal_valid);
    add("Render status", it.render_validation_status || "pending_gpu_render");
    add("Archive path", it.archive_path || it.source);
    const rstat = it.render ? (it.render.tool_render_validation_status === "passed" ? `<span class="badge ok">Render Validated</span>` : `<span class="badge bad">Render Failed</span>`) : `<span class="badge warn">Render Pending</span>`;
    const chkRows = (it.render && (it.render.checks || []).length) ? (it.render.checks || []).map((c) => `<tr><td class="small mono">${esc(c.name)}</td><td><span class="badge ${c.passed ? "ok" : "bad"}">${c.passed ? "Passed" : "Failed"}</span></td><td class="small">${esc(fmt(c.detail, 220))}</td></tr>`).join("") : "";
    const renderBlock = it.render ? `<div class="card-2 gt-sensitive" style="margin-top:8px"><h4>真实渲染输出（no-change control）</h4>
      <div class="grid cols-2">
        <div><b>Visit 0</b><div class="small muted">RGB video: <a href="${esc(it.render.scene_videos?.state_00 || "")}" target="_blank">scene0.mp4</a></div><video controls preload="metadata" style="width:100%;background:#000;border-radius:6px" src="${esc(it.render.scene_videos?.state_00 || "")}"></video></div>
        <div><b>Visit 1</b><div class="small muted">RGB video: <a href="${esc(it.render.scene_videos?.state_01 || "")}" target="_blank">scene1.mp4</a></div><video controls preload="metadata" style="width:100%;background:#000;border-radius:6px" src="${esc(it.render.scene_videos?.state_01 || "")}"></video></div>
      </div><div class="small" style="margin-top:5px">Tool validation: <span class="badge ${it.render.tool_render_validation_status === "passed" ? "ok" : "bad"}">${esc(it.render.tool_render_validation_status)}</span> · final_valid=${esc(it.render.tool_final_valid)} · job ${esc(it.render.job_id)} · GT Binary Change Mask 为空（empty_gt_binary_masks=${esc(it.render.empty_gt_binary_masks)}）</div>
      ${chkRows ? `<div style="max-height:220px;overflow:auto;margin-top:6px"><table class="quality-table"><thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead><tbody>${chkRows}</tbody></table></div>` : ""}</div>` : "";
    return `<div class="card"><h2 class="page-title">${esc(kindTitle)}</h2><div class="muted small">${esc(c.id)}</div>
      <div style="margin-top:6px"><span class="badge warn">Human Review Pending</span><span class="badge gray">formal_valid=false</span>${rstat}</div>
      <div class="card-2" style="margin-top:9px"><table class="info-table"><tbody>${rows.join("")}</tbody></table></div>
      ${renderBlock}
      <div class="small muted" style="margin-top:7px">控制样本用于检验 Ground Truth/QA 机制；不代表 Argos 模型已通过无变化检测或反事实实验。</div>
    </div>` + reviewPanelHtml(c.id, "control");
  }

  // ---------------- Quality page ----------------
  function renderQuality() {
    const q = state.data.quality;
    const val = q.rendered_validation || {};
    const trace = q.traceability || {};
    const byCt = val.by_change_type || {};
    const variants = state.data.rendered_variants || [];
    const renderedEvents = val.all_events || [];
    const pending = state.data.single_events.filter((s) => s.render_status !== "rendered");
    const jobs = trace.jobs || [];
    const history = trace.job_history_notes || [];
    const off = q.offline_reports || [];
    const qcs = q.quality_correction_summary || {};
    return `
      <h2 class="page-title">Quality Reports 质量报告与失败/待处理清单</h2>
      <div class="small muted" style="margin-bottom:8px">所有数据来自真实渲染校验 JSON、作业/log 溯源与离线质量报告；保留失败样例与失败原因，不只展示成功样例。</div>
      <h3 class="section-title">1. 真实渲染统计（按变化类型）</h3>
      <div class="card"><table class="quality-table"><thead><tr><th>Change Type</th><th>attempted</th><th>render_success</th><th>render_validation_passed</th><th>final_valid</th><th>visible_frame_count</th><th>valid_mask_frame_count</th><th>mask_pixel_area_max</th><th>valid_2d_bbox_count</th><th>valid_part_mask_count</th><th>failure_reason</th></tr></thead><tbody>
        ${Object.entries(byCt).map(([ct, x]) => `<tr><td>${esc(ct)}</td><td>${x.render_attempted}</td><td>${x.render_success}</td><td>${x.render_validation_passed}</td><td>${x.final_valid}</td><td>${x.visible_frame_count}</td><td>${x.valid_mask_frame_count}</td><td>${x.mask_pixel_area_max}</td><td>${x.valid_2d_bbox_count}</td><td>${x.valid_part_mask_count}</td><td>${esc(fmt(x.failure_reason, 300))}</td></tr>`).join("") || `<tr><td colspan="11" class="muted">暂无渲染数据</td></tr>`}
      </tbody></table>
      <div class="small muted" style="margin-top:5px">注：上表按唯一 (variant_id, event_id) 汇总，多个渲染版本时取通过/最新版本（render_attempted = 唯一事件数）；所有历史失败版本保留在下方逐事件明细与第 4 节历史失败记录中。未渲染类型显示 Pending，不用离线数据填充。</div></div>

      <h3 class="section-title">2. 已渲染样例逐事件校验</h3>
      <div class="card"><table class="quality-table"><thead><tr><th>Job</th><th>Variant</th><th>Event</th><th>Type / Subtype</th><th>Tool Validation</th><th>Independent Alignment</th><th>final_valid</th><th>Warnings / Failed</th><th>源路径</th></tr></thead><tbody>
        ${renderedEvents.map((e) => {
          const v = (val.variants || []).find((vv) => vv.events && vv.events.includes(e));
          const jid = e.traceability.job_id;
          const vid = e.variant_id;
          const roleBadge = e.is_primary_rendered_version ? '<span class="badge ok">primary/current</span>' : '<span class="badge gray">historical version</span>';
          return `<tr><td>${esc(jid)}</td><td>${esc(vid)} ${roleBadge}</td><td class="mono small">${esc(e.event_id)}</td><td>${esc(e.change_type)} / ${esc(e.change_subtype)}</td><td><span class="badge ${e.render_validation_status_tool === "passed" ? "ok" : "bad"}">${esc(e.render_validation_status_tool)}</span></td><td><span class="badge ${e.independent_alignment_checks_passed ? "ok" : "bad"}">${esc(e.render_validation_status_independent)}</span></td><td><span class="badge ${e.final_valid_tool ? "ok" : "warn"}">${esc(e.final_valid_tool)}</span></td><td class="small">${esc((e.warnings || []).join("; ") || (e.checks || []).filter((c) => !c.passed).map((c) => c.name).join("; ") || "无")}</td><td class="small mono">${esc(e.render_dir_relpath)}</td></tr>`;
        }).join("") || `<tr><td colspan="9" class="muted">暂无</td></tr>`}
      </tbody></table></div>

      <h3 class="section-title">3. 作业状态与版本溯源</h3>
      <div class="card"><table class="quality-table"><thead><tr><th>Job ID</th><th>Name</th><th>Partition</th><th>Submit</th><th>Start / End</th><th>State</th><th>Output</th><th>Note</th></tr></thead><tbody>
        ${history.map((j) => `<tr><td>${esc(j.job_id)}</td><td>${esc(j.job_name)}</td><td>${esc(j.partition)}</td><td>${esc(j.submit_time)}</td><td>${esc((j.start_time || "N/A") + " → " + (j.end_time || "N/A"))}</td><td>${esc(j.state)}</td><td>${esc(j.note || "")}</td><td>${esc(j.failure || "")}</td></tr>`).join("")}
      </tbody></table>
      <div class="grid cols-2" style="margin-top:8px">
        <div class="card-2"><b>代码快照（无 git 仓库）</b><div class="small">code_snapshot_id: <span class="mono">${esc(trace.code_snapshot_id || val.code_snapshot_id || "N/A")}</span></div><div class="small muted">快照文件与 sha256 见 <span class="mono">data/code_snapshot_manifest.json</span> 与 data/code_snapshot/。排队作业在执行时使用当前代码，因此不能把旧排队作业的提交时间当成固定代码版本。</div></div>
        <div class="card-2"><b>运行环境 / Bullet 配置</b><div class="small">${esc(JSON.stringify((trace.environment || {}).habitat_sim || {}))}</div><div class="small muted">${esc(JSON.stringify((trace.environment || {}).bullet_config || {}))}</div></div>
      </div>
      ${(trace.rendered_samples || []).length ? `<details><summary>逐渲染样例溯源字段（job_id / code_commit / environment_version / variant_id / event_id / schema_version / input_manifest / render_config / render_output_path / render_timestamp / render_validation_status）</summary><div class="code">${esc(JSON.stringify(trace.rendered_samples, null, 2))}</div></details>` : ""}
      </div>

      <h3 class="section-title">4. 待渲染 / 失败 / 待人工审核</h3>
      <div class="grid cols-3">
        <div class="card"><h4>待渲染单事件样例 (${pending.length})</h4>${pending.map((s) => `<div class="small">• ${esc(s.variant_id)} <span class="badge warn">Pending</span></div>`).join("") || `<div class="small muted">无</div>`}</div>
        <div class="card"><h4>当前失败渲染样例 (${(q.failed_rendered_events || []).length})</h4>${(q.failed_rendered_events || []).map((f) => `<div class="small">• ${esc(f.event_id)} <span class="badge bad">${esc(f.status)}</span><div class="muted">job ${esc(f.job_id || "")} · ${esc((f.failed_checks || []).join(", "))}</div></div>`).join("") || `<div class="small muted">当前主版本无失败样例；历史失败版本见下方记录。</div>`}</div>
        <div class="card"><h4>待人工审核</h4><div class="small muted">所有 QA/单事件/多事件/配对/控制项均为 pending；页面本地审核操作不会自动标记为 human review passed。需要人工逐条 Accept/Reject/Needs Revision 并导出 JSON。</div></div>
      </div>
      <div class="grid cols-2" style="margin-top:8px">
        <div class="card"><h4>历史失败渲染版本 (${(q.failed_render_attempt_history || []).filter((f) => !f.is_primary).length})</h4>${(q.failed_render_attempt_history || []).filter((f) => !f.is_primary).map((f) => `<div class="small">• job ${esc(f.job_id || "")} · ${esc(f.variant_id || "")} · <span class="mono">${esc(f.event_id)}</span> <span class="badge gray">superseded / audit</span><div class="muted">${esc((f.failed_checks || []).join(", "))}${(f.warnings || []).length ? " · warnings: " + esc(f.warnings.join("; ")) : ""}</div></div>`).join("") || `<div class="small muted">无历史失败版本。</div>`}</div>
        <div class="card"><h4>No-change Control 真实渲染 (${(q.no_change_controls || []).length})</h4>${(q.no_change_controls || []).map((nc) => `<div class="small">• ${esc(nc.variant_id)} · job ${esc(nc.job_id)} · <span class="badge ${nc.tool_render_validation_status === "passed" ? "ok" : "bad"}">${esc(nc.tool_render_validation_status)}</span> · final_valid=${esc(nc.final_valid)} · GT binary masks empty=${esc(nc.empty_gt_binary_masks)} · frames=${esc(fmt(nc.side_file_info))}</div>`).join("") || `<div class="small muted">无 no-change control 渲染输出。</div>`}</div>
      </div>

      <h3 class="section-title">5. 离线质量报告（CPU Offline）</h3>
      <div class="card"><table class="quality-table"><thead><tr><th>Variant</th><th>Type / Subtype</th><th>Offline Passed</th><th>Report Path</th></tr></thead><tbody>
        ${off.map((r) => `<tr><td>${esc(r.variant_id)}</td><td>${esc(r.change_type)} / ${esc(r.change_subtype)}</td><td><span class="badge ${r.offline_quality_passed ? "ok" : "bad"}">${r.offline_quality_passed ? "Passed" : "Failed"}</span></td><td class="mono small">${esc(r.report_path)}</td></tr>`).join("")}
      </tbody></table></div>

      ${qcs && qcs.pair_statistics_after ? `<h3 class="section-title">6. GVC-QA v2 质量修正摘要</h3><div class="card"><div class="grid cols-2">
        <div class="card-2"><b>Pair QA before → after</b><div class="small">${esc(JSON.stringify(qcs.pair_statistics_before && qcs.pair_statistics_before.pair_qa_difficulty_proposed_distribution))} → ${esc(JSON.stringify(qcs.pair_statistics_after.pair_qa_difficulty_proposed_distribution))}</div><div class="small">demoted pairs=${esc(qcs.pair_statistics_after.demoted_control_pairs)} · demoted ambiguous QA=${esc(qcs.pair_statistics_after.demoted_ambiguous_target_control_qas)}</div></div>
        <div class="card-2"><b>语义一致性 / 空间检查</b><div class="small">semantic failures after: ${esc(JSON.stringify(qcs.pair_statistics_after.semantic_consistency_failures))}；near-8m samples after: ${esc(JSON.stringify(qcs.pair_statistics_after.relocation_near_8m_samples))}</div></div>
      </div><details><summary>查看降级/替换/拒绝样本清单</summary><div class="code">${esc(JSON.stringify(qcs.rejected_demoted_replaced_samples, null, 2))}</div></details></div>` : ""}
      <h3 class="section-title">7. 诚实性说明</h3>
      <div class="card"><ul>${(state.data.meta.honesty_notes || []).map((x) => `<li class="small muted">${esc(x)}</li>`).join("")}</ul></div>`;
  }
  function bindQuality() {}

  // ---------------- Lightbox ----------------
  function openCanvasLightbox(canvas, caption) {
    const url = canvas.toDataURL("image/png");
    const img = $("#lightbox-img");
    img.src = url;
    state.lightboxZoom = 1; setZoom(1);
    $("#lightbox-caption").textContent = caption + " · 512×512 原始渲染分辨率（当前图层合成结果）";
    $("#lightbox").classList.remove("hidden");
  }
  function closeLightbox() { $("#lightbox").classList.add("hidden"); }
  function setZoom(z) {
    state.lightboxZoom = Math.min(6, Math.max(0.25, z));
    $("#lightbox-img").style.transform = `scale(${state.lightboxZoom})`;
    $("#zoom-label").textContent = Math.round(state.lightboxZoom * 100) + "%";
  }

  window.addEventListener("DOMContentLoaded", boot);
})();
