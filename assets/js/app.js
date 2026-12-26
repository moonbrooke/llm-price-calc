/**
 * App wiring: usage-form state, result rendering, comparison tray and the
 * pricing reference. Pricing maths lives in calc.js; this file only deals
 * with the DOM and keeping the form fields in sync.
 */

import { loadPricingData } from "./data.js";
import {
  buildResults,
  comparisonToText,
  customResult,
  getEffectiveUsage,
  isUnpricedRates,
  paginate,
  pickCheapest,
  resultsToCSV,
  sortResults,
} from "./calc.js";
import {
  formatContextWindow,
  formatNumber,
  formatPercent,
  formatUSD,
  formatUnitPrice,
  parseCount,
} from "./format.js";
import { initTheme } from "./theme.js";

// v3: cache mode defaults to "rate"; pre-v3 saved usage preferences are
// intentionally not migrated. Unknown saved keys (e.g. the removed pricing
// period) are ignored by loadState, which only copies DEFAULTS keys.
const STATE_KEY = "llm-price-calc-usage-v3";

const DEFAULTS = {
  inputTokens: 20000,
  outputTokens: 2000,
  cacheMode: "rate", // "tokens" | "rate"
  cachedTokens: 10000,
  hitRate: 50, // percent, used in "rate" mode
  customInputPer1M: null, // user-entered custom rates (USD/1M); null = blank
  customCachedPer1M: null,
  customOutputPer1M: null,
  sort: "total-asc",
  hideOlderModels: true, // previous-generation models ("older": true in data) hidden from the table
  compareColumns: 2, // comparison tray grid: 2 | 3 columns (3 applies at the xl breakpoint)
};

// Form sections, each reset independently by its own Reset button.
const USAGE_KEYS = ["inputTokens", "outputTokens", "cacheMode", "cachedTokens", "hitRate"];
const CUSTOM_KEYS = ["customInputPer1M", "customCachedPer1M", "customOutputPer1M"];

const state = {
  ...DEFAULTS,
  search: "",
  vendorIds: new Set(), // selected vendors; empty = all vendors
  pinnedOnly: false,
  pinned: new Set(), // keys: "vendorId/modelId"
  page: 1, // results pagination (1-based)
};

const PAGE_SIZE = 20;

// Tracks whether custom rates were defined at the last render, so the
// Custom model is auto-pinned only on the undefined -> defined transition
// (a manual unpin while rates stay defined is respected).
let wasCustomDefined = false;
// Set when the URL explicitly listed pinned models, so the first render
// respects that list instead of auto-pinning Custom Pricing over it.
let pinnedFromURL = false;

const SORT_COLUMNS = {
  name: { asc: "name", desc: "name-desc" },
  intelligence: { asc: "intelligence-asc", desc: "intelligence-desc" },
  input: { asc: "input-asc", desc: "input-desc" },
  cached: { asc: "cached-asc", desc: "cached-desc" },
  output: { asc: "output-asc", desc: "output-desc" },
  total: { asc: "total-asc", desc: "total-desc" },
};
const SORTS = new Set(Object.values(SORT_COLUMNS).flatMap((c) => [c.asc, c.desc]));
function sortBaseOf(sortKey) {
  for (const [base, keys] of Object.entries(SORT_COLUMNS)) {
    if (sortKey === keys.asc || sortKey === keys.desc) return base;
  }
  return "total";
}

let vendors = [];
// Last rendered results, kept for CSV/summary export handlers.
let lastVisibleResults = [];
let lastAllResults = [];
let lastUsage = null;

const $ = (selector) => document.querySelector(selector);
const els = {};

/** Escape JSON-sourced strings before injecting them as HTML. */
function escapeHTML(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STATE_KEY) ?? "{}");
    // Saved values are untrusted (older versions, hand-edited storage):
    // accept only values the URL parser would accept, per key.
    const isNonNegativeNumber = (v) => Number.isFinite(v) && v >= 0;
    const validators = {
      inputTokens: isNonNegativeNumber,
      outputTokens: isNonNegativeNumber,
      cachedTokens: isNonNegativeNumber,
      hitRate: (v) => Number.isFinite(v),
      customInputPer1M: (v) => v === null || isNonNegativeNumber(v),
      customCachedPer1M: (v) => v === null || isNonNegativeNumber(v),
      customOutputPer1M: (v) => v === null || isNonNegativeNumber(v),
      cacheMode: (v) => v === "tokens" || v === "rate",
      sort: (v) => SORTS.has(v),
      hideOlderModels: (v) => typeof v === "boolean",
      compareColumns: (v) => v === 2 || v === 3,
    };
    for (const key of Object.keys(DEFAULTS)) {
      if (saved[key] === undefined || !validators[key]?.(saved[key])) continue;
      state[key] = key === "hitRate" ? Math.min(100, Math.max(0, saved[key])) : saved[key];
    }
  } catch {
    /* ignore corrupt/unavailable storage */
  }
}

