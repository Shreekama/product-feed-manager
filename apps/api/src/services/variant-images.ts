/**
 * Split a product's images among its variants.
 *
 * Shopify keeps images on the *product*, not the variant (a variant only gets
 * one "featured" image), so a product with four colours and 25 photos hands us
 * all 25 for every variant — which is why every variant used to show every
 * photo. Shreekama's photos are named after the SKU they were shot for, so the
 * filename tells us which variant each photo belongs to:
 *
 *   IMG_SKKE-GWNXXX-0023-F2_04.png     → SKU SKKE-GWNXXX-0023-F2
 *   SKKD-LHNSTI-0005-F3_07.png         → SKU SKKD-LHNSTI-0005-F3   (no IMG_)
 *   IMG_SKKE-LHNSTI-0009_F3-02.png     → SKU SKKE-LHNSTI-0009-F3   (`_` for `-`)
 *   IMG_SKKD-LHNSTI-0005-F1-03.jpg     → SKU SKKD-LHNSTI-0005-F1   (`-` for `_`)
 *   IMG_SKRF-WSUKTI-0001-02M-01.png    → SKU SKRF-WSUKTI-0001-02M
 *   IMG_SSKKE-GWNXXX-0018-F1_03.jpg    → SKU SKKE-GWNXXX-0018-F1   (typo'd prefix)
 *
 * Both separators are used interchangeably, the `IMG_` prefix is optional, and
 * Shopify appends `_<uuid>` when a filename is already taken — so names are
 * compared in a normalised form, by prefix first and then by substring (which
 * is what rescues a misspelt prefix).
 *
 * Photos are shot per colour, not per size, so they are only ever named after
 * one size of a colour (`…-01L-01.jpg` for a colour that also sells as 01M,
 * 016, 017, 018). A matched photo is therefore shared with every variant that
 * has the same colour — i.e. the same option values once the size option is
 * set aside. Shopify's own option values decide that, not the SKU, because the
 * numbering in a SKU doesn't always line up with the colour.
 *
 * Whatever is left over — photos with no variant suffix (`IMG_<base-sku>_01`),
 * a name nothing matches — is handed to the one colour whose featured image
 * sits in that group, and otherwise shown for every variant, which is how the
 * app behaved throughout. Nothing is ever dropped.
 */

export interface ImageRecord {
  src: string;
  position?: number | null;
}

export interface VariantRef {
  id?: string | null;
  shopifyId?: string | null;
  sku?: string | null;
  imageSrc?: string | null;
  option1?: string | null;
  option2?: string | null;
  option3?: string | null;
}

