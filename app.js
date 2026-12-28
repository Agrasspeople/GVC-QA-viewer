/* GVC-QA pilot reviewer front-end */
(() => {
  "use strict";

  const state = {
    data: null,
    datasets: { real_world: null, simulation: null, simulation_changesim: null, simulation_scenesmith: null },
    dataset: "real_world",
    items: [],
    reviews: {},
    reviewsByDataset: { real_world: {}, simulation: {}, simulation_changesim: {}, simulation_scenesmith: {} },
    currentId: null,
    current: null,
    imgCache: new Map(),
    tintCache: new Map(),
    pendingImgs: new Map(),
    animHandles: {},
    autoJump: { video_a: false, video_b: false },
    autoJumpTarget: { video_a: null, video_b: null },
    autoJumpToken: { video_a: 0, video_b: 0 },
    filters: { qtype: "all", ctype: "all", status: "all", tier: "all", difficulty: "all" },
    trajCache: new Map(),
    traj: null,
    trajLoadToken: 0,
    apiAvailable: true,
    trackMaskPromises: new Map(),
  };

  const TRAJ_COLORS = { video_a: "#2563eb", video_b: "#ea580c" };
  const TRAJ_LABELS = { video_a: "视频 A", video_b: "视频 B" };
  const CHANGE_NAMES_ZH = { addition: "新增", removal: "移除", relocation: "移动", replacement: "替换", state_change: "状态变化" };
  const ROLE_NAMES_ZH = { target: "目标", target_b: "目标", source: "来源（旧物体）", matched_view: "匹配视角", comparison_view: "对比关键帧", reference_target: "参考目标（t0）", context_before: "上下文（前）", context_after: "上下文（后）", context_before_b: "上下文（前）", context_after_a: "上下文（后）", historical_context_a: "历史上下文", source_small_spoon: "来源（旧物体）", source_yellow_shoes: "来源（旧物体）", source_wipes: "来源（旧物体）", source_pan_buns: "来源（旧物体）", source_spoon: "来源（旧物体）" };
  const DOMAIN_LABELS_ZH = { real_world: "真实世界", simulation: "仿真" };

  const $ = (id) => document.getElementById(id);
  const pad4 = (n) => String(n).padStart(4, "0");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const CHANGE_CLASS = { addition: "add", removal: "rem", relocation: "move", replacement: "replace", state_change: "state" };
  const changeClass = (t) => CHANGE_CLASS[t] || "";
  function viewerDims(qa = state.current) {
    const v = qa?.viewer || {};
    if (Array.isArray(v.canvas_size) && v.canvas_size.length === 2) return v.canvas_size;
    if (v.frame_width && v.frame_height) return [v.frame_width, v.frame_height];
    return [512, 512];
  }
  function roleTargetAnnotation(role, qa = state.current) {
    const v = qa?.viewer || {};
    if (v.target_annotations_by_role && v.target_annotations_by_role[role]) return v.target_annotations_by_role[role];
    if (role === v.target_present_role) {
      return {
        frame_index: v.target_frame_index, frame_id: pad4(v.target_frame_index),
        bbox_xyxy: v.target_bbox_xyxy, mask_url: v.target_mask_url,
        target_role: "target", role_label: "target",
        frame_width: v.frame_width || 512, frame_height: v.frame_height || 512,
      };
    }
    return null;
  }
  function roleHasAnnotation(role, qa = state.current) { return !!roleTargetAnnotation(role, qa); }
  function frameOffset(qa = state.current) { return Number(qa?.viewer?.frame_offset || 0); }
  function changeTypeLabel(qa) {
    if (qa && qa.dataset === "ChangeSim" && qa.official_change_type === "rotated") return "移动/旋转";
    return CHANGE_NAMES_ZH[qa?.change_type] || qa?.change_type || "";
  }

  // Merged 4-theme Query Type taxonomy (2026-12-24):
  // T1 Basic Referring <- Q0/Q4; T2 Spatial Referring <- Q1/Q2/Q3;
  // T3 Semantic Referring <- Q5; T4 Compositional Referring <- Q6.
  const QUERY_SUBTYPE_NAMES = {
    Q0: "Q0 类别指代",
    Q1: "Q1 全局空间指代",
    Q2: "Q2 局部空间指代",
    Q3: "Q3 关系指代",
    Q4: "Q4 属性指代",
    Q5: "Q5 功能指代",
    Q6: "Q6 组合空间语义指代",
  };
  const QTYPE_TO_THEME = { Q0: "T1", Q4: "T1", Q1: "T2", Q2: "T2", Q3: "T2", Q5: "T3", Q6: "T4" };
  const QUERY_THEME_NAMES = {
    T1: "T1 基础指代",
    T2: "T2 空间指代",
    T3: "T3 语义指代",
    T4: "T4 组合指代",
  };
  function queryTheme(qa) {
    return (qa && (qa.query_theme || QTYPE_TO_THEME[qa.primary_query_type])) || (qa && qa.primary_query_type) || "";
  }
  function queryThemeDisplay(qa) {
    return (qa && qa.query_theme_display) || QUERY_THEME_NAMES[queryTheme(qa)] || queryTheme(qa);
  }
  function querySubtypeDisplay(qa) {
    const sub = (qa && (qa.query_subtype || qa.primary_query_type)) || "";
    return (qa && qa.query_subtype_display) || QUERY_SUBTYPE_NAMES[sub] || sub;
  }
  const STATUS_LABELS = {
    pending_human_review: "待人工审核",
    accepted: "人工已接受",
    rejected: "人工已拒绝",
    needs_revision: "需要修改",
  };
  const STATUS_CLASS = {
    pending_human_review: "status-pending",
    accepted: "status-accepted",
    rejected: "status-rejected",
    needs_revision: "status-needs",
  };

  function qualityTier(qa) {
    return (qa && (qa.quality_tier || (qa.four_checks && qa.four_checks.quality_tier))) || "未标注";
  }
  function qualityTierClass(tier) {
    if (tier === "优先推荐") return "tier-strong";
    if (tier.indexOf("基础对照") >= 0) return "tier-shortcut";
    if (tier === "待人工核验") return "tier-manual";
    return "tier-ok";
  }
  function roleDisplayName(role) {
    const r = String(role || "");
    if (ROLE_NAMES_ZH[r]) return ROLE_NAMES_ZH[r];
    if (r.startsWith("context")) return r.replace(/^context_/, "上下文：");
    if (r.startsWith("source")) return "来源：" + r.replace(/^source_/, "");
    if (r.startsWith("target")) return "目标：" + r.replace(/^target_?/, "");
    return r;
  }
  function effectiveReviewStatus(qa) {
    const r = state.reviews[qa.qa_id];
    return r ? r.status : qa.construction_metadata.human_review_status;
  }
  const QUALITY_OPTIONAL = "可用（需增强候选干扰）";
  function qualityCounts(data) {
    const c = { all: 0, strong: 0, optional: 0, manual: 0 };
    for (const q of (data && data.qa_items) || []) {
      c.all += 1;
      const t = qualityTier(q);
      if (t === "优先推荐") c.strong += 1;
      else if (t === QUALITY_OPTIONAL) c.optional += 1;
      else if (t === "待人工核验") c.manual += 1;
    }
    return c;
  }
  function difficultyLevel(qa) {
    return String((qa && (qa.difficulty_proposed || qa.difficulty)) || "").trim().toUpperCase();
  }
  function difficultyCounts(data) {
    const c = { all: 0, L2: 0, L3: 0, L4: 0 };
    for (const q of (data && data.qa_items) || []) {
      c.all += 1;
      const d = difficultyLevel(q);
      if (d in c && d !== "all") c[d] += 1;
    }
    return c;
  }

  const DATASET_KEYS = ["real_world", "simulation", "simulation_changesim", "simulation_scenesmith"];
  const DATASET_BTN_IDS = { real_world: "dataset-real-world", simulation: "dataset-simulation", simulation_changesim: "dataset-simulation-changesim", simulation_scenesmith: "dataset-simulation-scenesmith" };
  const isSimulationBranch = (ds = state.dataset) => ds === "simulation" || ds === "simulation_changesim" || ds === "simulation_scenesmith";

  async function loadData() {
    const [realResp, simResp, csResp, smResp, rRealResp, rSimResp, rCsResp, rSmResp] = await Promise.all([
      fetch("data/pilot_qa_real_world.json", { cache: "no-store" }),
      fetch("data/pilot_qa_simulation.json", { cache: "no-store" }).catch(() => null),
      fetch("data/pilot_qa_simulation_changesim.json", { cache: "no-store" }).catch(() => null),
      fetch("data/pilot_qa_simulation_scenesmith.json", { cache: "no-store" }).catch(() => null),
      fetch("/api/reviews?dataset=real_world", { cache: "no-store" }).catch(() => null),
      fetch("/api/reviews?dataset=simulation", { cache: "no-store" }).catch(() => null),
      fetch("/api/reviews?dataset=simulation_changesim", { cache: "no-store" }).catch(() => null),
      fetch("/api/reviews?dataset=simulation_scenesmith", { cache: "no-store" }).catch(() => null),
    ]);
    state.datasets.real_world = await realResp.json();
    state.datasets.simulation = (simResp && simResp.ok) ? await simResp.json() : null;
    state.datasets.simulation_changesim = (csResp && csResp.ok) ? await csResp.json() : null;
    state.datasets.simulation_scenesmith = (smResp && smResp.ok) ? await smResp.json() : null;
    state.apiAvailable = [rRealResp, rSimResp, rCsResp, rSmResp].some((r) => !!(r && r.ok));
    if (rRealResp && rRealResp.ok) {
      try { state.reviewsByDataset.real_world = (await rRealResp.json()).reviews || {}; } catch (_) { /* keep {} */ }
    }
    if (rSimResp && rSimResp.ok) {
      try { state.reviewsByDataset.simulation = (await rSimResp.json()).reviews || {}; } catch (_) { /* keep {} */ }
    }
    if (rCsResp && rCsResp.ok) {
      try { state.reviewsByDataset.simulation_changesim = (await rCsResp.json()).reviews || {}; } catch (_) { /* keep {} */ }
    }
    if (rSmResp && rSmResp.ok) {
      try { state.reviewsByDataset.simulation_scenesmith = (await rSmResp.json()).reviews || {}; } catch (_) { /* keep {} */ }
    }
    updateHomeCounts();
    bindFilters();
    bindDatasetSwitch();
    bindNavigation();
    showHome();
    document.body.dataset.appReady = "1";
  }

  function updateHomeCounts() {
    const r = state.datasets.real_world?.qa_count;
    const s = state.datasets.simulation?.qa_count;
    const c = state.datasets.simulation_changesim?.qa_count;
    const sm = state.datasets.simulation_scenesmith?.qa_count;
    if (r != null) { if ($("home-stat-real")) $("home-stat-real").textContent = r; if ($("home-real-count")) $("home-real-count").textContent = r; }
    if (s != null) { if ($("home-stat-hssd")) $("home-stat-hssd").textContent = s; if ($("home-hssd-count")) $("home-hssd-count").textContent = s; }
    if (c != null) {
      if ($("home-stat-changesim")) $("home-stat-changesim").textContent = c;
      if ($("home-changesim-count")) $("home-changesim-count").textContent = c;
      if ($("sidebar-changesim-count")) $("sidebar-changesim-count").textContent = c;
    }
    if (sm != null) {
      if ($("home-stat-scenesmith")) $("home-stat-scenesmith").textContent = sm;
      if ($("home-scenesmith-count")) $("home-scenesmith-count").textContent = sm;
      if ($("sidebar-scenesmith-count")) $("sidebar-scenesmith-count").textContent = sm;
    }
    const rq = qualityCounts(state.datasets.real_world);
    const sq = qualityCounts(state.datasets.simulation);
    const cq = qualityCounts(state.datasets.simulation_changesim);
    const smq = qualityCounts(state.datasets.simulation_scenesmith);
    if ($("home-real-quality") && rq.all) $("home-real-quality").textContent = `active QA（来自 val 中 33 个场景对；20/20 矩阵单元格；优先推荐 ${rq.strong} / 可选 ${rq.optional} / 待核验 ${rq.manual}）`;
    if ($("home-hssd-quality") && sq.all) $("home-hssd-quality").textContent = `active QA（来自 train 的 3 个场景；8/20 可用单元格；优先推荐 ${sq.strong}）`;
    if ($("home-changesim-quality") && cq.all) $("home-changesim-quality").textContent = `active QA（来自 8 条 normal 序列；16/20 可用单元格；优先推荐 ${cq.strong} / 可选 ${cq.optional}）`;
    if ($("home-scenesmith-quality") && smq.all) $("home-scenesmith-quality").textContent = `active QA（来自 train 的 13 个 room 场景；8/20 可用单元格；优先推荐 ${smq.strong} / 可选 ${smq.optional}）`;
  }

  function bindDatasetSwitch() {
    for (const ds of DATASET_KEYS) {
      const btn = $(DATASET_BTN_IDS[ds]);
      if (btn) btn.addEventListener("click", () => enterDataset(ds));
    }
  }

  function bindNavigation() {
    if ($("nav-home")) $("nav-home").addEventListener("click", showHome);
    if ($("nav-real-world")) $("nav-real-world").addEventListener("click", () => enterDataset("real_world"));
    if ($("nav-simulation")) $("nav-simulation").addEventListener("click", () => {
      const keep = isSimulationBranch(state.dataset) && state.datasets[state.dataset] ? state.dataset : null;
      const target = keep || (state.datasets.simulation ? "simulation" : (state.datasets.simulation_changesim ? "simulation_changesim" : "simulation_scenesmith"));
      enterDataset(target);
    });
    if ($("home-enter-real-world")) $("home-enter-real-world").addEventListener("click", () => enterDataset("real_world"));
    if ($("home-enter-simulation-hssd")) $("home-enter-simulation-hssd").addEventListener("click", () => enterDataset("simulation"));
    if ($("home-enter-simulation-changesim")) $("home-enter-simulation-changesim").addEventListener("click", () => enterDataset("simulation_changesim"));
    if ($("home-enter-simulation-scenesmith")) $("home-enter-simulation-scenesmith").addEventListener("click", () => enterDataset("simulation_scenesmith"));
  }

  function showHome() {
    if ($("home-view")) $("home-view").classList.remove("hidden");
    if ($("qa-layout")) $("qa-layout").classList.add("hidden");
    for (const id of ["nav-home", "nav-real-world", "nav-simulation"]) if ($(id)) $(id).classList.toggle("active", id === "nav-home");
    if (state.current) {
      for (const id of ["video-a", "video-b"]) { const v = $(id); if (v) { try { v.pause(); } catch (_) {} } }
    }
    updateHomeCounts();
  }

  function enterDataset(dataset) {
    if (!state.datasets[dataset]) {
      updateHomeCounts();
      return;
    }
    if ($("home-view")) $("home-view").classList.add("hidden");
    if ($("qa-layout")) $("qa-layout").classList.remove("hidden");
    if ($("nav-home")) $("nav-home").classList.remove("active");
    if ($("nav-real-world")) $("nav-real-world").classList.toggle("active", dataset === "real_world");
    if ($("nav-simulation")) $("nav-simulation").classList.toggle("active", isSimulationBranch(dataset));
    switchDataset(dataset);
  }

  function switchDataset(dataset) {
    if (!state.datasets[dataset]) return;
    state.dataset = dataset;
    state.data = state.datasets[dataset];
    state.items = state.data.qa_items || [];
    state.reviews = state.reviewsByDataset[dataset] || {};
    for (const ds of DATASET_KEYS) {
      const btn = $(DATASET_BTN_IDS[ds]);
      if (btn) btn.classList.toggle("active", dataset === ds);
    }
    document.body.classList.toggle("simulation-mode", isSimulationBranch(dataset));
    document.body.classList.toggle("real-world-mode", dataset === "real_world");
    document.body.classList.toggle("changesim-mode", dataset === "simulation_changesim");
    document.body.classList.toggle("scenesmith-mode", dataset === "simulation_scenesmith");
    // each dataset starts on the "全部" quality/difficulty branches to avoid stale empty branches
    state.filters.tier = "all";
    state.filters.difficulty = "all";
    updateQualityBranchButtons();
    updateDifficultyBranchButtons();
    renderMatrix();
    renderList();
    if (state.items.length) {
      const first = state.items.find((q) => matchesFilters(q)) || state.items[0];
      selectQA(first.qa_id);
    } else {
      $("empty-state").textContent = "未找到 QA 条目。";
    }
  }

  function matchesFilters(qa) {
    const f = state.filters;
    if (f.qtype !== "all" && queryTheme(qa) !== f.qtype) return false;
    if (f.ctype !== "all" && qa.change_type !== f.ctype) return false;
    if (f.status !== "all" && effectiveReviewStatus(qa) !== f.status) return false;
    if (f.tier && f.tier !== "all" && qualityTier(qa) !== f.tier) return false;
    if (f.difficulty && f.difficulty !== "all" && difficultyLevel(qa) !== f.difficulty) return false;
    return true;
  }

  const MATRIX_THEMES = [
    ["T1", "T1 基础"],
    ["T2", "T2 空间"],
    ["T3", "T3 语义"],
    ["T4", "T4 组合"],
  ];
  const MATRIX_CTYPES = [
    ["addition", "新增", "新增（Addition）"],
    ["removal", "移除", "移除（Removal）"],
    ["relocation", "移动", "移动（Relocation）"],
    ["replacement", "替换", "替换（Replacement）"],
    ["state_change", "状态", "状态变化（State Change）"],
  ];
  function itemDomain(qa) {
    if (qa && (qa.dataset === "ChangeSim" || qa.dataset === "SceneSmith")) return "simulation";
    if (qa && qa.dataset_domain) return qa.dataset_domain;
    if (qa && qa.dataset === "SceneDiff") return "real_world";
    return isSimulationBranch(state.dataset) ? "simulation" : (state.dataset || "real_world");
  }
  function domainBadge(qa) {
    if ((qa && qa.dataset === "ChangeSim") || state.dataset === "simulation_changesim") return badge("仿真 · ChangeSim", "domain-changesim");
    if ((qa && qa.dataset === "SceneSmith") || state.dataset === "simulation_scenesmith") return badge("仿真 · SceneSmith", "domain-scenesmith");
    const d = itemDomain(qa);
    if (d === "real_world") return badge("真实世界 · SceneDiff", "domain-real");
    return badge("仿真 · HSSD", "domain-sim");
  }
  function renderMatrix() {
    const box = $("qa-matrix");
    const status = $("matrix-status");
    const title = $("matrix-title");
    if (!box) return;
    const isReal = state.dataset === "real_world";
    const isHssd = state.dataset === "simulation";
    const isChangeSim = state.dataset === "simulation_changesim";
    const isSceneSmith = state.dataset === "simulation_scenesmith";
    if (title) title.textContent = isReal ? "真实世界数据集 QA 矩阵（SceneDiff）" : (isChangeSim ? "仿真数据集 QA 矩阵（ChangeSim）" : (isSceneSmith ? "仿真数据集 QA 矩阵（Argos-CD-SceneSmith）" : "仿真数据集 QA 矩阵（Argos-CD-HSSD）"));
    const tierFilter = state.filters.tier || "all";
    const difficultyFilter = state.filters.difficulty || "all";
    let items = state.items;
    if (tierFilter !== "all") items = items.filter((q) => qualityTier(q) === tierFilter);
    if (difficultyFilter !== "all") items = items.filter((q) => difficultyLevel(q) === difficultyFilter);
    const counts = {};
    let filledCells = 0;
    for (const [t] of MATRIX_THEMES) {
      counts[t] = {};
      for (const [ct] of MATRIX_CTYPES) {
        const ids = items.filter((q) => queryTheme(q) === t && q.change_type === ct).map((q) => q.qa_id);
        counts[t][ct] = ids;
        if (ids.length) filledCells += 1;
      }
    }
    box.innerHTML = "";
    const corner = document.createElement("div");
    corner.className = "m-head";
    corner.textContent = "主题";
    corner.title = "Query Theme（行）× Change Type（列）";
    box.appendChild(corner);
    for (const [, short, full] of MATRIX_CTYPES) {
      const h = document.createElement("div");
      h.className = "m-head";
      h.textContent = short;
      h.title = full;
      box.appendChild(h);
    }
    for (const [t, short] of MATRIX_THEMES) {
      const rowHead = document.createElement("div");
      rowHead.className = "m-row";
      rowHead.textContent = t;
      rowHead.title = QUERY_THEME_NAMES[t] || t;
      box.appendChild(rowHead);
      for (const [ct, , full] of MATRIX_CTYPES) {
        const ids = counts[t][ct];
        const unavailable = ((isHssd || isSceneSmith) && ["relocation", "replacement", "state_change"].includes(ct)) || (isChangeSim && ct === "state_change");
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "m-cell " + (ids.length ? ("has-count" + (ids.length > 1 ? " multiple" : "")) : (unavailable ? "zero unavailable" : "zero"));
        cell.title = ids.length
          ? `${QUERY_THEME_NAMES[t]} × ${full}：${ids.length} 条 QA（${ids.join("、")}）`
          : (unavailable
            ? (isChangeSim
              ? `${QUERY_THEME_NAMES[t]} × ${full}：ChangeSim 无 state_change 官方类别（0 static / 1 add / 2 remove / 3 rotated / 4 replace），不可用且未伪造；rotated 映射到 relocation`
              : (isSceneSmith
                ? `${QUERY_THEME_NAMES[t]} × ${full}：Argos-CD-SceneSmith 仿真中不可用（物体子集快照无移动/替换/状态变化真值，未伪造）`
                : `${QUERY_THEME_NAMES[t]} × ${full}：Argos-CD-HSSD 仿真中不可用（物体子集快照无移动/替换/状态变化真值，未伪造）`))
            : `${QUERY_THEME_NAMES[t]} × ${full}：暂无 QA`);
        cell.textContent = ids.length ? String(ids.length) : (unavailable ? "—" : "·");
        if (ids.length) {
          cell.onclick = () => {
            state.filters.qtype = t;
            state.filters.ctype = ct;
            $("filter-qtype").value = t;
            $("filter-ctype").value = ct;
            renderList();
          };
        } else {
          cell.disabled = true;
        }
        box.appendChild(cell);
      }
    }
    if (status) {
      const n = items.length;
      const prefixParts = [];
      if (tierFilter !== "all") prefixParts.push(`质量分支【${esc(tierFilter)}】`);
      if (difficultyFilter !== "all") prefixParts.push(`难度分支【${esc(difficultyFilter)}】`);
      const tierPrefix = prefixParts.length ? prefixParts.join(" · ") + "：" : "";
      if (isReal) {
        status.innerHTML = `${tierPrefix}当前展示 <strong>${n}</strong> 条真实世界 SceneDiff QA，矩阵已填充 <strong>${filledCells}/20</strong> 个 Query Theme × Change Type 组合。官方 SceneDiff 对象 Mask/存在标记；仅使用 val_split；人工审核待完成。`;
      } else if (isChangeSim) {
        status.innerHTML = `${tierPrefix}仿真 ChangeSim 子分支矩阵：当前展示 <strong>${n}</strong> 条 QA，填入 <strong>${filledCells}/20</strong> 个 Query Theme × Change Type 单元格（4 个 State Change 单元格因 ChangeSim 无官方状态变化类别而结构性不可用，未伪造）；rotated 映射到 relocation 并保留官方标签；基于 Query_Seq_Test 官方变化分割与语义分割派生定位；人工审核待完成。`;
      } else if (isSceneSmith) {
        status.innerHTML = `${tierPrefix}仿真 SceneSmith 子分支矩阵：当前展示 <strong>${n}</strong> 条 QA，填入 <strong>${filledCells}/20</strong> 个 Query Theme × Change Type 单元格（4 个 Query Theme × {Addition, Removal} 共 8 个单元格已填满；其余 12 个移动/替换/状态变化单元格在 Argos-CD-SceneSmith 物体子集快照中结构性不可用，未伪造）；目标 Mask 为官方二值变化 Mask 派生的连通域（非官方实例真值）；人工审核待完成。`;
      } else {
        status.innerHTML = `${tierPrefix}仿真 HSSD 矩阵：当前保留 <strong>${n}</strong> 条 QA，填入 <strong>${filledCells}/20</strong> 个单元格。全部 8 个新增/移除单元格均已填满；其余 12 个移动/替换/状态变化单元格在 Argos-CD-HSSD 仿真中不可用（物体子集快照无对应真值，未伪造）。`;
      }
    }
  }

  function updateQualityBranchButtons() {
    const c = qualityCounts(state.data);
    const counts = { all: c.all, "优先推荐": c.strong, [QUALITY_OPTIONAL]: c.optional, "待人工核验": c.manual };
    const specs = [
      ["quality-all", "qcount-all", "all"],
      ["quality-strong", "qcount-strong", "优先推荐"],
      ["quality-optional", "qcount-optional", QUALITY_OPTIONAL],
      ["quality-manual", "qcount-manual", "待人工核验"],
    ];
    const activeTier = state.filters.tier || "all";
    for (const [btnId, countId, tier] of specs) {
      const btn = $(btnId);
      if (btn) {
        const n = counts[tier] || 0;
        btn.classList.toggle("active", activeTier === tier);
        btn.disabled = tier !== "all" && n === 0;
        btn.title = `${tier === "all" ? "全部分支" : tier}：${n} 条 QA`;
      }
      if ($(countId)) $(countId).textContent = String(counts[tier] || 0);
    }
  }

  function setQualityBranch(tier) {
    state.filters.tier = tier;
    updateQualityBranchButtons();
    renderMatrix();
    renderList();
    const visible = state.items.filter(matchesFilters);
    if (visible.length && !(state.current && matchesFilters(state.current))) {
      selectQA(visible[0].qa_id);
    }
  }

  function updateDifficultyBranchButtons() {
    const c = difficultyCounts(state.data);
    const specs = [
      ["difficulty-all", "dcount-all", "all", "全部难度"],
      ["difficulty-l2", "dcount-l2", "L2", "L2 基础跨访问"],
      ["difficulty-l3", "dcount-l3", "L3", "L3 进阶多约束"],
      ["difficulty-l4", "dcount-l4", "L4", "L4 复杂组合推理"],
    ];
    const activeDifficulty = state.filters.difficulty || "all";
    for (const [btnId, countId, level, label] of specs) {
      const btn = $(btnId);
      if (btn) {
        const n = c[level] || 0;
        btn.classList.toggle("active", activeDifficulty === level);
        btn.disabled = level !== "all" && n === 0;
        btn.title = `${label}：${n} 条 QA`;
      }
      if ($(countId)) $(countId).textContent = String(c[level] || 0);
    }
  }

  function setDifficultyBranch(level) {
    state.filters.difficulty = level;
    updateDifficultyBranchButtons();
    renderMatrix();
    renderList();
    const visible = state.items.filter(matchesFilters);
    if (visible.length && !(state.current && matchesFilters(state.current))) {
      selectQA(visible[0].qa_id);
    }
  }

  function bindFilters() {
    $("filter-qtype").addEventListener("change", (e) => { state.filters.qtype = e.target.value; renderList(); renderMatrix(); });
    $("filter-ctype").addEventListener("change", (e) => { state.filters.ctype = e.target.value; renderList(); renderMatrix(); });
    $("filter-status").addEventListener("change", (e) => { state.filters.status = e.target.value; renderList(); });
    const branchListeners = [["quality-all", "all"], ["quality-strong", "优先推荐"], ["quality-optional", QUALITY_OPTIONAL], ["quality-manual", "待人工核验"]];
    for (const [btnId, tier] of branchListeners) {
      const btn = $(btnId);
      if (btn) btn.addEventListener("click", () => setQualityBranch(tier));
    }
    const difficultyListeners = [["difficulty-all", "all"], ["difficulty-l2", "L2"], ["difficulty-l3", "L3"], ["difficulty-l4", "L4"]];
    for (const [btnId, level] of difficultyListeners) {
      const btn = $(btnId);
      if (btn) btn.addEventListener("click", () => setDifficultyBranch(level));
    }
    $("reset-filters").addEventListener("click", () => {
      state.filters = { qtype: "all", ctype: "all", status: "all", tier: "all", difficulty: "all" };
      $("filter-qtype").value = "all"; $("filter-ctype").value = "all"; $("filter-status").value = "all";
      updateQualityBranchButtons();
      updateDifficultyBranchButtons();
      renderList(); renderMatrix();
    });
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString("en-US");
  }

  function keyframeStats(items) {
    let entries = 0;
    const raw = new Set();
    const overlays = new Set();
    for (const qa of items) {
      const kfs = ((qa && qa.viewer) || {}).keyframes || [];
      entries += kfs.length;
      for (const k of kfs) {
        if (k.image_url) raw.add(k.image_url);
        if (k.overlay_url) overlays.add(k.overlay_url);
      }
    }
    return { entries, uniqueRaw: raw.size, uniqueOverlays: overlays.size };
  }

  function updateFilteredKeyframeSummary(items) {
    const el = $("filtered-keyframe-summary");
    if (!el) return;
    if (!items.length) {
      el.innerHTML = "当前筛选 <strong>0</strong> 条 QA · 关键帧 <strong>0</strong> 条";
      return;
    }
    const kst = keyframeStats(items);
    el.innerHTML = `当前筛选 <strong>${items.length}</strong> 条 QA · 关键帧条目 <strong>${fmtNum(kst.entries)}</strong>` +
      `<span class="frame-summary-sub">去重原图 ${fmtNum(kst.uniqueRaw)} 张 · 叠加图 ${fmtNum(kst.uniqueOverlays)} 张</span>`;
  }

  function renderQAKeyframeSummary(qa) {
    const el = $("qa-keyframe-summary");
    if (!el) return;
    const kst = keyframeStats([qa]);
    const kfPart = kst.uniqueOverlays
      ? `${kst.entries} 条（去重原图 ${kst.uniqueRaw} 张；另有叠加图 ${kst.uniqueOverlays} 张）`
      : `${kst.entries} 条（去重原图 ${kst.uniqueRaw} 张）`;
    el.textContent = `本 QA 输入关键帧：${kfPart}`;
  }

  function renderList() {
    const list = $("qa-list");
    list.innerHTML = "";
    const filtered = state.items.filter(matchesFilters);
    updateFilteredKeyframeSummary(filtered);
    if (!filtered.length) {
      list.innerHTML = '<div class="empty-state" style="padding:16px">没有符合筛选条件的 QA。</div>';
      return;
    }
    for (const qa of filtered) {
      const div = document.createElement("div");
      div.className = "qa-item" + (qa.qa_id === state.currentId ? " active" : "");
      div.dataset.qaId = qa.qa_id;
      const rev = effectiveReviewStatus(qa);
      const changeCls = changeClass(qa.change_type);
      const tier = qualityTier(qa);
      div.innerHTML = `
        <div class="qa-top">
          <span class="qa-id">${esc(qa.qa_id)}</span>
          <span class="badge ${changeCls}">${esc(changeTypeLabel(qa))}</span>
        </div>
        <div class="qa-q">${esc(qa.question)}</div>
        <div class="qa-tags">
          <span class="badge theme">${esc(queryThemeDisplay(qa))}</span>
          ${domainBadge(qa)}
          <span class="badge ${qualityTierClass(tier)}">${esc(tier)}</span>
          <span class="badge">建议难度 ${esc(qa.difficulty_proposed || qa.difficulty || "—")}</span>
          <span class="badge ${STATUS_CLASS[rev] || "status-pending"}">${esc(STATUS_LABELS[rev] || rev)}</span>
        </div>`;
      div.addEventListener("click", () => selectQA(qa.qa_id));
      list.appendChild(div);
    }
  }

  function badge(text, cls = "") { return `<span class="badge ${cls}">${esc(text)}</span>`; }

  function updateVideoNote(qa) {
    const el = $("video-note");
    if (!el) return;
    if (qa && qa.dataset === "ChangeSim") {
      el.textContent = "绿色框 = 目标/来源边界框，红色 Mask = 由官方变化分割派生的目标区域（非官方实例真值；t0 侧为配准反变换近似区域）；蓝色虚线框 = 目标缺席时的对比关键帧。ChangeSim 的 t0 参考视图与查询视图按帧号配对并裁剪为局部片段，t0 与查询帧并非像素级对齐；两视频相同时间戳不代表像素对应。";
    } else if (qa && qa.dataset === "SceneSmith") {
      el.textContent = "绿色框 = 派生连通域边界框，红色 Mask = 官方二值变化 Mask 派生的目标连通域（非官方实例真值）；蓝色虚线框 = 目标缺席时的对比关键帧（官方 view-match top-1，不伪造 Mask）。SceneSmith 视频由官方帧序列编码，两视频相同时间戳不代表空间对应。";
    } else {
      el.textContent = "绿色框 = 目标/来源边界框，红色 Mask = 目标区域；蓝色虚线框 = 目标缺席时的对比关键帧（不伪造 Mask）。两视频相同时间戳不代表空间对应。";
    }
  }

  function selectQA(qaId) {
    const qa = state.items.find((q) => q.qa_id === qaId);
    if (!qa) return;
    state.currentId = qaId;
    state.current = qa;
    // Stop current videos/animations before rebuilding
    for (const id of ["video-a", "video-b"]) {
      const v = $(id);
      if (v) {
        try { v.pause(); } catch (_) {}
        v.onloadedmetadata = v.onloadeddata = v.oncanplay = v.onseeked = v.ontimeupdate = v.onplay = v.onpause = null;
        v.removeAttribute("src");
        try { v.load(); } catch (_) {}
      }
    }
    for (const k of Object.keys(state.animHandles)) { cancelAnimationFrame(state.animHandles[k]); }
    state.animHandles = {};
    state.autoJump = { video_a: false, video_b: false };
    state.autoJumpTarget = { video_a: null, video_b: null };
    state.autoJumpToken = { video_a: (state.autoJumpToken.video_a || 0) + 1, video_b: (state.autoJumpToken.video_b || 0) + 1 };
    state.imgCache.clear();
    state.tintCache.clear();
    state.pendingImgs.clear();
    state.traj = null;
    renderList();
    $("empty-state").classList.add("hidden");
    $("detail").classList.remove("hidden");
    renderHeader(qa);
    renderFourChecks(qa);
    renderDifficultyAnalysis(qa);
    renderEvidenceInput(qa);
    renderQAKeyframeSummary(qa);
    updateVideoNote(qa);
    renderVideos(qa);
    renderKeyframes(qa);
    renderMatched(qa);
    renderTrajectory(qa);
    renderSimulationSections(qa);
    renderRealWorldSections(qa);
    renderReview(qa);
    applyToggleVisibility();
    drawRole("video_a");
    drawRole("video_b");
  }

  function renderHeader(qa) {
    $("qa-title").textContent = `${qa.qa_id} · ${qa.scene_id}`;
    const rev = effectiveReviewStatus(qa);
    const isReal = state.dataset === "real_world";
    const tier = qualityTier(qa);
    $("qa-badges").innerHTML = [
      isReal ? badge("真实世界 · SceneDiff", "domain-real") : (state.dataset === "simulation_changesim" || qa.dataset === "ChangeSim" ? badge("仿真 · ChangeSim", "domain-changesim") : ((state.dataset === "simulation_scenesmith" || qa.dataset === "SceneSmith") ? badge("仿真 · SceneSmith", "domain-scenesmith") : badge("仿真 · HSSD", "domain-sim"))),
      badge(changeTypeLabel(qa), changeClass(qa.change_type)),
      ...(qa.dataset === "ChangeSim" ? [badge(`官方变化：${qa.official_change_type}`, changeClass(qa.change_type))] : []),
      badge(queryThemeDisplay(qa), "theme"),
      badge(`质量层级：${tier}`, qualityTierClass(tier)),
      badge(qa.dataset === "ChangeSim" ? "t0 → 查询" : `访问 ${qa.reference_visit} → ${qa.comparison_visit}`),
      badge(STATUS_LABELS[rev] || rev, STATUS_CLASS[rev] || "status-pending"),
    ].join("");
    const reviewNote = state.reviews[qa.qa_id]
      ? `${esc(STATUS_LABELS[state.reviews[qa.qa_id].status] || state.reviews[qa.qa_id].status)}${state.reviews[qa.qa_id].reviewer ? "（" + esc(state.reviews[qa.qa_id].reviewer) + "）" : ""}`
      : "待审核";
    const mcStatusZh = qa.construction_metadata.machine_check_status === "passed" ? "通过" : (qa.construction_metadata.machine_check_status === "failed" ? "失败" : qa.construction_metadata.machine_check_status);
    $("qa-status-right").innerHTML = `机器检查：<strong>${esc(mcStatusZh)}</strong><br>人工审核：<strong>${reviewNote}</strong>`;
    $("question-en").textContent = qa.question;
    $("question-zh").textContent = qa.translations?.question_zh || "（暂无中文翻译）";
    $("short-answer").textContent = qa.answer.short_answer;
    $("short-answer-zh").textContent = qa.translations?.short_answer_zh || "（暂无中文翻译）";
    $("full-answer").textContent = qa.answer.full_answer;
    $("full-answer-zh").textContent = qa.translations?.full_answer_zh || "（暂无中文翻译）";
  }

  function renderFourChecks(qa) {
    const box = $("four-check-box");
    if (!box) return;
    const fc = qa.four_checks || {};
    const checks = fc.checks || [];
    const tier = qualityTier(qa);
    if (!checks.length) {
      box.innerHTML = '<div class="evidence-row">该 QA 暂未记录四项质量检查。</div>';
      return;
    }
    const answerClass = (ans) => {
      if (ans === "不能") return "fc-answer-no";
      if (ans === "能") return "fc-answer-yes";
      if (ans === "是") return "fc-answer-yes";
      if (ans === "有") return "fc-answer-has";
      return "fc-answer-partial";
    };
    box.innerHTML = `
      <div class="four-check-head">
        <span class="badge ${qualityTierClass(tier)}">质量层级：${esc(tier)}</span>
      </div>
      <table class="four-check-table">
        <thead><tr><th>#</th><th>检查问题</th><th>目的</th><th>回答</th><th>依据</th></tr></thead>
        <tbody>
          ${checks.map((c) => `<tr>
            <td>${esc(String(c.index))}</td>
            <td><strong>${esc(c.question)}</strong></td>
            <td>${esc(c.purpose)}</td>
            <td><span class="fc-answer ${answerClass(c.answer)}">${esc(c.answer)}</span></td>
            <td>${esc(c.reason)}</td>
          </tr>`).join("")}
        </tbody>
      </table>`;
  }

  function evidenceGroundingSummary(qa) {
    const v = (qa && qa.viewer) || {};
    const visits = v.video_visits || {};
    const roleNames = { video_a: "视频 A", video_b: "视频 B" };
    const parts = [];
    let isOfficial = null;
    for (const [role, key] of [["video_a", "grounding_a"], ["video_b", "grounding_b"]]) {
      const g = ((qa.answer || {})[key]) || {};
      const ex = g.existence || "—";
      if (g.is_official_instance_gt != null && isOfficial == null) isOfficial = g.is_official_instance_gt;
      const visit = visits[role] != null ? `访问${visits[role]}` : "";
      const rl = `${roleNames[role]}${visit ? "（" + visit + "）" : ""}`;
      const fa = (g.frame_annotations || []).find((x) => x.mask_path || x.bbox_xyxy) || (g.frame_annotations || [])[0];
      if (ex === "present") {
        const bits = [];
        if (fa && fa.frame_index != null) bits.push(`f${pad4(fa.frame_index)}`);
        if (fa && fa.bbox_xyxy) bits.push(`bbox [${fa.bbox_xyxy.join(", ")}]`);
        bits.push("Mask 可用");
        parts.push(`${rl} present · ${bits.join(" · ")}`);
      } else {
        parts.push(`${rl} absent · 无 Mask（不伪造）`);
      }
    }
    const typeText = isOfficial === true
      ? "官方对象级 Mask + bbox（is_official_instance_gt=true）"
      : (qa.dataset === "ChangeSim"
        ? "官方变化分割派生 Mask + bbox（非官方实例 GT；t0 侧为近似区域）"
        : "官方二值变化 Mask 派生连通域 Mask + bbox（非官方实例 GT）");
    return `<div><strong>${esc(typeText)}</strong></div><div>${esc(parts.join("；"))}</div>`;
  }

  function evidenceCandidateSummary(qa) {
    const cands = qa.candidate_inventory || [];
    let target = 0;
    let distractor = 0;
    let source = 0;
    const imgs = new Set();
    for (const c of cands) {
      if (c.role === "target") target += 1;
      else if (c.role === "source") source += 1;
      else distractor += 1;
      const u = c.viewer_screenshot_url || c.screenshot_path;
      if (u) imgs.add(u);
    }
    const roles = [`目标 ${target}`, `干扰 ${distractor}`];
    if (source) roles.push(`来源 ${source}`);
    const secId = state.dataset === "real_world" ? "v3-candidate-section" : "v2-candidates-section";
    return `候选 ${cands.length} 条（${roles.join(" · ")}）· 截图 ${imgs.size} 张 · <a href="#${secId}">查看候选物体</a>`;
  }

  function evidenceMatchSummary(qa) {
    const v = (qa && qa.viewer) || {};
    const mv = v.matched_view;
    if (mv) {
      if (mv.selection_source === "pose_refined_visual_verified") {
        const off = mv.official_top1_frame_id != null ? `（官方 top-1 f${pad4(mv.official_top1_frame_id)} 保留）` : "";
        const pose = (mv.pose_distance_m != null && mv.pose_rotation_deg != null)
          ? ` · 位姿Δ ${Number(mv.pose_distance_m).toFixed(2)} m / ${Number(mv.pose_rotation_deg).toFixed(1)}°`
          : "";
        return `位姿细化并视觉验证匹配帧：访问 ${mv.matched_visit} f${pad4(mv.matched_frame_id)}${off}${pose}`;
      }
      const score = mv.score_top1 != null ? ` · 分数 ${Number(mv.score_top1).toFixed(3)}` : "";
      return `官方 view-match top-1：访问 ${mv.matched_visit} f${pad4(mv.matched_frame_id)}${score}`;
    }
    const rf = v.role_focus_frames || {};
    const parts = [];
    for (const role of ["video_a", "video_b"]) {
      if (rf[role] != null) parts.push(`${role === "video_a" ? "视频 A" : "视频 B"} f${pad4(rf[role])}`);
    }
    if (qa.dataset === "ChangeSim") {
      return `无官方匹配视角；t0 参考视图与查询视图按帧号配对（${parts.join(" / ")}；非像素级对齐）`;
    }
    const absentRole = v.target_absent_role
      || (((qa.answer || {}).grounding_a || {}).existence === "absent" ? "video_a" : (((qa.answer || {}).grounding_b || {}).existence === "absent" ? "video_b" : null));
    return absentRole
      ? `无官方匹配视角；对比关键帧：${parts.join(" / ")}（目标缺席角色显示对比关键帧）`
      : `无官方匹配视角；定位帧：${parts.join(" / ")}（不伪造匹配视角）`;
  }

  function evidenceSourceSummary(qa) {
    const cm = qa.construction_metadata || {};
    if (qa.dataset_domain === "real_world" || qa.dataset === "SceneDiff") {
      const labels = new Set();
      const indices = new Set();
      for (const key of ["grounding_a", "grounding_b"]) {
        const g = ((qa.answer || {})[key]) || {};
        for (const l of g.source_object_labels || []) labels.add(l);
        for (const i of g.source_object_indices || []) indices.add(i);
      }
      const obj = labels.size
        ? `对象：${[...labels].join("、")}${indices.size ? `（id ${[...indices].join(",")}）` : ""}`
        : "官方对象标注";
      return `SceneDiff 官方对象级 Mask（segments.pkl / COCO RLE）· ${esc(obj)} · is_official_instance_gt=true`;
    }
    if (qa.dataset === "ChangeSim") {
      const sm = (qa.viewer && qa.viewer.semantic_metadata) || {};
      const parts = ["ChangeSim Query_Seq_Test 官方变化分割"];
      if (cm.official_change_class != null || cm.official_change_type) {
        parts.push(`class ${cm.official_change_class}（${cm.official_change_type}）`);
      }
      if (sm.official_semantic_class_query) {
        const purity = sm.official_semantic_purity_query != null ? `（纯度 ${Number(sm.official_semantic_purity_query).toFixed(2)}）` : "";
        parts.push(`官方语义分割 ${sm.official_semantic_class_query}${purity}`);
      }
      parts.push("派生目标 Mask（非官方实例 GT）");
      return esc(parts.join(" · "));
    }
    if (qa.dataset === "SceneSmith") {
      const fn = cm.official_change_mask ? String(cm.official_change_mask).split("/").pop() : null;
      return esc(`Argos-CD-SceneSmith 官方双向二值变化 Mask${fn ? `（${fn}）` : ""} · 派生连通域（非官方实例 GT）`);
    }
    const fn = cm.official_mask_path ? String(cm.official_mask_path).split("/").pop() : null;
    return esc(`Argos-CD-HSSD 官方二值变化 Mask${fn ? `（${fn}）` : ""} · 派生连通域（非官方实例 GT）`);
  }

  function renderEvidenceInput(qa) {
    const box = $("evidence-input-box");
    if (!box) return;
    const kst = keyframeStats([qa]);
    const kfText = `${kst.entries} 条（去重原图 ${kst.uniqueRaw} 张${kst.uniqueOverlays ? `；叠加图 ${kst.uniqueOverlays} 张` : ""}）· <a href="#keyframe-section">查看关键帧</a>`;
    const rows = [
      ["关键帧", kfText],
      ["候选截图", evidenceCandidateSummary(qa)],
      ["Mask 与 bbox", evidenceGroundingSummary(qa)],
      ["匹配/对比帧", esc(evidenceMatchSummary(qa))],
      ["官方标注来源", evidenceSourceSummary(qa)],
    ];
    box.innerHTML = `<table class="evidence-input-table"><thead><tr><th>证据类型</th><th>内容</th></tr></thead><tbody>` +
      rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join("") +
      `</tbody></table>`;
  }

  function renderDifficultyAnalysis(qa) {
    const box = $("difficulty-analysis-box");
    if (!box) return;
    const da = qa.difficulty_analysis;
    if (!da) {
      box.innerHTML = '<div class="evidence-row">该 QA 暂未记录难度判定分析。</div>';
      return;
    }
    const level = da.proposed_level || qa.difficulty_proposed || "—";
    const cls = level === "L4" ? "diff-l4" : (level === "L3" ? "diff-l3" : "diff-l2");
    const stats = da.candidate_stats || {};
    const ca = da.constraint_analysis || {};
    const sourceLabels = {
      "explicit_D/S/F_candidate_ablation": "显式 D/S/F 候选集消融（unified_L2-L4 规则）",
      "legacy_candidate_constraint_analysis": "早期候选集/约束分析记录（非 unified 规则重算）",
      "legacy_proposed_L4_without_explicit_ablation": "早期手工/分析性 proposed L4（无逐候选消融记录）",
      "manual_or_legacy_proposed_L3_without_explicit_ablation": "手工/分析性 proposed L3（无逐候选消融记录）",
      "legacy_or_default_proposed_L2_without_explicit_ablation": "早期/批量 top-up proposed L2（无逐候选消融记录）",
    };
    const sourceText = sourceLabels[da.analysis_source] || da.analysis_source || "—";
    const chips = [
      `<span class="diff-chip">候选 ${esc(String(stats.total ?? "—"))}</span>`,
      `<span class="diff-chip">干扰 ${esc(String(stats.distractors ?? "—"))}</span>`,
      `<span class="diff-chip">同类干扰 ${esc(String(stats.same_category_distractors ?? "—"))}</span>`,
      `<span class="diff-chip">存在性变化干扰 ${esc(String(stats.changed_existence_distractors ?? "—"))}</span>`,
      `<span class="diff-chip">跨访问必要：${da.cross_visit_required ? "是" : "否"}</span>`,
      ...(da.multi_hop_chain && da.multi_hop_chain.length ? [`<span class="diff-chip">多跳链 ${esc(String(da.multi_hop_chain.length - 1))} 跳</span>`] : []),
      ...(ca.strong_distractor_count != null ? [`<span class="diff-chip">强干扰候选 ${esc(String(ca.strong_distractor_count))}</span>`] : []),
    ].join("");
    let detail = "";
    if (ca.available) {
      const sets = ca.sets || {};
      const setText = Object.entries(sets).map(([k, v]) => `${k}: ${v}`).join(" / ") || "—";
      const nec = (ca.necessary_constraints || []).join("、") || "（见必要约束摘要）";
      const defs = ca.definitions || {};
      const defHtml = Object.keys(defs).length
        ? `<div class="diff-detail-row"><strong>约束定义：</strong>${Object.entries(defs).map(([k, v]) => `${esc(k)} = ${esc(String(v))}`).join("；")}</div>`
        : "";
      const fi = ca.full_intersection;
      let fiText = "—";
      if (Array.isArray(fi)) fiText = `${fi.length} 个候选（${fi.map((x) => Array.isArray(x) ? x[0] : x).join(", ")}）`;
      else if (fi && typeof fi === "object") fiText = JSON.stringify(fi);
      detail = `
        <details class="diff-details">
          <summary>判定依据明细（约束集合 / 消融记录）</summary>
          <div class="diff-detail-row"><strong>规则版本：</strong>${esc(da.rule_version || "—")}</div>
          <div class="diff-detail-row"><strong>候选集规模：</strong>${esc(setText)}</div>
          <div class="diff-detail-row"><strong>必要约束：</strong>${esc(nec)}</div>
          ${defHtml}
          <div class="diff-detail-row"><strong>完整交集：</strong>${esc(fiText)}</div>
        </details>`;
    } else {
      detail = `<div class="diff-detail-row muted">无逐候选 D/S/F 消融记录：该级别为早期/批量/手工 proposed 赋级，依据问题形式与候选池分析给出。</div>`;
    }
    box.innerHTML = `
      <div class="difficulty-analysis-head">
        <span class="badge ${cls}">拟议难度：${esc(level)}</span>
        <span class="muted small-text">difficulty_verified = null（尚未人工审核/VLM 验证）</span>
      </div>
      <div class="diff-basis">${esc(da.basis_text || "")}</div>
      <div class="diff-chips">${chips}</div>
      <div class="diff-source muted small-text">分析来源：${esc(sourceText)}</div>
      ${detail}`;
  }

  function roleFocusFrame(role) {
    const v = state.current.viewer;
    const ann = roleTargetAnnotation(role);
    if (ann) return Number(ann.frame_index);
    if (v.role_focus_frames && v.role_focus_frames[role] != null) return Number(v.role_focus_frames[role]);
    if (v.matched_view) return Number(v.matched_view.matched_frame_id);
    if (v.target_frame_index != null) return Number(v.target_frame_index);
    const kf = (v.keyframes || []).find((k) => k.video_role === role && k.role !== "target");
    return kf ? Number(kf.frame_id) : 0;
  }

  function isPoseRefinedMatched(mv) {
    return mv && mv.selection_source === "pose_refined_visual_verified";
  }

  function matchedViewCompactLabel(mv) {
    const pose = (mv.pose_distance_m != null && mv.pose_rotation_deg != null)
      ? ` · 位姿Δ ${Number(mv.pose_distance_m).toFixed(2)} m / ${Number(mv.pose_rotation_deg).toFixed(1)}°`
      : "";
    if (isPoseRefinedMatched(mv)) {
      return `位姿细化匹配视角 f${pad4(mv.matched_frame_id)}${pose}`;
    }
    return `官方匹配视角 f${pad4(mv.matched_frame_id)} · 分数 ${Number(mv.score_top1).toFixed(3)}${pose}`;
  }

  function matchedViewFullLabel(mv) {
    const pose = (mv.pose_distance_m != null && mv.pose_rotation_deg != null)
      ? ` · 位姿Δ ${Number(mv.pose_distance_m).toFixed(2)} m / ${Number(mv.pose_rotation_deg).toFixed(1)}°`
      : "";
    if (isPoseRefinedMatched(mv)) {
      return `位姿细化匹配视角：f${pad4(mv.matched_frame_id)}${pose} · 官方 top-1 f${pad4(mv.official_top1_frame_id)} 分数 ${Number(mv.official_top1_score).toFixed(3)}`;
    }
    return `官方匹配视角：f${pad4(mv.matched_frame_id)} · 分数 ${Number(mv.score_top1).toFixed(3)}${pose}`;
  }

  function maybeAutoJump(role) {
    const qa = state.current;
    if (!qa || state.autoJump[role]) return;
    const suffix = role === "video_a" ? "a" : "b";
    const video = $(`video-${suffix}`);
    if (!video || video.getAttribute("src") !== qa.viewer.videos[role]) return;
    if (video.readyState < 1) return;
    state.autoJump[role] = true;
    const targetFrame = roleFocusFrame(role);
    const token = state.autoJumpToken[role] || 0;
    state.autoJumpTarget[role] = { qaId: qa.qa_id, frame: targetFrame, token, verifying: false };
    seekVideo(role, targetFrame, { fromAuto: true });
  }

  // Verify that an automatic keyframe seek actually landed on the intended frame
  // (browser media seeks during source switches / async loading can land approximately).
  // Retry until the decoded media clock matches the target frame or timeout.
  function startAutoVerify(role, qaId, targetFrame, token) {
    const tgt = state.autoJumpTarget[role];
    if (!tgt || tgt.qaId !== qaId || tgt.frame !== targetFrame || tgt.token !== token || tgt.verifying) return;
    tgt.verifying = true;
    const suffix = role === "video_a" ? "a" : "b";
    let attempts = 0;
    const step = () => {
      const qa = state.current;
      const curTgt = state.autoJumpTarget[role];
      if (!qa || qa.qa_id !== qaId || !curTgt || curTgt.qaId !== qaId || curTgt.frame !== targetFrame || curTgt.token !== token) return;
      const video = $(`video-${suffix}`);
      if (!video) { curTgt.verifying = false; return; }
      if (video.readyState >= 1 && currentFrame(role) === targetFrame) {
        curTgt.verifying = false;
        state.autoJumpTarget[role] = null;
        drawRole(role);
        return;
      }
      if (attempts >= 60) { curTgt.verifying = false; state.autoJumpTarget[role] = null; drawRole(role); return; }
      attempts += 1;
      if (video.readyState >= 1) {
        const visit = qa.viewer.video_visits[role];
        const maxFrames = qa.viewer.frame_counts[String(visit)] || 1;
        const fi = Math.max(0, Math.min(maxFrames - 1, Math.round(Number(targetFrame)) - frameOffset(qa)));
        const fps = qa.viewer.fps || 30;
        const t = (fi + 0.5) / fps;
        try { video.currentTime = t; } catch (_) {}
      }
      drawRole(role);
      setTimeout(step, 170);
    };
    step();
  }

  function renderVideos(qa) {
    const v = qa.viewer;
    const roles = ["video_a", "video_b"];
    const [cw, ch] = viewerDims(qa);
    for (const role of roles) {
      const suffix = role === "video_a" ? "a" : "b";
      const video = $(`video-${suffix}`);
      const wrap = video.closest(".video-wrap");
      if (wrap) wrap.style.aspectRatio = `${cw} / ${ch}`;
      state.autoJump[role] = false;
      state.autoJumpTarget[role] = null;
      state.autoJumpToken[role] = (state.autoJumpToken[role] || 0) + 1;
      const loadToken = state.autoJumpToken[role];
      const visit = v.video_visits[role];
      let visitLabel;
      if (v.dataset === "SceneDiff") visitLabel = `视频 ${visit + 1}`;
      else if (v.dataset === "ChangeSim") visitLabel = role === "video_a" ? "t0 参考序列" : "查询序列";
      else visitLabel = `场景 ${visit}`;
      const roleVisitTag = v.dataset === "ChangeSim" ? "" : ` · ${role === "video_a" ? "参考访问" : "对比访问"}`;
      $(`video-${suffix}-visit-label`).textContent = `（${visitLabel}${roleVisitTag}）`;
      const ann = roleTargetAnnotation(role, qa);
      const jumpBtn = $(`jump-${suffix}-target`);
      const focus = roleFocusFrame(role);
      const matchedFocus = v.matched_view && Number(focus) === Number(v.matched_view.matched_frame_id);
      jumpBtn.disabled = false;
      if (ann) {
        const kind = ann.target_role === "source" ? "来源" : "目标";
        jumpBtn.textContent = `跳到${kind}关键帧 f${pad4(ann.frame_index)}`;
        jumpBtn.onclick = () => seekVideo(role, ann.frame_index);
      } else if (Number.isFinite(focus)) {
        jumpBtn.textContent = matchedFocus ? `跳到匹配视角 f${pad4(focus)}` : `跳到对比关键帧 f${pad4(focus)}`;
        jumpBtn.onclick = () => seekVideo(role, focus);
      } else if (v.matched_view) {
        jumpBtn.textContent = `跳到匹配视角 f${pad4(v.matched_view.matched_frame_id)}`;
        jumpBtn.onclick = () => seekVideo(role, v.matched_view.matched_frame_id);
      } else {
        jumpBtn.textContent = "无可用关键帧";
        jumpBtn.disabled = true;
        jumpBtn.onclick = null;
      }
      // Timeline markers (click bar to seek)
      const bar = $(`timeline-${suffix}`);
      const marker = $(`timeline-marker-${suffix}`);
      const n = v.frame_counts[String(visit)] || 1;
      const offset = frameOffset(qa);
      if (marker) {
        marker.style.left = `${(Math.max(0, Math.min(n - 1, focus - offset)) / Math.max(1, n - 1)) * 100}%`;
        marker.classList.toggle("target-marker", !!ann);
        marker.classList.toggle("matched-marker", !ann && !!matchedFocus);
        marker.style.display = (ann || Number.isFinite(focus) || v.matched_view) ? "" : "none";
        marker.title = ann
          ? `已标注${ann.target_role === "source" ? "来源" : "目标"}关键帧 f${pad4(focus)}`
          : (matchedFocus ? (isPoseRefinedMatched(v.matched_view) ? `位姿细化匹配视角 f${pad4(focus)}` : `官方匹配视角 f${pad4(focus)}`) : `对比关键帧 f${pad4(focus)}（该访问中目标缺席）`);
      }
      if (bar) {
        bar.onclick = (ev) => {
          const rect = bar.getBoundingClientRect();
          const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
          seekVideo(role, offset + Math.round(frac * (n - 1)));
        };
      }
      video.onloadedmetadata = () => { drawRole(role); maybeAutoJump(role); };
      video.onloadeddata = () => { drawRole(role); maybeAutoJump(role); };
      video.oncanplay = () => { drawRole(role); maybeAutoJump(role); };
      video.onseeked = () => {
        drawRole(role);
        const curTgt = state.autoJumpTarget[role];
        if (curTgt && curTgt.qaId === qa.qa_id && curTgt.token === loadToken && currentFrame(role) !== curTgt.frame) {
          startAutoVerify(role, qa.qa_id, curTgt.frame, curTgt.token);
        }
      };
      video.ontimeupdate = () => drawRole(role);
      video.onplay = () => startAnimation(role);
      video.onpause = () => stopAnimation(role);
      video.src = v.videos[role];
      video.load();
    }
    // If src was cached and metadata already available, cue immediately.
    requestAnimationFrame(() => { maybeAutoJump("video_a"); maybeAutoJump("video_b"); });
  }

  function stopAnimation(role) {
    if (state.animHandles[role]) { cancelAnimationFrame(state.animHandles[role]); delete state.animHandles[role]; }
  }

  function startAnimation(role) {
    stopAnimation(role);
    const loop = () => {
      drawRole(role);
      const suffix = role === "video_a" ? "a" : "b";
      const video = $(`video-${suffix}`);
      if (video && !video.paused && !video.ended) {
        state.animHandles[role] = requestAnimationFrame(loop);
      }
    };
    state.animHandles[role] = requestAnimationFrame(loop);
  }

  function seekVideo(role, frameIndex, opts = {}) {
    const suffix = role === "video_a" ? "a" : "b";
    const video = $(`video-${suffix}`);
    const qa = state.current;
    if (!qa) return;
    const visit = qa.viewer.video_visits[role];
    const maxFrames = qa.viewer.frame_counts[String(visit)] || 1;
    const globalFrame = Math.round(Number(frameIndex));
    const fi = Math.max(0, Math.min(maxFrames - 1, globalFrame - frameOffset(qa)));
    const fps = qa.viewer.fps || 30;
    // Seek to the middle of the target frame interval to avoid boundary rounding to the previous frame.
    const t = (fi + 0.5) / fps;
    try { video.pause(); } catch (_) {}
    stopAnimation(role);
    if (opts.fromAuto) {
      state.autoJumpTarget[role] = {
        qaId: qa.qa_id, frame: globalFrame, token: state.autoJumpToken[role] || 0,
        verifying: state.autoJumpTarget[role]?.verifying && state.autoJumpTarget[role]?.frame === globalFrame && state.autoJumpTarget[role]?.qaId === qa.qa_id,
      };
    } else {
      state.autoJump[role] = true;
      state.autoJumpTarget[role] = null;
    }
    const applySeek = () => {
      try { video.currentTime = t; } catch (_) {}
      requestAnimationFrame(() => drawRole(role));
      setTimeout(() => drawRole(role), 120);
      setTimeout(() => drawRole(role), 350);
      if (opts.fromAuto) startAutoVerify(role, qa.qa_id, globalFrame, state.autoJumpToken[role] || 0);
    };
    if (video.readyState >= 1) {
      applySeek();
    } else {
      const onReady = () => {
        video.removeEventListener("loadedmetadata", onReady);
        video.removeEventListener("loadeddata", onReady);
        applySeek();
      };
      video.addEventListener("loadedmetadata", onReady);
      video.addEventListener("loadeddata", onReady);
    }
    if (!opts.fromAuto) {
      const btn = $(`jump-${suffix}-target`);
      if (btn) {
        const old = btn.textContent;
        btn.textContent = `已定位到帧 f${pad4(globalFrame)}`;
        setTimeout(() => { if (btn.textContent.startsWith("已定位")) btn.textContent = old; }, 1200);
      }
      const panel = video.closest(".video-panel");
      if (!opts.fromTrajectory && panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function currentFrame(role) {
    const suffix = role === "video_a" ? "a" : "b";
    const video = $(`video-${suffix}`);
    const qa = state.current;
    const visit = qa.viewer.video_visits[role];
    const n = qa.viewer.frame_counts[String(visit)] || 1;
    const t = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    // Video is exactly constant 30 fps and MP4 frame index matches local source frame index.
    // Use floor with tiny tolerance; seekVideo lands at frame center (fi + 0.5)/fps.
    // ChangeSim clips use frame_offset so displayed/annotated frames keep original global ids.
    const local = Math.max(0, Math.min(n - 1, Math.floor(t * (qa.viewer.fps || 30) + 1e-3)));
    return frameOffset(qa) + local;
  }

  let redrawScheduled = false;
  function scheduleRedraw() {
    if (redrawScheduled) return;
    redrawScheduled = true;
    requestAnimationFrame(() => {
      redrawScheduled = false;
      if (state.current) { drawRole("video_a"); drawRole("video_b"); }
    });
  }

  function parseHexColor(hex) {
    const h = String(hex || "#ff0000").replace("#", "");
    const v = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
  }

  function tintLoadedImage(img, color, tk, qaId) {
    const [cw, ch] = viewerDims();
    const off = document.createElement("canvas");
    off.width = cw; off.height = ch;
    const octx = off.getContext("2d");
    octx.drawImage(img, 0, 0, cw, ch);
    try {
      const srcData = octx.getImageData(0, 0, cw, ch);
      const outData = octx.createImageData(cw, ch);
      const [r, g, b] = parseHexColor(color);
      const sd = srcData.data, od = outData.data;
      for (let i = 0; i < sd.length; i += 4) {
        // Masks are grayscale RGB JPG/PNG (or grayscale canvas) images with values ~0 or ~255.
        const lum = Math.max(sd[i], sd[i + 1], sd[i + 2]);
        if (lum > 127) {
          od[i] = r; od[i + 1] = g; od[i + 2] = b; od[i + 3] = 255;
        }
      }
      octx.putImageData(outData, 0, 0);
    } catch (err) {
      console.error("mask tint failed", err);
      octx.clearRect(0, 0, cw, ch);
    }
    if (state.tintCache.size >= 24) {
      const oldest = state.tintCache.keys().next().value;
      if (oldest !== undefined) state.tintCache.delete(oldest);
    }
    state.tintCache.set(tk, off);
    state.pendingImgs.delete(tk);
    if (state.current && state.current.qa_id === qaId) scheduleRedraw();
  }

  function ensureTinted(url, color, cachePrefix) {
    const [cw, ch] = viewerDims();
    const tk = `${cachePrefix}|${url}|${color}|${cw}x${ch}`;
    if (state.tintCache.has(tk)) return tk;
    if (state.pendingImgs.has(tk)) return tk;
    const qaId = state.current?.qa_id;
    state.pendingImgs.set(tk, true);
    const img = new Image();
    img.onload = () => tintLoadedImage(img, color, tk, qaId);
    img.onerror = () => { state.pendingImgs.delete(tk); };
    img.src = url;
    return tk;
  }

  function ensurePackedMaskTinted(track, frame, color, cachePrefix) {
    const [cw, ch] = viewerDims();
    const url = track.mask_json_url;
    const tk = `${cachePrefix}|packed|${url}|${frame}|${color}|${cw}x${ch}`;
    if (state.tintCache.has(tk)) return tk;
    if (state.pendingImgs.has(tk)) return tk;
    const qaId = state.current?.qa_id;
    state.pendingImgs.set(tk, true);
    let promise = state.trackMaskPromises.get(url);
    if (!promise) {
      promise = fetch(url, { cache: "no-store" }).then((resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return resp.json();
      });
      state.trackMaskPromises.set(url, promise);
    }
    promise.then((data) => {
      const b64 = data && data.frames ? data.frames[String(frame)] : null;
      if (!b64) throw new Error(`missing packed mask frame ${frame}`);
      const img = new Image();
      img.onload = () => tintLoadedImage(img, color, tk, qaId);
      img.onerror = () => { state.pendingImgs.delete(tk); };
      img.src = `data:image/png;base64,${b64}`;
    }).catch((err) => {
      state.pendingImgs.delete(tk);
      console.error("packed target mask failed", err);
    });
    return tk;
  }

  function groundingFor(role) {
    return role === "video_a" ? state.current.answer.grounding_a : state.current.answer.grounding_b;
  }

  function drawRole(role) {
    const qa = state.current;
    if (!qa) return;
    const suffix = role === "video_a" ? "a" : "b";
    const video = $(`video-${suffix}`);
    const canvas = $(`canvas-${suffix}`);
    const v = qa.viewer;
    const [cw, ch] = viewerDims(qa);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const ctx = canvas.getContext("2d");
    const visit = v.video_visits[role];
    const frame = currentFrame(role);
    const grounding = groundingFor(role);
    const isPresent = grounding.existence === "present";
    const ann = roleTargetAnnotation(role, qa);
    const hasAnn = !!ann;
    const track = (v.target_tracks && v.target_tracks[role]) || null;
    const trackFrame = (track && track.frames) ? track.frames[String(frame)] : null;
    const isAnnFrame = hasAnn && frame === Number(ann.frame_index);
    const statusEl = $(`video-${suffix}-status`);
    const timeEl = $(`video-${suffix}-time`);
    const matchEl = $(`video-${suffix}-match`);

    // Base video visibility toggle
    video.style.opacity = $("toggle-rgb").checked ? "1" : "0.08";

    // Status badge / metadata
    let statusText, statusClass;
    if (!isPresent) {
      const focusNow = roleFocusFrame(role);
      statusText = frame === focusNow ? "目标缺席 — 显示对比关键帧" : "目标缺席（该访问中不存在）";
      statusClass = "absent";
    } else if (isAnnFrame) {
      statusText = `目标可见 — 已标注${ann.target_role === "source" ? "来源" : "目标"}关键帧`;
      statusClass = "visible";
    } else if (trackFrame) {
      statusText = `目标可见 — 已标注${ann && ann.target_role === "source" ? "来源" : "目标"}对象 Mask`;
      statusClass = "visible";
    } else if (hasAnn) {
      statusText = "未标注帧（该帧无对象 Mask）";
      statusClass = "";
    } else {
      statusText = "上下文帧（该角色无目标标注）";
      statusClass = "";
    }
    statusEl.textContent = statusText;
    statusEl.className = `frame-status ${statusClass}`;
    const frameCount = v.frame_counts[String(visit)] || 1;
    const offset = frameOffset(qa);
    timeEl.textContent = `帧 ${pad4(frame)} / ${pad4(offset + frameCount - 1)}  (${video.currentTime.toFixed(2)}s)`;
    const fillEl = $(`timeline-fill-${suffix}`);
    if (fillEl) {
      const pct = (Math.max(0, Math.min(frameCount - 1, frame - offset)) / Math.max(1, frameCount - 1)) * 100;
      fillEl.style.width = `${pct}%`;
    }
    if (!isPresent) {
      const focusNow = roleFocusFrame(role);
      const isMatchedFrame = v.matched_view && frame === Number(v.matched_view.matched_frame_id);
      if (isMatchedFrame) {
        matchEl.textContent = `${matchedViewFullLabel(v.matched_view)} · 覆盖度 ${v.matched_view.matched_view_coverage}`;
      } else if (Number.isFinite(focusNow)) {
        const official = v.matched_view ? ` · 官方匹配视角 f${pad4(v.matched_view.matched_frame_id)} 已保留（覆盖度 ${v.matched_view.matched_view_coverage}）` : "";
        matchEl.textContent = `对比关键帧 f${pad4(focusNow)} — 该访问中目标缺席${official}`;
      } else {
        matchEl.textContent = "对比上下文帧 — 该访问中目标缺席。";
      }
    } else if (ann) {
      const kind = ann.target_role === "source" ? "来源" : "目标";
      if (trackFrame) {
        matchEl.textContent = `${kind}对象 Mask：f${pad4(frame)} · bbox [${trackFrame.bbox_xyxy.join(", ")}]`;
      } else if (isAnnFrame) {
        matchEl.textContent = `${kind}关键帧：f${pad4(ann.frame_index)} · bbox [${ann.bbox_xyxy.join(", ")}]`;
      } else {
        matchEl.textContent = `${kind}关键帧 f${pad4(ann.frame_index)}（当前帧无对象 Mask）`;
      }
    } else {
      matchEl.textContent = "";
    }

    ctx.clearRect(0, 0, cw, ch);

    // Original binary change mask (HSSD official per-frame mask aligned to this visit; unavailable for SceneDiff)
    if ($("toggle-orig-mask").checked && v.mask_overlays && v.mask_overlays[role]) {
      const mi = v.mask_overlays[role];
      const digits = mi.digits ?? 4;
      const ext = mi.extension || "jpg";
      const fname = `${mi.filename_prefix ?? ""}${String(frame).padStart(digits, "0")}.${ext}`;
      const url = `${mi.dir_url}/${fname}`;
      const tk = ensureTinted(url, "#ff3b30", "orig");
      if (state.tintCache.has(tk)) {
        ctx.save(); ctx.globalAlpha = 0.38; ctx.drawImage(state.tintCache.get(tk), 0, 0, cw, ch); ctx.restore();
      }
    }

    // Target/source object mask + bbox: per-frame official SceneDiff target tracks when present,
    // otherwise verified keyframe annotation (HSSD derived component or SceneDiff fallback).
    if (isPresent && ann) {
      const drawMaskHere = !!trackFrame || isAnnFrame;
      if (drawMaskHere && $("toggle-target-mask").checked) {
        let tk;
        if (trackFrame && track.mask_json_url) {
          tk = ensurePackedMaskTinted(track, frame, "#ff2d2d", "target");
        } else if (trackFrame && track.mask_dir_url) {
          const digits = track.digits ?? 5;
          const ext = track.extension || "png";
          const maskUrl = `${track.mask_dir_url}/${String(frame).padStart(digits, "0")}.${ext}`;
          tk = ensureTinted(maskUrl, "#ff2d2d", "target");
        } else {
          const maskUrl = ann.mask_url || v.target_mask_url;
          tk = ensureTinted(maskUrl, "#ff2d2d", "target");
        }
        if (tk && state.tintCache.has(tk)) {
          ctx.save(); ctx.globalAlpha = 0.60; ctx.drawImage(state.tintCache.get(tk), 0, 0, cw, ch); ctx.restore();
        }
      }
      if (drawMaskHere && $("toggle-target-bbox").checked) {
        const b = trackFrame ? trackFrame.bbox_xyxy : (isAnnFrame ? (ann.bbox_xyxy || v.target_bbox_xyxy) : null);
        if (b) {
          const fw = ann.frame_width || (track ? track.frame_width : v.frame_width) || 512;
          const fh = ann.frame_height || (track ? track.frame_height : v.frame_height) || 512;
          const sx = cw / fw, sy = ch / fh;
          const x0 = b[0] * sx, y0 = b[1] * sy, x1 = b[2] * sx, y1 = b[3] * sy;
          ctx.save();
          ctx.strokeStyle = "#00e676";
          ctx.lineWidth = Math.max(2, Math.round(4 * Math.min(cw, ch) / 512));
          ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
          const kind = ann.target_role === "source" ? "来源" : "目标";
          const label = `${kind} f${pad4(frame)}`;
          ctx.font = "bold 15px sans-serif";
          const tw = ctx.measureText(label).width;
          const ly = Math.max(0, y0 - 23);
          ctx.fillStyle = "rgba(0,0,0,0.72)";
          ctx.fillRect(x0, ly, tw + 10, 21);
          ctx.fillStyle = "#7CFFB2";
          ctx.fillText(label, x0 + 5, Math.max(15, y0 - 7));
          ctx.restore();
        }
      }
    }

    // Matched-view / comparison-focus marker on the absent-visit role
    if (!isPresent) {
      const focusNow = roleFocusFrame(role);
      const isMatchedFrame = v.matched_view && frame === Number(v.matched_view.matched_frame_id);
      if (isMatchedFrame && $("toggle-matched").checked) {
        ctx.save();
        ctx.strokeStyle = "#c084fc";
        ctx.setLineDash([12, 7]);
        ctx.lineWidth = Math.max(3, Math.round(5 * Math.min(cw, ch) / 512));
        ctx.strokeRect(4, 4, cw - 8, ch - 8);
        ctx.fillStyle = "rgba(20, 10, 40, 0.78)";
        ctx.fillRect(10, ch - 54, cw - 20, 34);
        ctx.fillStyle = "#e9d5ff";
        ctx.font = "bold 14px sans-serif";
        ctx.fillText(matchedViewCompactLabel(v.matched_view), 18, ch - 32);
        ctx.restore();
      } else if (!isMatchedFrame && Number.isFinite(focusNow) && frame === focusNow && $("toggle-keyframes").checked) {
        ctx.save();
        ctx.strokeStyle = "#38bdf8";
        ctx.setLineDash([10, 6]);
        ctx.lineWidth = Math.max(3, Math.round(5 * Math.min(cw, ch) / 512));
        ctx.strokeRect(4, 4, cw - 8, ch - 8);
        const lab = `对比关键帧 f${pad4(focusNow)} — 该访问中目标缺席`;
        ctx.font = "bold 14px sans-serif";
        const tw = Math.min(cw - 36, ctx.measureText(lab).width);
        ctx.fillStyle = "rgba(8, 30, 52, 0.82)";
        ctx.fillRect(10, ch - 54, Math.min(cw - 20, tw + 16), 34);
        ctx.fillStyle = "#bae6fd";
        ctx.fillText(lab, 18, ch - 32);
        ctx.restore();
      }
    }

    // Annotated keyframe marker on the annotated role/video
    if ($("toggle-keyframes").checked && isPresent && ann && frame === Number(ann.frame_index)) {
      ctx.save();
      const kind = ann.target_role === "source" ? "来源" : "目标";
      const label = `已选${kind}关键帧 f${pad4(ann.frame_index)}`;
      ctx.font = "bold 13px sans-serif";
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(0, 40, 20, 0.75)";
      ctx.fillRect(8, 8, Math.min(cw - 16, tw + 18), 25);
      ctx.fillStyle = "#b9f6ca";
      ctx.fillText(label, 14, 26);
      ctx.restore();
    }
    scheduleTrajectoryDraw();
  }

  function frameToRoleUrl(kf) {
    return kf.image_url || "";
  }

  function renderKeyframes(qa) {
    const strip = $("keyframe-strip");
    strip.innerHTML = "";
    const v = qa.viewer;
    const roleRank = (r) => (r === "target" || r === "target_b" || String(r).startsWith("source") ? 0 : (r === "matched_view" ? 1 : (String(r).startsWith("context") ? 2 : 3)));
    const kfs = [...v.keyframes].sort((a, b) => roleRank(a.role) - roleRank(b.role));
    for (const kf of kfs) {
      const roleName = kf.role;
      const visitedRole = kf.video_role;
      const card = document.createElement("div");
      card.className = "kf-card";
      const meta = [];
      const visitTag = v.dataset === "SceneDiff" ? `视频${Number(kf.visit) + 1}` : (v.dataset === "ChangeSim" ? (Number(kf.visit) === 0 ? "t0 参考" : "查询") : `场景${kf.visit}`);
      meta.push(`${visitedRole === "video_a" ? "视频 A" : "视频 B"} · ${visitTag} · f${pad4(kf.frame_id)}`);
      if (kf.match_score != null) {
        const selTag = kf.selection_source === "pose_refined_visual_verified" ? "位姿细化" : "官方 top-1";
        const poseTag = (kf.pose_distance_m != null && kf.pose_rotation_deg != null)
          ? ` · Δ${Number(kf.pose_distance_m).toFixed(2)}m/${Number(kf.pose_rotation_deg).toFixed(1)}°` : "";
        meta.push(`${selTag} 分数 ${Number(kf.match_score).toFixed(3)}${poseTag} · 覆盖 ${kf.coverage}`);
      }
      if (kf.reused_from_role) meta.push(`复用自 ${roleDisplayName(kf.reused_from_role)}`);
      card.innerHTML = `
        <img src="${esc(kf.overlay_url || kf.image_url)}" alt="${esc(roleName)} 关键帧">
        <div class="kf-role">${esc(roleDisplayName(roleName))}</div>
        <div class="kf-meta">${esc(meta.join(" · "))}</div>`;
      card.title = kf.selection_reason || "";
      card.addEventListener("click", () => seekVideo(visitedRole, kf.frame_id));
      strip.appendChild(card);
    }
  }

  function renderMatched(qa) {
    const mv = qa.viewer.matched_view;
    const anns = qa.viewer.target_annotations_by_role || {};
    const roleZh = (role) => role === "video_a" ? "视频 A" : "视频 B";
    const visitTag = (role) => qa.viewer.dataset === "SceneDiff" ? `视频${Number(qa.viewer.video_visits[role]) + 1}` : `场景${qa.viewer.video_visits[role]}`;
    if (!mv) {
      const rows = [];
      for (const [role, fid] of Object.entries(qa.viewer.role_focus_frames || {})) {
        if (anns[role]) continue;
        rows.push(`<div><span class="evidence-key">对比关键帧：</span>${roleZh(role)} ${esc(visitTag(role))} 帧 <code>${pad4(fid)}</code>（目标缺席）</div>`);
      }
      for (const [role, a] of Object.entries(anns)) {
        const kind = a.target_role === "source" ? "来源标注" : "目标标注";
        rows.push(`<div><span class="evidence-key">${kind}：</span>${roleZh(role)} ${esc(visitTag(role))} 帧 <code>${pad4(a.frame_index)}</code> · bbox [${esc((a.bbox_xyxy || []).join(", "))}]</div>`);
      }
      const note = qa.dataset === "ChangeSim"
        ? "ChangeSim 将 t0/rgb 参考视图与查询帧按帧号配对；官方 loader 说明 t0 与标签并非像素级对齐，不提供 HSSD 风格 view-match，未伪造匹配视角；t0 侧 Mask 为配准反变换的近似区域。"
        : "SceneDiff 无跨访问视角匹配元数据，不伪造匹配视角帧。";
      $("matched-info").innerHTML = `<div class="evidence-row">${rows.join("")}<div class="evidence-meta">${esc(note)}</div></div>`;
      return;
    }
    const targetRole = qa.viewer.target_present_role;
    const absentRole = qa.viewer.target_absent_role;
    const poseRefined = isPoseRefinedMatched(mv);
    const poseText = (mv.pose_distance_m != null && mv.pose_rotation_deg != null)
      ? `${Number(mv.pose_distance_m).toFixed(2)} m / ${Number(mv.pose_rotation_deg).toFixed(1)}°`
      : "不适用";
    const selLabel = poseRefined ? "位姿细化匹配帧" : "官方匹配视角 top-1";
    const officialLine = poseRefined
      ? `<div class="evidence-meta">官方 top-1 候选：${esc(roleZh(absentRole))} 场景${esc(mv.matched_visit)} 帧 <code>${pad4(mv.official_top1_frame_id)}</code> · 分数 ${Number(mv.official_top1_score || mv.score_top1).toFixed(3)}</div>`
      : "";
    $("matched-info").innerHTML = `
      <div class="evidence-row">
        <div><span class="evidence-key">目标关键帧：</span>${esc(roleZh(targetRole))} 场景${esc(qa.viewer.video_visits[targetRole])} 帧 <code>${pad4(qa.viewer.target_frame_index)}</code></div>
        <div><span class="evidence-key">${selLabel}：</span>${esc(roleZh(absentRole))} 场景${esc(mv.matched_visit)} 帧 <code>${pad4(mv.matched_frame_id)}</code> · 覆盖 ${esc(mv.matched_view_coverage)}</div>
        <div><span class="evidence-key">相对目标帧位姿Δ：</span>${esc(poseText)}（位置单位未验证）</div>
        ${officialLine}
      </div>`;
  }

  function niceStep(span, targetTicks = 6) {
    const raw = Math.max(span, 1e-6) / Math.max(1, targetTicks);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    return mult * mag;
  }

  function buildTrajectoryGeometry(qa, data) {
    const W = 920, H = 560;
    const margin = { left: 66, right: 20, top: 26, bottom: 52 };
    const plotW = W - margin.left - margin.right;
    const plotH = H - margin.top - margin.bottom;
    const roles = ["video_a", "video_b"];
    const paths = {};
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const role of roles) {
      const visit = String(qa.viewer.video_visits[role]);
      const vv = data.visits?.[visit];
      if (!vv || !Array.isArray(vv.positions_xyz) || !vv.positions_xyz.length) {
        throw new Error(`missing trajectory positions for visit ${visit}`);
      }
      const pts = vv.positions_xyz;
      paths[role] = { visit: Number(visit), points: pts };
      for (const p of pts) {
        const x = Number(p[0]), z = Number(p[2]);
        if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minZ)) throw new Error("invalid trajectory coordinates");
    let spanX = Math.max(maxX - minX, 0.2);
    let spanZ = Math.max(maxZ - minZ, 0.2);
    const padX = spanX * 0.07 + 0.05;
    const padZ = spanZ * 0.07 + 0.05;
    minX -= padX; maxX += padX; minZ -= padZ; maxZ += padZ;
    spanX = maxX - minX; spanZ = maxZ - minZ;
    // Same scale for X and Z keeps angles/distances comparable (equal axis scaling).
    const scale = Math.min(plotW / spanX, plotH / spanZ);
    const drawW = spanX * scale;
    const drawH = spanZ * scale;
    const originX = margin.left + (plotW - drawW) / 2;
    const originY = margin.top + (plotH - drawH) / 2;
    // Top-down X-Z plot with stored Z increasing upward (matches static matplotlib plot orientation).
    const toPx = (x, z) => [originX + (x - minX) * scale, originY + (maxZ - z) * scale];
    return { width: W, height: H, margin, plotW, plotH, minX, maxX, minZ, maxZ, scale, originX, originY, paths, toPx };
  }

  function drawStar(ctx, cx, cy, r, fill, stroke) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 === 0 ? r : r * 0.45;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = stroke;
    ctx.stroke();
    ctx.restore();
  }

  function drawDiamond(ctx, cx, cy, r, fill, stroke) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = stroke;
    ctx.stroke();
    ctx.restore();
  }

  function drawTrajectoryBase(qa, geom, ctx) {
    const { width: W, height: H, margin, plotW, plotH } = geom;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#fbfdff";
    ctx.fillRect(0, 0, W, H);

    const plotLeft = margin.left;
    const plotTop = margin.top;
    const plotRight = margin.left + plotW;
    const plotBottom = margin.top + plotH;

    // Equal-scale grid with stored coordinate labels.
    const step = niceStep(Math.max(geom.maxX - geom.minX, geom.maxZ - geom.minZ), 6);
    ctx.save();
    ctx.font = "11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillStyle = "#64748b";
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let t = Math.ceil(geom.minX / step) * step; t <= geom.maxX + 1e-9; t += step) {
      const [px] = geom.toPx(t, 0);
      if (px < plotLeft - 1 || px > plotRight + 1) continue;
      ctx.beginPath(); ctx.moveTo(px, plotTop); ctx.lineTo(px, plotBottom); ctx.stroke();
      ctx.fillText(t.toFixed(step < 1 ? 2 : 1), px, plotBottom + 6);
    }
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let t = Math.ceil(geom.minZ / step) * step; t <= geom.maxZ + 1e-9; t += step) {
      const [, py] = geom.toPx(0, t);
      if (py < plotTop - 1 || py > plotBottom + 1) continue;
      ctx.beginPath(); ctx.moveTo(plotLeft, py); ctx.lineTo(plotRight, py); ctx.stroke();
      ctx.fillText(t.toFixed(step < 1 ? 2 : 1), plotLeft - 7, py);
    }
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(plotLeft, plotTop, plotW, plotH);
    ctx.fillStyle = "#475569";
    ctx.font = "bold 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText("存储 X 坐标 →（同一场景坐标系；单位约定未验证）", plotLeft + plotW / 2, H - 8);
    ctx.save();
    ctx.translate(17, plotTop + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("存储 Z 坐标 →（未验证）", 0, 0);
    ctx.restore();
    ctx.restore();

    // Video A / Video B trajectories in the same coordinate frame.
    const roles = ["video_a", "video_b"];
    for (const role of roles) {
      const pts = geom.paths[role].points;
      const color = TRAJ_COLORS[role];
      ctx.save();
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      const trace = () => {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const [px, py] = geom.toPx(Number(pts[i][0]), Number(pts[i][2]));
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
      };
      // Subtle light underlay keeps overlapping paths legible.
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.lineWidth = 5.4;
      trace(); ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.7;
      trace(); ctx.stroke();
      // Start = hollow circle, end = filled square.
      const [sx, sy] = geom.toPx(Number(pts[0][0]), Number(pts[0][2]));
      const [ex, ey] = geom.toPx(Number(pts[pts.length - 1][0]), Number(pts[pts.length - 1][2]));
      ctx.beginPath();
      ctx.arc(sx, sy, 5, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff"; ctx.fill();
      ctx.lineWidth = 2.2; ctx.strokeStyle = color; ctx.stroke();
      ctx.fillStyle = color;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.2;
      ctx.fillRect(ex - 4.5, ey - 4.5, 9, 9);
      ctx.strokeRect(ex - 4.5, ey - 4.5, 9, 9);
      ctx.font = "bold 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const tag = role === "video_a" ? "A" : "B";
      const labelPoint = (label, px, py) => {
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(251,253,255,0.88)";
        ctx.fillRect(px - 2, py - 7, tw + 4, 14);
        ctx.fillStyle = color;
        ctx.fillText(label, px, py);
      };
      // Place start/end labels just outside the plot boundary to reduce overlap.
      const sxLabel = sx < plotLeft + plotW * 0.55 ? sx + 8 : sx - 8 - ctx.measureText(`${tag} start`).width;
      const syLabel = sy < plotTop + 20 ? sy + 15 : sy - 12;
      labelPoint(`${tag} 起点`, sxLabel, syLabel);
      const exLabel = ex > plotLeft + plotW * 0.55 ? ex - 8 - ctx.measureText(`${tag} end`).width : ex + 8;
      const eyLabel = ey < plotTop + 20 ? ey + 15 : ey - 12;
      labelPoint(`${tag} 终点`, exLabel, eyLabel);
      ctx.restore();
    }

    // Verified keyframe markers: target keyframe (present role) and matched view (absent role).
    const v = qa.viewer;
    const targetRole = v.target_present_role;
    const absentRole = v.target_absent_role;
    const targetPts = geom.paths[targetRole].points;
    const ti = Math.max(0, Math.min(targetPts.length - 1, Number(v.target_frame_index)));
    const [tx, ty] = geom.toPx(Number(targetPts[ti][0]), Number(targetPts[ti][2]));
    drawStar(ctx, tx, ty, 8.5, "#16a34a", "#ffffff");
    const mPts = geom.paths[absentRole].points;
    const mi = Math.max(0, Math.min(mPts.length - 1, Number(v.matched_view.matched_frame_id)));
    const [mx, my] = geom.toPx(Number(mPts[mi][0]), Number(mPts[mi][2]));
    drawDiamond(ctx, mx, my, 8, "#7c3aed", "#ffffff");
  }

  function renderTrajectoryLegend(qa, geom) {
    const v = qa.viewer;
    const targetRole = v.target_present_role;
    const absentRole = v.target_absent_role;
    const roleLabel = (r) => (r === "video_a" ? "视频 A" : "视频 B");
    const rows = [];
    for (const role of ["video_a", "video_b"]) {
      rows.push(
        `<div class="traj-legend-row"><span class="traj-swatch" style="color:${TRAJ_COLORS[role]}"></span>` +
        `<strong>${TRAJ_LABELS[role]}</strong> · 场景${v.video_visits[role]} · ${geom.paths[role].points.length} 帧</div>`
      );
    }
    rows.push(`<div class="traj-legend-row"><span style="color:#16a34a;font-size:16px;line-height:1">★</span>目标关键帧 f${pad4(v.target_frame_index)}，位于 <strong>${roleLabel(targetRole)}</strong></div>`);
    rows.push(`<div class="traj-legend-row"><span style="color:#7c3aed;font-size:16px;line-height:1">◆</span>匹配视角 f${pad4(v.matched_view.matched_frame_id)}，位于 <strong>${roleLabel(absentRole)}</strong></div>`);
    rows.push(`<div class="traj-legend-row"><span class="traj-dot" style="background:${TRAJ_COLORS.video_a};border-color:#111827"></span><span class="traj-dot" style="background:${TRAJ_COLORS.video_b};border-color:#111827;margin-left:-3px"></span>当前相机位置（实时）</div>`);
    rows.push(`<div class="traj-legend-row"><span style="color:#64748b">○ 起点 · □ 终点</span></div>`);
    $("trajectory-legend").innerHTML = rows.join("");
  }

  function clearTrajectoryCanvas(message) {
    const canvas = $("trajectory-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#fbfdff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (message) {
      ctx.fillStyle = "#64748b";
      ctx.font = "14px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(message, canvas.width / 2, canvas.height / 2);
    }
  }

  function drawTrajectoryMarkers() {
    const traj = state.traj;
    const qa = state.current;
    if (!traj || !qa || traj.qaId !== qa.qa_id) return;
    const geom = traj.geom;
    const ctx = traj.canvas.getContext("2d");
    ctx.clearRect(0, 0, geom.width, geom.height);
    ctx.drawImage(traj.baseCanvas, 0, 0);
    const readParts = [];
    for (const role of ["video_a", "video_b"]) {
      const pts = geom.paths[role].points;
      const frame = currentFrame(role);
      const idx = Math.max(0, Math.min(pts.length - 1, Number.isFinite(frame) ? frame : 0));
      const pos = pts[idx];
      const [px, py] = geom.toPx(Number(pos[0]), Number(pos[2]));
      const color = TRAJ_COLORS[role];
      // Live camera marker: white halo + role color + dark outline.
      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#111827";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      // Frame tag near marker, clamped inside canvas.
      const label = `${role === "video_a" ? "A" : "B"} f${pad4(idx)}`;
      ctx.font = "bold 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      const tw = ctx.measureText(label).width;
      let lx = px + 11;
      let ly = py - 12;
      if (lx + tw + 8 > geom.width - 4) lx = px - tw - 20;
      if (lx < 4) lx = 4;
      if (ly - 14 < 4) ly = py + 24;
      if (ly + 4 > geom.height - 4) ly = geom.height - 16;
      ctx.fillStyle = "rgba(255,255,255,0.94)";
      ctx.fillRect(lx, ly - 13, tw + 8, 18);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(lx, ly - 13, tw + 8, 18);
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, lx + 4, ly - 4);
      ctx.restore();
      readParts.push(
        `<div><strong style="color:${color}">${TRAJ_LABELS[role]}</strong> · 场景${qa.viewer.video_visits[role]} · 帧 ${pad4(idx)} / ${pts.length - 1} · 存储坐标 (x=${Number(pos[0]).toFixed(2)}, z=${Number(pos[2]).toFixed(2)})</div>`
      );
    }
    const html = readParts.join("");
    if (html !== traj.lastReadoutHtml) {
      traj.lastReadoutHtml = html;
      $("trajectory-readout").innerHTML = html;
    }
  }

  let trajDrawScheduled = false;
  function scheduleTrajectoryDraw() {
    if (trajDrawScheduled) return;
    trajDrawScheduled = true;
    requestAnimationFrame(() => {
      trajDrawScheduled = false;
      drawTrajectoryMarkers();
    });
  }

  async function renderTrajectory(qa) {
    const token = ++state.trajLoadToken;
    state.traj = null;
    $("trajectory-legend").innerHTML = "";
    $("trajectory-readout").innerHTML = "";
    $("trajectory-status").textContent = "正在加载轨迹…";
    const staticLink = $("trajectory-static-link");
    if (staticLink) {
      staticLink.href = qa.viewer.trajectory_url || "#";
      staticLink.style.display = qa.viewer.trajectory_url ? "" : "none";
    }
    const url = qa.viewer.trajectory_data_url;
    const hasTraj = !!url;
    if ($("trajectory-section")) $("trajectory-section").classList.toggle("hidden", !hasTraj);
    if ($("trajectory-source-note")) $("trajectory-source-note").classList.toggle("hidden", !hasTraj);
    if ($("trajectory-unit-note")) $("trajectory-unit-note").classList.toggle("hidden", !hasTraj);
    if ($("trajectory-unavailable-note")) $("trajectory-unavailable-note").classList.toggle("hidden", hasTraj);
    if (!url) {
      clearTrajectoryCanvas("Trajectory data unavailable");
      $("trajectory-status").textContent = qa.dataset === "ChangeSim" ? "ChangeSim 轨迹面板未启用（保留原始 pose 数据，未伪造轨迹）。" : "该 SceneDiff 序列对无 HSSD 风格存储相机轨迹；未伪造轨迹。";
      return;
    }
    clearTrajectoryCanvas("Loading trajectory…");
    try {
      let data = state.trajCache.get(url);
      if (!data) {
        const resp = await fetch(url, { cache: "no-store" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        data = await resp.json();
        state.trajCache.set(url, data);
      }
      if (token !== state.trajLoadToken || !state.current || state.current.qa_id !== qa.qa_id) return;
      const geom = buildTrajectoryGeometry(qa, data);
      const off = document.createElement("canvas");
      off.width = geom.width;
      off.height = geom.height;
      const baseCtx = off.getContext("2d");
      drawTrajectoryBase(qa, geom, baseCtx);
      state.traj = { qaId: qa.qa_id, geom, baseCanvas: off, canvas: $("trajectory-canvas"), lastReadoutHtml: "" };
      renderTrajectoryLegend(qa, geom);
      $("trajectory-status").textContent = "共享场景坐标系 · 俯视 X–Z · x/z 等比例 · 点击轨迹附近可跳转到对应视频帧";
      drawTrajectoryMarkers();
    } catch (err) {
      if (token !== state.trajLoadToken) return;
      clearTrajectoryCanvas("轨迹加载失败");
      $("trajectory-status").textContent = `轨迹加载失败：${err.message}`;
    }
  }

  function bindTrajectoryCanvas() {
    const canvas = $("trajectory-canvas");
    if (!canvas) return;
    canvas.addEventListener("click", (ev) => {
      const traj = state.traj;
      const qa = state.current;
      if (!traj || !qa || traj.qaId !== qa.qa_id) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const cx = (ev.clientX - rect.left) * (canvas.width / rect.width);
      const cy = (ev.clientY - rect.top) * (canvas.height / rect.height);
      let best = null;
      for (const role of ["video_a", "video_b"]) {
        const pts = traj.geom.paths[role].points;
        const stride = Math.max(1, Math.floor(pts.length / 1500));
        for (let i = 0; i < pts.length; i += stride) {
          const [px, py] = traj.geom.toPx(Number(pts[i][0]), Number(pts[i][2]));
          const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
          if (!best || d2 < best.d2) best = { role, frame: i, d2 };
        }
      }
      if (best && Math.sqrt(best.d2) <= 34) {
        seekVideo(best.role, best.frame, { fromTrajectory: true });
        scheduleTrajectoryDraw();
      }
    });
  }

  function renderCandidateCard(c, idPrefix) {
    const isTarget = c.role === "target";
    const types = (c.distractor_types || []).join(", ");
    const reason = c.exclusion_reason && c.exclusion_reason !== "None" ? c.exclusion_reason : "";
    const details = [];
    if ((c.function || []).length) details.push(`<div class="v2-candidate-meta"><span class="k">功能：</span>${esc(c.function.join("; "))}</div>`);
    if ((c.attributes || []).length) details.push(`<div class="v2-candidate-meta"><span class="k">属性：</span>${esc(c.attributes.join("; "))}</div>`);
    if (c.location_a || c.location_b) details.push(`<div class="v2-candidate-meta"><span class="k">位置：</span>A = ${esc(c.location_a || "—")}；B = ${esc(c.location_b || "—")}</div>`);
    if (c.spatial_region && c.spatial_region !== "None") details.push(`<div class="v2-candidate-meta"><span class="k">空间区域：</span>${esc(c.spatial_region)}</div>`);
    if (types) details.push(`<div class="v2-candidate-meta"><span class="k">干扰类型：</span>${esc(types)}</div>`);
    if (c.scenediff_object_indices) details.push(`<div class="v2-candidate-meta"><span class="k">SceneDiff 官方对象：</span>idx ${esc((c.scenediff_object_indices || []).join("+"))} · ${esc((c.scenediff_object_labels || []).join(", "))}</div>`);
    if ((c.evidence || []).length) details.push(`<div class="v2-candidate-meta"><span class="k">证据：</span>${esc(c.evidence.join(" | "))}</div>`);
    details.push(`<div class="v2-candidate-meta muted">验证状态：${esc(c.verification_status || "—")}</div>`);
    return `<div class="v2-candidate-card ${isTarget ? "target" : "distractor"}" id="${esc(idPrefix)}${esc(c.candidate_id)}">
      <h4>${isTarget ? "★ 目标" : "◆ 干扰物"} · ${esc(c.category || "候选")}</h4>
      <img src="${esc(c.viewer_screenshot_url || c.screenshot_path || "")}" alt="${esc(c.category || c.candidate_id)}">
      <div class="v2-candidate-meta"><span class="k">变化：</span>${esc(CHANGE_NAMES_ZH[c.change_type] || c.change_type)} · A=${esc(c.existence_a)} · B=${esc(c.existence_b)}</div>
      ${!isTarget && reason ? `<div class="v2-candidate-meta"><span class="k">说明：</span>${esc(reason)}</div>` : ""}
      <details class="cand-more"><summary>更多信息</summary>${details.join("")}</details>
    </div>`;
  }

  function renderSimulationSections(qa) {
    const isSim = isSimulationBranch() && qa.version === "simulation";
    document.querySelectorAll(".v2-only").forEach((el) => el.classList.toggle("hidden", !isSim));
    if (!isSim) return;
    const cands = qa.candidate_inventory || [];
    $("v2-candidate-list").innerHTML = cands.map((c) => renderCandidateCard(c, "cand-")).join("");
  }

  function renderRealWorldSections(qa) {
    const isReal = state.dataset === "real_world" && qa.version === "real_world";
    document.querySelectorAll(".v3-only").forEach((el) => el.classList.toggle("hidden", !isReal));
    if (!isReal) return;
    const cands = qa.candidate_inventory || [];
    $("v3-candidate-list").innerHTML = cands.map((c) => renderCandidateCard(c, "v3-cand-")).join("");
  }

  function renderReview(qa) {
    const dataset = state.dataset;
    const datasetTag = dataset === "real_world" ? "真实世界 QA" : (dataset === "simulation_changesim" ? "ChangeSim 仿真 QA" : (dataset === "simulation_scenesmith" ? "Argos-CD-SceneSmith 仿真 QA" : "Argos-CD-HSSD 仿真 QA"));
    const reviewFile = dataset === "real_world" ? "qa/human_review_results_real_world.json"
      : (dataset === "simulation_changesim" ? "qa/human_review_results_simulation_changesim.json" : (dataset === "simulation_scenesmith" ? "qa/human_review_results_simulation_scenesmith.json" : "qa/human_review_results_simulation.json"));
    const rev = state.reviews[qa.qa_id];
    const cur = $("current-review");
    const checklistBox = $("v2-review-checklist");
    const reviewForm = document.querySelector(".review-form");
    if (reviewForm) reviewForm.classList.toggle("hidden", !state.apiAvailable);
    if (!state.apiAvailable) {
      cur.innerHTML = `<strong>当前状态：</strong> ${esc(STATUS_LABELS[effectiveReviewStatus(qa)] || effectiveReviewStatus(qa))}<br>
        尚未保存人工审核。<br><span class="muted">只读分享模式：当前未连接审核服务，本页面不会保存审核修改。机器检查不能替代人工审核。</span>`;
      return;
    }
    if (checklistBox) checklistBox.classList.toggle("hidden", false);
    if ($("review-checklist-label")) $("review-checklist-label").textContent = `${datasetTag} 人工审核清单（待审核；每项为 是/否/不确定）`;
    const saveBtn = $("save-review");
    if (saveBtn) saveBtn.textContent = `保存${datasetTag}审核到 ${reviewFile}`;
    if (rev) {
      const cl = rev.checklist && Object.keys(rev.checklist).length
        ? `<div class="review-check-summary"><strong>${datasetTag} 审核清单：</strong> ${esc(Object.entries(rev.checklist).map(([k, v]) => `${k}=${v}`).join("; "))}</div>` : "";
      cur.innerHTML = `<strong>已保存人工审核：</strong> ${esc(STATUS_LABELS[rev.status] || rev.status)}<br>
        审核人：${esc(rev.reviewer || "未知")}<br>
        时间：${esc(rev.timestamp || "")}<br>
        评论：${esc(rev.comment || "（无）")}${cl}`;
    } else {
      cur.innerHTML = `<strong>当前状态：</strong> ${esc(STATUS_LABELS[effectiveReviewStatus(qa)] || effectiveReviewStatus(qa))}<br>
        尚未保存人工审核。<br><span class="muted">机器检查状态：${esc(qa.construction_metadata.machine_check_status)}。机器检查不能替代人工审核。</span>`;
    }
    const radio = document.querySelector(`input[name="review-status"][value="${rev ? rev.status : ""}"]`);
    document.querySelectorAll('input[name="review-status"]').forEach((r) => { r.checked = false; });
    if (radio) radio.checked = true;
    $("review-comment").value = rev ? (rev.comment || "") : "";
    if (checklistBox) {
      checklistBox.querySelectorAll("select[data-checklist]").forEach((sel) => {
        const key = sel.dataset.checklist;
        sel.value = (rev && rev.checklist && rev.checklist[key]) ? rev.checklist[key] : "";
      });
    }
    $("review-save-msg").textContent = "";
    const btn = $("save-review");
    btn.onclick = async () => {
      const selected = document.querySelector('input[name="review-status"]:checked');
      if (!selected) { $("review-save-msg").textContent = "请先选择 接受 / 拒绝 / 需要修改。"; return; }
      const payload = {
        qa_id: qa.qa_id,
        dataset: state.dataset,
        status: selected.value,
        reviewer: $("reviewer-name").value.trim() || "unknown",
        comment: $("review-comment").value.trim(),
      };
      if (checklistBox) {
        const checklist = {};
        checklistBox.querySelectorAll("select[data-checklist]").forEach((sel) => {
          if (sel.value) checklist[sel.dataset.checklist] = sel.value;
        });
        payload.checklist = checklist;
      }
      try {
        const resp = await fetch(`/api/review?dataset=${encodeURIComponent(state.dataset)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const j = await resp.json();
        if (!resp.ok) throw new Error(j.error || "server error");
        state.reviewsByDataset[state.dataset][qa.qa_id] = j.review;
        state.reviews = state.reviewsByDataset[state.dataset];
        $("review-save-msg").textContent = `已保存到 ${reviewFile}`;
        renderList();
        renderHeader(qa);
        renderReview(qa);
      } catch (err) {
        $("review-save-msg").textContent = `保存失败：${err.message}`;
      }
    };
  }

  function applyToggleVisibility() {
    if ($("keyframe-section")) $("keyframe-section").classList.toggle("hidden", !$("toggle-keyframes").checked);
    if ($("matched-section")) $("matched-section").classList.toggle("hidden", !$("toggle-matched").checked);
    const hasTraj = !!(state.current && state.current.viewer && state.current.viewer.trajectory_data_url);
    if ($("trajectory-section")) $("trajectory-section").classList.toggle("hidden", !($("toggle-trajectory").checked && hasTraj));
  }

  function bindGlobalToggles() {
    const redrawIds = ["toggle-rgb", "toggle-orig-mask", "toggle-target-mask", "toggle-target-bbox", "toggle-matched", "toggle-keyframes"];
    for (const id of redrawIds) {
      $(id).addEventListener("change", () => {
        applyToggleVisibility();
        if (state.current) { drawRole("video_a"); drawRole("video_b"); }
      });
    }
    for (const id of ["toggle-keyframes", "toggle-matched", "toggle-trajectory"]) {
      if (!redrawIds.includes(id)) {
        $(id).addEventListener("change", () => {
          applyToggleVisibility();
          if (id === "toggle-trajectory") scheduleTrajectoryDraw();
        });
      }
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    bindGlobalToggles();
    bindTrajectoryCanvas();
    loadData().catch((err) => {
      console.error(err);
      $("empty-state").textContent = `加载 viewer 数据失败：${err.message}`;
    });
  });
})();