function saveState() {
  const persisted = Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, state[k]]));
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(persisted));
  } catch {
    /* non-fatal */
  }
  syncURLState();
}

/** Reflect the current scenario in the URL (non-default values only) so it can be shared/bookmarked. */
function syncURLState() {
  try {
    const p = new URLSearchParams();
    const setNum = (param, value, fallback) => {
      if (Number.isFinite(value) && value !== fallback) p.set(param, String(value));
    };
    setNum("input", state.inputTokens, DEFAULTS.inputTokens);
    setNum("output", state.outputTokens, DEFAULTS.outputTokens);
    if (state.cacheMode !== DEFAULTS.cacheMode) p.set("cacheMode", state.cacheMode);
    if (state.cacheMode === "tokens") setNum("cached", state.cachedTokens, DEFAULTS.cachedTokens);
    else setNum("hitRate", Math.round(state.hitRate * 10) / 10, DEFAULTS.hitRate);
    setNum("customInput", state.customInputPer1M, DEFAULTS.customInputPer1M);
    setNum("customCached", state.customCachedPer1M, DEFAULTS.customCachedPer1M);
    setNum("customOutput", state.customOutputPer1M, DEFAULTS.customOutputPer1M);
    if (state.sort !== DEFAULTS.sort) p.set("sort", state.sort);
    if (state.hideOlderModels !== DEFAULTS.hideOlderModels) p.set("hideOlder", state.hideOlderModels ? "1" : "0");
    if (state.compareColumns !== DEFAULTS.compareColumns) p.set("compareCols", String(state.compareColumns));
    if (state.vendorIds.size) p.set("vendors", [...state.vendorIds].join(","));
    if (state.search.trim()) p.set("q", state.search.trim());
    if (state.pinnedOnly) p.set("pinnedOnly", "1");
    if (state.page > 1) p.set("page", String(state.page));
    if (state.pinned.size) p.set("pinned", [...state.pinned].join(","));
    const qs = p.toString();
    history.replaceState(null, "", qs ? `${location.pathname}?${qs}` : location.pathname);
  } catch {
    /* URL sync is best-effort (e.g. some file:// configurations) */
  }
}

/** URL parameters override saved preferences (shared links should win). Returns true if any were present. */
function applyURLState() {
  let params;
  try {
    params = new URLSearchParams(location.search);
  } catch {
    return false;
  }
  let applied = false;
  const num = (param, key) => {
    if (!params.has(param)) return;
    const v = parseCount(params.get(param));
    if (Number.isFinite(v) && v >= 0) { state[key] = v; applied = true; }
  };
  num("input", "inputTokens");
  num("output", "outputTokens");
  num("cached", "cachedTokens");
  // Custom rates are plain USD decimals: parseCount's k/M suffixes would
  // silently turn "customInput=1k" into $1000/1M.
  const numDecimal = (param, key) => {
    if (!params.has(param)) return;
    const text = params.get(param).trim();
    if (!text) return;
    const v = Number(text);
    if (Number.isFinite(v) && v >= 0) { state[key] = v; applied = true; }
  };
  numDecimal("customInput", "customInputPer1M");
  numDecimal("customCached", "customCachedPer1M");
  numDecimal("customOutput", "customOutputPer1M");
  if (params.has("hitRate")) {
    const v = parseCount(params.get("hitRate"));
    if (Number.isFinite(v)) { state.hitRate = Math.min(100, Math.max(0, v)); applied = true; }
  }
  if (["tokens", "rate"].includes(params.get("cacheMode"))) { state.cacheMode = params.get("cacheMode"); applied = true; }
  if (SORTS.has(params.get("sort"))) { state.sort = params.get("sort"); applied = true; }
  if (params.has("hideOlder")) { state.hideOlderModels = params.get("hideOlder") !== "0"; applied = true; }
  if (["2", "3"].includes(params.get("compareCols"))) { state.compareColumns = Number(params.get("compareCols")); applied = true; }
  // "vendors" (multi) wins; legacy single "vendor" param still accepted.
  const vendorParam = params.get("vendors") ?? params.get("vendor");
  if (vendorParam) {
    state.vendorIds = new Set(vendorParam.split(",").map((s) => s.trim()).filter(Boolean));
    applied = true;
  }
  if (params.get("q")) { state.search = params.get("q"); applied = true; }
  if (params.get("pinnedOnly") === "1") { state.pinnedOnly = true; applied = true; }
  if (params.has("page")) {
    const v = parseInt(params.get("page"), 10);
    if (Number.isFinite(v) && v >= 1) { state.page = v; applied = true; }
  }
  if (params.has("pinned")) {
    state.pinned = new Set((params.get("pinned") ?? "").split(",").map((s) => s.trim()).filter(Boolean));
    pinnedFromURL = true;
    applied = true;
  }
  return applied;
}

