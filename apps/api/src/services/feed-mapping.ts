import { deriveBaseSku } from './media';
import { imagesForVariant } from './variant-images';
import type { Env } from '../types';
import { localPriceFor, type PriceContext } from './local-price';

export interface ColumnMapping {
  feedColumn: string;
  sourceType: 'product' | 'variant' | 'metafield' | 'computed' | 'fixed';
  sourceKey: string;
  transform?: string;
}

export interface FeedRow {
  [feedColumn: string]: string;
}

/**
 * Build a feed row for a variant using the given column mappings.
 * Images come directly from the DB (Shopify CDN URLs, query params already
 * stripped) and are narrowed to the ones that belong to this variant.
 */
export async function buildRow(
  variant: any,
  mappings: ColumnMapping[],
  siblingVariants: any[] | null,
  env: Env,
  shopDomain?: string,
  priceContext: PriceContext | null = null,
): Promise<FeedRow> {
  const row: FeedRow = {};
  const product = variant.product;

  // Only this variant's photos — see services/variant-images.ts. Needs the
  // product's other variants to split against; without them every image is
  // kept, which is what the feed did before.
  const variantImages = imagesForVariant(
    variant,
    siblingVariants?.length ? siblingVariants : product?.variants,
    product?.images || [],
  );

  const totalInventory = variant.inventoryQuantity > 0
    ? variant.inventoryQuantity
    : (variant.inventoryLevels || []).reduce(
        (sum: number, l: any) => sum + (l.available || 0),
        0,
      );

  for (const mapping of mappings) {
    let value = '';
    try {
      switch (mapping.sourceType) {
        case 'product':
          value = resolveProductField(product, mapping.sourceKey);
          break;
        case 'variant':
          value = resolveVariantField(variant, mapping.sourceKey, totalInventory);
          break;
        case 'metafield':
          value = resolveMetafield(product, mapping.sourceKey);
          break;
        case 'computed':
          value = resolveComputed(mapping.sourceKey, variant, product, totalInventory, shopDomain, priceContext, variantImages);
          break;
        case 'fixed':
          // sourceKey is used as a literal value; if blank, nothing is written
          value = mapping.sourceKey || '';
          break;
      }
    } catch {
      value = '';
    }
    row[mapping.feedColumn] = applyTransform(value, mapping.transform);
  }

  return row;
}

// ─── Field Resolvers ──────────────────────────────────────────────────────────

function resolveProductField(product: any, key: string): string {
  const tags = Array.isArray(product.tags)
    ? product.tags.join(', ')
    : (() => {
        try {
          const parsed = JSON.parse(product.tags || '[]');
          return Array.isArray(parsed) ? parsed.join(', ') : String(product.tags ?? '');
        } catch {
          return String(product.tags ?? '');
        }
      })();

  const map: Record<string, any> = {
    title: product.title,
    vendor: product.vendor,
    product_type: product.productType,
    handle: product.handle,
    status: product.status,
    tags,
    body_html: product.bodyHtml,
    description: product.bodyHtml ? stripHtml(product.bodyHtml) : '',
  };
  return String(map[key] ?? '');
}

function resolveVariantField(
  variant: any,
  key: string,
  inventory: number,
): string {
  const map: Record<string, any> = {
    sku: variant.sku,
    title: variant.title,
    price: variant.price,
    compare_at_price: variant.compareAtPrice,
    weight: variant.weight,
    weight_unit: variant.weightUnit,
    barcode: variant.barcode,
    option1: variant.option1,
    option2: variant.option2,
    option3: variant.option3,
    inventory,
    taxable: variant.taxable ? 'yes' : 'no',
    requires_shipping: variant.requiresShipping ? 'yes' : 'no',
  };
  return String(map[key] ?? '');
}

function resolveMetafield(product: any, key: string): string {
  // key format: "namespace.metafield_key" e.g. "custom.size_guide"
  const [namespace, ...rest] = key.split('.');
  const metafieldKey = rest.join('.');
  const metafields = product.metafields || [];
  const mf = metafields.find(
    (m: any) => m.namespace === namespace && m.key === metafieldKey,
  );
  return String(mf?.value ?? '');
}

/**
 * Shopify product type → Google product taxonomy ID.
 *
 * IDs, not path strings: they survive Google renaming a branch, and the store's
 * own metafields already use them. Google, Pinterest and Microsoft all accept
 * the numeric form.
 *
 * Checked against taxonomy-with-ids.en-US.txt:
 *   8248 Traditional & Ceremonial Clothing > Saris & Lehengas
 *   5388 Traditional & Ceremonial Clothing
 *   2271 Dresses
 *   7313 Outfit Sets
 *    212 Shirts & Tops
 *   1578 Underwear & Socks > Shapewear
 *    188 Jewelry
 *    167 Clothing Accessories
 *
 * Indian ethnic sets (kurta, anarkali, salwar, sharara, palazzo) map to 5388
 * rather than 1594 "Suits", which is the western tailored-suit node.
 *
 * Keys are matched case-insensitively. Legacy product types from older
 * catalogue conventions are kept so historic products still classify.
 */
