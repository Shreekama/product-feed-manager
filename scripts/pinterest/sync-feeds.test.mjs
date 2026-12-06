/**
 * node --test scripts/pinterest/sync-feeds.test.mjs
 *
 * Offline checks only — the live sheets are verified by the script's own dry run.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsvRow, locationFor, feedNameFor } from './sync-feeds.mjs';

const markets = JSON.parse(readFileSync(new URL('./markets.json', import.meta.url), 'utf8')).markets;

/** CatalogsLocale enum, Pinterest REST API v5 (pinterest/api-description v5/openapi.yaml). */
const PINTEREST_LOCALES = new Set([
  'af-ZA', 'ar-SA', 'bg-BG', 'bn-IN', 'cs-CZ', 'da-DK', 'de', 'el-GR', 'en-AU', 'en-CA',
  'en-GB', 'en-IN', 'en-US', 'es-419', 'es-AR', 'es-ES', 'es-MX', 'fi-FI', 'fr', 'fr-CA',
  'he-IL', 'hi-IN', 'hr-HR', 'hu-HU', 'id-ID', 'it', 'ja', 'ko-KR', 'ms-MY', 'nb-NO',
  'nl', 'pl-PL', 'pt-BR', 'pt-PT', 'ro-RO', 'ru-RU', 'sk-SK', 'sv-SE', 'te-IN', 'th-TH',
  'tl-PH', 'tr', 'uk-UA', 'vi-VN', 'zh-CN', 'zh-TW',
]);

test('parseCsvRow handles quoting the feed generator emits', () => {
  assert.deepEqual(parseCsvRow('a,b,c'), ['a', 'b', 'c']);
  assert.deepEqual(parseCsvRow('a,"b,c",d'), ['a', 'b,c', 'd']);
  assert.deepEqual(parseCsvRow('"say ""hi""",2'), ['say "hi"', '2']);
  assert.deepEqual(parseCsvRow('a,,c'), ['a', '', 'c']);
  assert.deepEqual(parseCsvRow(''), ['']);
});

test('every market is one Pinterest will accept', () => {
  assert.ok(markets.length > 0);
  for (const m of markets) {
    assert.match(m.country, /^[A-Z]{2}$/, `${m.country}: country must be ISO 3166-1 alpha-2`);
    assert.match(m.expectedCurrency, /^[A-Z]{3}$/, `${m.country}: currency must be ISO 4217`);
    assert.ok(PINTEREST_LOCALES.has(m.locale), `${m.country}: "${m.locale}" is not a Pinterest catalog locale`);
    assert.match(m.sheetId, /^[A-Za-z0-9_-]{30,}$/, `${m.country}: sheetId looks wrong`);
    assert.ok(m.name, `${m.country}: needs a display name`);
  }
});

test('markets are unique by country and by sheet', () => {
  assert.equal(new Set(markets.map((m) => m.country)).size, markets.length, 'duplicate country');
  assert.equal(new Set(markets.map((m) => m.sheetId)).size, markets.length, 'duplicate sheetId');
  assert.equal(new Set(markets.map(feedNameFor)).size, markets.length, 'duplicate feed name');
});

test('feed locations are CSV URLs Pinterest can download', () => {
  for (const m of markets) {
    const url = locationFor(m);
    assert.match(url, /^https:\/\//, `${m.country}: location must be http(s)/ftp/sftp`);
    assert.ok(url.endsWith('/export?format=csv'), `${m.country}: location must ask for CSV`);
    assert.ok(url.includes(m.sheetId));
  }
});
