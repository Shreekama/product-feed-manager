import type { Env } from '../types';
import { plainColumn, googleXmlTag } from './columns';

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

function buildGoogleItem(row: Record<string, string>): string {
  // Add the Google "g:" namespace prefix here (title/link/description stay native RSS).
  const fields = Object.entries(row)
    .map(([k, v]) => {
      const tag = googleXmlTag(k);
      return `      <${tag}>${escapeXml(v)}</${tag}>`;
    })
    .join('\n');
  return `    <item>\n${fields}\n    </item>\n`;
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
