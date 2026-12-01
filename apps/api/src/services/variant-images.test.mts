/**
 * Cases taken from the live Shreekama catalogue.
 *
 *   npm test --workspace=apps/api
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitImagesByVariant,
  imagesForVariant,
  parseImageName,
  variantKey,
} from './variant-images.ts';

const CDN = 'https://cdn.shopify.com/s/files/1/0780/6258/4101/files';
const img = (name: string, position: number) => ({
  src: `${CDN}/${name}?v=17${position}`,
  position,
});
const names = (images: { src: string }[]) =>
  images.map((i) => i.src.split('/').pop()!.split('?')[0]);

test('parseImageName reads IMG_<SKU>_<sequence>.<ext>', () => {
  assert.deepEqual(parseImageName(`${CDN}/IMG_SKKE-GWNXXX-0023-F2_04.png?v=1`), {
    sku: 'SKKE-GWNXXX-0023-F2',
    sequence: 4,
  });
  // The sequence number may be separated by a hyphen.
  assert.deepEqual(parseImageName(`${CDN}/IMG_SKAF-WSUSSS-0048-01L-03.jpg`), {
    sku: 'SKAF-WSUSSS-0048-01L',
    sequence: 3,
  });
  // Shopify appends _<uuid> when a filename is already taken.
  assert.deepEqual(
    parseImageName(`${CDN}/IMG_SKKE-GWNXXX-0001-F3_01_a7f78210-fa73-4fae-a590-01644b6d819b.jpg`),
    { sku: 'SKKE-GWNXXX-0001-F3', sequence: 1 },
  );
  // Names that don't follow the convention.
  assert.equal(parseImageName(`${CDN}/SKKF-DRSMNI-0013.jpg`), null);
  assert.equal(parseImageName(`${CDN}/ShreekamaGiftCard100.png`), null);
  assert.equal(parseImageName(null), null);
});

test('variantKey keeps two characters and drops the size', () => {
  assert.equal(variantKey('SKKE-GWNXXX-0023-F2'), 'SKKE-GWNXXX-0023-F2');
  assert.equal(variantKey('SKAF-WSUSSS-0048-01M'), 'SKAF-WSUSSS-0048-01');
  assert.equal(variantKey('SKAF-WSUSSS-0048-01L'), 'SKAF-WSUSSS-0048-01');
  assert.equal(variantKey('SKAF-WSUSSS-0048-016'), 'SKAF-WSUSSS-0048-01');
  assert.equal(variantKey('SKAS-WSUSSS-0285-018L'), 'SKAS-WSUSSS-0285-01');
  assert.equal(variantKey(null), '');
});

test('each colour gets only the photos named after it', () => {
  const variants = [
    { sku: 'SKKE-GWNXXX-0023-F2' },
    { sku: 'SKKE-GWNXXX-0023-F3' },
    { sku: 'SKKE-GWNXXX-0023-F4' },
  ];
  const images = [
    img('IMG_SKKE-GWNXXX-0023-F2_01.jpg', 1),
    img('IMG_SKKE-GWNXXX-0023-F2_02.png', 2),
    img('IMG_SKKE-GWNXXX-0023-F3_01.jpg', 3),
    img('IMG_SKKE-GWNXXX-0023-F4_01.jpg', 4),
    img('IMG_SKKE-GWNXXX-0023-F4_02.jpg', 5),
  ];

  const [f2, f3, f4] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(f2), ['IMG_SKKE-GWNXXX-0023-F2_01.jpg', 'IMG_SKKE-GWNXXX-0023-F2_02.png']);
  assert.deepEqual(names(f3), ['IMG_SKKE-GWNXXX-0023-F3_01.jpg']);
  assert.deepEqual(names(f4), ['IMG_SKKE-GWNXXX-0023-F4_01.jpg', 'IMG_SKKE-GWNXXX-0023-F4_02.jpg']);
});

test('F1 and F2 are different colours, not the same one', () => {
  const variants = [{ sku: 'SKKD-LHNSTI-0007-F1' }, { sku: 'SKKD-LHNSTI-0007-F2' }];
  const images = [
    img('IMG_SKKD-LHNSTI-0007-F1_01.jpg', 1),
    img('IMG_SKKD-LHNSTI-0007-F2_01.jpg', 2),
    img('IMG_SKKD-LHNSTI-0007-F2_02.png', 3),
  ];
  const [f1, f2] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(f1), ['IMG_SKKD-LHNSTI-0007-F1_01.jpg']);
  assert.deepEqual(names(f2), ['IMG_SKKD-LHNSTI-0007-F2_01.jpg', 'IMG_SKKD-LHNSTI-0007-F2_02.png']);
});

test('every size of a colour shows that colour\'s photos', () => {
  // Photos are shot per colour and named after whichever size was shot.
  const variants = [
    { sku: 'SKRF-WSUKTI-0001-01M' },
    { sku: 'SKRF-WSUKTI-0001-01L' },
    { sku: 'SKRF-WSUKTI-0001-016' },
    { sku: 'SKRF-WSUKTI-0001-02M' },
    { sku: 'SKRF-WSUKTI-0001-02L' },
  ];
  const images = [
    img('IMG_SKRF-WSUKTI-0001-01L-01.jpg', 1),
    img('IMG_SKRF-WSUKTI-0001-01L-02.jpg', 2),
    img('IMG_SKRF-WSUKTI-0001-02M-01.png', 3),
  ];

  const split = splitImagesByVariant(variants, images);
  const colour01 = ['IMG_SKRF-WSUKTI-0001-01L-01.jpg', 'IMG_SKRF-WSUKTI-0001-01L-02.jpg'];
  assert.deepEqual(names(split[0]), colour01);
  assert.deepEqual(names(split[1]), colour01);
  assert.deepEqual(names(split[2]), colour01);
  assert.deepEqual(names(split[3]), ['IMG_SKRF-WSUKTI-0001-02M-01.png']);
  assert.deepEqual(names(split[4]), ['IMG_SKRF-WSUKTI-0001-02M-01.png']);
});

test('photos are ordered by the sequence number in the filename', () => {
  const variants = [{ sku: 'SKKE-GWNXXX-0021-F2' }];
  const images = [
    img('IMG_SKKE-GWNXXX-0021-F2_03.jpg', 1),
    img('IMG_SKKE-GWNXXX-0021-F2_01.jpg', 2),
    img('IMG_SKKE-GWNXXX-0021-F2_02.jpg', 3),
  ];
  assert.deepEqual(names(splitImagesByVariant(variants, images)[0]), [
    'IMG_SKKE-GWNXXX-0021-F2_01.jpg',
    'IMG_SKKE-GWNXXX-0021-F2_02.jpg',
    'IMG_SKKE-GWNXXX-0021-F2_03.jpg',
  ]);
});

test('photos with no colour in the name go to the variant that has none', () => {
  // SKKE-GWNXXX-0021: F1's photos carry only the base SKU.
  const variants = [{ sku: 'SKKE-GWNXXX-0021-F1' }, { sku: 'SKKE-GWNXXX-0021-F2' }];
  const images = [
    img('IMG_SKKE-GWNXXX-0021_01.png', 1),
    img('IMG_SKKE-GWNXXX-0021_02.jpg', 2),
    img('IMG_SKKE-GWNXXX-0021-F2_01.jpg', 3),
    img('IMG_SKKE-GWNXXX-0021-F2_02.jpg', 4),
  ];
  const [f1, f2] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(f1), ['IMG_SKKE-GWNXXX-0021_01.png', 'IMG_SKKE-GWNXXX-0021_02.jpg']);
  assert.deepEqual(names(f2), ['IMG_SKKE-GWNXXX-0021-F2_01.jpg', 'IMG_SKKE-GWNXXX-0021-F2_02.jpg']);
});

test('uncoded photos belong to whichever colour lacks its own, not always the first', () => {
  // SKKE-GWNXXX-0004: the uncoded (and misspelt) photos are F4's; F1 and F2
  // have their own.
  const variants = [
    { sku: 'SKKE-GWNXXX-0004-F1' },
    { sku: 'SKKE-GWNXXX-0004-F2' },
    { sku: 'SKKE-GWNXXX-0004-F4' },
  ];
  const images = [
    img('IMG_SSKKE-GWNXXX-0004_03.jpg', 1),
    img('IMG_SKKE-GWNXXX-0004-F2_01.jpg', 2),
    img('IMG_SKKE-GWNXXX-0004-F1_01.jpg', 3),
  ];
  const [f1, f2, f4] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(f1), ['IMG_SKKE-GWNXXX-0004-F1_01.jpg']);
  assert.deepEqual(names(f2), ['IMG_SKKE-GWNXXX-0004-F2_01.jpg']);
  assert.deepEqual(names(f4), ['IMG_SSKKE-GWNXXX-0004_03.jpg']);
});

test('when every colour has its own photos, unnamed ones are shown everywhere', () => {
  const variants = [{ sku: 'SKKD-LHNSTI-0007-F1' }, { sku: 'SKKD-LHNSTI-0007-F2' }];
  const images = [
    img('IMG_SKKD-LHNSTI-0007-F1_01.jpg', 1),
    img('IMG_SKKD-LHNSTI-0007-F2_01.jpg', 2),
    img('size-chart.png', 3),
  ];
  const [f1, f2] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(f1), ['IMG_SKKD-LHNSTI-0007-F1_01.jpg', 'size-chart.png']);
  assert.deepEqual(names(f2), ['IMG_SKKD-LHNSTI-0007-F2_01.jpg', 'size-chart.png']);
});

test('the old size-first SKUs keep showing every product photo', () => {
  const variants = [
    { sku: 'SKKF-GWNSTI-0036-M01' },
    { sku: 'SKKF-GWNSTI-0036-L01' },
    { sku: 'SKKF-GWNSTI-0036-601' },
  ];
  const images = [img('IMG-SKKF-GWNSTI-0036-M01-01.png', 1), img('IMG-SKKF-GWNSTI-0036-M01-02.png', 2)];
  for (const list of splitImagesByVariant(variants, images)) {
    assert.equal(list.length, 2);
  }
});

test('no variant is ever left without an image', () => {
  const variants = [{ sku: 'ELKE-CLASWR-0001-L01' }, { sku: null }, { sku: 'X' }];
  const images = [img('IMG_ELKE-CLASWR-0001-L01_01.png', 1)];
  for (const list of splitImagesByVariant(variants, images)) {
    assert.equal(list.length, 1);
  }
});

test('imagesForVariant matches a sibling row by id, shopifyId or sku', () => {
  const siblings = [
    { id: 'a', shopifyId: 'gid://shopify/ProductVariant/1', sku: 'SKKE-GWNXXX-0023-F1' },
    { id: 'b', shopifyId: 'gid://shopify/ProductVariant/2', sku: 'SKKE-GWNXXX-0023-F2' },
  ];
  const images = [
    img('IMG_SKKE-GWNXXX-0023-F1_01.jpg', 1),
    img('IMG_SKKE-GWNXXX-0023-F2_01.jpg', 2),
  ];
  // A row from a separate query: same identity, different object.
  const variant = { ...siblings[1] };
  assert.deepEqual(names(imagesForVariant(variant, siblings, images)), [
    'IMG_SKKE-GWNXXX-0023-F2_01.jpg',
  ]);
  // Without siblings there is nothing to split against, so keep every image.
  assert.equal(imagesForVariant(variant, [], images).length, 2);
});
