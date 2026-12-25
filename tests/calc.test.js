import { test } from "node:test";
import assert from "node:assert/strict";
import { getEffectiveUsage, buildResults, pickCheapest, resultsToCSV, comparisonToText, sortResults, calculateCost, customResult, paginate } from "../assets/js/calc.js";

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
test("sortResults sinks $0 usage-cost rows last in total sorts, both directions", () => {
  const mk = (name, total) => ({ model: { name }, rates: { inputPer1M: 1, cachedInputPer1M: null, outputPer1M: 1 }, cost: { total } });
  const rows = [mk("Free", 0), mk("B", 5), mk("A", 2)];
  assert.deepEqual(sortResults(rows, "total-asc").map((r) => r.model.name), ["A", "B", "Free"]);
  assert.deepEqual(sortResults(rows, "total-desc").map((r) => r.model.name), ["B", "A", "Free"]);
  assert.deepEqual(sortResults(rows, "bogus").map((r) => r.model.name), ["A", "B", "Free"]); // fallback is total-asc
  // All-zero (e.g. no tokens entered) degrades to a stable no-op.
  assert.deepEqual(sortResults([mk("F1", 0), mk("F2", 0)], "total-asc").map((r) => r.model.name), ["F1", "F2"]);
});
const exportFixture = [{
  model: { name: 'Model, "Pro"', contextWindow: 128000 },
  vendor: { name: "Acme" },
  rates: { inputPer1M: 1, cachedInputPer1M: null, outputPer1M: 2 },
  cost: { total: 0.123456, input: 0.1, cached: 0.003456, output: 0.02 },
}];
test("resultsToCSV quotes commas/quotes and blanks null cached rate", () => {
  const lines = resultsToCSV(exportFixture).split("\n");
  assert.match(lines[0], /^Model,Vendor,Context window/);
  assert.ok(lines[1].startsWith('"Model, ""Pro"""'));
  assert.ok(lines[1].includes("Acme,128000,1,,2,0.123456"));
});
test("comparisonToText summarises usage and costs", () => {
  const text = comparisonToText(exportFixture, { inputPerRequest: 1000, cachedPerRequest: 100, outputPerRequest: 50 });
  assert.ok(text.includes('Model, "Pro" (Acme): $0.123456 (input'));
  assert.ok(text.includes("1000 input tokens"));
  assert.equal(comparisonToText([], null), "");
});
test("buildResults yields one standard-priced result per model", () => {
  const vendors = [
    { vendor: { id: "ds", name: "DS" }, models: [
      { id: "m-peak", name: "M — Peak", pricing: { standard: { inputPer1M: 1, cachedInputPer1M: null, outputPer1M: 2 } } },
      { id: "m-off-peak", name: "M — Off-peak", pricing: { standard: { inputPer1M: 0.5, cachedInputPer1M: null, outputPer1M: 1 } } },
    ] },
    { vendor: { id: "x", name: "X" }, models: [{ id: "n", name: "N", pricing: { standard: { inputPer1M: 1, cachedInputPer1M: 0, outputPer1M: 1 } } }] },
  ];
  const keys = buildResults(vendors, getEffectiveUsage({ inputTokens: 1000, outputTokens: 100 })).map((r) => r.key);
  assert.deepEqual(keys, ["ds/m-peak", "ds/m-off-peak", "x/n"]);
});
