import { test } from "node:test";
import assert from "node:assert/strict";
import { isPeakNow, getEffectiveUsage, buildResults, pickCheapest, resultsToCSV, comparisonToText, sortResults, calculateCost, customResult, paginate } from "../assets/js/calc.js";

const wrapSchedule = { days: [1], rangesUtc: [{ start: "22:00", end: "02:00" }] }; // Mon only

test("wrap-midnight range: evening of listed day is peak", () => {
  assert.equal(isPeakNow(wrapSchedule, new Date("2026-12-21T23:00Z")), true); // Mon
});
test("wrap-midnight range: after-midnight tail is peak", () => {
  assert.equal(isPeakNow(wrapSchedule, new Date("2026-12-22T01:00Z")), true); // Tue 01:00
});
test("wrap-midnight range: early morning of listed day is not peak", () => {
  assert.equal(isPeakNow(wrapSchedule, new Date("2026-12-21T01:00Z")), false); // Mon 01:00
});
test("wrap-midnight range: after tail ends is not peak", () => {
  assert.equal(isPeakNow(wrapSchedule, new Date("2026-12-22T03:00Z")), false);
});
test("non-wrapping range respects day list", () => {
  const s = { days: [1, 2, 3, 4, 5], rangesUtc: [{ start: "01:00", end: "04:00" }] };
  assert.equal(isPeakNow(s, new Date("2026-12-21T02:00Z")), true); // Mon
  assert.equal(isPeakNow(s, new Date("2026-12-20T02:00Z")), false); // Sun
  assert.equal(isPeakNow(s, new Date("2026-12-21T05:00Z")), false);
});
test("cached tokens clamp to input", () => {
  const u = getEffectiveUsage({ inputTokens: 100, cachedTokens: 250, outputTokens: 10 });
  assert.equal(u.cachedPerRequest, 100);
  assert.equal(u.cachedExceedsInput, true);
});
test("calculateCost prices one request (no volume multiplier)", () => {
  const usage = getEffectiveUsage({ inputTokens: 1000000, cachedTokens: 500000, outputTokens: 100000 });
  const cost = calculateCost({ inputPer1M: 2, cachedInputPer1M: 0.2, outputPer1M: 10 }, usage);
  assert.equal(cost.input, 1); // 500k uncached × $2/1M
  assert.ok(Math.abs(cost.cached - 0.1) < 1e-12);
  assert.equal(cost.output, 1);
  assert.ok(Math.abs(cost.total - 2.1) < 1e-12);
});
test("customResult is null until an input/output rate exists, then prices like a model", () => {
  const usage = getEffectiveUsage({ inputTokens: 1000000, cachedTokens: 500000, outputTokens: 100000 });
  assert.equal(customResult({ inputPer1M: null, cachedInputPer1M: 0.1, outputPer1M: null }, usage), null);
  assert.equal(customResult({}, usage), null);
  const r = customResult({ inputPer1M: 2, cachedInputPer1M: null, outputPer1M: 10 }, usage);
  assert.equal(r.key, "custom/custom");
  assert.equal(r.rates.cachedInputPer1M, null);
  // Blank cached rate bills at input rate: 500k×$2 + 500k×$2 + 100k×$10 per 1M.
  assert.equal(r.cost.total, 3);
  const explicit = customResult({ inputPer1M: 2, cachedInputPer1M: 0.2, outputPer1M: 10 }, usage);
  assert.ok(Math.abs(explicit.cost.total - 2.1) < 1e-12);
});
test("pickCheapest ignores free rows when paid exist, falls back otherwise", () => {
  const mk = (key, total) => ({ key, cost: { total } });
  assert.equal(pickCheapest([mk("free", 0), mk("b", 5), mk("a", 2)]).key, "a");
  assert.equal(pickCheapest([mk("free", 0)]).key, "free");
  assert.equal(pickCheapest([]), null);
});
test("paginate slices 20 per page and clamps out-of-range pages", () => {
  const rows = Array.from({ length: 47 }, (_, i) => i);
  const p1 = paginate(rows, 1);
  assert.equal(p1.items.length, 20);
  assert.equal(p1.totalPages, 3);
  assert.equal(p1.page, 1);
  assert.deepEqual(paginate(rows, 3).items, [40, 41, 42, 43, 44, 45, 46]);
  assert.equal(paginate(rows, 99).page, 3);
  assert.equal(paginate(rows, 0).page, 1);
  assert.deepEqual(paginate([], 5), { items: [], page: 1, totalPages: 1, totalItems: 0, perPage: 20 });
});
test("sortResults handles asc/desc, cached (null falls back to input) and name", () => {
  const mk = (name, input, cached, output, total) => ({ model: { name }, rates: { inputPer1M: input, cachedInputPer1M: cached, outputPer1M: output }, cost: { total } });
  const rows = [mk("B", 2, null, 5, 9), mk("A", 1, 0.5, 9, 3), mk("C", 3, 0.1, 1, 6)];
  assert.deepEqual(sortResults(rows, "total-asc").map((r) => r.model.name), ["A", "C", "B"]);
  assert.deepEqual(sortResults(rows, "total-desc").map((r) => r.model.name), ["B", "C", "A"]);
  assert.deepEqual(sortResults(rows, "cached-asc").map((r) => r.model.name), ["C", "A", "B"]); // B cached sorts as input=2
  assert.deepEqual(sortResults(rows, "name-desc").map((r) => r.model.name), ["C", "B", "A"]);
  assert.deepEqual(sortResults(rows, "bogus").map((r) => r.model.name), ["A", "C", "B"]); // falls back to total asc
});
const exportFixture = [{
  model: { name: 'Model, "Pro"', contextWindow: 128000 },
  vendor: { name: "Acme" },
  differentiated: false, periodLabel: "Standard rates",
  rates: { inputPer1M: 1, cachedInputPer1M: null, outputPer1M: 2 },
  cost: { total: 0.123456, input: 0.1, cached: 0.003456, output: 0.02 },
}];
test("resultsToCSV quotes commas/quotes and blanks null cached rate", () => {
  const lines = resultsToCSV(exportFixture).split("\n");
  assert.match(lines[0], /^Model,Vendor,Period/);
  assert.ok(lines[1].startsWith('"Model, ""Pro"""'));
  assert.ok(lines[1].includes("Acme,Standard,128000,1,,2,0.123456"));
});
test("comparisonToText summarises usage and costs", () => {
  const text = comparisonToText(exportFixture, { inputPerRequest: 1000, cachedPerRequest: 100, outputPerRequest: 50 });
  assert.ok(text.includes('Model, "Pro" (Acme): $0.123456 (input'));
  assert.ok(text.includes("1000 input tokens"));
  assert.equal(comparisonToText([], null), "");
});
test("any period expands differentiated models only", () => {
  const vendors = [
    { vendor: { id: "ds", name: "DS" }, models: [{ id: "m", name: "M", pricing: { peak: { inputPer1M: 1, cachedInputPer1M: null, outputPer1M: 2 }, offPeak: { inputPer1M: 0.5, cachedInputPer1M: null, outputPer1M: 1 } } }] },
    { vendor: { id: "x", name: "X" }, models: [{ id: "n", name: "N", pricing: { standard: { inputPer1M: 1, cachedInputPer1M: 0, outputPer1M: 1 } } }] },
  ];
  const keys = buildResults(vendors, getEffectiveUsage({ inputTokens: 1000, outputTokens: 100 }), "any").map((r) => r.key);
  assert.deepEqual(keys, ["ds/m#peak", "ds/m#offPeak", "x/n"]);
});
