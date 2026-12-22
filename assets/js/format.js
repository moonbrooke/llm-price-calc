/** Number, currency and token-count formatting/parsing helpers. */

const intFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

/** Grouped integer, e.g. 20000 -> "20,000". */
export function formatNumber(value) {
  if (!Number.isFinite(value)) return "—";
  return intFormatter.format(Math.round(value));
}

/** USD amount with decimals adapted to magnitude (tiny costs stay readable). */
export function formatUSD(value) {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const decimals = abs === 0 ? 2 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

/** Per-1M-token unit price, trailing zeros trimmed (0.003000 -> "$0.003"). */
export function formatUnitPrice(value) {
  if (value == null || !Number.isFinite(value)) return "—";
  const decimals = value >= 1 ? 2 : value >= 0.01 ? 4 : 6;
  const trimmed = value.toFixed(decimals).replace(/\.?0+$/, "");
  return `$${trimmed}`;
}

/** Fraction (0..1) -> "50%" / "12.5%". */
export function formatPercent(fraction, digits = 1) {
  if (!Number.isFinite(fraction)) return "—";
  const pct = fraction * 100;
  const text = pct.toFixed(digits).replace(/\.0$/, "");
  return `${text}%`;
}

/** Context window size -> "1M" / "500K" / "12K". */
export function formatContextWindow(tokens) {
  if (!tokens) return "—";
  if (tokens >= 1_000_000) return `${trimZeros(tokens / 1_000_000)}M`;
  if (tokens >= 1_000) return `${trimZeros(tokens / 1_000)}K`;
  return `${tokens}`;
}

function trimZeros(value) {
  return String(Number(value.toFixed(2)));
}

/**
 * Parse a user-entered token count. Accepts plain numbers, thousands
 * separators, and k/M/B suffixes: "20000", "20,000", "200k", "1.5M".
 * Returns NaN for empty/invalid input.
 */
export function parseCount(raw) {
  if (typeof raw === "number") return raw;
  if (raw == null) return NaN;
  const text = String(raw).trim().toLowerCase().replace(/[\s,_]/g, "").replace(/%$/, "");
  if (!text) return NaN;
  const match = /^(\d*\.?\d+)([kmb])?$/.exec(text);
  if (!match) return NaN;
  const multiplier = { k: 1e3, m: 1e6, b: 1e9 }[match[2]] ?? 1;
  return parseFloat(match[1]) * multiplier;
}