const GOOGLE_PRODUCT_CATEGORY: Record<string, string> = {
  // sarees and lehengas
  'saree': '8248',
  'sarees': '8248',
  'designer sarees': '8248',
  'ready-to-wear saree': '8248',
  'lehenga': '8248',
  'designer lehenga': '8248',
  'semi-stitched lehenga': '8248',
  // dresses
  'dress': '2271',
  'gown': '2271',
  'designer gowns': '2271',
  // co-ord sets
  'co-ord set': '7313',
  'co-ord sets': '7313',
  // Indian ethnic suit sets
  'kurta set': '5388',
  'kurta suit sets': '5388',
  'anarkali suit': '5388',
  'salwar suit': '5388',
  'sharara set': '5388',
  'sharara': '5388',
  'palazzo set': '5388',
  'suit sets': '5388',
  'woman suit': '5388',
  // tops
  'kurti': '212',
  // other
  'saree shapewear': '1578',
  'jewellery': '188',
  'fashion jewelry': '188',
  'clothing accessories': '167',
};

/**
 * The Google category for a product.
 *
 * Derived from product_type rather than read from the
 * mm-google-shopping.google_product_category metafield, which is only on 111
 * of 278 active products and disagrees with itself where it exists: "Dress"
 * is tagged 212 (Shirts & Tops) on four products, and "Kurta Set" is split
 * across 1594, 7313 and 5388. product_type is set on every product but one,
 * so deriving it is both more complete and more consistent.
 */
function googleProductCategory(product: any): string {
  const type = String(product?.productType ?? '').trim().toLowerCase();
  if (!type) return '';
  return GOOGLE_PRODUCT_CATEGORY[type] ?? '';
}

function resolveComputed(
  key: string,
  variant: any,
  product: any,
  inventory: number,
  shopDomain?: string,
  priceContext: PriceContext | null = null,
  variantImages: any[] = [],
): string {
  // This variant's images, the variant's own photo first, URLs already have
  // query params stripped.
  const productImgs: any[] = variantImages.length ? variantImages : (product.images || []);

  switch (key) {
    case 'image_url':
      // Prefer variant-specific image, fall back to first product image
      return variant.imageSrc || productImgs[0]?.src || '';
    case 'image_url_2':
      return productImgs[1]?.src || '';
    case 'image_url_3':
      return productImgs[2]?.src || '';
    case 'all_images':
      return productImgs.map((img: any) => img.src).join(',');
    case 'inventory':
      return String(inventory);
    case 'availability':
      return (inventory > 0 || variant.availableForSale === true) ? 'in stock' : 'out of stock';
    case 'product_url':
      return shopDomain
        ? `https://${shopDomain}/products/${product.handle}?variant=${variant.shopifyId?.split('/').pop()}`
        : '';
    case 'base_sku':
      return variant.sku ? deriveBaseSku(variant.sku) || '' : '';
    case 'local_price':
      // Price in the feed country's currency, as the storefront shows it
      return localPriceFor(variant, 'price', priceContext);
    case 'local_compare_at_price':
      return localPriceFor(variant, 'compareAtPrice', priceContext);
    case 'product_category':
      return googleProductCategory(product);
    case 'full_title':
      return variant.title !== 'Default Title'
        ? `${product.title} - ${variant.title}`
        : product.title;
    default:
      return '';
  }
}

// ─── Transforms ───────────────────────────────────────────────────────────────

function applyTransform(value: string, transform?: string): string {
  if (!transform) return value;

  const [fn, ...args] = transform.split(':');
  switch (fn) {
    case 'uppercase':
      return value.toUpperCase();
    case 'lowercase':
      return value.toLowerCase();
    case 'append':
      return value + (args[0] || '');
    case 'prepend':
      return (args[0] || '') + value;
    case 'strip_html':
      return stripHtml(value);
    case 'truncate': {
      const len = parseInt(args[0] || '150', 10);
      return value.length > len ? value.slice(0, len) + '...' : value;
    }
    case 'default':
      return value || args[0] || '';
    case 'map': {
      // format: map:From1=To1|From2=To2  (case-insensitive match)
      const pairs = args.join(':').split('|');
      for (const pair of pairs) {
        const eqIdx = pair.indexOf('=');
        if (eqIdx === -1) continue;
        const from = pair.slice(0, eqIdx).trim();
        const to   = pair.slice(eqIdx + 1);
        if (value.toLowerCase() === from.toLowerCase()) return to;
      }
      return value; // no matching rule — pass through unchanged
    }
    default:
      return value;
  }
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}
