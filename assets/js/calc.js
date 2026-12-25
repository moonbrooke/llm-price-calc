/**
 * Pure pricing logic: usage normalisation and cost calculation.
 * No DOM access here, so this module is unit-testable.
 *
 * Data shape (see data/vendors/*.json):
 *   model.pricing.standard
 *     -> { inputPer1M, cachedInputPer1M, outputPer1M }  (USD, all nullable)
 *   Null input+output rates = unpriced model (no per-token price published,
 *   e.g. subscription-only); see isUnpricedRates.
 * Vendors that charge differently by time of day (DeepSeek) list their
 * peak and off-peak rates as separate models.
 */

/**
 * Normalise raw user input into billable token counts.
 * Cached tokens are a subset of input tokens; clamp into [0, input].
 */
export function getEffectiveUsage({ inputTokens = 0, cachedTokens = 0, outputTokens = 0 } = {}) {
  const input = Math.max(0, Number(inputTokens) || 0);
  const cached = Math.min(input, Math.max(0, Number(cachedTokens) || 0));
  return {
    inputPerRequest: input,
    cachedPerRequest: cached,
    uncachedPerRequest: input - cached,
    outputPerRequest: Math.max(0, Number(outputTokens) || 0),
    cachedExceedsInput: (Number(cachedTokens) || 0) > input,
  };
}

/**
 * True when a model publishes no per-token price at all (both input and
 * output rates null, e.g. subscription-only models). Such rows have no
 * meaningful usage cost and are displayed as "—", never as $0/free.
 */
export function isUnpricedRates(rates) {
  return rates?.inputPer1M == null && rates?.outputPer1M == null;
}

/**
 * Cost per request for one rate set given effective usage.
 * A null cachedInputPer1M means no published cache discount:
 * cached tokens are then billed at the standard input rate.
 * Null input/output rates price as $0 here; check isUnpricedRates first
 * when displaying.
 */
export function calculateCost(rates, usage) {
  const inputPrice = rates?.inputPer1M ?? 0;
  const cachedPrice = rates?.cachedInputPer1M ?? inputPrice;
  const outputPrice = rates?.outputPer1M ?? 0;

  const input = (usage.uncachedPerRequest * inputPrice) / 1e6;
  const cached = (usage.cachedPerRequest * cachedPrice) / 1e6;
  const output = (usage.outputPerRequest * outputPrice) / 1e6;
  return { input, cached, output, total: input + cached + output };
}

/**
 * Flatten vendors into priced results for the current usage:
 * one result per model, priced at its standard rate set.
 */
export function buildResults(vendors, usage) {
  const results = [];
  for (const vendorFile of vendors) {
    const vendor = vendorFile.vendor;
    for (const model of vendorFile.models ?? []) {
      const rates = model.pricing?.standard;
      if (!rates) continue;
      results.push({
        key: `${vendor.id}/${model.id}`,
        vendor,
        model,
        rates,
        cost: calculateCost(rates, usage),
      });
    }
  }
  return results;
}

/**
 * Cheapest result, ignoring $0 rows (free-trial endpoints, not production
 * prices) when any paid result exists. Used by both the headline summary
 * and the comparison tray so they always agree.
 */
export function pickCheapest(results) {
  if (!results?.length) return null;
  const paid = results.filter((r) => r.cost.total > 0);
  const pool = paid.length ? paid : results;
  return pool.reduce((best, r) => (!best || r.cost.total < best.cost.total ? r : best), null);
}

