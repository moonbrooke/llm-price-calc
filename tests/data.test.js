import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { validateVendorFile } from "../assets/js/data.js";

const base = () => ({
  vendor: { id: "acme", name: "Acme", sourceUrl: "https://example.com/pricing", asOf: "2026-12-22" },
  models: [{ id: "m1", name: "M1", pricing: { standard: { inputPer1M: 1, cachedInputPer1M: 0.1, outputPer1M: 2 } } }],
});

test("accepts a valid vendor file", () => {
  const d = base();
  assert.equal(validateVendorFile(d, "acme.json"), d);
});
test("rejects non-numeric rates", () => {
  const d = base(); d.models[0].pricing.standard.inputPer1M = "free";
  assert.throws(() => validateVendorFile(d, "acme.json"), /inputPer1M/);
});
test("rejects negative rates and bad cached rate", () => {
  const d = base(); d.models[0].pricing.standard.outputPer1M = -1;
  assert.throws(() => validateVendorFile(d, "acme.json"), /outputPer1M/);
  const e = base(); e.models[0].pricing.standard.cachedInputPer1M = "x";
  assert.throws(() => validateVendorFile(e, "acme.json"), /cachedInputPer1M/);
});
test("rejects duplicate model ids and missing rate sets", () => {
  const d = base(); d.models.push(structuredClone(d.models[0]));
  assert.throws(() => validateVendorFile(d, "acme.json"), /duplicate/);
  const e = base(); e.models[0].pricing = {};
  assert.throws(() => validateVendorFile(e, "acme.json"), /at least one/);
});
test("rejects bad peakSchedule", () => {
  const d = base(); d.vendor.peakSchedule = { days: [9], rangesUtc: [{ start: "25:00", end: "26:00" }] };
  assert.throws(() => validateVendorFile(d, "acme.json"), /peakSchedule/);
});
test("all shipped vendor files validate and match index.json", () => {
  const dir = new URL("../data/vendors/", import.meta.url);
  const index = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
  const onDisk = readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "index.json").sort();
  assert.deepEqual([...index.vendors].sort(), onDisk);
  for (const file of index.vendors) {
    validateVendorFile(JSON.parse(readFileSync(new URL(file, dir), "utf8")), file);
  }
});
