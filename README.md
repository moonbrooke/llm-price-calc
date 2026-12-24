# LLM Price Calculator

A static website to estimate and compare LLM API costs. Enter input tokens,
output tokens and cached input (as a token count or a hit-rate percentage),
and every model in the data set is priced instantly — including peak /
off-peak rates where a vendor charges them.

## Run it locally

The site fetches its JSON data files, so it must be served over HTTP
(opening `index.html` via `file://` will not work):

```sh
npm run serve          # npx serve . — http://localhost:3000
# or any static server, e.g.:
# python3 -m http.server 8000
```

Tailwind is prebuilt into `assets/css/tailwind.css` (committed, so deploys
need no build step). After adding/changing utility classes in `index.html`
or the JS templates, regenerate it with:

```sh
npm install
npm run build:css
```

## Deploy

There is no build step: the repository root *is* the site.

**GitHub Pages**:

- push to the branch you want to serve and enable *Settings → Pages →
  Source: Deploy from a branch*, or

**Cloudflare Pages** — *Workers & Pages → Create → Pages → Connect to Git*
and use:

| Setting              | Value                     |
| -------------------- | ------------------------- |
| Build command        | *(leave empty)*           |
| Build output dir     | `.` (repository root)     |

Direct upload also works: drag the repo contents into "Upload assets".

## Project structure

```
index.html                  page markup (linked against prebuilt Tailwind CSS)
404.html                    not-found page (GitHub/Cloudflare Pages)
assets/
  css/tailwind.input.css    Tailwind v4 entry (theme tokens, dark variant)
  css/tailwind.css          built output — regenerate with `npm run build:css`
  css/style.css             palette tokens + native-control/component styles
  favicon.svg
  js/
    app.js                  form state, rendering, comparison tray
    calc.js                 pure pricing logic (peak/off-peak, cost, sorting)
    data.js                 loads + validates the vendor JSON files
    format.js               currency/number formatting, "200k"/"1.5M" parsing
    theme.js                light/dark toggle (persisted, OS-aware)
data/vendors/
  index.json                list of vendor files to load
  anthropic.json            one file per vendor …
  openai.json · google.json · deepseek.json · xai.json · mistral.json
  meta.json · moonshot.json · alibaba.json · zhipu.json · cohere.json
```

## Data format

One JSON file per vendor in `data/vendors/`, listed in `index.json`.
All prices are USD per 1M tokens. A model defines one `standard` rate set,
or `peak`/`offPeak` rate sets, or both:

```jsonc
{
  "vendor": {
    "id": "deepseek",
    "name": "DeepSeek",
    "sourceUrl": "https://api-docs.deepseek.com/quick_start/pricing",
    "asOf": "2026-12-22",
    "peakSchedule": {                       // optional; enables "Auto" peak detection
      "days": [1, 2, 3, 4, 5],              // UTC weekdays, JS convention (0 = Sun)
      "rangesUtc": [{ "start": "01:00", "end": "04:00" }],
      "note": "Shown in the pricing reference."
    }
  },
  "models": [
    {
      "id": "deepseek-flash",
      "name": "DeepSeek V4.1 Flash",
      "contextWindow": 1000000,             // optional
      "intelligenceIndex": 40,              // optional; Artificial Analysis Intelligence Index, or null (see below)
      "pricing": {
        "peak":    { "inputPer1M": 0.3,  "cachedInputPer1M": 0.006, "outputPer1M": 1.2 },
        "offPeak": { "inputPer1M": 0.15, "cachedInputPer1M": 0.003, "outputPer1M": 0.6 }
      },
      "notes": "Optional caveats shown under the vendor table."
    }
  ]
}
```

Rules the calculator follows:

- `cachedInputPer1M` may be `null` when a vendor publishes no cached rate;
  cached tokens are then billed at the standard input rate (shown as “—”).
- Period resolution: `Auto` uses the vendor's `peakSchedule` (UTC) when
  present, otherwise `standard`. An explicitly chosen period falls back to
  whichever rate set the model actually defines.
- Cached tokens are a subset of input tokens and are clamped to the
  input total.
- `intelligenceIndex` is the model's score on the
  [Artificial Analysis Intelligence Index](https://artificialanalysis.ai/models#intelligence)
  — the integer score of the highest-effort variant Artificial Analysis
  evaluated for that release (sampled 2026-12-24). Use `null` when
  Artificial Analysis has not evaluated the model; the table shows
  "N/A" for those, and sorting by the Intelligence Index column always
  puts them last.
- `"older": true` (optional, per model) marks a previous-generation model
  superseded by a newer one in the same family. The results table hides
  older models by default; untick "Hide older models" (next to "Selected
  only") to show them, badged "Older". The pricing reference below the
  table always lists every model.

### Adding or updating a vendor/model

1. Add/edit the model's rate sets in `data/vendors/<vendor>.json` and set
   `asOf` to the day you sampled the prices from `sourceUrl`.
2. For a new vendor, create the file and add its filename to
   `data/vendors/index.json`. No code changes needed.

Prices in this repo were sampled 2026-12-22 from each vendor's official
pricing page (linked in every file and in the site's pricing reference).
Vendors change prices, tiers and cache rules frequently — always verify at
the source before budgeting.

## Features

- **Inputs:** input/output tokens per request (accepts `200k`, `1.5M`, …)
  and cached input as tokens or hit-rate %. All costs are per request.
- **Custom costs:** enter your own USD-per-1M input/cached/output rates
  (under “Pricing period”) to add a priced “Custom model” row to the
  comparison; a blank cached rate is billed at the input rate.
- **Compare:** all models priced for the same usage in one sortable table
  (click a column header to sort; search + multi-select vendor filter);
  tick rows to pin models into a side-by-side comparison tray with cost
  breakdowns.
- **Share & export:** the full scenario (usage, period, sort, filters,
  pinned models) is reflected in the URL — use “Copy share link”. Export
  the visible results as CSV (download or copy) or copy a plain-text
  comparison summary.
- **Peak/off-peak:** Auto (current UTC time), Any (both peak and off-peak
  rows where defined), Peak or Off-peak. Models without differentiated
  pricing always use their standard rates.
- **Light/dark mode:** toggle in the header, persisted in `localStorage`,
  defaults to your OS preference. Usage inputs persist too.
- **Tests:** `npm test` runs the unit tests for the pricing logic and
  validates every vendor JSON file.
- Everything runs client-side; no data leaves the browser.
