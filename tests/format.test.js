import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatContextWindow,
  formatNumber,
  formatPercent,
  formatUSD,
  formatUnitPrice,
  parseCount,
} from "../assets/js/format.js";

test("parseCount accepts plain numbers, separators and k/M/B suffixes", () => {
  assert.equal(parseCount("20000"), 20000);
  assert.equal(parseCount("20,000"), 20000);
  assert.equal(parseCount("1_000"), 1000);
  assert.equal(parseCount(" 10 "), 10);
  assert.equal(parseCount("200k"), 200000);
  assert.equal(parseCount("1.5M"), 1500000);
  assert.equal(parseCount("2B"), 2000000000);
  assert.equal(parseCount(".5k"), 500);
  assert.equal(parseCount("50%"), 50);
  assert.equal(parseCount(42), 42);
});

test("parseCount returns NaN for empty/invalid/negative input", () => {
  for (const raw of ["", "abc", "k", "-5", null, undefined]) {
    assert.ok(Number.isNaN(parseCount(raw)), `expected NaN for ${JSON.stringify(raw)}`);
  }
});

test("formatNumber groups, rounds and dashes non-finite values", () => {
  assert.equal(formatNumber(20000), "20,000");
  assert.equal(formatNumber(1234.6), "1,235");
  assert.equal(formatNumber(0), "0");
  assert.equal(formatNumber(NaN), "—");
  assert.equal(formatNumber(Infinity), "—");
});

test("formatUSD adapts decimals to magnitude", () => {
  assert.equal(formatUSD(0), "$0.00");
  assert.equal(formatUSD(2.5), "$2.50");
  assert.equal(formatUSD(0.5), "$0.5000");
  assert.equal(formatUSD(0.123456), "$0.1235");
  assert.equal(formatUSD(0.001), "$0.001000");
  assert.equal(formatUSD(NaN), "—");
});

test("formatUnitPrice trims trailing zeros and dashes missing rates", () => {
  assert.equal(formatUnitPrice(null), "—");
  assert.equal(formatUnitPrice(undefined), "—");
  assert.equal(formatUnitPrice(NaN), "—");
  assert.equal(formatUnitPrice(0), "$0");
  assert.equal(formatUnitPrice(1), "$1");
  assert.equal(formatUnitPrice(1.5), "$1.5");
  assert.equal(formatUnitPrice(10), "$10");
  assert.equal(formatUnitPrice(0.1), "$0.1");
  assert.equal(formatUnitPrice(0.003), "$0.003");
});

test("formatPercent renders fractions, dashed when non-finite", () => {
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatPercent(0.5), "50%");
  assert.equal(formatPercent(0.125), "12.5%");
  assert.equal(formatPercent(1), "100%");
  assert.equal(formatPercent(NaN), "—");
});

test("formatContextWindow compacts K/M and dashes missing values", () => {
  assert.equal(formatContextWindow(undefined), "—");
  assert.equal(formatContextWindow(null), "—");
  assert.equal(formatContextWindow(0), "—");
  assert.equal(formatContextWindow(500), "500");
  assert.equal(formatContextWindow(12000), "12K");
  assert.equal(formatContextWindow(1000000), "1M");
  assert.equal(formatContextWindow(1500000), "1.5M");
});
