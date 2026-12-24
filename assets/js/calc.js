/**
 * Pure pricing logic: peak/off-peak resolution, usage normalisation and
 * cost calculation. No DOM access here, so this module is unit-testable.
 *
 * Data shape (see data/vendors/*.json):
 *   model.pricing.standard | .peak | .offPeak
 *     -> { inputPer1M, cachedInputPer1M (nullable), outputPer1M }  (USD)
 *   vendor.peakSchedule (optional)
 *     -> { days: [1..5], rangesUtc: [{ start: "01:00", end: "04:00" }] }
 */

export const PERIOD_LABELS = {
  standard: "Standard rates",
  peak: "Peak rates",
  offPeak: "Off-peak rates",
};

/** True when the model prices peak and off-peak differently. */
export function hasDifferentiatedPricing(model) {
  return Boolean(model.pricing?.peak || model.pricing?.offPeak);
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Is `date` inside a vendor's peak schedule? (Evaluated in UTC.) */
export function isPeakNow(schedule, date = new Date()) {
  if (!schedule?.rangesUtc?.length) return false;
  const day = date.getUTCDay();
  const dayAllowed = (d) => !Array.isArray(schedule.days) || schedule.days.includes(d);
  const nowMinutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return schedule.rangesUtc.some((range) => {
    const start = toMinutes(range.start);
    const end = toMinutes(range.end);
    if (end > start) {
      return dayAllowed(day) && nowMinutes >= start && nowMinutes < end;
    }
    // Range wraps past midnight (e.g. Mon 22:00–02:00): the tail belongs to
    // the *next* day, so early-morning hours check the previous day.
    return (
      (dayAllowed(day) && nowMinutes >= start) ||
      (dayAllowed((day + 6) % 7) && nowMinutes < end)
    );
  });
}

/**
 * Pick the price set to bill a model at for a requested period.
 * period: "auto" | "standard" | "peak" | "offPeak"
 * "auto" uses the vendor's peak schedule when present, else standard.
 * Falls back to whichever rate set the model actually defines.
 */
export function resolvePricing(model, vendor, period = "auto", now = new Date()) {
  const pricing = model.pricing ?? {};
  let wanted = period;
  if (wanted === "auto") {
    wanted = vendor?.peakSchedule
      ? isPeakNow(vendor.peakSchedule, now)
        ? "peak"
        : "offPeak"
      : "standard";
  }
  const fallbackOrder = [wanted, "standard", "peak", "offPeak"];
  const used = fallbackOrder.find((key) => pricing[key]);
  return {
    rates: pricing[used] ?? null,
    periodUsed: used ?? "standard",
    label: PERIOD_LABELS[used] ?? "Standard rates",
    wanted,
  };
}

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
 * Cost per request for one rate set given effective usage.
 * A null cachedInputPer1M means no published cache discount:
 * cached tokens are then billed at the standard input rate.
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
 * Flatten vendors into priced results for the current usage/period.
 * Period "any" expands models with peak/off-peak pricing into one result
 * per variant (peak and off-peak rows); all other periods yield one
 * result per model. Differentiated results carry a "#peak"/"#offPeak"
 * key suffix so each variant can be pinned/compared independently.
 */
export function buildResults(vendors, usage, period = "auto", now = new Date()) {
  const results = [];
  const push = (vendor, model, rates, periodUsed, differentiated) => {
    results.push({
      key: differentiated
        ? `${vendor.id}/${model.id}#${periodUsed}`
        : `${vendor.id}/${model.id}`,
      vendor,
      model,
      rates,
      periodUsed,
      periodLabel: PERIOD_LABELS[periodUsed] ?? "Standard rates",
      differentiated,
      cost: calculateCost(rates, usage),
    });
  };

  for (const vendorFile of vendors) {
    const vendor = vendorFile.vendor;
    for (const model of vendorFile.models ?? []) {
      const differentiated = hasDifferentiatedPricing(model);
      if (period === "any" && differentiated) {
        for (const variant of ["peak", "offPeak"]) {
          if (model.pricing?.[variant]) {
            push(vendor, model, model.pricing[variant], variant, true);
          }
        }
        continue;
      }
      const resolved = resolvePricing(model, vendor, period, now);
      if (!resolved.rates) continue;
      push(vendor, model, resolved.rates, resolved.periodUsed, differentiated);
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
  const header = ["Model", "Vendor", "Period", "Context window", "Input per 1M (USD)", "Cached per 1M (USD)", "Output per 1M (USD)", "Usage cost (USD)", "Intelligence Index"];
  const lines = [header.map(csvCell).join(",")];
  for (const r of results) {
    lines.push([
      r.model.name, r.vendor.name, r.differentiated ? r.periodLabel.replace(" rates", "") : "Standard",
      r.model.contextWindow ?? "", r.rates.inputPer1M, r.rates.cachedInputPer1M ?? "", r.rates.outputPer1M,
      r.cost.total.toFixed(6), r.model.intelligenceIndex ?? "N/A",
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
      `${r.model.name} (${r.vendor.name}${r.differentiated ? `, ${r.periodLabel.replace(" rates", "")}` : ""}): ${money(r.cost.total)} ` +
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
    vendor: { id: "custom", name: "Custom" },
    model: { id: "custom", name: "User's Custom" },
    rates: normalized,
    periodUsed: "standard",
    periodLabel: PERIOD_LABELS.standard,
    differentiated: false,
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
    total: (r) => r.cost.total,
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
  } else if (numeric[base]) {
    const get = numeric[base];
    sorted.sort((a, b) => dir * (get(a) - get(b)));
  } else {
    sorted.sort((a, b) => a.cost.total - b.cost.total);
  }
  return sorted;
}
