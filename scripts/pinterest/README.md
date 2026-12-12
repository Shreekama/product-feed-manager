# Pinterest catalog feeds

The app generates one feed per country for Pinterest, each priced in that
country's currency. Pinterest still has to be told those feeds exist: it pulls a
catalog *data source* from a URL on its own daily schedule. This script creates
or repoints one Pinterest RETAIL feed per country, pointed at that country's
feed.

`markets.json` is the list — 37 countries, each with the source the app writes,
the currency the app prices it in, and the Pinterest locale for the (English)
product text. It was generated from the live `feeds` table and verified against
it.

A market's feed reaches Pinterest one of two ways:

- **30 markets** publish to a Google Sheet, which Pinterest reads at that
  sheet's `export?format=csv` URL.
- **7 markets** (IL, SE, MX, MY, ZA, RU, NO) have no sheet. They output CSV, and
  each run also writes `feeds/<feedId>/latest.csv` to R2, which the Worker
  serves publicly at a URL that never changes. New markets should be added this
  way — it needs no Google sheet and no manual sharing step.

## What Pinterest needs first

These are account settings, not code:

1. A **Pinterest business account** that owns (or will own) the catalog.
2. **shreekama.com claimed** on that account — Pinterest refuses catalog
   ingestion for an unclaimed domain, and every `link` in the feed is on it.
3. An app in the [developer portal](https://developers.pinterest.com/apps/)
   with **standard access** (trial access can create feeds but is capped).
4. An **OAuth access token** for that account with the `catalogs:read` and
   `catalogs:write` scopes. There is no plain "API key" — the token comes from
   the authorization-code flow, or `client_credentials` against the app's
   client id/secret. Access tokens are short-lived; this script only needs one
   for the few seconds it runs, because afterwards Pinterest fetches the feeds
   by URL with no token involved.

If the token's account does not own the catalog, pass `--ad-account-id` and give
the token's user the Owner, Admin or Catalogs Manager role on that ad account.

## Running it

Dry run first — it prints the plan and fetches every sheet to confirm it serves
CSV in the expected currency, but writes nothing:

```bash
PINTEREST_ACCESS_TOKEN=... node scripts/pinterest/sync-feeds.mjs
```

Then apply:

```bash
PINTEREST_ACCESS_TOKEN=... node scripts/pinterest/sync-feeds.mjs --apply
```

Useful flags:

| Flag | Why |
| --- | --- |
| `--only US,GB,AE` | just those markets |
| `--limit 20` | Pinterest caps feeds per account; create the top markets first (`markets.json` is in priority order) |
| `--catalog-id <id>` | required if the account has more than one RETAIL catalog |
| `--ad-account-id <id>` | act as that ad account's owner |
| `--create-only` | only add feeds for countries that have none yet |
| `--update-only` | only repoint feeds that already exist |
| `--skip-verify` | don't fetch the sheets |

A feed is matched to a market by its **country**, not its name or URL — names
and source URLs change over a feed's life, and Pinterest cannot move a feed to
another country, so country is the only stable identity.

Running from a Claude cloud session, prefix with `NODE_USE_ENV_PROXY=1` so
Node's `fetch` goes through the session proxy that holds the token.

A CSV-backed market must have run at least once before Pinterest is pointed at
it, or `latest.csv` does not exist yet and the dry run will say so.

Re-running is safe: a market's feed is left alone when already correct, and
patched when the location, currency, format or schedule has drifted.
`default_country` and `default_locale` cannot be changed after creation — the
script says so rather than silently leaving a feed on the wrong country.

## Feed names

Two conventions, one per side:

| Where | Name | Set by |
| --- | --- | --- |
| This app | `<Channel> - <what it feeds>` | whoever creates the feed |
| Pinterest | `Shreekama <Country> (<CC>)` | this script, on every run |

In the app the channel comes first, because that is what you are scanning for
in a list of forty: `Pinterest - India (IN)`, `Google - Merchant Center`,
`Google - Local Inventory`, `Instagram - Shop Catalogue`. A per-market feed
uses the market as its descriptor; a one-off feed uses whatever it feeds.

They differ on purpose: inside the app a name has to say which channel it
feeds, while inside Pinterest every feed is a Pinterest feed, so the useful
label is the brand and the market. The script treats `name` as drift — a feed
whose name no longer matches is patched back, so the Pinterest side cannot
wander out of convention as long as the script is what touches it.

## What each feed gets

| Field | Value |
| --- | --- |
| `catalog_type` | `RETAIL` |
| `name` | `Shreekama <Country> (<CC>)` |
| `format` | `CSV` |
| `location` | the market's sheet as CSV, or `…/api/feeds/file?key=feeds/<feedId>/latest.csv` |
| `default_country` | the market, e.g. `AE` |
| `default_currency` | read from the sheet's own `price` column, e.g. `AED` |
| `default_locale` | nearest English locale Pinterest offers (`en-US`, `en-GB`, `en-CA`, `en-AU`, `en-IN`) |
| `default_availability` | `IN_STOCK` (the feeds already filter to in-stock variants) |
| `preferred_processing_schedule` | 00:30 Asia/Kolkata — an hour after the app regenerates the sheets |

## Tests

```bash
node --test scripts/pinterest/sync-feeds.test.mjs
```
