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
  imageFileKey,
} from './variant-images.ts';

const CDN = 'https://cdn.shopify.com/s/files/1/0780/6258/4101/files';
const img = (name: string, position: number) => ({
  src: `${CDN}/${name}?v=17${position}`,
  position,
});
const names = (images: { src: string }[]) =>
  images.map((i) => i.src.split('/').pop()!.split('?')[0]);

test('imageFileKey strips path, query, extension, IMG_ prefix and Shopify uuid', () => {
  assert.equal(
    imageFileKey(`${CDN}/IMG_SKKE-GWNXXX-0001_02_c281e26b-1129-49e4-a07e-48919270e79c.png?v=1`),
    'SKKE-GWNXXX-0001-02',
  );
  assert.equal(imageFileKey(`${CDN}/SKKD-LHNSTI-0005-F3_07.png`), 'SKKD-LHNSTI-0005-F3-07');
  assert.equal(imageFileKey(`${CDN}/IMG-SKSB-JLRNLS-0004-03.jpg`), 'SKSB-JLRNLS-0004-03');
  assert.equal(imageFileKey(null), '');
});

test('each colour gets only the photos named after its SKU', () => {
  const variants = [
    { sku: 'SKKE-GWNXXX-0023-F1', option1: 'Magenta', option2: 'Free Size', imageSrc: `${CDN}/IMG_SKKE-GWNXXX-0023_02.jpg?v=171` },
    { sku: 'SKKE-GWNXXX-0023-F2', option1: 'Dark Green', option2: 'Free Size', imageSrc: `${CDN}/IMG_SKKE-GWNXXX-0023-F2_01.jpg?v=176` },
    { sku: 'SKKE-GWNXXX-0023-F3', option1: 'Dark Purple', option2: 'Free Size', imageSrc: `${CDN}/IMG_SKKE-GWNXXX-0023-F3_01.jpg?v=178` },
  ];
  const images = [
    img('IMG_SKKE-GWNXXX-0023_02.jpg', 1),   // no suffix: anchored by F1's featured image
    img('IMG_SKKE-GWNXXX-0023_01.png', 2),
    img('IMG_SKKE-GWNXXX-0023-F2_01.jpg', 3),
    img('IMG_SKKE-GWNXXX-0023-F2_02.png', 4),
    img('IMG_SKKE-GWNXXX-0023-F3_01.jpg', 5),
    img('IMG_SKKE-GWNXXX-0023-F3_02.png', 6),
  ];

  const [f1, f2, f3] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(f1), ['IMG_SKKE-GWNXXX-0023_02.jpg', 'IMG_SKKE-GWNXXX-0023_01.png']);
  assert.deepEqual(names(f2), ['IMG_SKKE-GWNXXX-0023-F2_01.jpg', 'IMG_SKKE-GWNXXX-0023-F2_02.png']);
  assert.deepEqual(names(f3), ['IMG_SKKE-GWNXXX-0023-F3_01.jpg', 'IMG_SKKE-GWNXXX-0023-F3_02.png']);
});

test('`-` and `_` are interchangeable, and the IMG_ prefix is optional', () => {
  const variants = [
    { sku: 'SKKD-LHNSTI-0005-F1', option1: 'Magenta', option2: 'Free Size', imageSrc: null },
    { sku: 'SKKD-LHNSTI-0005-F3', option1: 'Dark Green', option2: 'Free Size', imageSrc: null },
  ];
  const images = [
    img('IMG_SKKD-LHNSTI-0005-F1-01.jpg', 1), // dash before the sequence number
    img('IMG_SKKD-LHNSTI-0005-F1_04.jpg', 2),
    img('SKKD-LHNSTI-0005-F3_01.jpg', 3),     // no IMG_ prefix
    img('IMG_SKKE-LHNSTI-0009_F3-02.png', 4), // another product's photo
  ];

  // The stray photo matches nothing, so it stays visible on both variants.
  const [f1, f3] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(f1), [
    'IMG_SKKD-LHNSTI-0005-F1-01.jpg',
    'IMG_SKKD-LHNSTI-0005-F1_04.jpg',
    'IMG_SKKE-LHNSTI-0009_F3-02.png',
  ]);
  assert.deepEqual(names(f3), [
    'SKKD-LHNSTI-0005-F3_01.jpg',
    'IMG_SKKE-LHNSTI-0009_F3-02.png',
  ]);
});

test('a misspelt prefix still matches on the SKU inside the name', () => {
  const variants = [
    { sku: 'SKKE-GWNXXX-0018-F1', option1: 'Peach', option2: 'Free Size', imageSrc: null },
    { sku: 'SKKE-GWNXXX-0018-F2', option1: 'Blue', option2: 'Free Size', imageSrc: null },
  ];
  const images = [
    img('IMG_SSKKE-GWNXXX-0018-F1_03.jpg', 1), // SSKKE, not SKKE
    img('IMG_SKKE-GWNXXX-0018-F2_01.jpg', 2),
  ];

  const [f1, f2] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(f1), ['IMG_SSKKE-GWNXXX-0018-F1_03.jpg']);
  assert.deepEqual(names(f2), ['IMG_SKKE-GWNXXX-0018-F2_01.jpg']);
});

