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

function validateVendorFile(data, filename) {
  if (!data?.vendor?.id || !Array.isArray(data.models)) {
    throw new Error(`${filename} is not a valid vendor file (needs vendor.id and a models array).`);
  }
  for (const model of data.models) {
    if (!model.id || !model.name || !model.pricing) {
      throw new Error(`${filename}: every model needs id, name and pricing.`);
    }
  }
  return data;
}

/**
 * Load all vendor files. A single broken file is skipped (logged to the
 * console) so one bad entry cannot take the whole calculator down;
 * loading fails only when nothing could be loaded at all.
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
  for (const result of loaded) {
    if (result.status === "fulfilled") vendors.push(result.value);
    else console.warn("[llm-price-calc] Skipping vendor file:", result.reason);
  }
  if (vendors.length === 0) {
    throw new Error("No pricing data could be loaded.");
  }
  return vendors;
}
