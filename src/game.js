/*
 * 天子蒙尘：献帝模拟器 v2.19.0
 * 核心逻辑：纯前端、无外部依赖、可直接部署到 GitHub Pages。
 */

(() => {
  "use strict";

  // Preserve storage watchers and the original error path while making failures visible.
  function storageWrite(method, ...args) {
    try { return localStorage[method](...args); }
    catch (error) {
      try { window.XianStorageFeedback?.report?.(error); } catch (_) { /* Keep the original failure. */ }
      throw error;
    }
  }

  const DATA = window.GAME_DATA;
  const SAVE_SCHEMA_VERSION = 1;
  let lastImportedSchema = null;
  const SAVE_KEY = "xian_emperor_simulator_v01";
  const SCENARIO_RECORDS_KEY = "xian_emperor_scenario_records_v070";
  const PORTABLE_STORAGE_KEYS = [
    SAVE_KEY,
    "xian_emperor_monthly_reports_v011",
    "xian_emperor_month_snapshot_v011",
    "xian_emperor_world_v020",
    "xian_emperor_decree_world_v030",
    "xian_emperor_strategy_network_v040",
    "xian_emperor_armies_v050",
    "xian_emperor_court_politics_v060",
    "xian_emperor_audio_v023",
    SCENARIO_RECORDS_KEY,
    "xian_emperor_progression_v100",
    "xian_emperor_campaign_evolution_v150",
    "xian_emperor_command_center_v160",
    "xian_emperor_character_memory_v170",
    "xian_emperor_world_marks_v180",
    "xian_emperor_historian_v190",
    "xian_emperor_dynasty_saga_v200",
    "xian_emperor_monthly_flow_v210",
    "xian_emperor_consequence_echoes_v220",
    "xian_emperor_short_challenges_v230",
    "xian_emperor_weekly_challenge_v240",
    "xian_emperor_final_verdict_v250",
    "xian_emperor_quarterly_agenda_v2100",
    "xian_emperor_council_advice_v2110",
    "xian_emperor_regional_echoes_v2120",
    "xian_emperor_imperial_paths_v2130",
  ];
  let settlementLedger = null;
  let settlementStage = "";
  let commitRunning = false;
  let operationDepth = 0;
  const RULES_VERSION = 230;

  // One synchronous boundary owns gameplay. Timers may repaint, never settle a save.
  function commit(kind = "save") {
    if (!state || commitRunning || operationDepth || window.__xianFullSaveImporting) return false;
    commitRunning = true;
    window.__xianCommitRunning = true;
    try {
      const gameplay = () => JSON.stringify(state, (key, value) => key === "updatedAt" ? undefined : value);
      let settled = false;
      for (let pass = 0; pass < 32; pass += 1) {
      const before = gameplay();
      const sync = (system, method = "syncFromCore") => system?.[method]?.(JSON.stringify(state), { kind });
      sync(window.XianWorldSystem);
      sync(window.XianDecreeWorld);
      sync(window.XianWorldSystem);
      sync(window.XianStrategyNetwork);
      sync(window.XianArmySystem);
      window.XianStrategyNetwork?.reconcilePromises?.();
      sync(window.XianCourtPolitics);
      sync(window.XianCausalCourt);
      sync(window.XianRegionalEchoes);
      sync(window.XianCampaignEvolution);
      sync(window.XianImperialProgress);
      sync(window.XianImperialPaths);
      state.updatedAt = new Date().toISOString();
      storageWrite("setItem", SAVE_KEY, JSON.stringify(state));
      document.dispatchEvent(new CustomEvent("xian:core-saved", { detail: { turn: state.turn, createdAt: state.createdAt, kind } }));
      // Synchronous listeners may add receipts, but cannot publish a partial core.
      storageWrite("setItem", SAVE_KEY, JSON.stringify(state));
      if (before === gameplay()) { settled = true; break; }
      }
      if (!settled) throw new Error("Gameplay commit did not converge; refusing an incomplete snapshot.");
      document.dispatchEvent(new CustomEvent("xian:commit-completed", { detail: { turn: state.turn, createdAt: state.createdAt, kind } }));
      return true;
    } finally { commitRunning = false; window.__xianCommitRunning = false; }
  }

  function getDeadline(gameState = state) {
    if (!gameState) return 0;
    const short = window.XianShortChallenges?.getActiveStatus?.(gameState);
    return Math.min(Number(gameState.maxTurns || 24), Number(short?.duration || short?.definition?.duration || gameState.deadline || gameState.maxTurns || 24));
  }

  function canAffordEffects(effects = {}) {
    const cost = Math.max(0, -Number((effects.effects || effects).treasury || 0));
    const shortfall = Math.max(0, cost - Number(state?.stats?.treasury || 0));
    const ok = Boolean(state && !state.ended && !window.__xianFullSaveImporting && !shortfall);
    return { ok, cost, shortfall, reason: !state || state.ended ? "本局已结束，不能新增处分。" : shortfall ? `国库不足，尚缺 ${shortfall}。` : "" };
  }

  const MAX_REPORTS = 10;
  const ACTION_CATEGORIES = [
    { id: "finance", name: "财政", icon: "帑", note: "国库、贡赋与民生" },
    { id: "domestic", name: "内政", icon: "廷", note: "人物、官爵与朝仪" },
    { id: "intrigue", name: "权谋", icon: "密", note: "密线、退路与风险" },
    { id: "diplomacy", name: "外交", icon: "使", note: "曹氏与地方外镇" },
  ];
  const HIDDEN_STAT_NAMES = {
    loyalNetwork: "忠汉网络",
    leakRisk: "泄密风险",
    peopleStability: "民间稳定",
    externalBalance: "外部制衡",
    escapeRoute: "安全退路",
  };
  const EVENT_ILLUSTRATIONS = {
    relief: { file: "granary-relief.webp", alt: "汉末官署开仓放粮，官吏为灾民量取谷物", label: "民生赈济" },
    treasury: { file: "treasury-crisis.webp", alt: "汉廷库房钱粮稀少，官员查阅度支簿册", label: "度支钱粮" },
    secret: { file: "secret-edict.webp", alt: "深夜内廷灯下密封诏令，近侍静候传递", label: "宫中密议" },
    envoy: { file: "regional-envoys.webp", alt: "外镇使者携贡物与奏疏进入汉廷朝堂", label: "外镇来使" },
    guard: { file: "palace-guard.webp", alt: "暮色宫门加强戒备，宿卫查验来往使者", label: "宫禁警讯" },
    military: { file: "military-dispatch.webp", alt: "风尘仆仆的军使在城门递交紧急军报", label: "军情飞报" },
    court: { file: "court-memorial.webp", alt: "汉廷朝议中，大臣向天子呈递奏疏", label: "朝议奏报" },
  };

  const STARTING_STATS = {
    authority: 34,
    prestige: 72,
    security: 56,
    treasury: 42,
    officials: 46,
    caoAlert: 38,
  };

  const STARTING_HIDDEN = {
    loyalNetwork: 18,
    leakRisk: 12,
    peopleStability: 48,
    externalBalance: 18,
    escapeRoute: 0,
  };

  function createInitialCausality() {
    return {
      version: 290,
      pending: [],
      history: [],
      processedEventIds: [],
      metrics: {
        battles: 0,
        courtBattles: 0,
        courtVictories: 0,
        courtDefeats: 0,
        citiesTaken: 0,
        citiesLost: 0,
        lastBattleTurn: 0,
        lastCaptureTurn: 0,
      },
      lastMonthResolved: 0,
      updatedAt: null,
    };
  }

  function normalizeCausality(value) {
    const base = createInitialCausality();
    const current = value && typeof value === "object" ? value : {};
    return {
      ...base,
      ...current,
      version: 290,
      pending: Array.isArray(current.pending) ? current.pending.slice(0, 16) : [],
      history: Array.isArray(current.history) ? current.history.slice(0, 36) : [],
      processedEventIds: Array.isArray(current.processedEventIds) ? current.processedEventIds : [],
      metrics: { ...base.metrics, ...(current.metrics || {}) },
    };
  }

  function allEvents() {
    return [
      ...DATA.fixedEvents,
      ...DATA.randomEvents,
      ...(DATA.causalEvents || []),
      ...(DATA.pathEvents || []),
      ...Object.values(DATA.scenarioEvents || {}),
    ];
  }

  let state = null;
  let modalConfirmHandler = null;
  let activeActionCategory = null;
  let actionCategoryPinned = false;

  const el = {};

  document.addEventListener("DOMContentLoaded", init);

  function init() {
    cacheElements();
    bindGlobalEvents();
    renderStaticContent();
    updateContinueButton();
  }

  function cacheElements() {
    const ids = [
      "start-screen",
      "continue-game-btn",
      "new-game-btn",
      "scenario-select",
      "scenario-preview",
      "scenario-records",
      "difficulty-select",
      "game-shell",
      "scenario-name",
      "date-label",
      "turn-label",
      "ap-label",
      "stats-grid",
      "faction-list",
      "character-list",
      "event-category",
      "event-illustration-image",
      "event-illustration-caption",
      "event-title",
      "event-text",
      "event-choices",
      "event-resolved",
      "report-list",
      "action-grid",
      "decree-input",
      "issue-decree-btn",
      "end-turn-btn",
      "court-assessment",
      "chronicle-preview",
      "chronicle-title",
      "save-btn",
      "load-btn",
      "export-btn",
      "import-btn",
      "reset-btn",
      "help-btn",
      "chronicle-btn",
      "import-file",
      "danger-banner",
      "toast-container",
      "modal-backdrop",
      "modal-title",
      "modal-body",
      "modal-cancel",
      "modal-confirm",
      "end-screen",
      "ending-title",
      "ending-text",
      "ending-stats",
      "ending-chronicle",
      "ending-restart",
      "ending-export",
    ];

    ids.forEach((id) => {
      el[id] = document.getElementById(id);
    });
  }

  function bindGlobalEvents() {
    el["new-game-btn"].addEventListener("click", () => {
      startNewGame(el["difficulty-select"].value, el["scenario-select"]?.value || "jianan_196");
    });

    el["scenario-select"]?.addEventListener("change", renderScenarioPreview);

    el["continue-game-btn"].addEventListener("click", () => {
      if (!loadGame(true)) {
        showToast("未找到可读取的存档。", "warning");
      }
    });

    el["issue-decree-btn"].addEventListener("click", issueFreeformEdict);
    el["end-turn-btn"].addEventListener("click", requestEndTurn);
    el["save-btn"].addEventListener("click", () => saveGame(false));
    el["load-btn"].addEventListener("click", () => loadGame(false));
    el["export-btn"].addEventListener("click", exportSave);
    el["import-btn"].addEventListener("click", () => el["import-file"].click());
    el["import-file"].addEventListener("change", importSave);
    el["reset-btn"].addEventListener("click", confirmReset);
    el["help-btn"].addEventListener("click", showHelp);
    el["chronicle-btn"].addEventListener("click", showChronicle);

    el["modal-cancel"].addEventListener("click", closeModal);
    el["modal-backdrop"].addEventListener("click", (event) => {
      if (event.target === el["modal-backdrop"]) closeModal();
    });
    el["modal-confirm"].addEventListener("click", () => {
      if (typeof modalConfirmHandler === "function") {
        modalConfirmHandler();
      }
    });

    el["ending-restart"].addEventListener("click", () => {
      el["end-screen"].classList.add("hidden");
      el["start-screen"].classList.remove("hidden");
      el["game-shell"].classList.add("hidden");
      updateContinueButton();
      renderScenarioPreview();
    });
    el["ending-export"].addEventListener("click", exportChronicleText);

    document.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (state && !state.ended) saveGame(false);
      }
      if (event.key === "Escape" && !el["modal-backdrop"].classList.contains("hidden")) {
        // 通用弹窗可能叠在舆图、军团等窗口上：这一下 Esc 只关弹窗，不再传给下层窗口。
        closeModal();
        event.stopImmediatePropagation();
      }
    });
  }

  function renderStaticContent() {
    el["scenario-name"].textContent = getScenarioById("jianan_196").name;
    renderScenarioPreview();

    el["faction-list"].innerHTML = DATA.factions
      .map(
        (faction) => `
          <button class="faction-row" type="button" data-faction-id="${escapeHtml(faction.id)}">
            <span class="faction-dot" style="--faction-color:${faction.color}"></span>
            <span class="faction-copy">
              <strong>${faction.name}</strong>
              <small>${faction.description}</small>
            </span>
          </button>
        `
      )
      .join("");

    el["faction-list"].querySelectorAll("[data-faction-id]").forEach((button) => {
      button.addEventListener("click", () => showFaction(button.dataset.factionId));
    });

    const commonActions = DATA.actionCatalog.filter((action) => action.id !== "edict");
    el["action-grid"].innerHTML = `
      <div class="action-advice"><button class="action-recommendation" type="button" data-action-recommend="">
        <span>当前建议</span><strong>裁决奏报后生成</strong><small>系统会根据国库、宫禁与警戒推荐一项行动。</small>
      </button><div class="action-advice-tools"><button type="button" data-action-compare="" hidden>比较方案</button><details data-action-advice-details="" hidden><summary>详细依据</summary><p></p></details></div></div>
      <div class="action-category-tabs" role="tablist" aria-label="常用行动分类">
        ${ACTION_CATEGORIES.map(category => `<button type="button" role="tab" data-action-category-tab="${escapeHtml(category.id)}" aria-selected="false"><i>${category.icon}</i><span>${category.name}</span></button>`).join("")}
      </div>
      <div class="action-category-groups">
        ${ACTION_CATEGORIES.map(category => `
          <section class="action-category-group" data-action-category-group="${escapeHtml(category.id)}" aria-label="${category.name}行动">
            <header><strong>${category.name}</strong><small>${category.note}</small></header>
            <div class="action-category-grid">
              ${commonActions.filter(action => action.category === category.id).map(action => `
                <button class="action-button" type="button" data-action-id="${escapeHtml(action.id)}">
                  <span class="action-seal">${action.icon}</span>
                  <span><strong>${action.name}</strong><small>${action.description}</small></span>
                </button>`).join("")}
            </div>
          </section>`).join("")}
      </div>`;

    el["action-grid"].querySelectorAll("[data-action-id]").forEach((button) => {
      button.addEventListener("click", () => openAction(button.dataset.actionId));
    });
    el["action-grid"].querySelectorAll("[data-action-category-tab]").forEach(button => {
      button.addEventListener("click", () => {
        activeActionCategory = button.dataset.actionCategoryTab;
        actionCategoryPinned = true;
        updateActionWorkspace();
      });
    });
    el["action-grid"].querySelector("[data-action-recommend]")?.addEventListener("click", () => {
      const recommendation = getRecommendedCommonAction();
      if (recommendation.actionId === "end") return requestEndTurn();
      if (recommendation.actionId === "event") return el["event-choices"].scrollIntoView({ behavior: window.XianMotion?.scrollBehavior() || "smooth", block: "center" });
      activeActionCategory = getActionCategory(recommendation.actionId);
      actionCategoryPinned = false;
      updateActionWorkspace();
      openRecommendedAction(recommendation);
    });
    el["action-grid"].querySelector("[data-action-compare]")?.addEventListener("click", openActionComparison);
  }

  function createInitialState(difficulty, scenarioId = "jianan_196", options = {}) {
    const scenario = getScenarioById(scenarioId);
    const stats = { ...STARTING_STATS };
    const hidden = { ...STARTING_HIDDEN };

    applyNumericModifiers(stats, scenario.statModifiers);
    applyNumericModifiers(hidden, scenario.hiddenModifiers);

    if (difficulty === "lenient") {
      stats.authority += 5;
      stats.security += 10;
      stats.treasury += 10;
      stats.caoAlert -= 6;
      hidden.leakRisk -= 3;
    } else if (difficulty === "crisis") {
      stats.authority -= 5;
      stats.security -= 6;
      stats.treasury -= 8;
      stats.caoAlert += 10;
      hidden.peopleStability -= 5;
      hidden.leakRisk += 5;
    }

    const initial = {
      version: DATA.version,
      schemaVersion: 103,
      rulesVersion: RULES_VERSION,
      operationSequence: 0,
      appliedReceipts: [],
      actionRepetitions: { turn: 1, counts: {} },
      scenarioId: scenario.id,
      difficulty,
      turn: 1,
      year: scenario.startYear,
      month: scenario.startMonth,
      maxTurns: scenario.maxTurns,
      deadline: Number(options.deadline || scenario.maxTurns),
      actionPoints: 2,
      stats,
      hidden,
      relations: Object.fromEntries(DATA.characters.map((character) => [character.id, character.relation])),
      usedRandomEvents: [],
      recentEventIds: [],
      currentEventId: null,
      eventResolved: false,
      reports: [],
      chronicle: [],
      totalActions: 0,
      edictsIssued: 0,
      decreeDraft: "",
      decreeWorkspaceOpen: false,
      externalSequence: 0,
      monthlySettledTurn: 0,
      random: Number.isInteger(options.randomSeed) ? createRandomState(options.randomSeed) : null,
      causality: createInitialCausality(),
      ended: false,
      ending: null,
      challengeRecorded: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    initial.relations = window.XianCharacterAvailability?.initialRelations(initial, initial.relations) || initial.relations;
    return initial;
  }

  // Only seeded challenges use this stream. Cosmetic IDs and previews do not consume it.
  function createRandomState(seed) {
    return { algorithm: "mulberry32-v1", seed: seed >>> 0, state: seed >>> 0, draws: 0 };
  }

  function normalizeRandomState(value) {
    if (value?.algorithm !== "mulberry32-v1" || ![value.seed, value.state, value.draws].every(Number.isInteger)
      || value.seed < 0 || value.seed > 0xffffffff || value.state < 0 || value.state > 0xffffffff || !Number.isSafeInteger(value.draws) || value.draws < 0) return null;
    return { algorithm: value.algorithm, seed: value.seed, state: value.state, draws: value.draws };
  }

  function nextRandom() {
    if (!state?.random) return Math.random();
    const stream = state.random;
    stream.state = (stream.state + 0x6d2b79f5) >>> 0;
    let value = stream.state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    stream.draws += 1;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }

  function getRandomKey(scope, fallback = state?.createdAt || "game", gameState = state) {
    const stream = normalizeRandomState(gameState?.random);
    return stream ? `challenge:${stream.seed}:mulberry32-v1:${scope}` : String(fallback);
  }

  function startNewGame(difficulty = "standard", scenarioId = "jianan_196", options = {}) {
    if (window.__xianFullSaveImporting) return false;
    if (window.XianSaveBackups?.beforeNewGame?.() === false) return false;
    const scenario = getScenarioById(scenarioId);
    state = createInitialState(difficulty, scenario.id, options);
    if (window.XianScenario220Story?.enabled(state)) state.story220 = window.XianScenario220Story.initial();
    if (options.setup) applyPackage(options.setup);
    addChronicle(
      formatReignDate(scenario.startYear, scenario.startMonth),
      scenario.opening
    );
    addReport("御前记事", scenario.intro, "important");
    prepareTurn();
    enterGame();
    saveGame(true);
    document.dispatchEvent(new CustomEvent("xian:new-game-committed", { detail: { turn: state.turn, createdAt: state.createdAt } }));
    return true;
  }

  function enterGame(resume = false) {
    el["start-screen"].classList.add("hidden");
    el["end-screen"].classList.add("hidden");
    el["game-shell"].classList.remove("hidden");
    el["decree-input"].value = state.decreeDraft || "";
    renderAll();
    document.dispatchEvent(new CustomEvent("xian:game-entered", { detail: { resume, turn: state.turn, createdAt: state.createdAt } }));
  }

  function prepareTurn() {
    if (!state || state.ended) return;
    if (state.actionRepetitions?.turn !== state.turn) state.actionRepetitions = { turn: state.turn, counts: {} };
    state.actionPoints = 2;
    state.eventResolved = false;
    settleScenario220Story();
    if (checkImmediateEnding()) return;
    state.currentEventId = selectEventForTurn().id;
    addReport(
      "本月奏报",
      `${formatReignDate(state.year, state.month)}，新的奏报已送入御前。`,
      "neutral"
    );
  }

  function selectEventForTurn() {
    const scenarioId = state.scenarioId || "jianan_196";
    const directedEventId = window.XianShortChallenges?.selectEventId?.({
      turn: state.turn,
      scenarioId,
      createdAt: state.createdAt,
    });
    const directedEvent = allEvents()
      .find(event => event.id === directedEventId);
    if (directedEvent) return directedEvent;
    const scenarioOpening = state.turn === 1 ? DATA.scenarioEvents?.[scenarioId] : null;
    if (scenarioOpening) return scenarioOpening;
    const fixed = scenarioId === "jianan_196" ? DATA.fixedEvents.find((event) => event.fixedTurn === state.turn) : null;
    if (fixed) return fixed;

    const storyEvent = window.XianScenario220Story?.selectEvent(state);
    if (storyEvent) return storyEvent;

    const pathEventId = window.XianImperialPaths?.selectEventId?.(JSON.parse(JSON.stringify(state)));
    const pathEvent = (DATA.pathEvents || []).find(event => event.id === pathEventId);
    if (pathEvent && !state.recentEventIds.includes(pathEvent.id)) return pathEvent;

    const causalEventId = window.XianCausalCourt?.selectEventId?.(JSON.parse(JSON.stringify(state)));
    const causalEvent = (DATA.causalEvents || []).find(event => event.id === causalEventId);
    if (causalEvent && !state.recentEventIds.includes(causalEvent.id)) return causalEvent;

    const scenarioPools = {
      zhongping_189: ["forged_edict", "old_official_petition", "palace_rumor", "seal_ceremony", "court_banquet", "secret_letter", "imperial_clothing"],
      xingping_195: ["forged_edict", "old_official_petition", "palace_rumor", "seal_ceremony", "border_bandits", "court_banquet", "secret_letter", "imperial_clothing"],
      jianan_200: ["grain_price", "forged_edict", "tax_petition", "scholar_recommendation", "seal_ceremony", "border_bandits", "envoy_jiangdong", "frontier_victory"],
      yankang_220: ["forged_edict", "old_official_petition", "palace_rumor", "seal_ceremony", "court_banquet", "secret_letter", "imperial_clothing"],
    };
    const allowedIds = scenarioPools[scenarioId];
    const availableRandomEvents = allowedIds ? DATA.randomEvents.filter(event => allowedIds.includes(event.id)) : DATA.randomEvents;

    let pool = availableRandomEvents.filter(
      (event) => !state.usedRandomEvents.includes(event.id) && !state.recentEventIds.includes(event.id)
    );

    if (pool.length === 0) {
      pool = availableRandomEvents.filter((event) => !state.recentEventIds.includes(event.id));
    }
    if (pool.length === 0) pool = [...availableRandomEvents];

    const selected = pool[Math.floor(nextRandom() * pool.length)];
    state.usedRandomEvents.push(selected.id);
    if (state.usedRandomEvents.length > DATA.randomEvents.length) {
      state.usedRandomEvents = state.usedRandomEvents.slice(-DATA.randomEvents.length);
    }
    return selected;
  }

  function getCurrentEvent() {
    const storyEvent = window.XianScenario220Story?.buildEvent(state?.currentEventId, state);
    if (storyEvent) return storyEvent;
    const event = allEvents().find(event => event.id === state.currentEventId);
    return window.XianCharacterAvailability?.presentEvent?.(event, state) || event;
  }

  function renderAll() {
    if (!state) return;
    renderHeader();
    renderStats();
    renderCharacters();
    renderEvent();
    renderReports();
    renderAssessment();
    renderChroniclePreview();
    updateControls();
    renderDangerBanner();
    updateActionWorkspace();
    window.XianActionFeedback?.render?.(state);
    window.XianDecreeHelper?.refresh?.();
    window.XianMonthlyFlow?.refresh?.();
    window.XianShortChallenges?.refreshStatus?.(state);
    const storyPanel = document.getElementById("story220-status");
    if (storyPanel) {
      const html = window.XianScenario220Story?.statusHtml(state) || "";
      storyPanel.hidden = !html; storyPanel.innerHTML = html;
    }
  }

  function renderHeader() {
    const scenario = getActiveScenario();
    el["scenario-name"].textContent = scenario.name;
    if (el["chronicle-title"]) el["chronicle-title"].textContent = `《${scenario.recordTitle}·御前本》`;
    el["date-label"].textContent = `${formatReignDate(state.year, state.month)}`;
    const short = window.XianShortChallenges?.getActiveStatus?.(state);
    el["turn-label"].textContent = `第 ${state.turn} / ${getDeadline()} 月${short ? ` · ${short.name}` : ""}`;
    el["ap-label"].textContent = `可行动 ${state.actionPoints}`;
  }

  function renderStats() {
    el["stats-grid"].innerHTML = Object.entries(DATA.statMeta)
      .map(([key, meta]) => {
        const value = state.stats[key];
        const status = getStatStatus(key, value);
        return `
          <article class="stat-card ${escapeHtml(status.className ?? "")}" title="${escapeHtml(meta.description)}" data-stat-key="${escapeHtml(key)}">
            <div class="stat-heading">
              <span class="stat-seal">${meta.icon}</span>
              <span>${meta.name}</span>
              <strong>${Math.round(value)}</strong>
            </div>
            <div class="stat-track" role="progressbar" aria-label="${escapeHtml(meta.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(
          value
        )}">
              <span style="width:${clamp(value, 0, 100)}%"></span>
            </div>
            <div class="stat-footer"><small>${status.label}</small>${renderStatRemedy(key, value)}</div>
          </article>
        `;
      })
      .join("");
    el["stats-grid"].querySelectorAll("[data-stat-remedy]").forEach(button => {
      button.addEventListener("click", () => goToStatRemedy(button.dataset.statRemedy));
    });
  }

  function getStatRemedy(key, value) {
    if (key === "treasury" && value <= 32) return { actionId: "revenue", label: "筹措钱粮" };
    if (key === "security" && value <= 32) return { actionId: "appease", label: "稳住宫禁" };
    if (key === "prestige" && value <= 32) return { actionId: "ritual", label: "重张汉仪" };
    if (key === "officials" && value <= 32) return { actionId: "audience", label: "召见百官" };
    if (key === "authority" && value <= 32) return { actionId: "appointment", label: "整顿中枢" };
    if (key === "caoAlert" && value >= 68) return { actionId: "appease", label: "降低警戒" };
    return null;
  }

  function renderStatRemedy(key, value) {
    const remedy = getStatRemedy(key, value);
    return remedy ? `<button type="button" data-stat-remedy="${escapeHtml(remedy.actionId)}" title="前往常用行动处理${DATA.statMeta[key]?.name || key}">${remedy.label}<span aria-hidden="true">→</span></button>` : "";
  }

  function goToStatRemedy(actionId) {
    if (!state.eventResolved) {
      document.querySelector(".event-panel")?.scrollIntoView({ behavior: window.XianMotion?.scrollBehavior() || "smooth", block: "center" });
      showToast("请先裁决本月奏报，再处理数值危机。", "warning");
      return;
    }
    activeActionCategory = getActionCategory(actionId);
    actionCategoryPinned = true;
    updateActionWorkspace();
    document.querySelector(".action-panel")?.scrollIntoView({ behavior: window.XianMotion?.scrollBehavior() || "smooth", block: "center" });
    setTimeout(() => openAction(actionId), 180);
  }

  function getStatStatus(key, value) {
    if (key === "caoAlert") {
      if (value >= 85) return { className: "critical", label: "刀锋将至" };
      if (value >= 68) return { className: "warning", label: "严密戒备" };
      if (value >= 35) return { className: "balanced", label: "彼此试探" };
      if (value >= 15) return { className: "good", label: "戒心较低" };
      return { className: "muted", label: "或已不以你为威胁" };
    }

    if (value <= 15) return { className: "critical", label: "濒临崩溃" };
    if (value <= 32) return { className: "warning", label: "明显不足" };
    if (value <= 60) return { className: "balanced", label: "勉强维持" };
    if (value <= 82) return { className: "good", label: "局势有利" };
    return { className: "excellent", label: "根基稳固" };
  }

  function getActionCategory(actionId) {
    return DATA.actionCatalog.find(action => action.id === actionId)?.category || "domestic";
  }

  function getRecommendedCommonAction() {
    const recommendation = window.XianCommandCenter?.recommendAction?.(state);
    if (recommendation) return recommendation;
    const stats = state?.stats || {};
    const hidden = state?.hidden || {};
    if ((stats.caoAlert || 0) >= 72) return { actionId: "appease", label: "安抚曹氏", reason: "曹氏警戒已接近危险线，先换取政治空间。" };
    if ((stats.treasury || 0) <= 24) return { actionId: "revenue", label: "筹措钱粮", reason: "国库偏低，先补足维持朝廷运转的钱粮。" };
    if ((stats.security || 0) <= 28) return { actionId: "appease", label: "安抚曹氏", reason: "宫禁已经松动，先以让步争取宿卫与整顿时间。" };
    if ((hidden.peopleStability || 0) <= 35 && (stats.treasury || 0) >= 28) return { actionId: "relief", label: "赈济减赋", reason: "民间稳定偏低，继续拖延会反噬威望与宫廷安全。" };
    if ((hidden.leakRisk || 0) >= 55) return { actionId: "audience", label: "召见人物", reason: "泄密风险偏高，暂缓密令并修补关键关系。" };
    if ((hidden.externalBalance || 0) <= 35) return { actionId: "regional", label: "结交外镇", reason: "朝廷缺少外部制衡，可借地方承认牵制一方独大。" };
    if ((stats.authority || 0) <= 45) return { actionId: "appointment", label: "任免封赏", reason: "皇权偏弱，可借官爵重新建立中枢存在感。" };
    return { actionId: "audience", label: "召见人物", reason: "当前没有迫近危机，适合经营关键人物关系。" };
  }

  function updateActionWorkspace() {
    if (!el["action-grid"] || !state) return;
    const recommendation = getRecommendedCommonAction();
    const recommendationCategory = getActionCategory(recommendation.actionId);
    if (!activeActionCategory || (!actionCategoryPinned && activeActionCategory !== recommendationCategory)) {
      activeActionCategory = recommendationCategory;
    }
    el["action-grid"].querySelectorAll("[data-action-category-tab]").forEach(button => {
      const active = button.dataset.actionCategoryTab === activeActionCategory;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
    });
    el["action-grid"].querySelectorAll("[data-action-category-group]").forEach(group => {
      group.hidden = group.dataset.actionCategoryGroup !== activeActionCategory;
    });
    el["action-grid"].querySelectorAll("[data-action-id]").forEach(button => {
      button.classList.toggle("recommended-action", button.dataset.actionId === recommendation.actionId);
    });
    const banner = el["action-grid"].querySelector("[data-action-recommend]");
    if (banner) banner.innerHTML = `<span>当前建议 · ${recommendation.actionId === "end" ? "月末" : ACTION_CATEGORIES.find(item => item.id === recommendationCategory)?.name || "御前"}</span><strong>${escapeHtml(recommendation.label)}</strong><small>${escapeHtml(recommendation.benefit || recommendation.reason)}</small>${recommendation.cost ? `<small>代价：${escapeHtml(recommendation.cost)}</small>` : ""}`;
    const compare = el["action-grid"].querySelector("[data-action-compare]");
    if (compare) compare.hidden = !window.XianCommandCenter?.compareActions || !state.eventResolved || state.ended || state.actionPoints <= 0 || state.monthlySettledTurn >= state.turn;
    const detail = el["action-grid"].querySelector("[data-action-advice-details]");
    if (detail) { detail.hidden = !recommendation.benefit; detail.innerHTML = `<summary>详细依据</summary><p>${escapeHtml(recommendation.reason)}</p>`; }
  }

  function renderCharacters() {
    el["character-list"].innerHTML = currentCharacters()
      .map((character) => {
        const faction = DATA.factions.find((item) => item.id === character.faction);
        const relation = state.relations[character.id] ?? 50;
        return `
          <button class="character-card" type="button" data-character-id="${escapeHtml(character.id)}">
            <span class="portrait-mark" style="--portrait-color:${faction?.color || "#777"}">${character.initials}</span>
            <span class="character-copy">
              <strong>${character.name}</strong>
              <small>${character.title}</small>
              <span class="relation-line"><i style="width:${clamp(relation, 0, 100)}%"></i></span>
            </span>
            <span class="relation-number">${Math.round(relation)}</span>
          </button>
        `;
      })
      .join("");

    el["character-list"].querySelectorAll("[data-character-id]").forEach((button) => {
      button.addEventListener("click", () => showCharacter(button.dataset.characterId));
    });
  }

  function renderEvent() {
    const event = getCurrentEvent();
    if (!event) return;

    el["event-category"].textContent = event.category;
    renderEventIllustration(event);
    el["event-title"].textContent = event.title;
    el["event-text"].textContent = event.text;
    el["event-resolved"].classList.toggle("hidden", !state.eventResolved);

    if (state.eventResolved) {
      el["event-choices"].innerHTML = "";
      return;
    }

    el["event-choices"].innerHTML = event.choices
      .map(
        (choice, index) => `
          <button class="choice-button" type="button" data-choice-index="${index}" ${choice.disabledReason ? 'disabled aria-disabled="true"' : ""}>
            <span class="choice-number">${index + 1}</span>
            <span>
              <strong>${escapeHtml(choice.label)}</strong>
              <small>${escapeHtml(choice.hint)}</small>
              ${choice.disabledReason ? `<small class="story220-requirement">当前不可行：${escapeHtml(choice.disabledReason)}</small>` : ""}
              ${renderOutcomePreview(choice)}
            </span>
          </button>
        `
      )
      .join("");

    el["event-choices"].querySelectorAll("[data-choice-index]").forEach((button) => {
      button.addEventListener("click", () => resolveEvent(Number(button.dataset.choiceIndex)));
    });
  }

  function resolveEvent(choiceIndex) {
    if (!state || state.eventResolved || state.ended) return;
    const event = getCurrentEvent();
    const choice = event?.choices[choiceIndex];
    if (!choice || choice.disabledReason) return;
    if (event.story220 && state.story220?.decisions?.[event.id]) return;
    if (event.story220 && state.appliedReceipts.includes(window.XianScenario220Story.decisionReceipt(state, event.id))) return;

    const before = captureOutcomeState();
    operationDepth += 1;
    state.operationSequence += 1;
    state.eventResolved = true;
    const deltaText = applyPackage(choice);
    if (event.story220) window.XianScenario220Story.record(state, event, choice, before);
    document.dispatchEvent(new CustomEvent("xian:decision-resolved", { detail: {
      eventId: event.id,
      id: `decision:${state.createdAt}:${state.turn}:${event.id}`,
      eventTitle: event.title,
      choiceIndex,
      storyManaged: event.story220 === true,
      choiceLabel: choice.label,
      chronicle: choice.chronicle,
      relations: { ...(choice.relations || {}) },
      effects: { ...(choice.effects || {}) },
      hidden: { ...(choice.hidden || {}) },
      turn: state.turn,
      date: formatReignDate(state.year, state.month),
      createdAt: state.createdAt,
    } }));
    state.eventResolved = true;
    state.recentEventIds.push(event.id);
    state.recentEventIds = state.recentEventIds.slice(-4);
    addChronicle(formatReignDate(state.year, state.month), choice.chronicle);
    addReport(event.title, `${choice.chronicle}${deltaText ? `｜${deltaText}` : ""}`, "decision", {
      choiceLabel: choice.label,
      outcome: buildActionOutcome(before, choice, "decision"),
    });
    showToast("本月奏报已裁决。", "success");
    checkImmediateEnding();
    operationDepth -= 1;
    saveGame(true);
    renderAll();
  }

  function applyPackage(pkg, trackSettlement = true) {
    const beforeSettlement = settlementLedger && trackSettlement ? window.XianMonthlySafety.snapshot(state) : null;
    const actualChanges = [];
    if (pkg.effects) {
      Object.entries(pkg.effects).forEach(([key, delta]) => {
        const before = state.stats[key];
        state.stats[key] = clamp(before + delta, 0, 100);
        const actual = Math.round(state.stats[key] - before);
        if (actual !== 0) actualChanges.push(`${DATA.statMeta[key]?.name || key}${formatSigned(actual)}`);
      });
    }

    if (pkg.hidden) {
      Object.entries(pkg.hidden).forEach(([key, delta]) => {
        state.hidden[key] = clamp((state.hidden[key] ?? 0) + delta, 0, 100);
      });
    }

    if (pkg.relations) {
      Object.entries(pkg.relations).forEach(([id, delta]) => {
        state.relations[id] = clamp((state.relations[id] ?? 50) + delta, 0, 100);
      });
    }

    if (beforeSettlement) window.XianMonthlySafety.recordSettlement(settlementLedger,
      pkg.settlementSource || settlementStage || "其他变化（未归类）", beforeSettlement, state);
    return actualChanges.join("，");
  }

  function renderReports() {
    if (state.reports.length === 0) {
      el["report-list"].innerHTML = '<p class="empty-state">尚无御前记录。</p>';
      return;
    }

    el["report-list"].innerHTML = state.reports
      .slice(0, MAX_REPORTS)
      .map(
        (report) => `
          <article class="report-item ${escapeHtml(report.type ?? "")}">
            <div>
              <strong>${escapeHtml(report.title)}</strong>
              <time>${escapeHtml(report.date)}</time>
            </div>
            <p>${escapeHtml(report.text)}</p>
          </article>
        `
      )
      .join("");
  }

  function renderAssessment() {
    const h = state.hidden;
    const lines = [
      { label: "忠汉网络", value: qualitative(h.loyalNetwork, [20, 45, 70], ["零散", "萌芽", "渐成", "广布"]) },
      { label: "泄密风险", value: qualitative(h.leakRisk, [20, 45, 70], ["低", "可控", "危险", "极高"]) },
      { label: "外部制衡", value: qualitative(h.externalBalance, [20, 45, 70], ["薄弱", "初现", "可用", "强势"]) },
      { label: "民间稳定", value: qualitative(h.peopleStability, [25, 50, 75], ["动荡", "不稳", "尚安", "安定"]) },
      { label: "南方退路", value: qualitative(h.escapeRoute, [15, 35, 60], ["全无", "传闻", "可议", "已备"]) },
    ];

    const guidance = buildStrategicGuidance();
    el["court-assessment"].innerHTML = `
      <div class="assessment-grid">
        ${lines
          .map(
            (item) => `<div><span>${item.label}</span><strong>${item.value}</strong></div>`
          )
          .join("")}
      </div>
      <p class="strategic-guidance">${escapeHtml(guidance)}</p>
    `;
  }

  function buildStrategicGuidance() {
    const s = state.stats;
    if (s.caoAlert >= 82) return "司空府戒备已近极限。宜先降温、清理密线或提高宫廷安全。";
    if (s.security <= 28) return "宫禁松动，任何秘密行动都可能反噬。应先处理宿卫与内廷。";
    if (s.treasury <= 22) return "国库难以支撑赏赐和赈济。可寻求贡赋、削减仪典或与外镇交换资源。";
    if (s.authority <= 28) return "诏令执行力不足。可整顿尚书台、举行朝会或用官爵换取百官支持。";
    if (state.hidden.leakRisk >= 65) return "宫中耳目复杂，密诏与联络行动极易泄露。";
    if (s.prestige >= 75 && state.hidden.externalBalance >= 45)
      return "汉室名分与外部制衡已有基础，可尝试争取更高的制度性权力。";
    return "当前尚可周旋。避免单项数值过度攀升，尤其要在皇权与曹氏警戒之间保持余地。";
  }

  function renderChroniclePreview() {
    const latest = state.chronicle.slice(-4).reverse();
    el["chronicle-preview"].innerHTML = latest
      .map(
        (entry) => `
          <article class="chronicle-entry">
            <time>${escapeHtml(entry.date)}</time>
            <p>${escapeHtml(entry.text)}</p>
          </article>
        `
      )
      .join("");
  }

  function renderDangerBanner() {
    const warnings = [];
    if (state.stats.caoAlert >= 85) warnings.push("曹氏警戒已进入危险区：减少密令与扩权，先安抚外府");
    if (state.stats.security <= 20) warnings.push("宫廷安全濒临崩溃：优先整饬宫门与宿卫");
    if (state.hidden.leakRisk >= 75) warnings.push("密线极可能泄露：暂停联络并清理耳目");
    if (state.stats.treasury <= 12) warnings.push("国库将尽：可在常用行动中筹措钱粮，避免继续赏赐与赈济");
    if (state.stats.prestige <= 15) warnings.push("天下将弃汉廷：通过朝仪、赈济或外交恢复威望");

    if (warnings.length === 0) {
      el["danger-banner"].classList.add("hidden");
      return;
    }

    el["danger-banner"].textContent = `警讯：${warnings.join("；")}。`;
    el["danger-banner"].classList.remove("hidden");
  }

  function updateControls() {
    const noActions = state.actionPoints <= 0 || state.ended || state.monthlySettledTurn >= state.turn;
    el["issue-decree-btn"].disabled = noActions || !state.eventResolved;
    el["decree-input"].disabled = state.ended;
    el["action-grid"].querySelectorAll(".action-button").forEach((button) => {
      button.disabled = noActions || !state.eventResolved;
    });
    el["end-turn-btn"].disabled = !state.eventResolved || state.ended;
    const short = window.XianShortChallenges?.getActiveStatus?.(state);
    el["end-turn-btn"].textContent = state.turn >= getDeadline() ? (short ? "完成短局结算" : "完成终局结算") : "结束本月";
  }

  function openAction(actionId, fields = {}) {
    if (!canAct()) return;
    const handlers = {
      audience: openAudienceModal,
      appointment: openAppointmentModal,
      secret: openSecretModal,
      revenue: openRevenueModal,
      relief: openReliefModal,
      ritual: openRitualModal,
      appease: openAppeaseModal,
      regional: openRegionalModal,
    };
    handlers[actionId]?.();
    for (const [name, value] of Object.entries(fields)) {
      if (name.startsWith("modal-")) { const input = document.getElementById(name); if (input) input.value = value; }
      else el["modal-body"].querySelectorAll(`input[name="${name}"]`).forEach(input => { input.checked = input.value === value; });
    }
    refreshActionPreviews(actionId);
    el["modal-body"].onchange = () => refreshActionPreviews(actionId);
  }

  function refreshActionPreviews(actionId) {
    const fields = {};
    el["modal-body"].querySelectorAll("select").forEach(input => { fields[input.id] = input.value; });
    el["modal-body"].querySelectorAll('input[type="radio"]').forEach(input => {
      const plan = window.XianActionPlans.build(actionId, { ...fields, [input.name]: input.value }, state);
      const container = input.closest("label")?.querySelector("span");
      if (!plan || !container) return;
      container.querySelectorAll(".outcome-preview, .action-rule-note").forEach(item => item.remove());
      container.insertAdjacentHTML("beforeend", renderOutcomePreview(plan, Object.entries(plan.relations).map(([id,value]) => `${getCharacter(id)?.name || id}关系 ${formatSigned(value)}`))
        + `<small class="action-rule-note">${escapeHtml(plan.purpose || "")} ${escapeHtml(plan.repetition?.reason || "本次完整收益")}${plan.advice ? ` 主议：${escapeHtml(plan.advice.description)}；剩余 ${plan.advice.remaining} 次。` : ""}${plan.affordable ? "" : ` 国库尚缺 ${Math.max(0, plan.cost - state.stats.treasury)}。`}</small>`);
    });
  }

  function openRecommendedAction(recommendation = getRecommendedCommonAction()) {
    if (recommendation.actionId === "end") return requestEndTurn();
    if (!canAct()) return false;
    const plan = recommendation.fields && window.XianActionPlans.build(recommendation.actionId, recommendation.fields, state);
    openAction(recommendation.actionId, plan?.fields || {});
    if (plan) {
      const note = document.createElement("div"); note.className = "recommended-plan-note";
      note.innerHTML = `<strong>建议方案：${escapeHtml(plan.label)}</strong><p>${escapeHtml(recommendation.benefit || recommendation.reason)}</p>${recommendation.cost ? `<p>代价：${escapeHtml(recommendation.cost)}</p>` : ""}<details><summary>详细依据与数值</summary><p>${escapeHtml(recommendation.reason)}</p>${renderOutcomePreview(plan)}</details><small>可修改方案，确认后才消耗行动。</small>`;
      el["modal-body"].prepend(note);
    }
    return true;
  }

  function actionComparisonSignature() {
    return JSON.stringify([state?.createdAt, state?.turn, state?.actionPoints, state?.stats, state?.hidden, state?.relations, state?.monthlySettledTurn, state?.ended]);
  }

  function openActionComparison() {
    if (window.__xianFullSaveImporting) return false;
    const comparison = window.XianCommandCenter?.compareActions?.(state);
    if (!comparison?.available) { showToast(comparison?.reason || "当前无法比较方案。", "warning"); return false; }
    const signature = actionComparisonSignature();
    const signed = value => `${value > 0 ? "+" : ""}${Math.round(value * 100) / 100}`;
    const goalMargin = check => {
      const margin = Math.min(check.min == null ? Infinity : check.after - check.min, check.max == null ? Infinity : check.max - check.after);
      const value = Math.round(Math.abs(margin) * 100) / 100;
      return Number.isFinite(margin) ? margin >= 0 ? `余量 ${value}` : `尚差 ${value}` : "目标边界未记录";
    };
    openModal({ title: "行动方案比较", wide: true, confirmText: "返回理政", cancelHidden: true, onConfirm: closeModal,
      body: `<div class="action-comparison"><p>打开、比较和返回均不花资源。选定后进入原行动窗口，确认才施行；选择守成会先打开月末预检。</p>
        ${comparison.choices.map((choice, index) => `<article class="${choice.recommended ? "recommended" : ""}"><span>${choice.recommended ? "当前建议" : choice.actionId === "end" ? "守成基准" : "另一种取舍"}</span><h3>${escapeHtml(choice.label)}</h3><p class="comparison-benefit">主要收益：${escapeHtml(choice.benefit)}</p><p class="comparison-cost">代价：${escapeHtml(choice.cost)}</p>
          ${choice.checks.length ? `<p>固定结算后预计 ${choice.checks.filter(check => check.afterPassed).length}/${choice.checks.length} 项目标达标，终月仍须核验。</p>` : ""}
          ${choice.checks.length ? `<ul class="comparison-goals">${choice.checks.map(check => `<li class="${check.afterPassed ? "safe" : "risk"}"><strong>${escapeHtml(check.label)}</strong><span>固定月末后预计 ${check.after} · ${goalMargin(check)}</span></li>`).join("")}</ul>` : ""}
          ${choice.leak ? `<p class="comparison-risk">泄密检验约 ${Math.round(choice.leak.chance * 1000) / 10}%；若触发，安全额外 −${choice.leak.securityLoss}、警戒额外 +${choice.leak.alertGain}。</p>` : ""}
          <details><summary>查看完整数值与人物关系</summary><table><thead><tr><th>项目</th><th>当前</th><th>行动后</th><th>固定月末后</th><th>比守成</th></tr></thead><tbody>${choice.changes.map(row => `<tr><th>${escapeHtml(row.name)}</th><td>${row.before}</td><td>${row.immediate}</td><td>${row.fixed}</td><td>${signed(row.versusGuard)}</td></tr>`).join("")}</tbody></table>
          ${choice.relations.length ? `<p>人物关系：${choice.relations.map(item => `${escapeHtml(item.name)} ${signed(item.delta)}`).join(" · ")}</p>` : ""}
          </details>
          <button type="button" data-compare-choice="${index}">${escapeHtml(choice.label)} · ${choice.actionId === "end" ? "查看预检" : "选此方案"}</button></article>`).join("")}
        ${comparison.choices.filter(choice => choice.actionId !== "end" && !choice.recommended).length === 0 ? "<p>当前没有筛出具有不同数值取舍的其他候选，仍可在常用行动中自行选择。</p>" : ""}<p class="comparison-note">${escapeHtml(comparison.note)}</p></div>` });
    el["modal-body"].querySelectorAll("[data-compare-choice]").forEach(button => button.addEventListener("click", () => {
      if (signature !== actionComparisonSignature()) { showToast("局势已变化，请核对重新生成的方案。", "warning"); return openActionComparison(); }
      const choice = comparison.choices[Number(button.dataset.compareChoice)];
      if (!choice) return;
      closeModal();
      if (choice.actionId === "end") requestEndTurn();
      else openRecommendedAction({ ...choice, reason: comparison.note });
    }));
    return true;
  }

  function canAct() {
    if (window.__xianFullSaveImporting) return false;
    if (!state || state.ended) return false;
    if (state.monthlySettledTurn >= state.turn) {
      showToast("本月已经结算，请完成月末核验。", "warning");
      return false;
    }
    if (!state.eventResolved) {
      showToast("请先裁决本月奏报。", "warning");
      return false;
    }
    if (state.actionPoints <= 0) {
      showToast("本月行动次数已用尽。", "warning");
      return false;
    }
    return true;
  }

  function openAudienceModal() {
    const people = currentCharacters("audience");
    openModal({
      title: "召见人物",
      body: `
        <p class="modal-note">召见用途随政治身份变化：旧臣争官心、掌权集团换安全、外镇争制衡；同月国家收益共用次数，人物关系单独计次。</p>
        <label class="field-label">召见对象</label>
        <select id="modal-character-select" class="modal-select">
          ${people.map((p) => `<option value="${escapeHtml(p.id)}">${p.name}｜${p.title}</option>`).join("")}
        </select>
        <label class="field-label">召见方式</label>
        <div class="option-cards">
          <label><input type="radio" name="audience-mode" value="public" checked><span><strong>公开召见</strong>${renderOutcomePreview({ effects: { authority: 2, officials: 2 } }, ["关系 +4", "对象身份会调整结果"])}</span></label>
          <label><input type="radio" name="audience-mode" value="private"><span><strong>私下召见</strong>${renderOutcomePreview({ effects: { security: -1, caoAlert: 2 }, hidden: { leakRisk: 2 } }, ["关系 +7", "对象身份会调整结果"])}</span></label>
        </div>
      `,
      confirmText: "下令召见",
      onConfirm: () => {
        const targetId = document.getElementById("modal-character-select").value;
        const mode = document.querySelector('input[name="audience-mode"]:checked').value;
        performAudience(targetId, mode);
      },
    });
  }

  function performAudience(targetId, mode) {
    const character = getCharacter(targetId); if (!character) return;
    executeActionPlan("audience", { "modal-character-select": targetId, "audience-mode": mode }, {
      title: `召见${character.name}`,
      text: `${mode === "public" ? "天子于朝堂召见" : "天子于内廷密召"}${character.name}。${getCharacterAdvice(character)}`,
      chronicle: `${mode === "public" ? "公开召见" : "私下召见"}${character.name}，君臣有所商议。`,
    });
  }

  function openAppointmentModal() {
    const people = currentCharacters("appointment");
    openModal({
      title: "任免封赏",
      body: `
        <p class="modal-note">官爵是汉廷仍可支配的稀缺政治资源。过度封赏会使官爵贬值。</p>
        <label class="field-label">对象</label>
        <select id="modal-character-select" class="modal-select">
          ${people.map((p) => `<option value="${escapeHtml(p.id)}">${p.name}｜${p.title}</option>`).join("")}
        </select>
        <label class="field-label">方式</label>
        <select id="modal-appointment-type" class="modal-select">
          <option value="praise">下诏褒奖（稳妥）</option>
          <option value="office">加授官职（强化关系）</option>
          <option value="title">赐爵增秩（影响最大）</option>
        </select>
        <div class="outcome-summary-list">
          <p><strong>下诏褒奖</strong>${renderOutcomePreview({ effects: { authority: 2, prestige: 2, treasury: -1, caoAlert: 1 } }, ["关系 +5"])}</p>
          <p><strong>加授官职</strong>${renderOutcomePreview({ effects: { authority: 4, officials: 2, treasury: -3, caoAlert: 4 } }, ["关系 +9"])}</p>
          <p><strong>赐爵增秩</strong>${renderOutcomePreview({ effects: { prestige: 4, authority: 3, treasury: -5, caoAlert: 6 } }, ["关系 +13", "对象身份会调整警戒"])}</p>
        </div>
      `,
      confirmText: "颁下任命",
      onConfirm: () => {
        const targetId = document.getElementById("modal-character-select").value;
        const type = document.getElementById("modal-appointment-type").value;
        performAppointment(targetId, type);
      },
    });
  }

  function performAppointment(targetId, type) {
    const character = getCharacter(targetId); if (!character) return;
    executeActionPlan("appointment", { "modal-character-select": targetId, "modal-appointment-type": type }, {
      title: `封赏${character.name}`,
      text: `朝廷对${character.name}${type === "praise" ? "下诏褒奖" : type === "office" ? "加授官职" : "赐爵增秩"}。官爵换来了支持，也引起各方重新估量。`,
      chronicle: `天子${type === "praise" ? "褒奖" : type === "office" ? "加官于" : "赐爵于"}${character.name}。`,
    });
  }

  function openSecretModal() {
    const people = currentCharacters("secret");
    openModal({
      title: "密令联络",
      body: `
        <p class="modal-note danger-note">密令可以改变格局，也最容易导致宫廷灾难。泄密风险会在每月结算时接受检验。</p>
        <label class="field-label">联络对象</label>
        <select id="modal-character-select" class="modal-select">
          ${people.map((p) => `<option value="${escapeHtml(p.id)}">${p.name}｜${p.title}</option>`).join("")}
        </select>
        <label class="field-label">密令目标</label>
        <select id="modal-secret-type" class="modal-select">
          <option value="intelligence">建立情报线</option>
          <option value="support">争取关键时刻支持</option>
          <option value="escape">筹备安全退路</option>
        </select>
        <div class="outcome-summary-list danger-list">
          <p><strong>建立情报线</strong>${renderOutcomePreview({ effects: { security: -3, caoAlert: 7 }, hidden: { loyalNetwork: 9, leakRisk: 9 } }, ["关系 +7"])}</p>
          <p><strong>争取支持</strong>${renderOutcomePreview({ effects: { security: -3, caoAlert: 7, authority: 2 }, hidden: { loyalNetwork: 11, leakRisk: 11 } }, ["关系 +7"])}</p>
          <p><strong>筹备退路</strong>${renderOutcomePreview({ effects: { security: -4, caoAlert: 7 }, hidden: { loyalNetwork: 7, leakRisk: 8, escapeRoute: 9, externalBalance: 3 } }, ["关系 +7", "外镇对象会额外提高制衡与警戒"])}</p>
        </div>
      `,
      confirmText: "发出密令",
      onConfirm: () => {
        const targetId = document.getElementById("modal-character-select").value;
        const type = document.getElementById("modal-secret-type").value;
        performSecret(targetId, type);
      },
    });
  }

  function performSecret(targetId, type) {
    const character = getCharacter(targetId); if (!character) return;
    executeActionPlan("secret", { "modal-character-select": targetId, "modal-secret-type": type }, {
      title: `密联${character.name}`,
      text: `一封不署名的密令经数重转手送往${character.name}处。宫中没有留下正式文书，但耳目未必全无所觉。`,
      chronicle: `宫中暗中联络${character.name}，所议不载于尚书台。`,
    });
  }

  function buildTreasuryActionPackage(method, currentTreasury = 50) {
    const summaries = {
      audit: "少办非急仪典，清点重复支给，以节流补充国库。",
      tribute: "命尚书台催收拖欠贡赋，钱粮较多，却会加重地方负担。",
      borrow: "由司空府先拨粮帛解急，朝廷因此更加依赖外府。",
    };
    const chosen = Object.hasOwn(summaries, method) ? method : "audit";
    const plan = window.XianActionPlans.build("revenue", { "revenue-method": chosen }, { stats: { treasury: Number(currentTreasury || 0) } });
    return { method: chosen, emergencyBonus: Number(currentTreasury || 0) <= 18 ? 2 : 0, label: plan.label,
      summary: summaries[chosen], effects: plan.effects, hidden: plan.hidden };
  }

  function openRevenueModal() {
    const emergency = state.stats.treasury <= 18;
    const bonusText = emergency ? '<p class="modal-note">国库已经告急，本次各方案额外获得 <strong>国库 +2</strong> 的救急清算收益。</p>' : "";
    openModal({
      title: "筹措钱粮",
      body: `
        <p class="modal-note">朝廷没有无代价的钱粮。选择一条筹措路线，本次会消耗一次御前行动。</p>
        ${bonusText}
        <div class="option-cards">
          <label><input type="radio" name="revenue-method" value="audit" checked><span><strong>核减宫中冗费</strong>${renderOutcomePreview(buildTreasuryActionPackage("audit", state.stats.treasury))}</span></label>
          <label><input type="radio" name="revenue-method" value="tribute"><span><strong>催办州郡贡赋</strong>${renderOutcomePreview(buildTreasuryActionPackage("tribute", state.stats.treasury))}</span></label>
          <label><input type="radio" name="revenue-method" value="borrow"><span><strong>向司空府借调</strong>${renderOutcomePreview(buildTreasuryActionPackage("borrow", state.stats.treasury))}</span></label>
        </div>
      `,
      confirmText: "施行筹措",
      onConfirm: () => {
        const method = document.querySelector('input[name="revenue-method"]:checked').value;
        performRevenue(method);
      },
    });
  }

  function performRevenue(method) {
    const pkg = buildTreasuryActionPackage(method, state.stats.treasury);
    executeActionPlan("revenue", { "revenue-method": pkg.method }, {
      title: pkg.label,
      text: `${pkg.summary}${pkg.emergencyBonus ? " 国库告急，尚书台同时变卖闲置器物，补足部分缺口。" : ""}`,
      chronicle: `朝廷${pkg.label}，以济当月用度。`,
    });
  }

  function openReliefModal() {
    const efficiency = clamp((state.stats.authority + state.stats.officials) / 160, 0.45, 1.15);
    openModal({
      title: "赈济减赋",
      body: `
        <p class="modal-note">选择赈济规模。执行率会受到当前皇权与百官支持影响。</p>
        <div class="option-cards">
          <label><input type="radio" name="relief-level" value="small" checked><span><strong>局部赈济</strong>${renderOutcomePreview({ effects: { treasury: -4, prestige: Math.round(3 * efficiency), officials: 1, caoAlert: 1 }, hidden: { peopleStability: Math.round(4 * efficiency) } })}</span></label>
          <label><input type="radio" name="relief-level" value="medium"><span><strong>州郡减赋</strong>${renderOutcomePreview({ effects: { treasury: -8, prestige: Math.round(6 * efficiency), officials: 3, caoAlert: 1 }, hidden: { peopleStability: Math.round(8 * efficiency) } })}</span></label>
          <label><input type="radio" name="relief-level" value="large"><span><strong>大开仓廪</strong>${renderOutcomePreview({ effects: { treasury: -13, prestige: Math.round(10 * efficiency), officials: 4, caoAlert: 3 }, hidden: { peopleStability: Math.round(13 * efficiency) } })}</span></label>
        </div>
      `,
      confirmText: "施行赈济",
      onConfirm: () => {
        const level = document.querySelector('input[name="relief-level"]:checked').value;
        performRelief(level);
      },
    });
  }

  function performRelief(level) {
    const plan = window.XianActionPlans.build("relief", { "relief-level": level }, state); if (!plan) return;
    const efficiency = clamp((state.stats.authority + state.stats.officials) / 160, 0.45, 1.15);
    executeActionPlan("relief", plan.fields, { title: plan.label,
      text: `朝廷下诏${plan.label}。依当前执行力，约有${Math.round(efficiency * 100)}%的政令能够落实到地方。`,
      chronicle: `天子施行${plan.label}，以安流民与灾户。`,
    });
  }

  function openRitualModal() {
    openModal({
      title: "整饬朝仪",
      body: `
        <p class="modal-note">礼制不会直接产生军队，却能提醒天下：官爵、讨伐与秩序仍需来自汉廷。</p>
        <div class="option-cards">
          <label><input type="radio" name="ritual-type" value="court" checked><span><strong>恢复大朝会</strong>${renderOutcomePreview({ effects: { authority: 5, officials: 4, treasury: -4, caoAlert: 3 } })}</span></label>
          <label><input type="radio" name="ritual-type" value="temple"><span><strong>祭告宗庙</strong>${renderOutcomePreview({ effects: { prestige: 7, authority: 3, treasury: -5, caoAlert: 2 } })}</span></label>
          <label><input type="radio" name="ritual-type" value="lecture"><span><strong>开设经筵</strong>${renderOutcomePreview({ effects: { officials: 6, authority: 3, treasury: -3, caoAlert: 2 } })}</span></label>
        </div>
      `,
      confirmText: "举行仪典",
      onConfirm: () => performRitual(document.querySelector('input[name="ritual-type"]:checked').value),
    });
  }

  function performRitual(type) {
    const plan = window.XianActionPlans.build("ritual", { "ritual-type": type }, state); if (!plan) return;
    executeActionPlan("ritual", plan.fields, { title: plan.label,
      text: `${plan.label}依汉家旧制举行。礼仪本身不能改变兵权，却让百官与天下再次看见朝廷。`,
      chronicle: `朝廷${plan.label}，汉家礼制稍复。`,
    });
  }

  function openAppeaseModal() {
    openModal({
      title: "安抚曹氏",
      body: `
        <p class="modal-note">降低曹氏警戒能换取时间，但让步太多会削弱皇权。</p>
        <div class="option-cards">
          <label><input type="radio" name="appease-type" value="praise" checked><span><strong>公开褒奖</strong>${renderOutcomePreview({ effects: { caoAlert: -7, prestige: 1, authority: -1 } }, ["当前掌权代表关系 +6"])}</span></label>
          <label><input type="radio" name="appease-type" value="military"><span><strong>暂授军务便宜</strong>${renderOutcomePreview({ effects: { caoAlert: -11, security: 6, authority: -6 } }, ["当前掌权代表关系 +8"])}</span></label>
          <label><input type="radio" name="appease-type" value="banquet"><span><strong>赐宴修好</strong>${renderOutcomePreview({ effects: { caoAlert: -8, security: 3, treasury: -5, officials: 1 } }, ["当前掌权代表关系 +7"])}</span></label>
        </div>
      `,
      confirmText: "施行安抚",
      onConfirm: () => performAppease(document.querySelector('input[name="appease-type"]:checked').value),
    });
  }

  function performAppease(type) {
    const plan = window.XianActionPlans.build("appease", { "appease-type": type }, state); if (!plan) return;
    executeActionPlan("appease", plan.fields, { title: plan.label,
      text: `${plan.label}。司空府表面接受天子善意，旧臣则重新评估你的真实意图。`,
      chronicle: `天子${plan.label}，许都君臣关系暂缓。`,
    });
  }

  function openRegionalModal() {
    const people = currentCharacters("regional");
    openModal({
      title: "结交外镇",
      body: `
        <p class="modal-note">以诏书、官爵或使者建立外部制衡。曹氏通常会关注此类往来。</p>
        <label class="field-label">外镇对象</label>
        <select id="modal-character-select" class="modal-select">
          ${people.map((p) => `<option value="${escapeHtml(p.id)}">${p.name}｜${p.title}</option>`).join("")}
        </select>
        <label class="field-label">交涉方式</label>
        <div class="option-cards">
          <label><input type="radio" name="regional-type" value="edict" checked><span><strong>颁诏慰劳</strong>${renderOutcomePreview({ effects: { prestige: 3, authority: 1, caoAlert: 3, treasury: -1 }, hidden: { externalBalance: 4 } }, ["关系 +6"])}</span></label>
          <label><input type="radio" name="regional-type" value="envoy"><span><strong>派遣密使</strong>${renderOutcomePreview({ effects: { security: -2, caoAlert: 7, treasury: -3 }, hidden: { externalBalance: 8, leakRisk: 5 } }, ["关系 +9"])}</span></label>
          <label><input type="radio" name="regional-type" value="tribute"><span><strong>以官爵换取贡赋</strong>${renderOutcomePreview({ effects: { treasury: 7, authority: -1, prestige: 2, caoAlert: 5 }, hidden: { externalBalance: 5 } }, ["关系 +7"])}</span></label>
        </div>
      `,
      confirmText: "派出使者",
      onConfirm: () => {
        const targetId = document.getElementById("modal-character-select").value;
        const type = document.querySelector('input[name="regional-type"]:checked').value;
        performRegional(targetId, type);
      },
    });
  }

  function performRegional(targetId, type) {
    const character = getCharacter(targetId); if (!character) return;
    const plan = window.XianActionPlans.build("regional", { "modal-character-select": targetId, "regional-type": type }, state); if (!plan) return;
    const label = plan.label.split("·")[0];
    executeActionPlan("regional", plan.fields, { title: plan.label,
      text: `朝廷向${character.name}${label}。外镇对汉廷的态度有所变化，司空府也注意到使者往来。`,
      chronicle: `朝廷与${character.name}往来，以求外镇奉汉。`,
    });
  }

  function executeActionPlan(actionId, fields, narrative) {
    if (!canAct()) return false;
    const plan = window.XianActionPlans.build(actionId, fields, state);
    if (!plan) { showToast("当前人物或方案不可执行，请改选当前可用对象。", "warning"); return false; }
    if (!plan.affordable) { showToast("国库不足，无法施行此方案。", "error"); return false; }
    completeAction({ ...plan, ...narrative });
    closeModal();
    return true;
  }

  function issueFreeformEdict() {
    if (!canAct()) return;
    const text = el["decree-input"].value.trim();
    const preview = previewEdict(text);
    if (!preview.ok) {
      showToast(preview.reason, "warning");
      return;
    }
    const interpretation = preview.interpretation;
    const efficiency = calculateEdictEfficiency(interpretation);
    const result = buildEdictOutcome(text, interpretation, efficiency);
    state.edictsIssued += 1;
    state.decreeDraft = "";
    state.decreeWorkspaceOpen = false;
    el["decree-input"].value = "";
    completeAction(result);
  }

  function interpretEdict(text, gameState = state) {
    if (window.XianEdictRules) return window.XianEdictRules.analyze(text, undefined, gameState);
    const categories = [];
    const targets = [];
    const patterns = [
      ["relief", /(赈|救灾|灾民|流民|开仓|粮价|饥)/],
      ["tax", /(免税|减税|减赋|免赋|赋役)/],
      ["investigation", /(彻查|查办|御史|贪腐|侵吞|整顿吏治)/],
      ["military", /(练兵|整军|禁军|宿卫|军队|兵权|武备)/],
      ["ritual", /(宗庙|祭祀|朝仪|礼制|经筵|大朝会)/],
      ["secret", /(密诏|密令|秘密|暗中|心腹|衣带|联络)/],
      ["appointment", /(任命|加封|封爵|拜为|授官|罢免|黜)/],
      ["diplomacy", /(遣使|结盟|外援|牵制|贡赋|奉表)/],
      ["appease", /(安抚|嘉奖|褒奖|信任|赐宴|军务便宜)/],
    ];
    patterns.forEach(([category, regex]) => {
      if (regex.test(text)) categories.push(category);
    });

    DATA.characters.forEach((character) => {
      if (text.includes(character.name)) targets.push(character.id);
    });

    if (categories.length === 0) categories.push("generic");
    return { categories, targets };
  }

  function calculateEdictEfficiency(interpretation, gameState = state, variation = nextRandom()) {
    let score = 0.34 + gameState.stats.authority / 220 + gameState.stats.officials / 360;
    score -= Math.max(0, gameState.stats.caoAlert - 65) / 400;
    if (interpretation.categories.includes("secret")) score -= gameState.hidden.leakRisk / 500;
    if (interpretation.categories.includes("relief") || interpretation.categories.includes("tax")) {
      score += gameState.hidden.peopleStability < 40 ? 0.06 : 0;
    }
    return clamp(score + (variation - 0.5) * 0.12, 0.28, 0.94);
  }

  function previewEdict(text, gameState = state) {
    text = String(text || "").trim();
    const interpretation = interpretEdict(text, gameState);
    const reject = reason => ({ ok: false, reason, interpretation, actionCost: 1 });
    if (!gameState) return reject("请先开启或继续一局。");
    const targets = window.XianCharacterAvailability?.validateTargets(text, gameState);
    if (targets && !targets.ok) return reject(targets.reason);
    if (text.length < 4) return reject("圣旨内容过短，请写明对象和目的。");
    if (text.length > 600) return reject("本版圣旨最多 600 字，请删减后再复核。");
    if (interpretation.blocked) return reject(interpretation.warnings.join(" ") || "请写明一项可以执行的正面政令。");
    const efficiency = calculateEdictEfficiency(interpretation, gameState, 0.5);
    const outcome = buildEdictOutcome(text, interpretation, efficiency, gameState);
    const treasuryCost = Math.max(0, -Number(outcome.effects.treasury || 0));
    let reason = "";
    if (gameState.ended) reason = "本局已经结束，请开启新局后拟旨。";
    else if (gameState.monthlySettledTurn >= gameState.turn) reason = "本月已经结算，请完成月末核验。";
    else if (gameState.eventResolved === false) reason = "请先裁决本月奏报，草稿可以保留。";
    else if (Number.isFinite(gameState.actionPoints) && gameState.actionPoints <= 0) reason = "本月行动次数已用尽，草稿可留待下月。";
    else if (gameState.stats.treasury < treasuryCost) reason = `国库不足：此旨需 ${treasuryCost}，当前仅 ${gameState.stats.treasury}；请先筹措钱粮或修改政令。`;
    return { ok: !reason, reason, interpretation, actionCost: 1, treasuryCost, outcome };
  }

  function buildEdictOutcome(originalText, interpretation, efficiency, gameState = state) {
    const effects = {};
    const hidden = {};
    const relations = {};
    const labels = [];

    const add = (target, key, value) => {
      target[key] = (target[key] || 0) + value;
    };

    interpretation.categories.forEach((category) => {
      switch (category) {
        case "relief":
          labels.push("赈济");
          add(effects, "treasury", -7);
          add(effects, "prestige", Math.round(7 * efficiency));
          add(hidden, "peopleStability", Math.round(8 * efficiency));
          break;
        case "tax":
          labels.push("减赋");
          add(effects, "treasury", -5);
          add(effects, "prestige", Math.round(5 * efficiency));
          add(hidden, "peopleStability", Math.round(6 * efficiency));
          break;
        case "investigation":
          labels.push("察吏");
          add(effects, "authority", Math.round(5 * efficiency));
          add(effects, "officials", efficiency >= 0.6 ? 2 : -2);
          add(effects, "caoAlert", 3);
          break;
        case "military":
          labels.push("整军");
          add(effects, "authority", Math.round(4 * efficiency));
          add(effects, "security", Math.round(4 * efficiency));
          add(effects, "caoAlert", 8);
          add(effects, "treasury", -5);
          break;
        case "ritual":
          labels.push("礼制");
          add(effects, "prestige", Math.round(6 * efficiency));
          add(effects, "authority", Math.round(3 * efficiency));
          add(effects, "treasury", -3);
          break;
        case "secret":
          labels.push("密令");
          add(hidden, "loyalNetwork", Math.round(8 * efficiency));
          add(hidden, "leakRisk", 8);
          add(effects, "caoAlert", 7);
          add(effects, "security", -3);
          break;
        case "appointment":
          labels.push("任官");
          add(effects, "authority", Math.round(4 * efficiency));
          add(effects, "officials", Math.round(4 * efficiency));
          add(effects, "caoAlert", 4);
          add(effects, "treasury", -2);
          break;
        case "diplomacy":
          labels.push("外交");
          add(effects, "prestige", Math.round(4 * efficiency));
          add(effects, "caoAlert", 5);
          add(hidden, "externalBalance", Math.round(7 * efficiency));
          break;
        case "appease":
          labels.push("安抚");
          add(effects, "caoAlert", -6);
          add(effects, "security", 3);
          add(effects, "authority", -2);
          break;
        default:
          labels.push("一般政令");
          add(effects, "authority", efficiency >= 0.62 ? 3 : 1);
          add(effects, "prestige", efficiency >= 0.7 ? 2 : 0);
          add(effects, "officials", efficiency < 0.45 ? -2 : 1);
      }
    });

    // 人物收益共用一份行动预算，罗列更多名字不会放大总收益。
    const targetCount = Math.max(1, interpretation.targets.length);
    interpretation.targets.forEach((targetId) => {
      const character = getCharacter(targetId);
      if (!character) return;
      const positive = interpretation.targetDisposition ? interpretation.targetDisposition[targetId] !== "punitive" : !/(罢免|黜|问罪|讨伐|斥责)/.test(originalText);
      relations[targetId] = positive ? Math.floor(5 * efficiency / targetCount) : -Math.ceil(7 * efficiency / targetCount);
      if (character.faction === "regional_lords") add(hidden, "externalBalance", positive ? 3 / targetCount : -2 / targetCount);
      if (targetId === "cao_cao") add(effects, "caoAlert", positive ? -3 / targetCount : 7 / targetCount);
    });

    const status = efficiency >= 0.76 ? "大部执行" : efficiency >= 0.55 ? "部分落实" : "层层折损";
    const targetNames = interpretation.targets.map((id) => getCharacter(id)?.name).filter(Boolean);
    const decreeQuote = originalText.length > 90 ? `${originalText.slice(0, 90)}……` : originalText;

    return {
      title: `圣旨·${labels.join("、")}`,
      text: `“${decreeQuote}” 尚书台将此诏解释为${labels.join("、")}政令，执行评估为${status}（${Math.round(
        efficiency * 100
      )}%）${targetNames.length ? `，涉及${targetNames.join("、")}` : ""}。`,
      chronicle: `天子下诏施行${labels.join("、")}之政，政令${status}。`,
      effects,
      hidden,
      relations,
      execution: { value: Math.round(efficiency * 100), source: "recorded" },
      edict: { categories: [...interpretation.categories], effectiveText: interpretation.effectiveText ?? originalText, targets: [...interpretation.targets] },
    };
  }

  function completeAction(pkg) {
    const receipt = pkg.receiptId;
    if (receipt && state?.appliedReceipts.includes(receipt)) return false;
    if (!canAct()) return;
    const budget = canAffordEffects(pkg.effects || {});
    if (!budget.ok) { showToast(budget.reason, "warning"); return false; }
    if (receipt) state.appliedReceipts.push(receipt);
    operationDepth += 1;
    state.operationSequence += 1;
    const operationId = `action-${state.createdAt}-${state.turn}-${state.totalActions + 1}`;
    if (pkg.repetition?.key) {
      if (state.actionRepetitions?.turn !== state.turn) state.actionRepetitions = { turn: state.turn, counts: {} };
      for (const key of new Set(pkg.repetition.keys || [pkg.repetition.key])) {
        const prior = key === pkg.repetition.key ? Math.max(Number(state.actionRepetitions.counts[key] || 0), Number(pkg.repetition.ordinal || 1) - 1) : Number(state.actionRepetitions.counts[key] || 0);
        state.actionRepetitions.counts[key] = prior + 1;
      }
    }
    window.XianCouncilAdvice?.consumeActionModifier?.(pkg, operationId, state);
    const before = captureOutcomeState();
    const deltaText = applyPackage(pkg);
    state.actionPoints -= 1;
    state.totalActions += 1;
    const report = addReport(pkg.title, `${pkg.text}${deltaText ? `｜${deltaText}` : ""}`, "action", {
      ...(pkg.edict ? { edict: pkg.edict } : {}),
      id: operationId,
      operationSequence: state.operationSequence, receiptId: receipt || null,
      repetition: pkg.repetition || null, advice: pkg.advice || null,
      outcome: buildActionOutcome(before, pkg, "action"),
    });
    addChronicle(formatReignDate(state.year, state.month), pkg.chronicle);
    showToast(`行动完成，尚可行动 ${state.actionPoints} 次。`, "success");
    checkImmediateEnding();
    if (pkg.causal !== false) {
      document.dispatchEvent(new CustomEvent("xian:external-action-completed", { detail: {
        id: operationId,
        actionId: pkg.actionId, targetId: pkg.targetId, type: pkg.type, tags: pkg.tags,
        title: pkg.title,
        text: pkg.text,
        effects: { ...(pkg.effects || {}) },
        hidden: { ...(pkg.hidden || {}) },
        relations: { ...(pkg.relations || {}) },
        turn: state.turn,
        createdAt: state.createdAt,
      } }));
      // Include synchronous replies and newly scheduled consequences, then persist the receipt.
      report.outcome = buildActionOutcome(before, pkg, "action");
    }
    operationDepth -= 1;
    saveGame(true);
    report.outcome = buildActionOutcome(before, pkg, "action");
    saveGame(true);
    renderAll();
    return true;
  }

  function collectFollowUps() {
    const pending = (state.causality?.pending || []).map(item => ({
      id: `cause:${item.id}`, title: item.source || "朝局回响", text: item.text || "后续局势仍待结算。", dueTurn: Number(item.dueTurn),
    }));
    const echoes = window.XianConsequenceEchoes?.getState?.()?.records || [];
    echoes.filter(item => item.status === "pending" && item.gameCreatedAt === state.createdAt).forEach(item => pending.push({
      id: `echo:${item.id}`, title: item.type === "promise" ? "承诺复核" : "人物回响",
      text: `“${item.choiceLabel || item.eventTitle || "御前裁决"}”将在后续月份得到回应。`, dueTurn: Number(item.dueTurn),
    }));
    return pending;
  }

  function captureOutcomeState() {
    return { stats: { ...state.stats }, hidden: { ...state.hidden }, relations: { ...state.relations },
      actionPoints: state.actionPoints, followUpIds: collectFollowUps().map(item => item.id) };
  }

  function buildActionOutcome(before, pkg, kind) {
    const changes = group => Object.entries(state[group]).flatMap(([key, after]) => {
      const start = Number(before[group][key] ?? after);
      const delta = Math.round((Number(after) - start) * 100) / 100;
      return delta ? [{ key, before: start, after: Number(after), delta }] : [];
    });
    return {
      kind, actionPointsSpent: Math.max(0, before.actionPoints - state.actionPoints),
      stats: changes("stats"), hidden: changes("hidden"), relations: changes("relations"),
      execution: pkg.execution || null,
      followUps: collectFollowUps().filter(item => !before.followUpIds.includes(item.id)).slice(0, 6),
    };
  }

  function preflightSignature() {
    const core = { ...state };
    delete core.updatedAt;
    return JSON.stringify([core, window.XianQuarterlyAgenda?.getState?.() || null]);
  }

  function requestEndTurn() {
    if (window.__xianFullSaveImporting) return;
    if (!state || state.ended) return;
    if (!state.eventResolved) return showToast("请先裁决本月奏报。", "warning");
    const short = window.XianShortChallenges?.getActiveStatus?.(state);
    const preview = window.XianMonthlySafety.preview(state, short?.checks || []);
    const signature = preflightSignature();
    const names = { ...Object.fromEntries(Object.entries(DATA.statMeta).map(([key, meta]) => [key, meta.name])),
      leakRisk: "泄密风险", loyalNetwork: "忠汉网络" };
    const rows = [["stats", preview.fixed.effects], ["hidden", preview.fixed.hidden]].flatMap(([kind, changes]) =>
      Object.entries(changes).map(([key]) => `<tr><th scope="row">${escapeHtml(names[key] || key)}</th><td>${Math.round(state[kind][key])}</td><td>${Math.round(preview.projected[kind][key])}</td></tr>`)).join("");
    const quarterly = window.XianQuarterlyAgenda?.getState?.();
    const hasQuarter = quarterly?.gameCreatedAt === state.createdAt && quarterly.active;
    const quarterText = hasQuarter ? `<section><h3>本季御题${state.turn >= quarterly.active.endTurn ? " · 本月核验" : ""}</h3><p>当前进度 ${Math.round(window.XianQuarterlyAgenda.calculateProgress(state))}% → 固定结算后 ${Math.round(window.XianQuarterlyAgenda.calculateProgress(preview.projected))}%。季度奖惩另行结算。</p></section>` : "";
    const goalText = short ? `<section><h3>${escapeHtml(short.name)} · ${state.turn >= short.duration ? "本月完成短局，按实际终值评分" : `还余 ${short.duration - state.turn + 1} 个月`}</h3>
      <ul class="preflight-goals">${preview.checks.map(check => `<li class="${check.afterPassed ? "safe" : "risk"}"><strong>${escapeHtml(check.label)}</strong><span>${Math.round(check.value)} → 预计 ${Math.round(check.after)} · ${check.afterPassed ? "固定结算后达到" : `还差 ${Math.ceil(check.gap)}`}${check.passed && !check.afterPassed ? "，原已达标，月末将跌出" : ""}</span></li>`).join("")}</ul></section>` : "";
    const randomText = preview.leak ? `泄密检验概率约 ${Math.round(preview.leak.chance * 100)}%；若触发，安全额外 −${preview.leak.securityLoss}、警戒额外 +${preview.leak.alertGain}。未触发时泄密风险再 −1，触发时再 −8。` : "固定结算已完成，后续系统核验仍可能改变终值。";
    openModal({ title: "月末结算预检", wide: true, confirmText: state.turn >= getDeadline() ? "确认结算并核验终局" : "确认结束本月",
      body: `<div class="month-preflight"><p class="modal-note">仅供核对。打开或返回预检不扣行动、钱粮，也不推进随机序列。</p>
        <section><h3>固定用度与守成</h3><p>${preview.settled ? "本月固定结算已完成，不再重复扣款。" : `日常用度：国库 −1。余下 ${preview.unusedActions} 次行动守成：安全 +${preview.unusedActions}，泄密风险 −${preview.unusedActions}（均受 0–100 上限限制）。`}</p>
        ${rows ? `<table><thead><tr><th>项目</th><th>当前</th><th>固定结算后</th></tr></thead><tbody>${rows}</tbody></table>` : ""}
        <p>${escapeHtml(preview.fixed.notes.join("；"))}</p></section>${goalText}${quarterText}
        <section class="preflight-risk"><h3>仍未确定的风险与回报</h3><p>${escapeHtml(randomText)}</p><p>军团、地方回报和季度奖惩仍会改变终值；上表不保证最终成绩。</p></section></div>`,
      onConfirm: () => {
        if (signature !== preflightSignature()) {
          showToast("局势已变化，已重新生成预检，请再核对一次。", "warning");
          return requestEndTurn();
        }
        closeModal();
        runSettlementInFrames();
      },
    });
  }

  function settlementPhase(source, callback) {
    const previous = settlementStage; settlementStage = source;
    try { return callback(); } finally { settlementStage = previous; }
  }

  function settleScenario220Story(finalMonth = false) {
    return window.XianScenario220Story?.settle(state, (pkg, title, text) => {
      const changes = applyPackage({ ...pkg, settlementSource: `延康主线 · ${title}` });
      addReport(title, `${text}${changes ? `｜${changes}` : ""}`, "decision");
      addChronicle(formatReignDate(state.year, state.month), `延康后续·${title}：${text}`);
    }, finalMonth);
  }

  function finalizeSettlement() {
    if (!settlementLedger) return;
    const ledger = settlementLedger;
    state.lastSettlement = window.XianMonthlySafety.finishSettlement(ledger, state);
    const before = { ...JSON.parse(JSON.stringify(state)), stats: { ...ledger.before.stats }, hidden: { ...ledger.before.hidden }, reports: ledger.reportsBefore || state.reports };
    delete before.pendingSettlement;
    delete state.pendingSettlement;
    settlementLedger = null;
    document.dispatchEvent(new CustomEvent("xian:settlement-completed", { detail: {
      before, after: JSON.parse(JSON.stringify(state)), settlement: JSON.parse(JSON.stringify(state.lastSettlement)),
    } }));
  }

  function canSettleMonth() {
    if (window.__xianFullSaveImporting || !state || state.ended) return false;
    if (!state.eventResolved) { showToast("请先裁决本月奏报。", "warning"); return false; }
    return true;
  }

  // 月末结算的全部步骤。每个 yield 是一个可以让出主线程的安全点：其前一阶段已经提交，
  // 产出值是下一阶段的名称。endTurn 同步跑完全部步骤；界面入口则逐帧推进，避免长时间冻结。
  function* settlementSteps() {
    const short = window.XianShortChallenges?.getActiveStatus?.(state);
    settlementLedger = state.pendingSettlement?.gameCreatedAt === state.createdAt && state.pendingSettlement.turn === state.turn
      ? state.pendingSettlement : window.XianMonthlySafety.beginSettlement(state, short?.checks || []);
    state.pendingSettlement = settlementLedger;
    try {
      if (state.monthlySettledTurn < state.turn) {
        settlementPhase("旧事与地方回响", () => document.dispatchEvent(new CustomEvent("xian:before-month-end", { detail: { turn: state.turn, createdAt: state.createdAt } })));
        if (state.ended) return;
        yield "固定用度与泄密检验";
        applyMonthlyDynamics();
        if (checkImmediateEnding()) return;
        state.monthlySettledTurn = state.turn;
        settlementPhase("月末即时反馈", () => saveGame(true));
      }
      yield "天下局势";
      for (const [system, label] of [[window.XianWorldSystem, "天下局势"], [window.XianStrategyNetwork, "州郡与军路"], [window.XianArmySystem, "军团结算"]]) {
        settlementPhase(label, () => system?.settleMonth?.());
        if (state.ended) return;
        yield label === "军团结算" ? "季度御题与后续回响" : label === "天下局势" ? "州郡与军路" : "军团结算";
      }
      if (checkImmediateEnding()) return;
      settlementPhase("季度御题与后续回响", () => document.dispatchEvent(new CustomEvent("xian:month-ended", { detail: { turn: state.turn, createdAt: state.createdAt } })));
      if (state.ended) return;
      if (state.turn === 12 && settleScenario220Story(true)) {
        saveGame(true);
        if (checkImmediateEnding()) return;
      }
      yield "终值核验";
      settlementPhase("终值核验", () => document.dispatchEvent(new CustomEvent("xian:month-settled", { detail: { turn: state.turn, createdAt: state.createdAt } })));
      if (state.ended) return;
      finalizeSettlement();
      if (state.turn >= getDeadline()) { finishCampaign(); return; }
      advanceCalendar(); state.turn += 1; prepareTurn();
      saveGame(true); renderAll(); window.scrollTo({ top: 0, behavior: window.XianMotion?.scrollBehavior() || "smooth" });
    } finally { settlementLedger = null; settlementStage = ""; }
  }

  let settlementRun = null, settlementInputGuarded = false;
  // 连续运行超过这个时长才让出一帧；测试可用 window.__xianSettlementSliceMs 改写以强制逐段推进。
  const settlementSliceMs = () => Number(window.__xianSettlementSliceMs ?? 250);

  // 同步结算：公开接口、测试与脚本使用，一次调用内完成全部阶段。
  function endTurn() {
    if (settlementRun || !canSettleMonth()) return;
    for (const stage of settlementSteps()) void stage;
  }

  function settlementIndicator(label) {
    let node = document.getElementById("settlement-progress");
    if (label === null) { node?.remove?.(); return; }
    if (!node) {
      node = document.createElement("div");
      node.id = "settlement-progress";
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      Object.assign(node.style, { position: "fixed", inset: "0", zIndex: "2147483000", display: "flex", alignItems: "center", justifyContent: "center",
        background: "rgba(16,12,10,.62)", color: "var(--text, #eee2cb)", cursor: "progress" });
      const card = document.createElement("div");
      Object.assign(card.style, { display: "flex", alignItems: "center", gap: "14px", padding: "18px 26px", borderRadius: "10px",
        background: "var(--panel, #211713)", border: "1px solid var(--border, rgba(222,185,105,.25))", boxShadow: "0 18px 48px rgba(0,0,0,.45)", maxWidth: "86vw" });
      const seal = document.createElement("span");
      seal.setAttribute("aria-hidden", "true");
      Object.assign(seal.style, { width: "22px", height: "22px", flex: "none", borderRadius: "50%", border: "3px solid var(--gold, #d4ad5d)", borderTopColor: "transparent" });
      // transform 动画由合成线程驱动，主线程忙于结算时仍会转动。
      if (!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) seal.animate?.([{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], { duration: 900, iterations: Infinity });
      const text = document.createElement("span");
      text.id = "settlement-progress-text";
      card.appendChild(seal); card.appendChild(text); node.appendChild(card);
      document.body.appendChild(node);
    }
    const text = document.getElementById("settlement-progress-text") || node.lastChild?.lastChild;
    if (text) text.textContent = `月末结算中 · ${label}`;
  }

  function blockInputDuringSettlement(event) {
    if (!settlementRun) return;
    event.preventDefault(); event.stopPropagation();
  }

  function drainSettlement() {
    const run = settlementRun;
    if (!run) return;
    try { for (const stage of run.steps) void stage; }
    finally { run.finish(); }
  }

  // 界面入口：先让“结算中”提示绘制出来，再每帧推进一个阶段。阶段之间只让出主线程，不改变阶段顺序与内容。
  function runSettlementInFrames() {
    if (settlementRun || !canSettleMonth()) return;
    const steps = settlementSteps();
    const run = settlementRun = { steps };
    // 动画帧回调在本帧绘制之前执行：回调里更新的提示会随该帧绘出，下一阶段在下一帧开始。
    // 只有第一次需要先等提示绘制完成（两帧），其后每阶段一帧。
    const nextFrame = (callback, paintFirst = false) => {
      let done = false;
      const once = () => { if (done) return; done = true; clearTimeout(fallback); callback(); };
      // 后台标签页不触发动画帧，用定时器兜底，避免结算停在半途。
      const fallback = setTimeout(once, 250);
      const raf = window.requestAnimationFrame;
      if (typeof raf !== "function") once();
      else if (paintFirst) raf(() => raf(once));
      else raf(once);
    };
    const finish = () => {
      if (settlementRun === run) settlementRun = null;
      settlementIndicator(null);
    };
    run.finish = finish;
    // 每让出一帧都要多等一次绘制，慢设备上尤其贵。所以只在连续运行超过预算后才让出：
    // 快设备一口气跑完，慢设备才分段并更新阶段提示。
    const advance = () => {
      const started = Date.now();
      let step;
      try { do { step = steps.next(); } while (!step.done && Date.now() - started < settlementSliceMs()); }
      catch (error) { finish(); throw error; }
      if (step.done) return finish();
      settlementIndicator(step.value);
      nextFrame(advance);
    };
    // 监听只注册一次，是否生效由 settlementRun 决定。
    if (!settlementInputGuarded) {
      settlementInputGuarded = true;
      document.addEventListener("keydown", blockInputDuringSettlement, true);
      // 页面被隐藏或关闭时不能把结算留在半途：同步跑完剩余阶段，与一次性结算的落盘结果相同。
      window.addEventListener?.("pagehide", drainSettlement);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") drainSettlement(); });
    }
    settlementIndicator("旧事与地方回响");
    nextFrame(advance, true);
  }

  function applyMonthlyDynamics() {
    const before = window.XianMonthlySafety.snapshot(state);
    const fixed = window.XianMonthlySafety.snapshot(window.XianMonthlySafety.preview(state).projected);
    let leaked = false;
    const { effects, hidden, notes } = window.XianMonthlySafety.fixedDynamics(state);

    // 泄密检验
    const leakChance = clamp(state.hidden.leakRisk / 150, 0, 0.65);
    if (nextRandom() < leakChance) {
      leaked = true;
      const severity = Math.ceil(state.hidden.leakRisk / 20);
      effects.security = (effects.security || 0) - (2 + severity);
      effects.caoAlert = (effects.caoAlert || 0) + (3 + severity);
      hidden.leakRisk = (hidden.leakRisk || 0) - 8;
      notes.push("一条密线被司空府察觉");
      addReport("宫中警讯", "内外往来出现异常，司空府已更换数名门吏并盘查使者。", "danger");
    } else {
      hidden.leakRisk = (hidden.leakRisk || 0) - 1;
    }

    const summary = applyPackage({ effects, hidden }, false);
    window.XianMonthlySafety.recordSettlement(settlementLedger, "固定用度与守成", before, fixed);
    window.XianMonthlySafety.recordSettlement(settlementLedger, leaked ? "泄密检验（触发，含上限影响）" : "泄密检验（未触发）", fixed, state);
    if (notes.length || summary) {
      addReport(
        "月末结算",
        `${notes.length ? notes.join("；") : "朝廷庶务照常运转"}${summary ? `｜${summary}` : ""}。`,
        "neutral"
      );
    }
  }

  function advanceCalendar() {
    state.month += 1;
    if (state.month > 12) {
      state.month = 1;
      state.year += 1;
    }
  }

  function checkImmediateEnding() {
    if (!state || state.ended) return true;
    let ending = null;

    if (state.stats.security <= 0) {
      ending = {
        title: "深宫幽闭",
        text: "宫禁彻底失守。内廷被重新清洗，可信近侍尽数调离。你仍保留天子名号，却再也无法接触真实政务。",
      };
    } else if (state.stats.prestige <= 0) {
      ending = {
        title: "天下弃汉",
        text: "诏书不再被视为具有约束力的命令，诸侯公开自置官号。汉廷名分已经失去最后的政治价值。",
      };
    } else if (state.stats.caoAlert >= 100) {
      ending = {
        title: state.hidden.loyalNetwork >= 35 ? "密谋败露" : "许都锁宫",
        text:
          state.hidden.loyalNetwork >= 35
            ? "司空府掌握了足以指向宫中的密谋证据。忠臣被捕，宿卫换防，所有诏令从此必须由外府核验。"
            : "司空府认定皇权已构成不可控风险，宫门封锁、使者禁绝，天子的政治行动被彻底停止。",
      };
    } else if (state.stats.treasury <= 0 && state.stats.officials <= 10) {
      ending = {
        title: "朝廷解体",
        text: "国库枯竭、百官离散，尚书台已无法维持最基本的行政。汉廷只剩宫门与空名。",
      };
    }

    if (ending) {
      concludeGame(ending);
      return true;
    }
    return false;
  }

  function finishCampaign() {
    // Close the final military observation before testing either diplomatic path.
    window.XianStrategyNetwork?.reconcilePromises?.();
    const s = state.stats;
    const h = state.hidden;
    let ending;
    const pathEnding = window.XianImperialProgress?.getPathEnding?.(state);

    if (pathEnding) {
      ending = pathEnding;
    } else if (s.authority >= 70 && h.loyalNetwork >= 58 && s.security >= 34 && s.caoAlert < 94) {
      ending = {
        title: "再振汉纲",
        text: "你没有凭空得到百万雄兵，而是重新建立了可执行的诏令、可信的中枢与互相呼应的忠臣网络。曹氏仍强，但汉廷已不再只是印玺与名号。新的较量才刚开始。",
      };
    } else if (h.externalBalance >= 62 && s.prestige >= 66) {
      ending = {
        title: "诸侯共奉",
        text: "河北、荆州与江东都承认汉廷仍是天下秩序的中心。没有一方能独占朝廷，你以名分和制衡换得了脆弱却真实的政治空间。",
      };
    } else if (h.escapeRoute >= 42 && s.security <= 38) {
      ending = {
        title: "衣冠南渡",
        text: "许都已不可久留。你借宗亲与外镇安排，在宫禁合围前离开中原，于南方重建流亡朝廷。汉祚未绝，但从此必须在陌生土地上重新开始。",
      };
    } else if (s.officials >= 68 && s.prestige >= 70 && h.peopleStability >= 62) {
      ending = {
        title: "帝国调停者",
        text: "你未能收回全部军政权，却使尚书台恢复运转，减轻赋役，并让诸侯愿意接受朝廷调停。百姓记住的不是一场豪赌，而是乱世中短暂恢复的秩序。",
      };
    } else if (s.caoAlert >= 80 || s.authority <= 22) {
      ending = {
        title: "有名无实",
        text: "汉室名义仍被保留，因为它对强者有用。你活了下来，宗庙也尚在，但朝廷每一道命令都必须先符合司空府的意志。",
      };
    } else if (s.security >= 62 && s.caoAlert <= 58) {
      ending = {
        title: "许都守成",
        text: "你以克制换取时间，保住宫廷、百官与宗庙。皇权恢复有限，却避免了最坏的清洗。乱世尚长，耐心本身也是一种政治。",
      };
    } else {
      ending = {
        title: "风雨续祚",
        text: "二十四个月里，你既未摆脱控制，也没有让汉廷坠入深渊。每一道诏书、每一次召见都只换来有限的空间，但大汉的灯火仍未熄灭。",
      };
    }

    if (window.XianScenario220Story?.enabled(state)) state.story220.completedNormally = true;
    concludeGame(ending);
  }

  function concludeGame(ending) {
    const requestedTitle = ending.title;
    if (!window.XianShortChallenges?.getActiveStatus?.(state)) {
      window.XianStrategyNetwork?.reconcilePromises?.();
      const outcome = window.XianDiplomaticEndings?.preview(state);
      if (outcome) {
        ending = window.XianDiplomaticEndings.resolve(ending, outcome, state);
        state.diplomaticOutcome = { ...outcome, ruling: { requested: requestedTitle, resolved: ending.title } };
      }
    }
    state.ended = true;
    state.ending = ending;
    finalizeSettlement();
    state.updatedAt = new Date().toISOString();
    addChronicle(formatReignDate(state.year, state.month), `终局：${ending.title}。${ending.text}`);
    recordScenarioResult();
    document.dispatchEvent(new CustomEvent("xian:campaign-concluded", { detail: {
      state: JSON.parse(JSON.stringify(state)),
      scenario: JSON.parse(JSON.stringify(getActiveScenario())),
      score: calculateScenarioScore(state),
      challenge: calculateScenarioChallenge(getActiveScenario(), state),
    } }));
    saveGame(true);
    displayEnding(ending);
  }

  function renderEventIllustration(event) {
    const image = el["event-illustration-image"];
    const caption = el["event-illustration-caption"];
    if (!image || !caption) return;
    const scene = chooseEventIllustration(event);
    const nextSrc = `assets/images/illustrations/${scene.file}`;
    if (!image.src.endsWith(nextSrc)) image.src = nextSrc;
    image.alt = scene.alt;
    caption.textContent = `御前月报 · ${scene.label}`;
    const figure = image.closest(".event-illustration");
    if (figure) figure.dataset.scene = scene.id;
  }

  function chooseEventIllustration(event = {}) {
    const searchText = `${event.category || ""} ${event.title || ""} ${event.text || ""}`;
    const id = event.story220 ? "court" : /赈|灾民|流民|饥|减赋|开仓|救济|民变/.test(searchText) ? "relief"
      : /国库|钱粮|贡赋|赋税|粮价|仓廪|俸粮|度支|腐败/.test(searchText) ? "treasury"
      : /密诏|密令|伪诏|泄密|耳目|密谋|内应|暗中|私信/.test(searchText) ? "secret"
      : /使者|外镇|江东|河北|荆州|袁绍|刘表|孙策|贡物|外交/.test(searchText) ? "envoy"
      : /宫门|宿卫|宫禁|禁军|软禁|刺客|宫廷安全|换防/.test(searchText) ? "guard"
      : /军|战|兵|征|叛|围|边|烽|粮道|行营|武备|捷报|盗贼/.test(searchText) ? "military"
      : "court";
    return { id, ...EVENT_ILLUSTRATIONS[id] };
  }

  function displayEnding(ending) {
    el["ending-title"].textContent = ending.title;
    el["ending-text"].textContent = ending.text;
    const short = window.XianShortChallenges?.getResultForGame?.(state.createdAt);
    const challenge = short ? { title: `乱世短局 · ${short.name}`, completed: !short.endedEarly && short.completed === short.total }
      : calculateScenarioChallenge(getActiveScenario(), state);
    el["end-screen"].classList.toggle("short-ending", Boolean(short));
    el["ending-stats"].classList.toggle("short-final-stats", Boolean(short));
    const finalStats = Object.entries(DATA.statMeta)
      .map(([key, meta]) => `<div><span>${meta.name}</span><strong>${Math.round(state.stats[key])}</strong></div>`)
      .join("") + `<div class="scenario-result ${challenge.completed ? "complete" : "incomplete"}"><span>${escapeHtml(challenge.title)}</span><strong>${short ? `${short.completed}/${short.total} 项目标${short.endedEarly ? " · 提前终局" : ""}` : challenge.completed ? "挑战完成" : "尚未完成"}</strong></div>`;
    el["ending-stats"].innerHTML = short ? `<details><summary>终局国势 · 六项指标</summary><div class="ending-final-grid">${finalStats}</div></details>` : finalStats + (window.XianDiplomaticEndings?.render(state.diplomaticOutcome, true) || "");
    const afterword = document.getElementById("story220-afterword");
    if (afterword) {
      const html = window.XianScenario220Story?.afterwordHtml(state) || "";
      afterword.hidden = !html; afterword.innerHTML = html;
    }
    window.XianShortChallenges?.renderEndingReview?.(state);
    el["ending-chronicle"].innerHTML = state.chronicle
      .slice(-8)
      .map((entry) => `<p><strong>${escapeHtml(entry.date)}</strong>　${escapeHtml(entry.text)}</p>`)
      .join("");
    el["end-screen"].classList.remove("hidden");
    el["end-screen"].scrollTop = 0;
  }

  function showCharacter(characterId) {
    if (!state) return;
    const character = getCharacter(characterId);
    if (!character) return;
    const faction = DATA.factions.find((item) => item.id === character.faction);
    const relation = state.relations[characterId] ?? 50;
    const attitude = relation >= 75 ? "信任" : relation >= 55 ? "愿意合作" : relation >= 35 ? "谨慎观望" : relation >= 18 ? "疏远" : "敌视";

    openModal({
      title: `${character.name}｜${character.title}`,
      body: `
        <div class="character-detail">
          <div class="detail-portrait" style="--portrait-color:${faction?.color || "#777"}">${character.initials}</div>
          <div>
            <p>${character.profile}</p>
            <p><strong>所属：</strong>${faction?.name || "未知"}</p>
            <p><strong>公开性格：</strong>${character.publicTraits.join("、")}</p>
            <p><strong>对天子态度：</strong>${attitude}（${Math.round(relation)}）</p>
            <p><strong>政治影响：</strong>${character.influence}</p>
          </div>
        </div>
        <blockquote>${escapeHtml(getCharacterAdvice(character))}</blockquote>
      `,
      confirmText: "关闭",
      cancelHidden: true,
      onConfirm: closeModal,
    });
  }

  function getCharacterAdvice(character) {
    const s = state.stats;
    const h = state.hidden;
    const relation = state.relations[character.id] ?? 50;
    const cautious = relation < 45 ? "其言辞颇为谨慎" : "其态度相对坦诚";

    const adviceMap = {
      empress_fu:
        s.security < 40
          ? "皇后低声劝道：宫门与内侍尚未安定，陛下不可只顾外朝。"
          : "皇后认为宫中尚可维持，但任何密使都应减少经手之人。",
      dong_cheng:
        h.loyalNetwork < 45
          ? "董承称愿联络旧部，但眼下能真正冒死响应者仍然不多。"
          : "董承认为忠汉之士已可彼此呼应，只欠明确时机。",
      yang_biao:
        s.authority < 45
          ? "杨彪主张先正诏令与朝仪：名分若不能落实为制度，密谋也难长久。"
          : "杨彪认为朝廷制度稍有恢复，下一步应谨慎收回任官与考功之权。",
      xun_yu:
        s.officials < 50
          ? "荀彧指出，尚书台缺员而法令反复，任何宏图都必须先有能执行的官吏。"
          : "荀彧认为百官已可用，关键是让政令稳定，不应因一时猜疑反复更改。",
      cao_cao:
        s.caoAlert > 70
          ? "曹操笑言天下未定，宫中却多流言。话虽温和，警告之意甚明。"
          : "曹操表示愿奉天子号令平定四方，但军务必须迅速，不可受繁文牵制。",
      yuan_shao:
        h.externalBalance < 45
          ? "袁绍的使者重申四世三公之望，却没有给出明确出兵或输粮承诺。"
          : "河北愿继续奉汉，但要求朝廷在官爵与讨伐名义上给予更多回报。",
      yuan_shu:
        "袁术的回信辞藻华丽，却处处试探朝廷还能给予何种实际利益。",
      liu_biao:
        h.escapeRoute < 30
          ? "刘表愿修宗亲之礼，但对接纳朝廷南迁仍语焉不详。"
          : "荆州方面已开始考虑接驾与安置百官的具体可能。",
      sun_ce:
        "孙策重视朝廷承认，愿以江东战功换取官爵，但不会接受过多束缚。",
    };

    return `${adviceMap[character.id] || "此人暂未表露明确立场。"}${cautious}。`;
  }

  function showFaction(factionId) {
    const faction = DATA.factions.find((item) => item.id === factionId);
    if (!faction) return;
    const members = currentCharacters().filter(character => character.faction === factionId);
    openModal({
      title: faction.name,
      body: `
        <p>${faction.description}</p>
        <h4 class="modal-subtitle">已知相关人物</h4>
        <div class="compact-list">
          ${members.length ? members.map((m) => `<span>${m.name}｜${m.title}</span>`).join("") : "<span>暂无核心人物资料</span>"}
        </div>
      `,
      confirmText: "关闭",
      cancelHidden: true,
      onConfirm: closeModal,
    });
  }

  function showChronicle() {
    if (!state) return;
    openModal({
      title: "《建安实录·御前本》",
      body: `
        <div class="full-chronicle">
          ${state.chronicle
            .map(
              (entry, index) => `
                <article>
                  <span>${String(index + 1).padStart(2, "0")}</span>
                  <div><time>${escapeHtml(entry.date)}</time><p>${escapeHtml(entry.text)}</p></div>
                </article>
              `
            )
            .join("")}
        </div>
      `,
      confirmText: "关闭",
      cancelHidden: true,
      wide: true,
      onConfirm: closeModal,
    });
  }

  function showHelp() {
    openModal({
      title: "御前手册",
      body: `
        <div class="help-copy">
          <h4>每月流程</h4>
          <ol>
            <li>先裁决中央奏报。</li>
            <li>使用最多两次行动：召见、任官、密令、赈济、礼制、安抚或外交。</li>
            <li>也可在右侧自由拟写圣旨。本版使用本地关键词规则解析，不调用网络 AI。</li>
            <li>结束本月后进行国库、民心、警戒与泄密结算。</li>
          </ol>
          <h4>关键原则</h4>
          <p>皇权、威望、安全、国库与百官支持通常越高越好；曹氏警戒过高会直接导致终局。密令虽强，却会累积隐藏的泄密风险。</p>
          <h4>存档</h4>
          <p>游戏会在浏览器 localStorage 中自动保存。可使用“导出”把存档下载为 JSON 文件，换电脑时再导入。</p>
          <h4>快捷键</h4>
          <p><kbd>Ctrl</kbd> + <kbd>S</kbd>：手动保存；<kbd>Esc</kbd>：关闭弹窗。</p>
        </div>
      `,
      confirmText: "明白",
      cancelHidden: true,
      onConfirm: closeModal,
    });
  }

  function openModal({ title, body, confirmText = "确定", onConfirm, cancelHidden = false, wide = false }) {
    const opener = document.activeElement;
    el["modal-title"].textContent = title;
    el["modal-body"].innerHTML = body;
    el["modal-confirm"].textContent = confirmText;
    el["modal-cancel"].classList.toggle("hidden", cancelHidden);
    el["modal-backdrop"].classList.toggle("wide", Boolean(wide));
    modalConfirmHandler = onConfirm;
    el["modal-backdrop"].classList.remove("hidden");
    if (!window.XianModalFocus?.activate(el["modal-backdrop"], el["modal-confirm"], opener)) {
      setTimeout(() => el["modal-confirm"].focus(), 0);
    }
  }

  function closeModal() {
    if (!el["modal-backdrop"] || el["modal-backdrop"].classList.contains("hidden")) return;
    el["modal-backdrop"].classList.add("hidden");
    el["modal-backdrop"].classList.remove("wide");
    modalConfirmHandler = null;
    window.XianModalFocus?.deactivate(true, el["modal-backdrop"]);
  }

  function addReport(title, text, type = "neutral", metadata = {}) {
    const timestamp = Math.max(Date.now(), Number(state.reports[0]?.timestamp || 0) + 1);
    const report = {
      ...metadata,
      title,
      text,
      type,
      date: formatReignDate(state.year, state.month),
      timestamp,
      turn: state.turn,
      gameCreatedAt: state.createdAt,
    };
    state.reports.unshift(report);
    state.reports = state.reports.slice(0, 30);
    return report;
  }

  function addChronicle(date, text) {
    state.chronicle.push({ date, text });
  }

  function saveGame(silent = false) {
    if (!state) return;
    if (commitRunning || operationDepth || window.__xianFullSaveImporting) return;
    try {
      commit("save");
      updateContinueButton();
      if (!silent) showToast("御前存档已保存到本浏览器。", "success");
    } catch (error) {
      console.error(error);
      showToast("保存失败：浏览器可能禁止本地存储。", "error");
    }
  }

  function loadGame(silent = false) {
    // 读取中途失败时退回原先的局面，不把界面留在半载入的状态。
    const previous = state;
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return false;
      const loaded = JSON.parse(raw);
      if (!validateSave(loaded)) throw new Error("Invalid save");
      state = migrateSave(loaded);
      commit("load");
      document.dispatchEvent(new CustomEvent("xian:state-restored", { detail: { kind: "load", turn: state.turn, createdAt: state.createdAt } }));
      enterGame(true);
      if (state.ended && state.ending) displayEnding(state.ending);
      if (!silent) showToast("存档读取成功。", "success");
      return true;
    } catch (error) {
      console.error(error);
      state = previous;
      showToast("存档损坏或版本不兼容。可在“存档备份”中恢复最近的完整备份。", "error");
      return false;
    }
  }

  // 只拒绝必然无法运行的形状（渲染奏报、史书时会直接抛错）；字段缺失仍交给 migrateSave 补齐，不因此拒收旧档。
  function validateSave(save) {
    const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
    return record(save) && record(save.stats) && record(save.hidden)
      && Array.isArray(save.chronicle) && save.chronicle.every(record)
      && (save.reports === undefined || (Array.isArray(save.reports) && save.reports.every(record)))
      && (save.relations == null || record(save.relations))
      && (save.turn === undefined || Number.isFinite(Number(save.turn)));
  }

  function migrateSave(save, importedShort = null) {
    const migrated = {
      ...createInitialState(save.difficulty || "standard", save.scenarioId || "jianan_196"),
      ...save,
      version: DATA.version,
      schemaVersion: 103,
      rulesVersion: RULES_VERSION,
      ruleMigration: save.rulesVersion === RULES_VERSION ? save.ruleMigration : { from: save.rulesVersion || 216, to: RULES_VERSION, turn: save.turn, comparisonEligible: false },
      operationSequence: Number(save.operationSequence || 0),
      appliedReceipts: Array.isArray(save.appliedReceipts) ? save.appliedReceipts : [],
      actionRepetitions: save.actionRepetitions?.turn === save.turn ? save.actionRepetitions : { turn: save.turn, counts: {} },
      decreeDraft: typeof save.decreeDraft === "string" ? save.decreeDraft.slice(0, 600) : "",
      decreeWorkspaceOpen: save.decreeWorkspaceOpen === true,
      scenarioId: save.scenarioId || "jianan_196",
      stats: { ...STARTING_STATS, ...(save.stats || {}) },
      hidden: { ...STARTING_HIDDEN, ...(save.hidden || {}) },
      relations: {
        ...Object.fromEntries(DATA.characters.map((character) => [character.id, character.relation])),
        ...(save.relations || {}),
      },
      causality: normalizeCausality(save.causality),
      random: normalizeRandomState(save.random),
      monthlySettledTurn: clamp(Number(save.monthlySettledTurn ?? (Number(save.turn || 1) - 1)), 0, Number(save.turn || 1)),
    };
    migrated.relations = window.XianCharacterAvailability?.initialRelations(migrated, migrated.relations) || migrated.relations;
    const storyEligible = importedShort === true ? false : window.XianScenario220Story?.enabled(migrated, { ignoreRuntime: importedShort === false });
    if (storyEligible) {
      migrated.story220 = window.XianScenario220Story.normalize(save.story220, migrated);
      if (migrated.story220.decisions[migrated.currentEventId]) migrated.eventResolved = true;
      if (migrated.appliedReceipts.includes(window.XianScenario220Story.decisionReceipt(migrated, migrated.currentEventId))) migrated.eventResolved = true;
      if (String(migrated.currentEventId).startsWith("story220_") && !window.XianScenario220Story.buildEvent(migrated.currentEventId, migrated, { ignoreRuntime: importedShort === false })) migrated.currentEventId = "old_official_petition";
    } else { delete migrated.story220; }
    if (!migrated.currentEventId && !migrated.ended) {
      const fixed = DATA.fixedEvents.find((event) => event.fixedTurn === migrated.turn);
      migrated.currentEventId = (fixed || DATA.randomEvents[0]).id;
    }
    return migrated;
  }

  function captureFullSave() {
    const stores = {};
    // A malformed system store must not silently disappear from a supposedly complete backup.
    for (const key of PORTABLE_STORAGE_KEYS) {
      const raw = localStorage.getItem(key);
      if (raw !== null) stores[key] = JSON.parse(raw);
    }
    if (!validateSave(stores[SAVE_KEY])) return null;
    return Object.defineProperty({ format: "xian-emperor-full-save", version: DATA.version, exportedAt: new Date().toISOString(), stores },
      "saveSchemaVersion", { value: SAVE_SCHEMA_VERSION, enumerable: true, writable: false });
  }

  // Imported files are untrusted, and many panels render saved text through innerHTML.
  // Legitimate save text never contains angle brackets, so swap them for full-width
  // look-alikes before anything is written to storage.
  function stripMarkup(value) {
    if (typeof value === "string") return value.replace(/</g, "\uFF1C").replace(/>/g, "\uFF1E");
    if (Array.isArray(value)) return value.map(stripMarkup);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [stripMarkup(key), stripMarkup(item)]));
    return value;
  }

  function restoreFullSave(bundle) {
    const stores = bundle?.stores && typeof bundle.stores === "object" && !Array.isArray(bundle.stores) ? stripMarkup(bundle.stores) : null;
    if (bundle?.format !== "xian-emperor-full-save" || !stores || !validateSave(stores[SAVE_KEY])) {
      showToast("恢复失败：不是有效的完整存档。", "error");
      return false;
    }
    const previous = new Map();
    let importing = false;
    try {
      // Observe the header only; existing validation and migration decisions remain unchanged.
      lastImportedSchema = Object.freeze({ present: Object.prototype.hasOwnProperty.call(bundle, "saveSchemaVersion"), value: bundle.saveSchemaVersion ?? null });
      const shortStore = stores["xian_emperor_short_challenges_v230"], gameId = stores[SAVE_KEY].createdAt;
      const importedShort = shortStore?.active?.gameCreatedAt === gameId || (Array.isArray(shortStore?.results) && shortStore.results.some(item => item.gameCreatedAt === gameId && !item.archivedByCoreImport));
      const restored = migrateSave(stores[SAVE_KEY], importedShort);
      const values = new Map(PORTABLE_STORAGE_KEYS.map(key => [key, key === SAVE_KEY ? JSON.stringify(restored) :
        Object.prototype.hasOwnProperty.call(stores, key) ? JSON.stringify(stores[key]) : null]));
      PORTABLE_STORAGE_KEYS.forEach(key => previous.set(key, localStorage.getItem(key)));
      if (window.XianSaveBackups?.captureBeforeReplacement?.("恢复或导入前") === false) return false;
      importing = true;
      window.__xianFullSaveImporting = true;
      window.__xianFullSaveWriting = true;
      // Core last: storage watchers cannot combine the new core with an old world.
      for (const key of [...PORTABLE_STORAGE_KEYS.filter(key => key !== SAVE_KEY), SAVE_KEY]) {
        if (values.get(key) == null) storageWrite("removeItem", key);
        else storageWrite("setItem", key, values.get(key));
      }
      window.__xianFullSaveWriting = false;
      state = restored;
      showToast("完整存档已恢复，正在重新载入全部系统。", "success");
      setTimeout(() => window.location.reload(), 350);
      return true;
    } catch (error) {
      if (importing) {
        window.__xianFullSaveWriting = true;
        for (const [key, raw] of previous) {
          try { if (raw === null) storageWrite("removeItem", key); else storageWrite("setItem", key, raw); }
          catch (rollbackError) { console.error("存档回滚失败", rollbackError); }
        }
      }
      window.__xianFullSaveWriting = false;
      window.__xianFullSaveImporting = false;
      console.error(error);
      showToast("恢复失败：请检查浏览器存储空间。当前存档已尝试保留。", "error");
      return false;
    }
  }

  function downloadFullSave(bundle, filename) {
    if (bundle?.format !== "xian-emperor-full-save" || !validateSave(bundle.stores?.[SAVE_KEY])) return false;
    try {
      downloadBlob(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json;charset=utf-8" }), filename);
      showToast("完整存档包已导出。", "success");
      return true;
    } catch (_) { showToast("导出失败，请重新尝试。", "error"); return false; }
  }

  function exportSave() {
    if (!state) return;
    saveGame(true);
    try {
      const bundle = captureFullSave();
      downloadFullSave(bundle, `xian-emperor-v${DATA.version}-turn-${state.turn}.json`);
    } catch (error) {
      console.error(error);
      showToast("导出失败：存在损坏的系统存档，请先检查备份。", "error");
    }
  }

  function importSave(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result));
        const isBundle = imported?.format === "xian-emperor-full-save" && imported.stores && typeof imported.stores === "object";
        const importedCore = isBundle ? imported.stores[SAVE_KEY] : imported;
        if (!validateSave(importedCore)) throw new Error("Invalid save");
        if (isBundle) {
          restoreFullSave(imported);
          return;
        }
        restoreFullSave(planLegacyImport(importedCore));
      } catch (error) {
        window.__xianFullSaveImporting = false;
        console.error(error);
        showToast("导入失败：文件不是有效存档。", "error");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function planLegacyImport(core) {
    if (!validateSave(core)) throw new Error("Invalid legacy core");
    const current = captureFullSave()?.stores || {};
    const stores = { [SAVE_KEY]: { ...core, importMigration: { source: "core-only", turn: core.turn, rebuiltSystems: true, missingHistory: true } } };
    // These stores are explicitly collections/preferences, never current-world progress.
    for (const key of [SCENARIO_RECORDS_KEY, "xian_emperor_audio_v023", "xian_emperor_weekly_challenge_v240", "xian_emperor_historian_v190", "xian_emperor_final_verdict_v250", "xian_emperor_command_center_v160"]) {
      if (current[key]) stores[key] = current[key];
    }
    const archive = items => (items || []).map(item => item.gameCreatedAt === core.createdAt && !core.ended ? { ...item, archivedByCoreImport: true } : item);
    if (stores.xian_emperor_historian_v190) stores.xian_emperor_historian_v190 = { ...stores.xian_emperor_historian_v190,
      currentDecisions: [], runs: archive(stores.xian_emperor_historian_v190.runs) };
    if (stores.xian_emperor_final_verdict_v250) stores.xian_emperor_final_verdict_v250 = { ...stores.xian_emperor_final_verdict_v250,
      verdicts: archive(stores.xian_emperor_final_verdict_v250.verdicts) };
    const progress = current.xian_emperor_progression_v100;
    if (progress) stores.xian_emperor_progression_v100 = { version: progress.version, profile: progress.profile, session: {} };
    const short = current.xian_emperor_short_challenges_v230;
    if (short) stores.xian_emperor_short_challenges_v230 = { ...short, active: null, results: archive(short.results) };
    // An old core has no evidence for world, army, challenge or month-start history.
    // All omitted session keys are removed atomically by the same restore installer.
    return { format: "xian-emperor-full-save", version: DATA.version, migration: "core-only", stores };
  }

  function exportChronicleText() {
    if (!state) return;
    const scenario = getActiveScenario();
    const lines = [
      DATA.title,
      `剧本：${scenario.name}`,
      `结局：${state.ending?.title || "未结算"}`,
      "",
      ...state.chronicle.map((entry) => `${entry.date}　${entry.text}`),
      "",
      "终局数值：",
      ...Object.entries(DATA.statMeta).map(([key, meta]) => `${meta.name}：${Math.round(state.stats[key])}`),
    ];
    if (state.diplomaticOutcome) lines.push("", "外交终局依据：", window.XianDiplomaticEndings.text(state.diplomaticOutcome));
    const shortReview = window.XianShortChallenges?.formatReviewText?.(state);
    if (shortReview) lines.push("", shortReview);
    const afterword = window.XianScenario220Story?.afterwordText(state);
    if (afterword) lines.push("", afterword);
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    downloadBlob(blob, `${scenario.id}-chronicle.txt`);
  }

  function confirmReset() {
    openModal({
      title: "重开本局",
      body: "<p>重开前会保留一份完整备份，再删除当前自动存档并返回开局界面。可在“存档备份”中恢复。</p>",
      confirmText: "确认删除",
      onConfirm: () => {
        if (window.XianSaveBackups?.captureBeforeReplacement?.("重开前") === false) return;
        storageWrite("removeItem", SAVE_KEY);
        state = null;
        closeModal();
        el["game-shell"].classList.add("hidden");
        el["end-screen"].classList.add("hidden");
        el["start-screen"].classList.remove("hidden");
        updateContinueButton();
        renderScenarioPreview();
        showToast("旧存档已删除。", "success");
      },
    });
  }

  function updateContinueButton() {
    const hasSave = Boolean(localStorage.getItem(SAVE_KEY));
    el["continue-game-btn"].disabled = !hasSave;
    el["continue-game-btn"].textContent = hasSave ? "继续御览" : "暂无存档";
  }

  function showToast(message, type = "neutral") {
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    el["toast-container"].appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("show"));
    setTimeout(() => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 250);
    }, 2600);
  }

  function currentCharacters(action) {
    return window.XianCharacterAvailability?.availableCharacters(state, { action }) || DATA.characters.filter(character => character.id !== "liu_xie");
  }

  function getCharacter(id) {
    return window.XianCharacterAvailability?.getCharacter(id, state) || DATA.characters.find(character => character.id === id);
  }

  function qualitative(value, thresholds, labels) {
    if (value < thresholds[0]) return labels[0];
    if (value < thresholds[1]) return labels[1];
    if (value < thresholds[2]) return labels[2];
    return labels[3];
  }

  function getScenarioById(id) {
    return (DATA.scenarios || []).find((scenario) => scenario.id === id) || DATA.scenario || {};
  }

  function getActiveScenario() {
    return getScenarioById(state?.scenarioId || "jianan_196");
  }

  function applyNumericModifiers(target, modifiers = {}) {
    Object.entries(modifiers || {}).forEach(([key, value]) => {
      target[key] = clamp(Number(target[key] || 0) + Number(value || 0), 0, 100);
    });
  }

  function renderScenarioPreview() {
    if (!el["scenario-preview"] || !el["scenario-records"]) return;
    const scenario = getScenarioById(el["scenario-select"]?.value || "jianan_196");
    const records = loadScenarioRecords();
    const record = records[scenario.id];
    el["scenario-preview"].innerHTML = `
      <div><span>当前剧本 · ${escapeHtml(scenario.difficulty)}</span><strong>${escapeHtml(scenario.name)}</strong></div>
      <div><p>${escapeHtml(scenario.summary)}</p><div class="scenario-preview-meta"><span>${scenario.maxTurns} 个月</span><span>${scenario.startYear} 年开局</span><span>${escapeHtml(Number(record?.attempts) || 0)} 次记录</span></div></div>
      <div class="scenario-challenge"><b>历史挑战｜${escapeHtml(scenario.challenge?.title || "存续")}</b>　${escapeHtml(scenario.challenge?.description || "坚持至剧本结束。")}</div>`;
    el["scenario-records"].innerHTML = (DATA.scenarios || []).map(item => {
      const itemRecord = records[item.id];
      const classes = ["scenario-record-badge", itemRecord?.completed ? "complete" : "", item.id === scenario.id ? "current" : ""].filter(Boolean).join(" ");
      return `<span class="${classes}">${item.startYear} ${itemRecord?.completed ? "✓" : "·"} ${itemRecord?.bestScore ? `最高 ${escapeHtml(itemRecord.bestScore)}` : "未完成"}</span>`;
    }).join("");
  }

  function loadScenarioRecords() {
    try {
      const records = JSON.parse(localStorage.getItem(SCENARIO_RECORDS_KEY) || "{}");
      return records && typeof records === "object" ? records : {};
    } catch (_) {
      return {};
    }
  }

  function calculateScenarioChallenge(scenario, gameState) {
    const challenge = scenario?.challenge || {};
    const survived = Boolean(gameState && gameState.turn >= getDeadline(gameState));
    const statMin = Object.entries(challenge.statMin || {}).every(([key, value]) => Number(gameState?.stats?.[key] || 0) >= value);
    const statMax = Object.entries(challenge.statMax || {}).every(([key, value]) => Number(gameState?.stats?.[key] || 0) <= value);
    const hiddenMin = Object.entries(challenge.hiddenMin || {}).every(([key, value]) => Number(gameState?.hidden?.[key] || 0) >= value);
    return { title: challenge.title || "剧本挑战", completed: survived && statMin && statMax && hiddenMin, survived };
  }

  function calculateScenarioScore(gameState) {
    const positive = ["authority", "prestige", "security", "treasury", "officials"].reduce((sum, key) => sum + Number(gameState?.stats?.[key] || 0), 0);
    const alertControl = Math.max(0, 100 - Number(gameState?.stats?.caoAlert || 0));
    const progress = Math.min(1, Number(gameState?.turn || 0) / Math.max(1, getDeadline(gameState)));
    return Math.round((positive + alertControl) * progress);
  }

  function recordScenarioResult() {
    if (!state || state.challengeRecorded) return null;
    const scenario = getActiveScenario();
    const challenge = calculateScenarioChallenge(scenario, state);
    const records = loadScenarioRecords();
    const previous = records[scenario.id] || { attempts: 0, completed: false, bestScore: 0 };
    records[scenario.id] = {
      attempts: previous.attempts + 1,
      completed: Boolean(previous.completed || challenge.completed),
      bestScore: Math.max(Number(previous.bestScore || 0), calculateScenarioScore(state)),
      lastEnding: state.ending?.title || "未结算",
      updatedAt: new Date().toISOString(),
    };
    try { storageWrite("setItem", SCENARIO_RECORDS_KEY, JSON.stringify(records)); } catch (error) { console.warn("剧本史册保存失败", error); }
    state.challengeRecorded = true;
    return records[scenario.id];
  }

  function formatReignDate(year, month) {
    let era;
    let eraYear;
    if (year === 189) { era = "中平"; eraYear = 6; }
    else if (year >= 190 && year <= 193) { era = "初平"; eraYear = year - 189; }
    else if (year >= 194 && year <= 195) { era = "兴平"; eraYear = year - 193; }
    else if (year >= 196 && year <= 219) { era = "建安"; eraYear = year - 195; }
    else if (year === 220) { era = "延康"; eraYear = 1; }
    else return `公元${year}年${toChineseMonth(month)}`;
    return `${era}${eraYear === 1 ? "元" : toChineseYear(eraYear)}年${toChineseMonth(month)}`;
  }

  function toChineseYear(yearNumber) {
    const map = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
    if (yearNumber <= 10) return yearNumber === 10 ? "十" : map[yearNumber];
    if (yearNumber < 20) return `十${map[yearNumber - 10]}`;
    return String(yearNumber);
  }

  function toChineseMonth(month) {
    const names = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
    return names[month - 1] || `${month}月`;
  }

  function formatSigned(value) {
    return value > 0 ? `+${value}` : String(value);
  }

  function renderOutcomePreview(pkg = {}, extras = []) {
    const parts = [];
    Object.entries(pkg.effects || {}).forEach(([key, delta]) => {
      if (!Number(delta)) return;
      const unfavorable = key === "caoAlert" ? delta > 0 : delta < 0;
      parts.push(`<span class="${unfavorable ? "cost" : "gain"}">${DATA.statMeta[key]?.name || key} ${formatSigned(delta)}</span>`);
    });
    Object.entries(pkg.hidden || {}).forEach(([key, delta]) => {
      if (!Number(delta)) return;
      const unfavorable = key === "leakRisk" ? delta > 0 : delta < 0;
      parts.push(`<span class="${unfavorable ? "cost" : "gain"}">${HIDDEN_STAT_NAMES[key] || key} ${formatSigned(delta)}</span>`);
    });
    extras.filter(Boolean).forEach(text => parts.push(`<span class="neutral">${escapeHtml(text)}</span>`));
    return parts.length ? `<small class="outcome-preview">${parts.join("")}</small>` : "";
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, Number(value) || 0));
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function applyExternalPackage(pkg = {}) {
    if (window.__xianFullSaveImporting) return false;
    if (!state || state.ended) return { applied: false, changes: "" };
    const receipt = pkg.receiptId || pkg.causalId;
    if (receipt && state.appliedReceipts.includes(receipt)) return { applied: false, duplicate: true, changes: "" };
    if (receipt) state.appliedReceipts.push(receipt);
    operationDepth += 1;
    state.externalSequence += 1;
    const changes = applyPackage({ ...pkg, settlementSource: pkg.settlementSource || (settlementStage ? `${settlementStage} · ${pkg.report?.title || pkg.title || "朝局变化"}` : "其他变化（未归类）") });
    if (pkg.report?.title && pkg.report?.text) {
      addReport(pkg.report.title, `${pkg.report.text}${changes ? `｜${changes}` : ""}`, pkg.report.type || "decision");
    }
    if (pkg.chronicle) addChronicle(formatReignDate(state.year, state.month), pkg.chronicle);
    checkImmediateEnding();
    if (pkg.causal !== false) {
      document.dispatchEvent(new CustomEvent("xian:external-package-applied", { detail: {
        id: pkg.causalId || `external-${state.createdAt}-${state.turn}-${state.externalSequence}`,
        title: pkg.report?.title || pkg.title || "朝局变化",
        text: pkg.report?.text || pkg.text || pkg.chronicle || "",
        effects: { ...(pkg.effects || {}) },
        hidden: { ...(pkg.hidden || {}) },
        relations: { ...(pkg.relations || {}) },
        turn: state.turn,
        createdAt: state.createdAt,
      } }));
    }
    operationDepth -= 1;
    // A multi-store settlement may persist its matching receipt first, then
    // explicitly commit the whole operation before returning to the player.
    if (!pkg.deferCommit) { saveGame(true); renderAll(); }
    return { applied: true, changes };
  }

  function updateCausality(next) {
    if (window.__xianFullSaveImporting) return false;
    if (!state || state.ended) return false;
    state.causality = normalizeCausality(next);
    state.causality.updatedAt = new Date().toISOString();
    saveGame(true);
    renderAll();
    return true;
  }

  function performExternalAction(pkg = {}) {
    if (!canAct()) return false;
    return completeAction(pkg) === true;
  }

  function concludeExternalEnding(ending = {}) {
    if (window.__xianFullSaveImporting) return false;
    if (!state || state.ended || !ending.title || !ending.text) return false;
    concludeGame({ title: String(ending.title), text: String(ending.text) });
    return true;
  }

  document.addEventListener("xian:quarterly-agenda-updated", () => { if (state) updateActionWorkspace(); });
  function setDecreeDraft(text, open = true) {
    if (!state || state.ended) return false;
    const draft = String(text || "").slice(0, 600);
    if (state.decreeDraft === draft && state.decreeWorkspaceOpen === Boolean(open)) return true;
    state.decreeDraft = draft;
    state.decreeWorkspaceOpen = Boolean(open);
    saveGame(true);
    return true;
  }

  function deepFreeze(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) { Object.freeze(value); for (const key of Object.keys(value)) deepFreeze(value[key]); }
    return value;
  }
  let peekRawCache = null, peekSnapshotCache = null;
  function peekState() {
    if (!state) return null;
    const raw = JSON.stringify(state);
    if (raw !== peekRawCache) { peekSnapshotCache = deepFreeze(JSON.parse(raw)); peekRawCache = raw; }
    return peekSnapshotCache;
  }

  window.XianEmperorGame = Object.freeze({
    commit,
    getDeadline,
    canAffordEffects,
    applyExternalPackage,
    performExternalAction,
    concludeExternalEnding,
    endTurn,
    requestEndTurn,
    openRecommendedAction,
    openActionComparison,
    getActionPlans: gameState => gameState || state ? window.XianActionPlans.list(gameState || state) : [],
    captureFullSave,
    getSaveSchemaInfo: () => Object.freeze({ saveSchemaVersion: SAVE_SCHEMA_VERSION, lastImported: lastImportedSchema }),
    downloadFullSave,
    restoreFullSave,
    planLegacyImport,
    getPortableStorageKeys: () => [...PORTABLE_STORAGE_KEYS],
    openUtilityModal: openModal,
    closeUtilityModal: closeModal,
    notify: showToast,
    startNewGame,
    getCurrentEvent: () => {
      const event = state ? getCurrentEvent() : null;
      return event ? JSON.parse(JSON.stringify(event)) : null;
    },
    getScenarioById: (id) => JSON.parse(JSON.stringify(getScenarioById(id))),
    calculateScenarioChallenge: (scenario, gameState) => calculateScenarioChallenge(scenario, gameState),
    buildTreasuryActionPackage: (method, currentTreasury) => buildTreasuryActionPackage(method, currentTreasury),
    chooseEventIllustration: event => ({ ...chooseEventIllustration(event) }),
    formatReignDate,
    interpretEdict,
    previewEdict,
    setDecreeDraft,
    getRandomKey,
    updateCausality,
    getState: () => state ? JSON.parse(JSON.stringify(state)) : null,
    // 与 getState 内容相同，但返回冻结的共享快照；只读调用方用它避免每次深拷贝整个核心状态。
    peekState,
  });
})();
