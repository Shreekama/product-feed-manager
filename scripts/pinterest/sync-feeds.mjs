#!/usr/bin/env node
/**
 * Register this app's per-country Pinterest feeds as RETAIL data sources in a
 * Pinterest catalog, one feed per country, each with that country's currency.
 *
 * The app already publishes every country feed as a public CSV (the Google
 * Sheet's `export?format=csv` URL), so Pinterest just needs to be pointed at
 * it — Pinterest then re-downloads it on its own daily schedule.
 *
 * Reference: POST/PATCH /v5/catalogs/feeds, Pinterest REST API v5
 * (pinterest/api-description, v5/openapi.yaml — CatalogsRetailFeedsCreateRequest).
 *
 *   PINTEREST_ACCESS_TOKEN=... node scripts/pinterest/sync-feeds.mjs            # dry run
 *   PINTEREST_ACCESS_TOKEN=... node scripts/pinterest/sync-feeds.mjs --apply
 *
 * Options
 *   --apply              actually create/update feeds (default: print the plan only)
 *   --catalog-id <id>    target catalog; omit to use the account's default RETAIL catalog
 *   --ad-account-id <id> act as this ad account's owner (Business Access)
 *   --only US,GB,AE      limit to these countries
 *   --limit <n>          stop after n markets (Pinterest caps feeds per account)
 *   --create-only        only add feeds for countries that have none yet
 *   --update-only        only repoint feeds that already exist
 *   --skip-verify        don't fetch each sheet to confirm it serves CSV
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://api.pinterest.com/v5';
const HERE = dirname(fileURLToPath(import.meta.url));

// ─── arguments ────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const opts = { apply: false, skipVerify: false, only: null, limit: null, catalogId: null, adAccountId: null, createOnly: false, updateOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) fail(`${arg} needs a value`);
      return v;
    };
    switch (arg) {
      case '--apply': opts.apply = true; break;
      case '--skip-verify': opts.skipVerify = true; break;
      case '--create-only': opts.createOnly = true; break;
      case '--update-only': opts.updateOnly = true; break;
      case '--catalog-id': opts.catalogId = next(); break;
      case '--ad-account-id': opts.adAccountId = next(); break;
      case '--only': opts.only = next().split(',').map((c) => c.trim().toUpperCase()).filter(Boolean); break;
      case '--limit': opts.limit = Number(next()); break;
      case '--help': case '-h': console.log(readFileSync(new URL(import.meta.url)).toString().split('\n').slice(1, 26).join('\n')); process.exit(0);
      default: fail(`unknown option: ${arg}`);
    }
  }
  return opts;
}

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

// ─── Pinterest API ────────────────────────────────────────────────────────────

const token = process.env.PINTEREST_ACCESS_TOKEN;
/** Set from argv in main(); the defaults keep the helpers importable from tests. */
let opts = parseArgs([]);

async function api(method, path, body) {
  const url = new URL(`${API}${path}`);
  if (opts.adAccountId) url.searchParams.set('ad_account_id', opts.adAccountId);

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const detail = json?.message || json?.error_description || text.slice(0, 300) || '(empty body)';
    throw new Error(`${method} ${path} → HTTP ${res.status}: ${detail}`);
  }
  return json;
}

/** Walk a bookmark-paginated collection to the end. */
async function apiList(path) {
  const items = [];
  let bookmark = null;
  do {
    const sep = path.includes('?') ? '&' : '?';
    const page = await api('GET', `${path}${sep}page_size=100${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ''}`);
    items.push(...(page?.items || []));
    bookmark = page?.bookmark || null;
  } while (bookmark);
  return items;
}

// ─── feed definitions ─────────────────────────────────────────────────────────

const CURRENCY_FROM_PRICE = /(?:^|\s)([A-Z]{3})$/;

/** Where the Worker serves feed files from; override for a staging deploy. */
const FEED_HOST = process.env.FEED_HOST || 'https://product-feed-manager.apps.shreekama.net';

