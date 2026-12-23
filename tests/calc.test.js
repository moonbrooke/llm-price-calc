import { test } from "node:test";
import assert from "node:assert/strict";
import { isPeakNow, getEffectiveUsage, buildResults, pickCheapest } from "../assets/js/calc.js";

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
  const u = getEffectiveUsage({ inputTokens: 100, cachedTokens: 250, outputTokens: 10, requests: 2 });
  assert.equal(u.cachedPerRequest, 100);
  assert.equal(u.cachedExceedsInput, true);
});
test("pickCheapest ignores free rows when paid exist, falls back otherwise", () => {
  const mk = (key, total) => ({ key, cost: { total } });
  assert.equal(pickCheapest([mk("free", 0), mk("b", 5), mk("a", 2)]).key, "a");
  assert.equal(pickCheapest([mk("free", 0)]).key, "free");
  assert.equal(pickCheapest([]), null);
});
test("any period expands differentiated models only", () => {
  const vendors = [
    { vendor: { id: "ds", name: "DS" }, models: [{ id: "m", name: "M", pricing: { peak: { inputPer1M: 1, cachedInputPer1M: null, outputPer1M: 2 }, offPeak: { inputPer1M: 0.5, cachedInputPer1M: null, outputPer1M: 1 } } }] },
    { vendor: { id: "x", name: "X" }, models: [{ id: "n", name: "N", pricing: { standard: { inputPer1M: 1, cachedInputPer1M: 0, outputPer1M: 1 } } }] },
  ];
  const keys = buildResults(vendors, getEffectiveUsage({ inputTokens: 1000, outputTokens: 100, requests: 1 }), "any").map((r) => r.key);
  assert.deepEqual(keys, ["ds/m#peak", "ds/m#offPeak", "x/n"]);
});
