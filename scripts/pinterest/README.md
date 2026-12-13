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

Every market reaches Pinterest the same way: the feed outputs CSV, each run
writes `feeds/<feedId>/latest.csv` to R2, and the Worker serves that publicly at
a URL that never changes. A market needs nothing in Drive and no manual sharing
step — just its `feedId`.

Until December 2026, 30 of the 37 markets were instead published to a Google
Sheet and read at that sheet's `export?format=csv` URL. That meant one Drive
file per market, each of which had to stay shared with anyone holding the link,
to carry a second copy of a CSV the app was already writing to R2. The sheets
were dropped; `google_sheet_id` is now null on every Pinterest feed.

## What Pinterest needs first

These are account settings, not code:

1. A **Pinterest business account** that owns (or will own) the catalog.
2. **shreekama.com claimed** on that account — Pinterest refuses catalog
   ingestion for an unclaimed domain, and every `link` in the feed is on it.
3. An app in the [developer portal](https://developers.pinterest.com/apps/)
   with **standard access** (trial access can create feeds but is capped).
4. An **OAuth access token** for that account with the `catalogs:read` and
   `catalogs:write` scopes. There is no plain "API key", and the portal's own
   *Configure → Generate Access Token* button is no help: a production token
   from it carries a fixed `pins:read boards:read user_accounts:read` and no
   catalog scope. The token has to come from one of the OAuth grants against
   the app's client id and secret, both POSTed to
   `https://api.pinterest.com/v5/oauth/token` with
   `Authorization: Basic base64(client_id:client_secret)`:

   - `grant_type=client_credentials` with `scope=catalogs:read,catalogs:write`
     — one request, no redirect URI, but it needs two-factor authentication on
     the app owner's Pinterest account.
   - `grant_type=authorization_code` — send the owner to
     `https://www.pinterest.com/oauth/?client_id=…&redirect_uri=…&response_type=code&scope=catalogs:read,catalogs:write`,
     then exchange the `code` it redirects back with. The `redirect_uri` must
     match one registered on the app exactly.

   An access token lasts 30 days (`expires_in: 2592000`). A refresh token lasts
   60 days and can be refreshed indefinitely; the old 365-day refresh tokens are
   no longer issued. This script only needs a token for the few seconds it runs
   — afterwards Pinterest fetches the feeds by URL with no token involved.

If the token's account does not own the catalog, pass `--ad-account-id` and give
the token's user the Owner, Admin or Catalogs Manager role on that ad account.

## Running it

Dry run first — it prints the plan and fetches every source to confirm it serves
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
| `--skip-verify` | don't fetch the source files |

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
| `location` | `…/api/feeds/file?key=feeds/<feedId>/latest.csv` |
| `default_country` | the market, e.g. `AE` |
| `default_currency` | read from the feed's own `price` column, e.g. `AED` |
| `default_locale` | nearest English locale Pinterest offers (`en-US`, `en-GB`, `en-CA`, `en-AU`, `en-IN`) |
| `default_availability` | `IN_STOCK` (the feeds already filter to in-stock variants) |
| `preferred_processing_schedule` | 00:30 Asia/Kolkata — an hour after the app regenerates the feeds |

## Tests

```bash
node --test scripts/pinterest/sync-feeds.test.mjs
```
