import type { Env } from '../types';
import { plainColumn, googleXmlTag } from './columns.ts';

export interface XmlGeneratorResult {
  r2Key: string;
  publicUrl: string;
  /** The timestamped copy, kept so past runs stay downloadable. */
  archiveKey: string;
  rowCount: number;
}

/**
 * Generate XML string in memory (Google RSS 2.0 or generic), upload to R2, return URL.
 *
 * With a feedId the newest run is also written to a key that never changes, so
 * an outside platform — Microsoft Merchant Center, say — can be pointed at the
 * feed once and keep fetching whatever the latest run produced. Mirrors
 * generateCsv, which does the same for Pinterest.
 */
export async function generateXml(
  headers: string[],
  rows: Record<string, string>[],
  feedName: string,
  platform: 'GOOGLE' | 'FACEBOOK' | 'PINTEREST' | string = 'GOOGLE',
  env: Env,
  feedId?: string,
): Promise<XmlGeneratorResult> {
  const sanitized = sanitizeName(feedName);
  const archiveKey = `feeds/${sanitized}_${Date.now()}.xml`;
  const latestKey = feedId ? `feeds/${feedId}/latest.xml` : null;

  const xmlContent = buildXmlString(headers, rows, feedName, platform);
  const options = { httpMetadata: { contentType: 'application/xml; charset=utf-8' } };

  await Promise.all([
    env.FEED_R2.put(archiveKey, xmlContent, options),
    ...(latestKey ? [env.FEED_R2.put(latestKey, xmlContent, options)] : []),
  ]);

  const key = latestKey ?? archiveKey;
  const publicUrl = `/api/feeds/file?key=${encodeURIComponent(key)}`;

  return { r2Key: key, archiveKey, publicUrl, rowCount: rows.length };
}

function buildXmlString(
  headers: string[],
  rows: Record<string, string>[],
  feedName: string,
  platform: string,
): string {
  const parts: string[] = [];

  if (platform === 'GOOGLE') {
    parts.push(googleHeader(feedName));
    for (const row of rows) {
      parts.push(buildGoogleItem(row));
    }
    parts.push('  </channel>\n</rss>');
  } else {
    parts.push(genericHeader(feedName));
    for (const row of rows) {
      parts.push(buildGenericProduct(row));
    }
    parts.push('  </products>\n</feed>');
  }

  return parts.join('');
}

function googleHeader(feedName: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${escapeXml(feedName)}</title>
    <link>https://example.com</link>
    <description>Google Merchant Center Product Feed</description>
`;
}

function genericHeader(feedName: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed name="${escapeXml(feedName)}" generated="${new Date().toISOString()}">
  <products>
`;
}

/**
 * Attributes Google reads as a list of values, one element each.
 *
 * A row holds one string per column, so a mapping that produces several values
 * — `all_images`, say — joins them with commas, which is right for the text and
 * spreadsheet formats. XML has no such convention: Google reads a comma-joined
 * `additional_image_link` as a single malformed URL and drops it. These tags are
 * split back out into one element per value.
 *
 * Only tags whose values cannot themselves contain a comma are listed. A
 * `product_highlight` is a sentence, so it stays one element.
 */
const GOOGLE_REPEATED_TAGS: Record<string, number> = {
  // attribute → how many Google accepts
  additional_image_link: 10,
  lifestyle_image_link: 10,
};

export function buildGoogleItem(row: Record<string, string>): string {
  // Add the Google "g:" namespace prefix here (title/link/description stay native RSS).
  const lines: string[] = [];
  for (const [k, v] of Object.entries(row)) {
    const plain = plainColumn(k);
    const tag = googleXmlTag(k);
    const value = (v ?? '').trim();

    // An empty element is not the same as an absent one: Google reports
    // `<g:condition></g:condition>` as an invalid value rather than ignoring it.
    if (!value) continue;

    const limit = GOOGLE_REPEATED_TAGS[plain.toLowerCase()];
    if (limit) {
      const values = value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, limit);
      for (const item of values) lines.push(`      <${tag}>${escapeXml(item)}</${tag}>`);
      continue;
    }

    lines.push(`      <${tag}>${escapeXml(value)}</${tag}>`);
  }
  return `    <item>\n${lines.join('\n')}\n    </item>\n`;
}

function buildGenericProduct(row: Record<string, string>): string {
  const fields = Object.entries(row)
    .map(([k, v]) => {
      const tag = xmlTag(plainColumn(k));
      return `      <${tag}>${escapeXml(v)}</${tag}>`;
    })
    .join('\n');
  return `    <product>\n${fields}\n    </product>\n`;
}

function escapeXml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlTag(col: string): string {
  return col.replace(/[^a-zA-Z0-9:_.-]/g, '_');
}

function sanitizeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
}
