import type { Env } from '../types';
import { plainColumn } from './columns';

export interface CsvGeneratorResult {
  r2Key: string;
  publicUrl: string;
  /** The timestamped copy, kept so past runs stay downloadable. */
  archiveKey: string;
  rowCount: number;
}

/**
 * Generate a CSV string in memory, upload to R2, return public URL and R2 key.
 *
 * With a feedId the newest run is also written to a key that never changes, so
 * an outside platform — Pinterest's catalog ingestion, say — can be pointed at
 * the feed once and keep fetching whatever the latest run produced.
 */
export async function generateCsv(
  headers: string[],
  rows: Record<string, string>[],
  feedName: string,
  env: Env,
  feedId?: string,
): Promise<CsvGeneratorResult> {
  const sanitized = sanitizeName(feedName);
  const archiveKey = `feeds/${sanitized}_${Date.now()}.csv`;
  const latestKey = feedId ? `feeds/${feedId}/latest.csv` : null;

  const csvContent = buildCsvString(headers, rows);
  const options = { httpMetadata: { contentType: 'text/csv; charset=utf-8' } };

  await Promise.all([
    env.FEED_R2.put(archiveKey, csvContent, options),
    ...(latestKey ? [env.FEED_R2.put(latestKey, csvContent, options)] : []),
  ]);

  // Serve via Worker endpoint — avoids the broken feeds.r2.dev URL
  const key = latestKey ?? archiveKey;
  const publicUrl = `/api/feeds/file?key=${encodeURIComponent(key)}`;

  return { r2Key: key, archiveKey, publicUrl, rowCount: rows.length };
}

function buildCsvString(
  headers: string[],
  rows: Record<string, string>[],
): string {
  const lines: string[] = [];

  // Header row — emit plain names (Google Merchant CSV expects "title", not "g:title").
  // Values are still looked up by the original mapping key.
  lines.push(headers.map((h) => escapeCsvField(plainColumn(h))).join(','));

  // Data rows
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvField(row[h] ?? '')).join(','));
  }

  return lines.join('\r\n');
}

function escapeCsvField(value: string): string {
  const str = String(value ?? '');
  // Wrap in quotes if contains comma, quote, or newline
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function sanitizeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
}
