"use strict";
// 导入的完整存档来自外部文件；各面板会把存档字段拼进 innerHTML。导入时尖括号必须被替换，
// 且后备转义函数在主模块未加载时也要真正转义。
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { harness, plain, CORE_KEY } = require("./helpers/game-harness");
const ready = (stores = {}) => { const h = harness(stores, .73); h.loadMechanics(); h.mount("save-backups"); h.flush(); return h; };
const importFile = (h, value) => h.node("import-file").dispatchEvent({ type: "change", target: { files: [{ text: JSON.stringify(value) }], value: "save.json" } });
const payload = '<img src=x onerror="alert(1)">';

const before = ready(); before.api.startNewGame("standard", "jianan_196", { randomSeed: 7 }); before.flush();
const bundle = plain(before.api.captureFullSave());
bundle.stores.xian_emperor_scenario_records_v070 = { jianan_196: { attempts: payload, completed: true, bestScore: payload } };
bundle.stores.xian_emperor_dynasty_saga_v200 = { version: 1, active: false, completedAt: "x", chapters: [], legacies: [], finalScore: payload, finalTitle: payload };
bundle.stores.xian_emperor_historian_v190 = { runs: [{ id: payload, score: payload, [payload]: payload }] };
for (const key of Object.keys(before.stores())) before.localStorage.removeItem(key);

const h = ready(); importFile(h, bundle);
for (const key of h.api.getPortableStorageKeys()) {
  const raw = h.localStorage.getItem(key) || "";
  assert.ok(!raw.includes("<") && !raw.includes(">"), `imported store keeps markup: ${key}`);
}
const records = JSON.parse(h.localStorage.getItem("xian_emperor_scenario_records_v070"));
assert.equal(records.jianan_196.bestScore, "＜img src=x onerror=\"alert(1)\"＞", "angle brackets become full-width look-alikes");
assert.deepEqual(plain(h.api.getState()).turn, bundle.stores[CORE_KEY].turn, "core still restores");

// 只换尖括号挡不住引号：拼进 class="…" 的存档字段必须转义，否则引号能闭合属性、塞进 onfocus 之类的事件代码。
const attribute = 'x" tabindex="0" autofocus onfocus="alert(1)';
const quoted = plain(before.api.getState());
const challengeIds = before.window.XianShortChallenges.getChallenges().map(item => item.id);
const tabs = [], a = harness({ xian_emperor_short_challenges_v230: JSON.stringify({ version: 1, best: Object.fromEntries(challengeIds.map(id => [id, { medal: attribute }])) }) }, .73);
a.window.XianCommandCenter.registerTab = tab => tabs.push(tab);
a.loadMechanics(); a.mount("short-challenges"); a.flush();
const shortHtml = tabs.find(tab => tab.id === "short-runs").render();
assert.ok(shortHtml.includes("onfocus=&quot;"), "imported medal reaches the short-run card");
assert.ok(!shortHtml.includes('onfocus="'), "imported medal cannot break out of the class attribute");

const echoStore = { version: 2, gameCreatedAt: quoted.createdAt, echoes: [{ id: "e", cityId: "xudu", cityName: "许都", title: "t", text: "t", phase: attribute, dueTurn: 9, severity: 1 }] };
const e = ready({ [CORE_KEY]: JSON.stringify(quoted), xian_emperor_regional_echoes_v2120: JSON.stringify(echoStore) });
e.node("continue-game-btn").click(); e.node("regional-echo-slot"); e.window.XianRegionalEchoes.syncFromCore(); e.flush();
const echoHtml = String(e.node("regional-echo-slot").innerHTML);
assert.ok(echoHtml.includes("onfocus=&quot;"), "imported echo phase reaches the panel");
assert.ok(!echoHtml.includes('onfocus="'), "imported echo phase cannot break out of the class attribute");

const src = path.resolve(__dirname, "../src");
const fallback = /window\.XianCommandCenter\?\.escapeHtml\?\.\(value\)\s*\|\|\s*String\(value/;
const weak = fs.readdirSync(src).filter(name => name.endsWith(".js") && fallback.test(fs.readFileSync(path.join(src, name), "utf8")));
assert.deepEqual(weak, [], "escapeHtml must not fall back to the raw value");
console.log("Imported markup is neutralized and fallback escapers escape.");
