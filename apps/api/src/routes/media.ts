import { Hono } from 'hono';
import type { Env } from '../types';
import { getDb } from '../db';
import { deriveBaseSku } from '../services/media';
import { imagesForVariant } from '../services/variant-images';

export const mediaRoutes = new Hono<{ Bindings: Env }>();

// ─── GET /resolve?sku= ────────────────────────────────────────────────────────
// Returns Shopify CDN image URLs for a variant SKU (query params already stripped).

mediaRoutes.get('/resolve', async (c) => {
  const sku = c.req.query('sku');
  if (!sku) return c.json({ error: 'Missing sku parameter' }, 400);

  const db = getDb(c.env);

  // Find the variant by SKU
  const variant = await db.query.variants.findFirst({
    where: (v, { eq }) => eq(v.sku, sku),
    columns: {
      id: true, sku: true, imageSrc: true, productId: true,
      option1: true, option2: true, option3: true,
    },
  });

  if (!variant) {
    return c.json({ sku, baseSku: deriveBaseSku(sku), images: [], primaryImage: null });
  }

  // All of the product's images, then just the ones that belong to this
  // variant — see services/variant-images.ts.
  const [allImages, siblings] = await Promise.all([
    db.query.productImages.findMany({
      where: (pi, { eq }) => eq(pi.productId, variant.productId),
      orderBy: (pi, { asc }) => [asc(pi.position)],
      columns: { src: true, altText: true, width: true, height: true, position: true },
    }),
    db.query.variants.findMany({
      where: (v, { eq }) => eq(v.productId, variant.productId),
      orderBy: (v, { asc }) => [asc(v.position)],
      columns: {
        id: true, sku: true, imageSrc: true,
        option1: true, option2: true, option3: true,
      },
    }),
  ]);

  const productImgs = imagesForVariant(variant, siblings, allImages);
  const images = productImgs.map((img) => img.src);
  const primaryImage = variant.imageSrc || images[0] || null;

  return c.json({
    sku,
    baseSku: deriveBaseSku(sku),
    primaryImage,
    images,
    imageDetails: productImgs,
    productImageCount: allImages.length,
  });
});
