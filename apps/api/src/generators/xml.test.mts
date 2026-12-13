/**
 * Cases taken from the live Shreekama Google Merchant Center feed, where every
 * one of these was wrong before: 347 of 362 items carried their extra images as
 * one comma-joined element, and `condition`, `gender`, `age_group` and
 * `material` were emitted empty on the items that had no value for them.
 *
 *   npm test --workspace=apps/api
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGoogleItem } from './xml.ts';

const CDN = 'https://cdn.shopify.com/s/files/1/0780/6258/4101/files';
const tags = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag}>(.*?)</${tag}>`, 'g'))].map((m) => m[1]);

test('a comma-joined additional_image_link becomes one element per URL', () => {
  const xml = buildGoogleItem({
    id: 'SKKE-GWNXXX-0001-F1',
    additional_image_link: `${CDN}/a.jpg?v=1,${CDN}/b.jpg?v=2,${CDN}/c.jpg?v=3`,
  });
  assert.deepEqual(tags(xml, 'g:additional_image_link'), [
    `${CDN}/a.jpg?v=1`,
    `${CDN}/b.jpg?v=2`,
    `${CDN}/c.jpg?v=3`,
  ]);
});

test('additional_image_link stops at the 10 Google accepts', () => {
  // One live product carries 26; Google rejects the item over the limit.
  const many = Array.from({ length: 26 }, (_, i) => `${CDN}/${i}.jpg`).join(',');
  const xml = buildGoogleItem({ id: 'x', additional_image_link: many });
  const links = tags(xml, 'g:additional_image_link');
  assert.equal(links.length, 10);
  assert.equal(links[0], `${CDN}/0.jpg`);
  assert.equal(links[9], `${CDN}/9.jpg`);
});

test('an attribute with no value is left out, not emitted empty', () => {
  // `<g:condition></g:condition>` reads to Google as an invalid value, where an
  // absent element reads as "not supplied".
  const xml = buildGoogleItem({ id: 'x', condition: '', material: '   ', gender: 'female' });
  assert.ok(!xml.includes('g:condition'), 'empty condition must be absent');
  assert.ok(!xml.includes('g:material'), 'whitespace-only material must be absent');
  assert.deepEqual(tags(xml, 'g:gender'), ['female']);
});

test('a value that legitimately contains a comma is never split', () => {
  const highlight = 'Net fabric, sequin work, fully lined';
  const xml = buildGoogleItem({ id: 'x', product_highlight: highlight });
  assert.deepEqual(tags(xml, 'g:product_highlight'), [highlight]);
});

test('RSS-native tags stay unprefixed and everything else takes g:', () => {
  const xml = buildGoogleItem({
    id: 'x',
    title: 'Gown',
    link: 'https://www.shreekama.com/products/gown',
    description: 'A gown',
    price: '11545.00 INR',
  });
  assert.deepEqual(tags(xml, 'title'), ['Gown']);
  assert.deepEqual(tags(xml, 'link'), ['https://www.shreekama.com/products/gown']);
  assert.deepEqual(tags(xml, 'description'), ['A gown']);
  assert.deepEqual(tags(xml, 'g:id'), ['x']);
  assert.deepEqual(tags(xml, 'g:price'), ['11545.00 INR']);
});

test('XML-significant characters in a value are escaped', () => {
  const xml = buildGoogleItem({ title: 'Rose Gold & Gold <Sequin> Work' });
  assert.ok(xml.includes('Rose Gold &amp; Gold &lt;Sequin&gt; Work'));
});