function csvCell(value) {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Results as CSV text (header + one row per result), for export/copy. */
export function resultsToCSV(results) {
  const header = ["Model", "Vendor", "Context window", "Input per 1M (USD)", "Cached per 1M (USD)", "Output per 1M (USD)", "Usage cost (USD)", "Intelligence Index"];
  const lines = [header.map(csvCell).join(",")];
  for (const r of results) {
    lines.push([
      r.model.name, r.vendor.name,
      r.model.contextWindow ?? "", r.rates.inputPer1M, r.rates.cachedInputPer1M ?? "", r.rates.outputPer1M,
      isUnpricedRates(r.rates) ? "" : r.cost.total.toFixed(6), r.model.intelligenceIndex ?? "N/A",
    ].map(csvCell).join(","));
  }
  return lines.join("\n");
}

/** Plain-text comparison summary for pasting into a doc/chat. */
export function comparisonToText(pinned, usage) {
  if (!pinned?.length) return "";
  const money = (n) => `$${Number(n).toFixed(6).replace(/\.?0+$/, "") || "0"}`;
  const lines = [
    "LLM cost comparison",
    `Usage: ${usage.inputPerRequest} input tokens (${usage.cachedPerRequest} cached), ${usage.outputPerRequest} output tokens`,
    "",
  ];
  for (const r of pinned) {
    lines.push(
      isUnpricedRates(r.rates)
        ? `${r.model.name} (${r.vendor.name}): no per-token price (subscription only)`
        : `${r.model.name} (${r.vendor.name}): ${money(r.cost.total)} ` +
          `(input ${money(r.cost.input)}, cached ${money(r.cost.cached)}, output ${money(r.cost.output)})`,
    );
  }
  return lines.join("\n");
}

/**
 * Build a result row for user-entered custom rates (USD per 1M tokens).
 * Returns null until at least an input or output rate is present.
 * A missing cached rate (null) is billed at the input rate, matching
 * models with no published cached rate.
 */
export function customResult(rates, usage) {
  const clean = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
  const inputPer1M = clean(rates?.inputPer1M);
  const outputPer1M = clean(rates?.outputPer1M);
  if (inputPer1M == null && outputPer1M == null) return null;
  const normalized = {
    inputPer1M: inputPer1M ?? 0,
    cachedInputPer1M: clean(rates?.cachedInputPer1M),
    outputPer1M: outputPer1M ?? 0,
  };
  return {
    key: "custom/custom",
    vendor: { id: "custom", name: "User-defined" },
    model: { id: "custom", name: "Custom Pricing" },
    rates: normalized,
    cost: calculateCost(normalized, usage),
  };
}

/** Slice one page out of a result list, clamping the page into range. */
export function paginate(results, page = 1, perPage = 20) {
  const totalItems = results?.length ?? 0;
  const size = Number.isFinite(perPage) && perPage > 0 ? Math.floor(perPage) : 20;
  const totalPages = Math.max(1, Math.ceil(totalItems / size));
  const current = Number.isFinite(page) ? Math.min(totalPages, Math.max(1, Math.floor(page))) : 1;
  const start = (current - 1) * size;
  return { items: (results ?? []).slice(start, start + size), page: current, totalPages, totalItems, perPage: size };
}

export function sortResults(results, sortKey = "total-asc") {
  const sorted = [...results];
  const dir = String(sortKey).endsWith("-desc") ? -1 : 1;
  const base = String(sortKey).replace(/-(asc|desc)$/, "");
  const numeric = {
    input: (r) => r.rates.inputPer1M,
    // No published cached rate = billed at the input rate, so sort by that.
    cached: (r) => r.rates.cachedInputPer1M ?? r.rates.inputPer1M,
    output: (r) => r.rates.outputPer1M,
  };
  if (base === "name") {
    sorted.sort((a, b) => dir * a.model.name.localeCompare(b.model.name));
  } else if (base === "intelligence") {
    // Models without an Artificial Analysis Intelligence Index (null/absent)
    // always sort last, in both directions.
    sorted.sort((a, b) => {
      const av = a.model?.intelligenceIndex;
      const bv = b.model?.intelligenceIndex;
      const aMissing = !Number.isFinite(av);
      const bMissing = !Number.isFinite(bv);
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;
      return dir * (av - bv);
    });
  } else if (base === "total" || !numeric[base]) {
    // $0 usage-cost rows are free-trial endpoints, not production prices:
    // they sink below every paid row in both directions (and in the
    // unknown-key fallback, which is total-ascending). With no tokens
    // entered every row is $0, so the comparison degrades to a no-op.
    const factor = base === "total" ? dir : 1;
    sorted.sort((a, b) => {
      const aFree = a.cost.total === 0;
      const bFree = b.cost.total === 0;
      if (aFree !== bFree) return aFree ? 1 : -1;
      return factor * (a.cost.total - b.cost.total);
    });
  } else {
    const get = numeric[base];
    // Unpriced models (null rate) always sort last, in both directions.
    sorted.sort((a, b) => {
      const av = get(a);
      const bv = get(b);
      const aMissing = !Number.isFinite(av);
      const bMissing = !Number.isFinite(bv);
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;
      return dir * (av - bv);
    });
  }
  return sorted;
}