/**
 * The public CSV the app regenerates daily for this country: the stable R2 key
 * the feed's latest run is written to, served by the Worker.
 *
 * Markets used to be served from a Google Sheet published as CSV, which needed
 * a Drive file per market kept shared with anyone holding the link. The app
 * already writes the same CSV to R2 on every run, so the sheets were a second
 * copy of the feed and one more thing to keep public; they are gone.
 */
export function locationFor(market) {
  if (!market.feedId) {
    throw new Error(`${market.country}: market needs a feedId`);
  }
  const key = `feeds/${market.feedId}/latest.csv`;
  return `${FEED_HOST}/api/feeds/file?key=${encodeURIComponent(key)}`;
}

/**
 * Whether this script can drive a feed at all.
 *
 * A feed with an `integration_platform_type` belongs to that platform's
 * integration (SHOPIFY, and so on): Pinterest fills it from the integration and
 * ignores the `location` field, so a PATCH is accepted and then quietly has no
 * effect. An INACTIVE feed is one already retired in favour of a real one.
 */
/**
 * Deep equality that ignores key order.
 *
 * Pinterest echoes an object back with its own key order, so comparing two
 * `JSON.stringify` results reports drift that isn't there: we send
 * `{time, timezone}` and get `{timezone, time}`. That made every run patch
 * every feed, which is noise at best and, against a rate limit, a real cost.
 */
export function sameValue(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    return a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
}

export function feedIsUsable(feed) {
  return !feed.integration_platform_type && feed.status !== 'INACTIVE';
}

export function feedNameFor(market) {
  return `Shreekama ${market.name} (${market.country})`;
}

/**
 * Confirm the sheet really serves CSV, and read the currency the app wrote into
 * the price column — the feed's own data is a better source for
 * `default_currency` than a table that can drift out of step with it.
 */
