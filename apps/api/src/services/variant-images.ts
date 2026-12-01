/**
 * Split a product's images among its variants.
 *
 * Shopify keeps images on the *product*, not the variant, so a product with
 * four colours and 25 photos hands all 25 to every variant. Photos are named
 * after the SKU they were shot for, so the filename says which variant each
 * one belongs to.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 *
 * 1. A photo is named `IMG_<SKU>_<sequence>.<ext>`:
 *
 *      IMG_SKAF-WSUSSS-0048-01L-03.jpg  →  SKU SKAF-WSUSSS-0048-01L, photo 3
 *      IMG_SKKE-GWNXXX-0023-F2_04.png   →  SKU SKKE-GWNXXX-0023-F2,  photo 4
 *
 *    Hyphens and underscores inside the SKU are kept exactly as written.
 *
 * 2. A SKU's last part is the colour, optionally followed by the size. Keep
 *    the first two characters of it and drop a third if there is one:
 *
 *      SKKE-GWNXXX-0023-F2   →  SKKE-GWNXXX-0023-F2   (nothing to drop)
 *      SKAF-WSUSSS-0048-01M  →  SKAF-WSUSSS-0048-01   (M is the size)
 *      SKAF-WSUSSS-0048-016  →  SKAF-WSUSSS-0048-01   (6 is the size)
 *
 * 3. A photo belongs to a variant when the two keys are equal. Every size of
 *    one colour therefore shows the same photos, and two colours never share.
 *
 * 4. Each variant's photos are ordered by the sequence number in the filename.
 *
 * Photos that name no variant — `IMG_<base-sku>_01.jpg` with no colour in it —
 * go to the variants that have no photos of their own, which is where they
 * always turn out to belong. If every variant already has its own, they are
 * shown everywhere instead of being dropped, and a variant that matched
 * nothing at all keeps showing the product's photos, as the app did before.
 *
 * Older SKUs put the size *before* the colour (`-M01`, `-601`, `-F1` aside).
 * Those don't split; their variants keep showing every product photo.
 */

export interface ImageRecord {
  src: string;
  position?: number | null;
}

export interface VariantRef {
  id?: string | null;
  shopifyId?: string | null;
  sku?: string | null;
}

// Shopify's de-duplicating suffix, e.g. _315e3e7c-26a8-429d-a512-6f1c2a0c08ce
const UUID_SUFFIX =
  /[_-][0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A URL without its query string or fragment. */
function imagePath(src: string | null | undefined): string {
  return (src || '').split(/[?#]/)[0];
}

/**
 * Read `IMG_<SKU>_<sequence>.<ext>`, or null when a filename doesn't follow
 * the convention.
 */
export function parseImageName(
  src: string | null | undefined,
): { sku: string; sequence: number } | null {
  if (!src) return null;
  let name = imagePath(src).split('/').pop() || '';
  name = name.replace(/\.[a-z0-9]{2,5}$/i, ''); // extension
  name = name.replace(UUID_SUFFIX, '');         // Shopify's dedupe suffix
  name = name.replace(/^IMG[_-]/i, '');         // IMG_ prefix

  const match = /^(.+)[_-](\d{1,2})$/.exec(name);
  if (!match) return null;
  return { sku: match[1].toUpperCase(), sequence: parseInt(match[2], 10) };
}

/**
 * The colour key of a SKU: the first two characters of its last part, with a
 * third character (the size) dropped.
 */
export function variantKey(sku: string | null | undefined): string {
  const full = (sku || '').trim().toUpperCase();
  if (!full) return '';
  const cut = full.lastIndexOf('-');
  const head = cut === -1 ? '' : full.slice(0, cut + 1);
  const last = cut === -1 ? full : full.slice(cut + 1);
  if (last.length < 2) return '';
  return head + last.slice(0, 2);
}

/** Shopify's own order, for photos with no sequence number of their own. */
function byPosition<I extends ImageRecord>(images: I[]): I[] {
  return images.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

/** The images for each variant, parallel to the `variants` array. */
export function splitImagesByVariant<I extends ImageRecord>(
  variants: VariantRef[],
  images: I[],
): I[][] {
  if (!variants.length) return [];
  if (!images.length) return variants.map(() => []);

  const keys = variants.map((v) => variantKey(v.sku));
  const matched: { image: I; sequence: number }[][] = variants.map(() => []);
  const unnamed: I[] = [];

  for (const image of images) {
    const parsed = parseImageName(image.src);
    const key = parsed ? variantKey(parsed.sku) : '';
    let claimed = false;
    if (key) {
      for (let i = 0; i < keys.length; i++) {
        if (keys[i] === key) {
          matched[i].push({ image, sequence: parsed!.sequence });
          claimed = true;
        }
      }
    }
    if (!claimed) unnamed.push(image);
  }

  const someVariantHasNone = matched.some((m) => m.length === 0);

  return variants.map((_, i) => {
    const own = matched[i];
    if (own.length) {
      const sorted = own
        .slice()
        .sort(
          (a, b) =>
            a.sequence - b.sequence ||
            (a.image.position ?? 0) - (b.image.position ?? 0),
        )
        .map((m) => m.image);
      // Photos that name no variant belong to the variants without any; when
      // there are none, show them everywhere rather than drop them.
      return someVariantHasNone ? sorted : [...sorted, ...byPosition(unnamed)];
    }
    return byPosition(unnamed.length ? unnamed : images);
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
  const key = images.map((image) => image.src).join('\n');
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
  if (!siblings?.length) return byPosition(images);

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
  if (index === -1) return byPosition(images);

  return memoizedSplit(siblings, images)[index];
}
