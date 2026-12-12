/**
 * node --test scripts/pinterest/sync-feeds.test.mjs
 *
 * Offline checks only — the live sheets are verified by the script's own dry run.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, locationFor, feedNameFor, feedIsUsable, sameValue} from './sync-feeds.mjs';

const markets = JSON.parse(readFileSync(new URL('./markets.json', import.meta.url), 'utf8')).markets;

/** CatalogsLocale enum, Pinterest REST API v5 (pinterest/api-description v5/openapi.yaml). */
const PINTEREST_LOCALES = new Set([
  'af-ZA', 'ar-SA', 'bg-BG', 'bn-IN', 'cs-CZ', 'da-DK', 'de', 'el-GR', 'en-AU', 'en-CA',
  'en-GB', 'en-IN', 'en-US', 'es-419', 'es-AR', 'es-ES', 'es-MX', 'fi-FI', 'fr', 'fr-CA',
  'he-IL', 'hi-IN', 'hr-HR', 'hu-HU', 'id-ID', 'it', 'ja', 'ko-KR', 'ms-MY', 'nb-NO',
  'nl', 'pl-PL', 'pt-BR', 'pt-PT', 'ro-RO', 'ru-RU', 'sk-SK', 'sv-SE', 'te-IN', 'th-TH',
  'tl-PH', 'tr', 'uk-UA', 'vi-VN', 'zh-CN', 'zh-TW',
]);

test('parseCsv handles the quoting product descriptions produce', () => {
  assert.deepEqual(parseCsv('a,b,c'), [['a', 'b', 'c']]);
  assert.deepEqual(parseCsv('a,"b,c",d'), [['a', 'b,c', 'd']]);
  assert.deepEqual(parseCsv('"say ""hi""",2'), [['say "hi"', '2']]);
  assert.deepEqual(parseCsv('a,,c'), [['a', '', 'c']]);
  assert.deepEqual(parseCsv(''), []);
});

test('parseCsv keeps a record that spans several lines as one record', () => {
  const csv = 'id,price\r\n1,"10 USD"\r\n2,"20 USD"\r\n';
  assert.deepEqual(parseCsv(csv), [['id', 'price'], ['1', '10 USD'], ['2', '20 USD']]);

  // A description with embedded newlines must not become extra records —
  // counting lines instead of records is what misreads these feeds.
  const multiline = 'id,description,price\n1,"line one\nline two\n\nline four",10 USD\n2,"plain",20 USD\n';
  const rows = parseCsv(multiline);
  assert.equal(rows.length, 3);
  assert.equal(rows[1][1], 'line one\nline two\n\nline four');
  assert.equal(rows[1][2], '10 USD');
  assert.equal(rows[2][2], '20 USD');
});

test('parseCsv ignores trailing and blank lines', () => {
  assert.deepEqual(parseCsv('a,b\n\n\nc,d\n\n'), [['a', 'b'], ['c', 'd']]);
});

test('every market is one Pinterest will accept', () => {
  assert.ok(markets.length > 0);
  for (const m of markets) {
    assert.match(m.country, /^[A-Z]{2}$/, `${m.country}: country must be ISO 3166-1 alpha-2`);
    assert.match(m.expectedCurrency, /^[A-Z]{3}$/, `${m.country}: currency must be ISO 4217`);
    assert.ok(PINTEREST_LOCALES.has(m.locale), `${m.country}: "${m.locale}" is not a Pinterest catalog locale`);
    assert.ok(m.name, `${m.country}: needs a display name`);
    assert.ok(m.sheetId || m.feedId, `${m.country}: needs either a sheetId or a feedId`);
    if (m.sheetId) assert.match(m.sheetId, /^[A-Za-z0-9_-]{30,}$/, `${m.country}: sheetId looks wrong`);
    if (m.feedId) assert.match(m.feedId, /^[0-9a-f-]{36}$/, `${m.country}: feedId must be the app's feed UUID`);
  }
});

test('markets are unique by country, source and name', () => {
  assert.equal(new Set(markets.map((m) => m.country)).size, markets.length, 'duplicate country');
  assert.equal(new Set(markets.map(locationFor)).size, markets.length, 'two markets share a source URL');
  assert.equal(new Set(markets.map(feedNameFor)).size, markets.length, 'duplicate feed name');
});

test('feed locations are CSV URLs Pinterest can download', () => {
  for (const m of markets) {
    const url = locationFor(m);
    // Pinterest's FeedLocation pattern: ^(http|https|ftp|sftp)://
    assert.match(url, /^https:\/\//, `${m.country}: location must be http(s)/ftp/sftp`);
    if (m.sheetId) {
      assert.equal(url, `https://docs.google.com/spreadsheets/d/${m.sheetId}/export?format=csv`);
    } else {
      assert.ok(url.includes(encodeURIComponent(`feeds/${m.feedId}/latest.csv`)), `${m.country}: must point at its own feed`);
    }
  }
});

test('locationFor refuses a market with no source', () => {
  assert.throws(() => locationFor({ country: 'ZZ' }), /sheetId or a feedId/);
});

test('a feed owned by a platform integration is never driven by this script', () => {
  // Pinterest accepts a PATCH on one of these and then ignores the location,
  // so the feed looks correctly configured while ingesting nothing. IN and DE
  // sat at zero products this way.
  assert.equal(feedIsUsable({ status: 'ACTIVE', integration_platform_type: 'SHOPIFY' }), false);
  assert.equal(feedIsUsable({ status: 'ACTIVE' }), true);
});

test('a retired feed is not picked up again', () => {
  assert.equal(feedIsUsable({ status: 'INACTIVE' }), false);
  assert.equal(feedIsUsable({ status: 'INACTIVE', integration_platform_type: 'SHOPIFY' }), false);
});

test('drift detection ignores the key order Pinterest echoes back', () => {
  // We send {time, timezone}; Pinterest returns {timezone, time}. Comparing
  // stringified JSON called that drift and repatched all 37 feeds every run.
  assert.equal(
    sameValue({ time: '00:30', timezone: 'Asia/Kolkata' }, { timezone: 'Asia/Kolkata', time: '00:30' }),
    true,
  );
  assert.equal(
    sameValue({ time: '00:30', timezone: 'Asia/Kolkata' }, { timezone: 'UTC', time: '00:30' }),
    false,
  );
  assert.equal(sameValue({ a: 1 }, { a: 1, b: 2 }), false);
  assert.equal(sameValue(null, { a: 1 }), false);
  assert.equal(sameValue([1, 2], [2, 1]), false);
});