/**
 * Keep the cached-tokens and hit-rate fields describing the same usage.
 * In "tokens" mode the token counts are the source of truth; in "rate"
 * mode the percentage is.
 */
function syncCacheFields() {
  const input = parseCount(els.inputTokens.value) || 0;
  if (state.cacheMode === "tokens") {
    state.cachedTokens = parseCount(els.cachedTokens.value) || 0;
    state.hitRate = input > 0 ? (Math.min(state.cachedTokens, input) / input) * 100 : 0;
    els.hitRateNumber.value = state.hitRate.toFixed(1).replace(/\.0$/, "");
  } else {
    state.hitRate = Math.min(100, Math.max(0, parseCount(els.hitRateNumber.value) || 0));
    state.cachedTokens = (input * state.hitRate) / 100;
    els.cachedTokens.value = Math.round(state.cachedTokens);
  }
  els.hitRateRange.value = state.hitRate;
}

function readUsage() {
  state.inputTokens = parseCount(els.inputTokens.value) || 0;
  state.outputTokens = parseCount(els.outputTokens.value) || 0;
  syncCacheFields();
  return getEffectiveUsage({
    inputTokens: state.inputTokens,
    cachedTokens: state.cachedTokens,
    outputTokens: state.outputTokens,
  });
}

function readCustomRates() {
  const parseRate = (el) => {
    const text = String(el?.value ?? "").trim();
    if (!text) return null;
    const n = Number(text);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  state.customInputPer1M = parseRate(els.customInputPrice);
  state.customCachedPer1M = parseRate(els.customCachedPrice);
  state.customOutputPer1M = parseRate(els.customOutputPrice);
  return {
    inputPer1M: state.customInputPer1M,
    cachedInputPer1M: state.customCachedPer1M,
    outputPer1M: state.customOutputPer1M,
  };
}

function setSegmented(container, value) {
  container.querySelectorAll("[data-value]").forEach((button) => {
    button.dataset.active = String(button.dataset.value === value);
    button.setAttribute("aria-pressed", String(button.dataset.value === value));
  });
}

function deltaText(result, cheapest) {
  if (isUnpricedRates(result.rates)) return "Subs Only";
  if (!cheapest || cheapest.cost.total <= 0) return "—";
  if (result.cost.total <= 0) return "Free trial";
  if (result.key === cheapest.key) return "—";
  const pct = (result.cost.total / cheapest.cost.total - 1) * 100;
  return `+${pct.toFixed(1).replace(/\.0$/, "")}%`;
}

/** Apply the comparison-grid column count (2 by default; 3 adds xl:grid-cols-3). */
function applyCompareColumns() {
  const isThree = state.compareColumns === 3;
  els.compareGrid?.classList.toggle("xl:grid-cols-3", isThree);
  if (!els.compareColumnsBtn) return;
  els.compareColumnsBtn.textContent = isThree ? "3 columns" : "2 columns";
  els.compareColumnsBtn.setAttribute("aria-pressed", String(isThree));
  els.compareColumnsBtn.title = isThree
    ? "Switch comparison grid to 2 columns"
    : "Switch comparison grid to 3 columns";
}

function renderTray(allResults) {
  const pinned = allResults
    .filter((r) => state.pinned.has(r.key))
    .sort((a, b) => a.cost.total - b.cost.total);
  const cheapest = pickCheapest(pinned);

  els.compareEmpty.style.display = pinned.length ? "none" : "";
  els.compareClear.style.display = pinned.length ? "" : "none";
  if (els.copySummary) els.copySummary.style.display = pinned.length ? "" : "none";
  if (els.compareColumnsBtn) els.compareColumnsBtn.style.display = pinned.length ? "" : "none";
  applyCompareColumns();

  els.compareGrid.innerHTML = pinned
    .map(
      (r) => `
      <article class="rounded-lg border border-line bg-card p-4">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h4 class="truncate text-sm font-semibold" title="${escapeHTML(r.model.name)}">${escapeHTML(r.model.name)}</h4>
            <p class="text-xs text-muted">${escapeHTML(r.vendor.name)}</p>
          </div>
          <button type="button" class="text-muted hover:text-ink" data-unpin="${escapeHTML(r.key)}"
            aria-label="Remove ${escapeHTML(r.model.name)} from comparison">✕</button>
        </div>
        <div class="mt-3 flex items-center gap-2">
          <p class="text-xl font-semibold tabular-nums">${isUnpricedRates(r.rates) ? "Subs Only" : formatUSD(r.cost.total)}</p>
          ${cheapest && r.key === cheapest.key ? `<span class="badge-solid">Cheapest</span>` : ""}
        </div>
        <p class="text-xs text-muted">${isUnpricedRates(r.rates) ? "no per-token price" : "usage cost"}</p>
        <dl class="mt-3 space-y-1 border-t border-line pt-3 text-xs">
          <div class="flex justify-between"><dt class="text-muted">Input</dt><dd class="tabular-nums">${isUnpricedRates(r.rates) ? "—" : formatUSD(r.cost.input)}</dd></div>
          <div class="flex justify-between"><dt class="text-muted">Cached input</dt><dd class="tabular-nums">${isUnpricedRates(r.rates) ? "—" : formatUSD(r.cost.cached)}</dd></div>
          <div class="flex justify-between"><dt class="text-muted">Output</dt><dd class="tabular-nums">${isUnpricedRates(r.rates) ? "—" : formatUSD(r.cost.output)}</dd></div>
          <div class="flex justify-between"><dt class="text-muted">AA Intelligence Index</dt><dd class="tabular-nums">${r.model.intelligenceIndex == null ? `<span class="text-muted">N/A</span>` : r.model.intelligenceIndex}</dd></div>
        ${
          cheapest && cheapest.cost.total > 0 && r.key !== cheapest.key && !isUnpricedRates(r.rates)
            ? `<div class="flex justify-between"><dt class="text-muted">VS Cheapest</dt><dd class="tabular-nums">${deltaText(r, cheapest)}</dd></div>`
            : ""
        }
        </dl>
      </article>`,
    )
    .join("");
}

function updateSortIndicators() {
  const activeBase = sortBaseOf(state.sort);
  const descending = state.sort === SORT_COLUMNS[activeBase].desc;
  document.querySelectorAll("[data-sort-base]").forEach((button) => {
    const base = button.dataset.sortBase;
    const ind = button.querySelector(".sort-ind");
    if (ind) ind.textContent = base === activeBase ? (descending ? "↓" : "↑") : "";
    const th = button.closest("th");
    if (th) th.setAttribute("aria-sort", base === activeBase ? (descending ? "descending" : "ascending") : "none");
  });
}

function renderTable() {
  updateSortIndicators();
  const usage = readUsage();
  const allResults = buildResults(vendors, usage);
  const custom = customResult(readCustomRates(), usage);
  if (custom) {
    if (!wasCustomDefined && !pinnedFromURL) state.pinned.add(custom.key);
    allResults.push(custom);
  }
  wasCustomDefined = Boolean(custom);
  pinnedFromURL = false; // only the first render defers to a URL pinned list

  const query = state.search.trim().toLowerCase();
  const filtered = allResults.filter((r) => {
    // Custom Pricing is user-defined, not one of the vendor chips: the
    // vendor filter never hides it.
    if (r.vendor.id !== "custom" && state.vendorIds.size && !state.vendorIds.has(r.vendor.id)) return false;
    if (state.hideOlderModels && r.model.older) return false;
    if (state.pinnedOnly && !state.pinned.has(r.key)) return false;
    if (
      query &&
      !`${r.model.name} ${r.model.id} ${r.vendor.name}`.toLowerCase().includes(query)
    ) {
      return false;
    }
    return true;
  });
  const sorted = sortResults(filtered, state.sort);
  // "Cheapest" (badge / vs-cheapest column) is relative to the models that
  // pass the current filters, so the badge is always on a visible row and
  // percentages never compare against a hidden/filtered-out model. $0
  // rows are free-trial endpoints, so pickCheapest ignores them when paid
  // models exist in the pool.
  const cheapest = pickCheapest(sorted);
  lastVisibleResults = sorted;
  lastAllResults = allResults;
  lastUsage = usage;

  const paging = paginate(sorted, state.page, PAGE_SIZE);
  state.page = paging.page; // keep clamped page in sync (also reflected in URL)

  els.resultCount.textContent = paging.items.length
    ? `Showing ${(paging.page - 1) * paging.perPage + 1}–${(paging.page - 1) * paging.perPage + paging.items.length} of ${paging.totalItems} models · USD`
    : `Showing 0 of ${paging.totalItems} models · USD`;

  if (sorted.length === 0) {
    // Name the active filters so an empty table caused by e.g. "older
    // models hidden" is diagnosable instead of mysterious.
    const activeFilters = [];
    if (query) activeFilters.push(`search “${escapeHTML(state.search.trim())}”`);
    if (state.vendorIds.size) {
      const names = [...state.vendorIds]
        .map((id) => escapeHTML(vendors.find((v) => v.vendor.id === id)?.vendor.name ?? id))
        .join(", ");
      activeFilters.push(`vendors: ${names}`);
    }
    if (state.hideOlderModels) activeFilters.push("older models hidden");
    if (state.pinnedOnly) activeFilters.push("selected only");
    const hint = activeFilters.length ? ` (${activeFilters.join(", ")})` : "";
    els.resultsBody.innerHTML = `<tr><td colspan="8" class="px-4 py-10 text-center text-sm text-muted">No models match the current filters${hint}. Try clearing one or more of them.</td></tr>`;
  } else {
    els.resultsBody.innerHTML = paging.items
      .map((r) => {
        const isCheapest = cheapest && r.key === cheapest.key;
        return `
        <tr class="border-t border-line align-top hover:bg-surface">
          <td class="px-2 py-3 sm:px-4">
            <input type="checkbox" data-pin="${escapeHTML(r.key)}" ${state.pinned.has(r.key) ? "checked" : ""}
              class="mt-1 h-4 w-4" aria-label="Pin ${escapeHTML(r.model.name)} for comparison" />
          </td>
          <td class="px-2 py-3 sm:px-4">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-semibold break-words">${escapeHTML(r.model.name)}</span>
              ${isCheapest ? `<span class="badge-solid">Cheapest</span>` : ""}
              ${r.model.older ? `<span class="badge-outline">Older</span>` : ""}
              ${isUnpricedRates(r.rates) ? `<span class="badge-outline">Subs Only</span>` : ""}
            </div>
            <p class="mt-0.5 text-xs text-muted">${escapeHTML(r.vendor.name)}${
              r.model.contextWindow ? ` · ${formatContextWindow(r.model.contextWindow)} context` : ""
            }</p>
          </td>
          <td class="whitespace-nowrap px-2 py-3 sm:px-4 text-center tabular-nums">${r.model.intelligenceIndex == null ? `<span class="text-muted">N/A</span>` : r.model.intelligenceIndex}</td>
          <td class="whitespace-nowrap px-2 py-3 sm:px-4 text-center tabular-nums">${formatUnitPrice(r.rates.inputPer1M)}</td>
          <td class="whitespace-nowrap px-2 py-3 sm:px-4 text-center tabular-nums"
              title="${isUnpricedRates(r.rates) ? "No per-token price — subscription only" : r.rates.cachedInputPer1M == null ? "No published cached rate — billed at the input rate" : "Cached-input (cache hit) rate"}">
            ${formatUnitPrice(r.rates.cachedInputPer1M)}
          </td>
          <td class="whitespace-nowrap px-2 py-3 sm:px-4 text-center tabular-nums">${formatUnitPrice(r.rates.outputPer1M)}</td>
          <td class="whitespace-nowrap px-2 py-3 sm:px-4 text-center">
            ${isUnpricedRates(r.rates) ? `<span class="text-muted" title="No per-token price — subscription only">—</span>` : `<span class="font-semibold tabular-nums">${formatUSD(r.cost.total)}</span>`}
          </td>
          <td class="whitespace-nowrap px-2 py-3 sm:px-4 text-right">
            <span class="text-xs text-muted tabular-nums">${deltaText(r, cheapest)}</span>
          </td>
        </tr>`;
      })
      .join("");
  }

  // Derived cache readouts + validation warning.
  const hitRate = usage.inputPerRequest > 0 ? usage.cachedPerRequest / usage.inputPerRequest : 0;
  els.cacheDerived.textContent =
    `${formatNumber(usage.cachedPerRequest)} cached of ${formatNumber(usage.inputPerRequest)} input tokens · ${formatPercent(hitRate)} hit rate`;
  els.cacheWarning.style.display = usage.cachedExceedsInput ? "" : "none";

  renderPagination(paging);
  renderTray(allResults);
  saveState();
}

function renderPagination(paging) {
  if (!els.pagination) return;
  if (paging.totalPages <= 1) {
    els.pagination.innerHTML = "";
    return;
  }
  const numbers = Array.from({ length: paging.totalPages }, (_, i) => i + 1)
    .map((n) => `<button type="button" data-page="${n}" data-active="${n === paging.page}" aria-current="${n === paging.page ? "page" : "false"}" aria-label="Page ${n}">${n}</button>`)
    .join("");
  els.pagination.innerHTML = `
    <button type="button" data-page="${paging.page - 1}" ${paging.page <= 1 ? "disabled" : ""} class="pg-btn">Previous</button>
    <span class="chips">${numbers}</span>
    <span class="text-xs text-muted tabular-nums">Page ${paging.page} of ${paging.totalPages}</span>
    <button type="button" data-page="${paging.page + 1}" ${paging.page >= paging.totalPages ? "disabled" : ""} class="pg-btn">Next</button>`;
}

function rateRows(vendorFile) {
  return vendorFile.models
    .map((model) => {
      const rates = model.pricing.standard;
      return `
        <tr class="border-t border-line">
          <td class="px-2 py-2.5 font-medium break-words sm:px-4">${escapeHTML(model.name)}</td>
          <td class="px-2 py-2.5 sm:px-4 text-right tabular-nums">${formatUnitPrice(rates.inputPer1M)}</td>
          <td class="px-2 py-2.5 sm:px-4 text-right tabular-nums">${formatUnitPrice(rates.cachedInputPer1M)}</td>
          <td class="px-2 py-2.5 sm:px-4 text-right tabular-nums">${formatUnitPrice(rates.outputPer1M)}</td>
          <td class="hidden px-2 py-2.5 sm:px-4 text-right tabular-nums text-muted sm:table-cell">${formatContextWindow(model.contextWindow)}</td>
        </tr>`;
    })
    .join("");
}

function renderReference() {
  els.pricingList.innerHTML = vendors
    .map((vendorFile, index) => {
      const v = vendorFile.vendor;
      const notes = vendorFile.models
        .filter((m) => m.notes)
        .map((m) => `<li><strong class="text-ink">${escapeHTML(m.name)}:</strong> ${escapeHTML(m.notes)}</li>`)
        .join("");
      return `
      <details class="vendor-details overflow-hidden rounded-md border border-line bg-card" ${index === 0 ? "open" : ""}>
        <summary class="flex cursor-pointer items-center justify-between gap-4 bg-surface px-5 py-4">
          <span class="font-semibold">${escapeHTML(v.name)}
            <span class="ml-2 text-xs font-normal text-muted">${vendorFile.models.length} models · as of ${escapeHTML(v.asOf ?? "—")}</span>
          </span>
          <a class="shrink-0 text-xs text-muted underline-offset-4 hover:text-ink hover:underline"
             href="${escapeHTML(v.sourceUrl)}" target="_blank" rel="noopener">Vendor pricing ↗</a>
        </summary>
        <div class="overflow-x-auto">
          <table class="w-full min-w-[560px] table-fixed text-sm">
            <colgroup>
              <col style="width:40%" />
              <col style="width:15%" />
              <col style="width:15%" />
              <col style="width:15%" />
              <col style="width:15%" />
            </colgroup>
            <thead>
              <tr class="text-left text-[11px] uppercase tracking-[0.12em] text-muted">
                <th class="px-2 py-3 sm:px-4 font-semibold">Model</th>
                <th class="px-2 py-3 sm:px-4 text-right font-semibold">Input / 1M</th>
                <th class="px-2 py-3 sm:px-4 text-right font-semibold">Cached / 1M</th>
                <th class="px-2 py-3 sm:px-4 text-right font-semibold">Output / 1M</th>
                <th class="hidden px-2 py-3 sm:px-4 text-right font-semibold sm:table-cell">Context</th>
              </tr>
            </thead>
            <tbody>${rateRows(vendorFile)}</tbody>
          </table>
        </div>
        ${
          notes
            ? `<div class="border-t border-line px-5 py-4 text-xs leading-relaxed text-muted">
                 <ul class="list-disc space-y-1 pl-4">${notes}</ul>
               </div>`
            : ""
        }
      </details>`;
    })
    .join("");
}

function renderStats() {
  const modelCount = vendors.reduce((sum, v) => sum + v.models.length, 0);
  const latestAsOf = vendors.map((v) => v.vendor.asOf).filter(Boolean).sort().at(-1);
  els.statModels.textContent = modelCount;
  els.statVendors.textContent = vendors.length;
  els.statAsof.textContent = latestAsOf ?? "—";
  els.footerSampled.textContent = latestAsOf ?? "—";
}

function renderVendorChips() {
  const sortedVendors = [...vendors].sort((a, b) => a.vendor.name.localeCompare(b.vendor.name));
  const chips = [{ id: "all", name: "All vendors" }, ...sortedVendors.map((v) => v.vendor)];
  els.vendorFilter.innerHTML = chips
    .map((v) => {
      const active = v.id === "all" ? state.vendorIds.size === 0 : state.vendorIds.has(v.id);
      return `<button type="button" data-value="${escapeHTML(v.id)}" data-active="${active}" aria-pressed="${active}">${escapeHTML(v.name)}</button>`;
    })
    .join("");
}

/** Toggle one vendor in the multi-select filter; "all" clears the selection. */
function toggleVendor(id) {
  if (id === "all") state.vendorIds.clear();
  else if (state.vendorIds.has(id)) state.vendorIds.delete(id);
  else state.vendorIds.add(id);
  renderVendorChips();
}

function setCacheMode(mode) {
  state.cacheMode = mode;
  syncCacheFields();
  setSegmented(els.cacheMode, mode);
  els.cachedField.style.display = mode === "tokens" ? "" : "none";
  els.hitRateField.style.display = mode === "rate" ? "" : "none";
}

function applyStateToForm() {
  els.inputTokens.value = state.inputTokens;
  els.outputTokens.value = state.outputTokens;
  els.cachedTokens.value = state.cachedTokens;
  els.hitRateNumber.value = state.hitRate;
  els.customInputPrice.value = state.customInputPer1M ?? "";
  els.customCachedPrice.value = state.customCachedPer1M ?? "";
  els.customOutputPrice.value = state.customOutputPer1M ?? "";
  els.searchInput.value = state.search;
  els.pinnedOnly.checked = state.pinnedOnly;
  els.hideOlderModels.checked = state.hideOlderModels;
  setCacheMode(state.cacheMode);
  applyCompareColumns();
}

function bindEvents() {
  // Token fields live in a <form>; Enter should recalculate, not reload.
  document.getElementById("usage-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    renderTable();
  });

  // Vendor links sit inside <summary>: follow the link without toggling.
  els.pricingList.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (!link) return;
    event.preventDefault();
    window.open(link.href, "_blank", "noopener");
  });

  for (const el of [els.inputTokens, els.outputTokens, els.cachedTokens, els.customInputPrice, els.customCachedPrice, els.customOutputPrice]) {
    el.addEventListener("input", () => {
      syncCacheFields();
      renderTable();
    });
  }

  els.hitRateNumber.addEventListener("input", () => {
    els.hitRateRange.value = parseCount(els.hitRateNumber.value) || 0;
    renderTable();
  });
  els.hitRateRange.addEventListener("input", () => {
    els.hitRateNumber.value = els.hitRateRange.value;
    renderTable();
  });

  els.cacheMode.addEventListener("click", (event) => {
    const button = event.target.closest("[data-value]");
    if (!button) return;
    setCacheMode(button.dataset.value);
    renderTable();
  });

  els.searchInput.addEventListener("input", () => {
    state.search = els.searchInput.value;
    state.page = 1;
    renderTable();
  });

  els.vendorFilter.addEventListener("click", (event) => {
    const button = event.target.closest("[data-value]");
    if (!button) return;
    toggleVendor(button.dataset.value);
    state.page = 1;
    renderTable();
  });

  // Column-header sorting: click a header to sort ascending, click again for descending.
  els.resultsBody.closest("table")?.querySelector("thead")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-sort-base]");
    if (!button) return;
    const base = button.dataset.sortBase;
    const keys = SORT_COLUMNS[base];
    if (!keys) return;
    state.sort = sortBaseOf(state.sort) === base && state.sort !== keys.desc ? keys.desc : keys.asc;
    state.page = 1;
    renderTable();
  });

  els.hideOlderModels.addEventListener("change", () => {
    state.hideOlderModels = els.hideOlderModels.checked;
    state.page = 1;
    renderTable();
  });

  els.pinnedOnly.addEventListener("change", () => {
    state.pinnedOnly = els.pinnedOnly.checked;
    state.page = 1;
    renderTable();
  });

  els.resultsBody.addEventListener("change", (event) => {
    const checkbox = event.target.closest("[data-pin]");
    if (!checkbox) return;
    if (checkbox.checked) state.pinned.add(checkbox.dataset.pin);
    else state.pinned.delete(checkbox.dataset.pin);
    renderTable();
  });

  els.compareGrid.addEventListener("click", (event) => {
    const button = event.target.closest("[data-unpin]");
    if (!button) return;
    state.pinned.delete(button.dataset.unpin);
    renderTable();
  });

  els.compareClear.addEventListener("click", () => {
    state.pinned.clear();
    renderTable();
  });

  els.compareColumnsBtn?.addEventListener("click", () => {
    state.compareColumns = state.compareColumns === 3 ? 2 : 3;
    applyCompareColumns();
    saveState();
  });

  els.resetUsage.addEventListener("click", () => {
    for (const key of USAGE_KEYS) state[key] = DEFAULTS[key];
    state.page = 1;
    applyStateToForm();
    renderTable();
  });

  els.resetCustomCosts.addEventListener("click", () => {
    for (const key of CUSTOM_KEYS) state[key] = DEFAULTS[key];
    state.pinned.delete("custom/custom");
    els.customInputPrice.value = "";
    els.customCachedPrice.value = "";
    els.customOutputPrice.value = "";
    renderTable();
  });

  els.pagination?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-page]");
    if (!button || button.disabled) return;
    const page = parseInt(button.dataset.page, 10);
    if (!Number.isFinite(page) || page < 1) return;
    state.page = page;
    renderTable();
    document.getElementById("results-table-wrap")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  els.copyLink?.addEventListener("click", () => copyToClipboard(els.copyLink, location.href, "Link copied"));

  els.exportCsv?.addEventListener("click", () => {
    const blob = new Blob([resultsToCSV(lastVisibleResults)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "llm-prices.csv";
    a.click();
    URL.revokeObjectURL(url);
  });

  els.copyCsv?.addEventListener("click", () =>
    copyToClipboard(els.copyCsv, resultsToCSV(lastVisibleResults), "CSV copied"));

  els.copySummary?.addEventListener("click", () => {
    const pinned = lastAllResults
      .filter((r) => state.pinned.has(r.key))
      .sort((a, b) => a.cost.total - b.cost.total);
    copyToClipboard(els.copySummary, comparisonToText(pinned, lastUsage), "Summary copied");
  });
}

async function copyToClipboard(button, text, successLabel) {
  const original = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = successLabel;
  } catch {
    button.textContent = "Copy failed";
  }
  setTimeout(() => { button.textContent = original; }, 2000);
}