test('photos of one size are shared by every size of that colour', () => {
  // Photos are shot per colour and named after whichever size was shot.
  const colour = (sku: string, color: string, size: string) =>
    ({ sku, option1: color, option2: size, imageSrc: null });
  const variants = [
    colour('SKRF-WSUKTI-0001-01M', 'Pink', 'M'),
    colour('SKRF-WSUKTI-0001-01L', 'Pink', 'L'),
    colour('SKRF-WSUKTI-0001-016', 'Pink', 'XL'),
    colour('SKRF-WSUKTI-0001-02M', 'Blue', 'M'),
    colour('SKRF-WSUKTI-0001-02L', 'Blue', 'L'),
    colour('SKRF-WSUKTI-0001-026', 'Blue', 'XL'),
  ];
  const images = [
    img('IMG_SKRF-WSUKTI-0001-01L-01.jpg', 1),
    img('IMG_SKRF-WSUKTI-0001-01L-02.jpg', 2),
    img('IMG_SKRF-WSUKTI-0001-02M-01.png', 3),
    img('IMG_SKRF-WSUKTI-0001-02M-02.png', 4),
  ];

  const split = splitImagesByVariant(variants, images);
  const pink = ['IMG_SKRF-WSUKTI-0001-01L-01.jpg', 'IMG_SKRF-WSUKTI-0001-01L-02.jpg'];
  const blue = ['IMG_SKRF-WSUKTI-0001-02M-01.png', 'IMG_SKRF-WSUKTI-0001-02M-02.png'];
  assert.deepEqual(names(split[0]), pink);
  assert.deepEqual(names(split[1]), pink);
  assert.deepEqual(names(split[2]), pink);
  assert.deepEqual(names(split[3]), blue);
  assert.deepEqual(names(split[4]), blue);
  assert.deepEqual(names(split[5]), blue);
});

test('the longest SKU wins, so F1 does not swallow F10', () => {
  const variants = [
    { sku: 'SKKE-GWNXXX-0001-F1', option1: 'Black', option2: 'Free Size', imageSrc: null },
    { sku: 'SKKE-GWNXXX-0001-F10', option1: 'Grey', option2: 'Free Size', imageSrc: null },
  ];
  const images = [
    img('IMG_SKKE-GWNXXX-0001-F1_02.jpg', 1),
    img('IMG_SKKE-GWNXXX-0001-F10_02.jpg', 2),
  ];
  const [f1, f10] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(f1), ['IMG_SKKE-GWNXXX-0001-F1_02.jpg']);
  assert.deepEqual(names(f10), ['IMG_SKKE-GWNXXX-0001-F10_02.jpg']);
});

test('the variant\'s own featured photo comes first', () => {
  const variants = [
    { sku: 'SKKE-GWNXXX-0021-F2', option1: 'Pink', option2: 'Free Size',
      imageSrc: `${CDN}/IMG_SKKE-GWNXXX-0021-F2_03.jpg?v=172` },
  ];
  const images = [
    img('IMG_SKKE-GWNXXX-0021-F2_01.jpg', 1),
    img('IMG_SKKE-GWNXXX-0021-F2_03.jpg', 2),
  ];
  assert.deepEqual(names(splitImagesByVariant(variants, images)[0]), [
    'IMG_SKKE-GWNXXX-0021-F2_03.jpg',
    'IMG_SKKE-GWNXXX-0021-F2_01.jpg',
  ]);
});

test('photos nothing matches stay visible on every variant', () => {
  const variants = [
    { sku: 'SKKF-DRSMNI-0013-M01', option1: 'Red', option2: 'M', imageSrc: null },
    { sku: 'SKKF-DRSMNI-0013-L01', option1: 'Red', option2: 'L', imageSrc: null },
    { sku: 'SKKF-DRSMNI-0099-F1', option1: 'Blue', option2: 'Free Size', imageSrc: null },
  ];
  const images = [img('SKKF-DRSMNI-0013.jpg', 1), img('lifestyle-shot.jpg', 2)];
  for (const list of splitImagesByVariant(variants, images)) {
    assert.deepEqual(names(list), ['SKKF-DRSMNI-0013.jpg', 'lifestyle-shot.jpg']);
  }
});

test('a colour with no photos of its own falls back to the product\'s', () => {
  const variants = [
    { sku: 'ELKE-CLASWR-0001-L01', option1: 'Air Force', option2: 'Large', imageSrc: null },
    { sku: 'ELKE-CLASWR-0001-L02', option1: 'Beige', option2: 'Large', imageSrc: null },
  ];
  const images = [img('ELKE-CLASWR-0001-L01_01.png', 1)];
  const [first, second] = splitImagesByVariant(variants, images);
  assert.deepEqual(names(first), ['ELKE-CLASWR-0001-L01_01.png']);
  assert.deepEqual(names(second), ['ELKE-CLASWR-0001-L01_01.png']);
});

test('imagesForVariant matches a sibling row by id, shopifyId or sku', () => {
  const siblings = [
    { id: 'a', shopifyId: 'gid://shopify/ProductVariant/1', sku: 'SKKE-GWNXXX-0023-F1',
      option1: 'Magenta', option2: 'Free Size', imageSrc: null },
    { id: 'b', shopifyId: 'gid://shopify/ProductVariant/2', sku: 'SKKE-GWNXXX-0023-F2',
      option1: 'Dark Green', option2: 'Free Size', imageSrc: null },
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