// Shopify's de-duplicating suffix, e.g. _315e3e7c-26a8-429d-a512-6f1c2a0c08ce
const UUID_SUFFIX =
  /[_-][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Uppercase, with every run of punctuation collapsed to a single `-`. */
function normalizeToken(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** A URL without its query string or fragment — used to compare two images. */
export function imagePath(src: string | null | undefined): string {
  return (src || '').split(/[?#]/)[0];
}

function sameImage(a: string | null | undefined, b: string | null | undefined): boolean {
  const pa = imagePath(a);
  return pa !== '' && pa === imagePath(b);
}

/**
 * Normalised filename of an image URL: no path, query, extension, `IMG_`
 * prefix or Shopify uuid suffix.
 *
 * `…/IMG_SKKE-GWNXXX-0001_02_c281e26b-….png?v=1` → `SKKE-GWNXXX-0001-02`
 */
export function imageFileKey(src: string | null | undefined): string {
  if (!src) return '';
  let name = imagePath(src).split('/').pop() || '';
  name = name.replace(/\.[a-z0-9]{2,5}$/i, ''); // extension
  name = name.replace(UUID_SUFFIX, '');         // Shopify's dedupe suffix
  name = name.replace(/^IMG[_-]/i, '');         // optional IMG_ prefix
  return normalizeToken(name);
}

/** Normalised SKU, comparable with `imageFileKey` output. */
export function normalizeSku(sku: string | null | undefined): string {
  return sku ? normalizeToken(sku.trim()) : '';
}

/** Is the SKU the start of this filename, up to a separator? */
function startsWithSku(fileKey: string, sku: string): boolean {
  return fileKey === sku || fileKey.startsWith(`${sku}-`);
}

/** Does the SKU appear anywhere in this filename, ending at a separator? */
function containsSku(fileKey: string, sku: string): boolean {
  const at = fileKey.indexOf(sku);
  if (at === -1) return false;
  const end = at + sku.length;
  return end === fileKey.length || fileKey[end] === '-';
}

// ─── Colour grouping ──────────────────────────────────────────────────────────

const SIZE_WORDS = new Set([
  'S', 'M', 'L', 'SMALL', 'MEDIUM', 'LARGE',
  'EXTRA SMALL', 'EXTRA LARGE', 'EXTRALARGE',
  'FREE', 'FREE SIZE', 'FREESIZE', 'ONE SIZE', 'ONESIZE',
  'STANDARD', 'REGULAR', 'STITCHED', 'UNSTITCHED', 'SEMI STITCHED',
]);

/** `M`, `XL`, `3XL`, `Free Size`, `38` — the values a Size option holds. */
function isSizeLike(value: string): boolean {
  const v = value.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!v) return false;
  if (SIZE_WORDS.has(v)) return true;
  if (/^X{1,4}[SL]$/.test(v)) return true;    // XS, XL, XXL, XXXL
  if (/^\d{1,2}X[SL]?$/.test(v)) return true; // 2XL, 3XL, 4X
  if (/^\d{1,3}(\.\d)?$/.test(v)) return true; // 38, 40.5
  return false;
}

function optionValues(variant: VariantRef): string[] {
  return [
    (variant.option1 || '').trim(),
    (variant.option2 || '').trim(),
    (variant.option3 || '').trim(),
  ];
}

/**
 * Which option holds the size, judged by its values across the product.
 * Returns -1 when none of them looks like a size.
 */
function sizeOptionIndex(variants: VariantRef[]): number {
  for (let index = 0; index < 3; index++) {
    const values = new Set<string>();
    for (const v of variants) {
      const value = optionValues(v)[index];
      if (value) values.add(value);
    }
    if (values.size && [...values].every(isSizeLike)) return index;
  }
  return -1;
}

/**
 * A key shared by every variant of the same colour: the option values with the
 * size left out. Variants with no usable options fall back to their own SKU, so
 * they group with nothing.
 */
function colorKeys(variants: VariantRef[]): string[] {
  const sizeIndex = sizeOptionIndex(variants);
  return variants.map((v, i) => {
    const parts = optionValues(v)
      .filter((value, index) => value !== '' && index !== sizeIndex)
      .map((value) => value.toUpperCase());
    if (parts.length) return `opt:${parts.join('\u0000')}`;
    return `var:${normalizeSku(v.sku) || i}`;
  });
}

// ─── Ordering ─────────────────────────────────────────────────────────────────

function dedupe<I extends ImageRecord>(images: I[]): I[] {
  const seen = new Set<string>();
  const out: I[] = [];
  for (const img of images) {
    const key = imagePath(img.src);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(img);
  }
  return out;
}

/** Sort by Shopify position, with the variant's own featured image first. */
function order<I extends ImageRecord>(
  images: I[],
  variant: VariantRef,
  allImages: I[],
): I[] {
  const sorted = dedupe(images).sort(
    (a, b) => (a.position ?? 0) - (b.position ?? 0),
  );
  if (!variant.imageSrc) return sorted;

  const at = sorted.findIndex((img) => sameImage(img.src, variant.imageSrc));
  if (at > 0) {
    sorted.unshift(sorted.splice(at, 1)[0]);
  } else if (at === -1) {
    // The variant's featured image went to another colour (a mislabelled
    // photo). Show it here too rather than leave the variant without its
    // own main image.
    const featured = allImages.find((img) => sameImage(img.src, variant.imageSrc));
    if (featured) sorted.unshift(featured);
  }
  return sorted;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** The images for each variant, parallel to the `variants` array. */
export function splitImagesByVariant<I extends ImageRecord>(
  variants: VariantRef[],
  images: I[],
): I[][] {
  if (!variants.length) return [];
  if (!images.length) return variants.map(() => []);

  const skus = variants.map((v) => normalizeSku(v.sku));
  const groupOf = colorKeys(variants);
  const buckets = new Map<string, I[]>();
  for (const key of groupOf) if (!buckets.has(key)) buckets.set(key, []);

  const leftovers: I[] = [];

  for (const img of images) {
    const fileKey = imageFileKey(img.src);
    // Longest SKU wins, so `…-F10` beats `…-F1` on `…-F10_02.jpg`. A SKU at the
    // start of the name is preferred over one merely inside it, which only
    // matches when the name's prefix is misspelt.
    let best = -1;
    let bestLength = 0;
    let bestAtStart = false;
    for (let i = 0; i < skus.length; i++) {
      const sku = skus[i];
      if (!sku) continue;
      const atStart = startsWithSku(fileKey, sku);
      if (!atStart && !containsSku(fileKey, sku)) continue;
      if ((atStart && !bestAtStart) || (atStart === bestAtStart && sku.length > bestLength)) {
        best = i;
        bestLength = sku.length;
        bestAtStart = atStart;
      }
    }
    // A photo is shot for a colour, so it belongs to every size of that colour.
    if (best >= 0) buckets.get(groupOf[best])!.push(img);
    else leftovers.push(img);
  }

  let shared: I[] = [];
  if (leftovers.length) {
    const featuredGroups = new Set<string>();
    const featuredOwner = new Map<I, string>();
    variants.forEach((v, i) => {
      if (!v.imageSrc) return;
      const hit = leftovers.find((img) => sameImage(img.src, v.imageSrc));
      if (!hit) return;
      featuredGroups.add(groupOf[i]);
      if (!featuredOwner.has(hit)) featuredOwner.set(hit, groupOf[i]);
    });

    if (featuredGroups.size === 1) {
      // One colour owns this group of photos — give it all of them.
      buckets.get([...featuredGroups][0])!.push(...leftovers);
    } else if (featuredGroups.size > 1) {
      // Several colours have a featured image in here, so only those exact
      // images can be placed; the rest are shown for every variant.
      for (const img of leftovers) {
        const owner = featuredOwner.get(img);
        if (owner) buckets.get(owner)!.push(img);
        else shared.push(img);
      }
    } else {
      shared = leftovers;
    }
  }

  return variants.map((v, i) => {
    const mine = order([...buckets.get(groupOf[i])!, ...shared], v, images);
    // A colour whose photos aren't in Shopify yet would otherwise be left with
    // no image at all, which drops the variant from a feed. Show the product's
    // photos instead, as the app did before any of this matching existed.
    return mine.length ? mine : order(images, v, images);
  });
}

/**
 * A feed run calls `imagesForVariant` once per variant, each time with the same
 * sibling list, so the split is worked out once per product and kept for as
 * long as that list is alive.
 */
const splitMemo = new WeakMap<VariantRef[], Map<string, unknown[][]>>();

function memoizedSplit<I extends ImageRecord>(
  siblings: VariantRef[],
  images: I[],
): I[][] {
  let byImages = splitMemo.get(siblings);
  if (!byImages) {
    byImages = new Map();
    splitMemo.set(siblings, byImages);
  }
  const key = images.map((img) => img.src).join('\n');
  const cached = byImages.get(key);
  if (cached) return cached as I[][];

  const split = splitImagesByVariant(siblings, images);
  byImages.set(key, split);
  return split;
}

/**
 * The images for one variant of a product. Falls back to every product image
 * when the product's other variants aren't known (nothing to split against).
 */
export function imagesForVariant<I extends ImageRecord>(
  variant: VariantRef,
  siblings: VariantRef[] | null | undefined,
  images: I[],
): I[] {
  if (!images?.length) return [];
  if (!siblings?.length) return order(images, variant, images);

  // The sibling list comes from a separate query, so the variant is usually a
  // different object standing for the same row.
  let index = siblings.indexOf(variant);
  if (index === -1 && variant.id) {
    index = siblings.findIndex((v) => v.id === variant.id);
  }
  if (index === -1 && variant.shopifyId) {
    index = siblings.findIndex((v) => v.shopifyId === variant.shopifyId);
  }
  if (index === -1 && variant.sku) {
    index = siblings.findIndex((v) => v.sku === variant.sku);
  }
  if (index === -1) return order(images, variant, images);

  return memoizedSplit(siblings, images)[index];
}
