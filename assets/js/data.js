/**
 * Loading of per-vendor pricing JSON files.
 * data/vendors/index.json lists the vendor files; add a vendor by dropping
 * a new JSON file in that folder and adding its name to the index.
 */

const INDEX_URL = new URL("../../data/vendors/index.json", import.meta.url);

async function fetchJSON(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load ${url} (HTTP ${response.status})`);
  }
  return response.json();
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim() !== "";
}

function validateRates(rates, where) {
  // Any rate may be null when the vendor publishes no such price: a null
  // cached rate bills at the input rate, and null input+output rates mean
  // the model has no per-token price at all (e.g. subscription-only).
  for (const field of ["inputPer1M", "cachedInputPer1M", "outputPer1M"]) {
    const value = rates[field];
    if (value !== null && value !== undefined && (!Number.isFinite(value) || value < 0)) {
      throw new Error(`${where}: ${field} must be null or a finite number >= 0.`);
    }
  }
}

export function validateVendorFile(data, filename = "vendor file") {
  const v = data?.vendor;
  if (!v || !isNonEmptyString(v.id) || !isNonEmptyString(v.name) || !isNonEmptyString(v.sourceUrl)) {
    throw new Error(`${filename} is not a valid vendor file (needs vendor.id, vendor.name and vendor.sourceUrl).`);
  }
  if (v.asOf !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(v.asOf)) {
    throw new Error(`${filename}: vendor.asOf must be YYYY-MM-DD.`);
  }
  if (!Array.isArray(data.models) || data.models.length === 0) {
    throw new Error(`${filename} is not a valid vendor file (needs a non-empty models array).`);
  }
  const seen = new Set();
  for (const model of data.models) {
    const where = `${filename}: model ${model?.id ?? "(missing id)"}`;
    if (!isNonEmptyString(model?.id) || !isNonEmptyString(model?.name) || !model?.pricing) {
      throw new Error(`${filename}: every model needs id, name and pricing.`);
    }
    if (seen.has(model.id)) throw new Error(`${where}: duplicate model id.`);
    seen.add(model.id);
    if (model.contextWindow !== undefined && (!Number.isFinite(model.contextWindow) || model.contextWindow <= 0)) {
      throw new Error(`${where}: contextWindow must be a positive number.`);
    }
    if (model.older !== undefined && typeof model.older !== "boolean") {
      throw new Error(`${where}: older must be a boolean.`);
    }
    if (
      model.intelligenceIndex !== undefined &&
      model.intelligenceIndex !== null &&
      (!Number.isFinite(model.intelligenceIndex) || model.intelligenceIndex < 0)
    ) {
      throw new Error(`${where}: intelligenceIndex must be null or a finite number >= 0.`);
    }
    if (model.pricing.standard === undefined) {
      throw new Error(`${where}: pricing needs a standard rate set.`);
    }
    validateRates(model.pricing.standard ?? {}, `${where} (standard)`);
  }
  return data;
}

/**
 * Load all vendor files. A single broken file is skipped so one bad entry
 * cannot take the whole calculator down; loading fails only when nothing
 * could be loaded at all. Returns { vendors, skipped: [{filename, message}] }
 * so the UI can warn about partial data instead of failing silently.
 */
export async function loadPricingData() {
  const index = await fetchJSON(INDEX_URL);
  if (!Array.isArray(index.vendors) || index.vendors.length === 0) {
    throw new Error("data/vendors/index.json lists no vendor files.");
  }

  const loaded = await Promise.allSettled(
    index.vendors.map(async (filename) => {
      const url = new URL(`../../data/vendors/${filename}`, import.meta.url);
      return validateVendorFile(await fetchJSON(url), filename);
    }),
  );

  const vendors = [];
  const skipped = [];
  loaded.forEach((result, i) => {
    if (result.status === "fulfilled") vendors.push(result.value);
    else {
      console.warn("[llm-price-calc] Skipping vendor file:", result.reason);
      skipped.push({ filename: index.vendors[i], message: result.reason?.message ?? String(result.reason) });
    }
  });
  if (vendors.length === 0) {
    throw new Error("No pricing data could be loaded.");
  }
  return { vendors, skipped };
}