export async function inspectFeedFile(location) {
  const res = await fetch(location, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching the feed file`);

  const contentType = res.headers.get('content-type') || '';
  if (!/text\/csv/i.test(contentType)) throw new Error(`serves "${contentType}", not text/csv`);

  const [headers, ...rows] = parseCsv(await res.text());
  const priceIdx = (headers || []).indexOf('price');
  if (priceIdx === -1) throw new Error('no "price" column');

  const currencies = new Set();
  for (const row of rows) {
    const code = CURRENCY_FROM_PRICE.exec((row[priceIdx] || '').trim())?.[1];
    if (code) currencies.add(code);
  }
  if (currencies.size > 1) throw new Error(`mixed currencies in price column: ${[...currencies].join(', ')}`);

  return { rowCount: rows.length, currency: [...currencies][0] || null };
}

/**
 * RFC 4180 reader. Product descriptions contain commas, quotes and newlines, so
 * splitting on lines misreads the file: a record can span many of them.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }

  // A trailing newline, or a blank line, is not a record.
  return rows.filter((r) => r.some((cell) => cell !== ''));
}

// ─── main ─────────────────────────────────────────────────────────────────────

async function main() {
  opts = parseArgs(process.argv.slice(2));
  if (!token) fail('set PINTEREST_ACCESS_TOKEN (an OAuth token with catalogs:read and catalogs:write)');

  let markets = JSON.parse(readFileSync(resolve(HERE, 'markets.json'), 'utf8')).markets;
  if (opts.only) {
    const known = new Set(markets.map((m) => m.country));
    for (const c of opts.only) if (!known.has(c)) fail(`--only ${c}: no such market in markets.json`);
    markets = markets.filter((m) => opts.only.includes(m.country));
  }
  if (opts.limit) markets = markets.slice(0, opts.limit);

  // Cosmetic: a token scoped to catalogs only has no user_accounts:read, which
  // is no reason to stop — the catalog calls below are the ones that matter.
  try {
    const me = await api('GET', '/user_account');
    console.log(`Pinterest account: ${me.username || me.id || '(unknown)'}${me.account_type ? ` [${me.account_type}]` : ''}`);
  } catch (err) {
    console.log(`Pinterest account: not readable with this token (${err.message.split('\n')[0]})`);
  }

  const catalogs = await apiList('/catalogs');
  if (catalogs.length) {
    console.log('Catalogs:');
    for (const c of catalogs) console.log(`  ${c.id}  ${c.catalog_type}  ${c.name ?? '(unnamed)'}`);
  } else {
    console.log('Catalogs: none yet — Pinterest will create the default RETAIL catalog with the first feed.');
  }

  const retail = catalogs.filter((c) => c.catalog_type === 'RETAIL');
  if (!opts.catalogId && retail.length > 1) {
    fail(`${retail.length} RETAIL catalogs exist — pass --catalog-id <id> to say which one these feeds belong to`);
  }
  const catalogId = opts.catalogId || retail[0]?.id || null;

  const existing = await apiList(`/catalogs/feeds${catalogId ? `?catalog_id=${catalogId}` : ''}`);
  console.log(`Existing feeds in catalog${catalogId ? ` ${catalogId}` : ' (default)'}: ${existing.length}`);
  console.log(`\n${opts.apply ? 'Syncing' : 'Planning (dry run — pass --apply to write)'} ${markets.length} market(s)\n`);

  // A feed's identity is the country it serves — the name and the source URL
  // both change over a feed's life, and Pinterest can't move a feed to another
  // country, so matching on country is what keeps re-runs from duplicating it.
  //
  // Two kinds of feed must never be picked, however, because patching them
  // achieves nothing:
  //   - a feed owned by a platform integration (integration_platform_type, e.g.
  //     SHOPIFY). Pinterest feeds those from the integration and ignores the
  //     `location` we set, so it accepts the PATCH and then never fetches the
  //     URL. That is how IN and DE sat at zero products looking correct.
  //   - an INACTIVE feed, which is how such a dead source gets retired once a
  //     real CSV feed has replaced it.
  // Both are still reported, so a silent skip can't hide one.
  const usable = feedIsUsable;
  const byCountry = new Map();
  for (const feed of existing) {
    if (!feed.default_country) continue;
    if (!usable(feed)) {
      const why = feed.integration_platform_type
        ? `owned by the ${feed.integration_platform_type} integration — it ignores the source URL`
        : 'INACTIVE';
      console.log(`  note  ${feed.default_country} feed ${feed.id} skipped (${why})`);
      continue;
    }
    const kin = byCountry.get(feed.default_country);
    if (kin) {
      console.log(`  note  ${feed.default_country} has more than one feed (${kin.id}, ${feed.id}) — using ${kin.id}`);
      continue;
    }
    byCountry.set(feed.default_country, feed);
  }
  const reachable = existing.filter(usable);
  const byName = new Map(reachable.map((f) => [f.name, f]));
  const byLocation = new Map(reachable.map((f) => [f.location, f]));

  const results = [];
  for (const market of markets) {
    const location = locationFor(market);
    const name = feedNameFor(market);
    const label = `${market.country} ${name}`;

    let currency = market.expectedCurrency;
    let rowCount = null;
    if (!opts.skipVerify) {
      try {
        const info = await inspectFeedFile(location);
        rowCount = info.rowCount;
        if (info.currency && info.currency !== market.expectedCurrency) {
          console.log(`  note  ${market.country}: feed file is priced in ${info.currency}, markets.json says ${market.expectedCurrency} — using ${info.currency}`);
          currency = info.currency;
        }
      } catch (err) {
        console.log(`  SKIP  ${label}: feed file not usable — ${err.message}`);
        results.push({ country: market.country, action: 'skipped', detail: err.message });
        continue;
      }
    }

    const current = byCountry.get(market.country) || byName.get(name) || byLocation.get(location);
    const body = {
      catalog_type: 'RETAIL',
      name,
      format: 'CSV',
      location,
      default_country: market.country,
      default_locale: market.locale,
      default_currency: currency,
      default_availability: 'IN_STOCK',
      status: 'ACTIVE',
      // The app regenerates these sheets daily at 23:00–23:30 IST; let Pinterest
      // pull an hour later so it never reads a half-written sheet.
      preferred_processing_schedule: { time: '00:30', timezone: 'Asia/Kolkata' },
      ...(catalogId && !current ? { catalog_id: catalogId } : {}),
    };

    if (current && opts.createOnly) {
      console.log(`  hold  ${label} → feed ${current.id} exists; --create-only, leaving it untouched`);
      results.push({ country: market.country, action: 'left-alone', feedId: current.id });
      continue;
    }
    if (!current && opts.updateOnly) {
      console.log(`  hold  ${label} → no feed yet; --update-only, not creating one`);
      results.push({ country: market.country, action: 'not-created' });
      continue;
    }

    if (current) {
      // default_country and default_locale are create-only on Pinterest's side.
      const { default_country, default_locale, catalog_id, ...updatable } = body;
      const drift = Object.entries(updatable).filter(([k, v]) => {
        const now = current[k];
        return typeof v === 'object' && v !== null
          ? !sameValue(now ?? null, v)
          : now !== v;
      });
      if (!drift.length) {
        console.log(`  ok    ${label} → feed ${current.id} already correct${rowCount !== null ? ` (${rowCount} rows, ${currency})` : ''}`);
        results.push({ country: market.country, action: 'unchanged', feedId: current.id });
        continue;
      }
      if (current.default_country && current.default_country !== market.country) {
        console.log(`  SKIP  ${label}: feed ${current.id} is set to ${current.default_country}, which Pinterest can't change — delete it and re-run`);
        results.push({ country: market.country, action: 'skipped', detail: 'default_country mismatch' });
        continue;
      }
      const fields = drift.map(([k]) => k).join(', ');
      if (!opts.apply) {
        console.log(`  PATCH ${label} → feed ${current.id} (${fields})`);
        results.push({ country: market.country, action: 'would-update', feedId: current.id });
        continue;
      }
      try {
        await api('PATCH', `/catalogs/feeds/${current.id}`, updatable);
        console.log(`  PATCH ${label} → feed ${current.id} updated (${fields})`);
        results.push({ country: market.country, action: 'updated', feedId: current.id });
      } catch (err) {
        console.log(`  FAIL  ${label}: ${err.message}`);
        results.push({ country: market.country, action: 'failed', detail: err.message });
      }
    } else {
      if (!opts.apply) {
        console.log(`  CREATE ${label} — ${currency}, ${market.locale}${rowCount !== null ? `, ${rowCount} rows` : ''}`);
        results.push({ country: market.country, action: 'would-create' });
        continue;
      }
      try {
        const created = await api('POST', '/catalogs/feeds', body);
        console.log(`  CREATE ${label} → feed ${created.id} (${currency}, ${market.locale})`);
        results.push({ country: market.country, action: 'created', feedId: created.id });
      } catch (err) {
        console.log(`  FAIL  ${label}: ${err.message}`);
        results.push({ country: market.country, action: 'failed', detail: err.message });
      }
    }

    if (opts.apply) await new Promise((r) => setTimeout(r, 500)); // stay well inside catalogs_write limits
  }

  const tally = results.reduce((acc, r) => ({ ...acc, [r.action]: (acc[r.action] || 0) + 1 }), {});
  console.log(`\nSummary: ${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing to do'}`);

  const failed = results.filter((r) => r.action === 'failed' || r.action === 'skipped');
  if (failed.length) {
    console.log('\nNot configured:');
    for (const f of failed) console.log(`  ${f.country}: ${f.detail}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`\n${err.message}`);
    process.exit(1);
  });
}