async function init() {
  const elementIds = {
    inputTokens: "input-tokens",
    outputTokens: "output-tokens",
    cachedTokens: "cached-tokens",
    hitRateNumber: "hit-rate-number",
    hitRateRange: "hit-rate-range",
    cachedField: "cached-field",
    hitRateField: "hit-rate-field",
    cacheDerived: "cache-derived",
    cacheWarning: "cache-warning",
    cacheMode: "cache-mode",
    resetUsage: "reset-usage",
    resetCustomCosts: "reset-custom-costs",
    copyLink: "copy-link",
    exportCsv: "export-csv",
    copyCsv: "copy-csv",
    copySummary: "copy-summary",
    compareColumnsBtn: "compare-columns",
    customInputPrice: "custom-input-price",
    customCachedPrice: "custom-cached-price",
    customOutputPrice: "custom-output-price",
    searchInput: "search-input",
    vendorFilter: "vendor-filter",
    hideOlderModels: "hide-older-models",
    pinnedOnly: "pinned-only",
    resultCount: "result-count",
    pagination: "pagination",
    resultsBody: "results-body",
    compareGrid: "compare-grid",
    compareEmpty: "compare-empty",
    compareClear: "compare-clear",
    partialWarning: "partial-warning",
    pricingList: "pricing-list",
    statModels: "stat-models",
    statVendors: "stat-vendors",
    statAsof: "stat-asof",
    footerSampled: "footer-sampled",
    errorBox: "error-box",
  };
  for (const [key, id] of Object.entries(elementIds)) {
    els[key] = document.getElementById(id);
  }

  initTheme();
  loadState();
  applyURLState(); // shared-link parameters win over saved preferences
  applyStateToForm();
  bindEvents();

  try {
    const loaded = await loadPricingData();
    vendors = loaded.vendors;
    if (loaded.skipped?.length) {
      const list = loaded.skipped
        .map((s) => `<li><code class="rounded bg-bg px-1.5 py-0.5 text-xs">${escapeHTML(s.filename)}</code> — ${escapeHTML(s.message)}</li>`)
        .join("");
      els.partialWarning.innerHTML =
        `Some pricing data could not be loaded and was skipped. The models below may be incomplete:<ul class="mt-2 list-disc space-y-1 pl-5">${list}</ul>`;
      els.partialWarning.style.display = "";
    }
  } catch (error) {
    console.error(error);
    els.errorBox.style.display = "";
    els.resultsBody.innerHTML = `<tr><td colspan="8" class="px-4 py-10 text-center text-sm text-muted">Pricing data could not be loaded. Serve the site over HTTP (not file://) — see the README — then reload.</td></tr>`;
    return;
  }

  // Drop any URL-supplied vendor ids that don't exist in the loaded data.
  state.vendorIds = new Set([...state.vendorIds].filter((id) => vendors.some((v) => v.vendor.id === id)));
  renderVendorChips();
  renderStats();
  renderReference();
  renderTable();
}

init();
