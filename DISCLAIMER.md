# Disclaimer

**Last updated:** 26 December 2026

This website, the **LLM Price Calculator**, is a free, informational tool for
estimating and comparing the cost of LLM API usage. Please read this
disclaimer before relying on any figure shown on the site.

## Estimates only

- All costs, comparisons, and rankings shown are **estimates for
  informational purposes only**. They are not quotes, offers, invoices, or
  financial advice, and they do not create any contractual relationship with
  a vendor.
- The calculation is deliberately simplified:
  `cost = ((input − cached) × inputRate + cached × cachedRate + output × outputRate) / 1M`,
  using list prices in USD per 1M tokens.
- The estimates may **omit** charges that vendors apply in practice,
  including pricing tiers, long-context rates, batch or priority/processing
  modes, cache-write and cache-storage fees, minimums, taxes, regional
  pricing, negotiated discounts, and free allowances. Individual vendor
  notes on the site flag some of these — always read them.

## Pricing data may be out of date

- Prices are sampled from each vendor's official pricing page on the date
  shown on the site (and per vendor in `data/vendors/*.json`, field `asOf`).
- Vendors change prices, tiers, and cache rules frequently and without
  notice. A figure shown here may no longer match what a vendor charges
  today.
- **Always confirm the current price at the vendor's own pricing page**
  (linked from the pricing reference on the site) before budgeting,
  committing to a purchase, or making a business decision.

## Third-party data and marks

- The "AA Index" column shows the Artificial Analysis Intelligence Index as
  published by [Artificial Analysis](https://artificialanalysis.ai/models#intelligence).
  It is reproduced for comparison only, is shown as "N/A" where Artificial
  Analysis has not evaluated a model, and should not be treated as an
  independent assessment by this site.
- Model and vendor names, and other trademarks, belong to their respective
  owners. This site is **not affiliated with, endorsed by, or sponsored by**
  any vendor named here, and no vendor relationship is implied.

## Your inputs and custom pricing

- Results depend entirely on the token counts and custom rates you enter.
  Custom pricing is whatever you type in — the site does not verify it
  against any vendor's rates.
- If you share a link or export from this site, you are responsible for
  checking that the numbers are accurate and are presented in context.

## No warranty

The site and its data are provided "as is" and "as available", without
warranties of any kind. See the [Terms of Use](TERMS_OF_USE.md) for the full
terms, including the limitation of liability.
