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

const src = path.resolve(__dirname, "../src");
const fallback = /window\.XianCommandCenter\?\.escapeHtml\?\.\(value\)\s*\|\|\s*String\(value/;
const weak = fs.readdirSync(src).filter(name => name.endsWith(".js") && fallback.test(fs.readFileSync(path.join(src, name), "utf8")));
assert.deepEqual(weak, [], "escapeHtml must not fall back to the raw value");
console.log("Imported markup is neutralized and fallback escapers escape.");
