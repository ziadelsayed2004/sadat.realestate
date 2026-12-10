import type { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import sharp from 'sharp';
import { ApiContractError } from '../contracts/error-boundary.js';

export const IMAGE_PREVIEW_WIDTHS = [160, 320, 960, 1600] as const;
export type ImagePreviewWidth = (typeof IMAGE_PREVIEW_WIDTHS)[number];
const previews = new Map<string, Buffer>();
const pending = new Map<string, Promise<Buffer>>();
const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const MAX_ACTIVE_PREVIEWS = 2;
const MAX_QUEUED_PREVIEWS = 32;
const waitingPreviews: Array<() => void> = [];
let cacheBytes = 0;
let activePreviews = 0;

export class ImagePreviewBusyError extends ApiContractError {
  constructor() {
    super('SERVICE_UNAVAILABLE', 'errors.serviceUnavailable', 503);
  }
}

async function runPreview(work: () => Promise<Buffer>): Promise<Buffer> {
  if (activePreviews < MAX_ACTIVE_PREVIEWS) activePreviews += 1;
  else await new Promise<void>(resolve => waitingPreviews.push(resolve));

  try { return await work(); }
  finally {
    const next = waitingPreviews.shift();
    if (next) next();
    else activePreviews -= 1;
  }
}

/** Content hashes key derived bytes; callers must authorize the asset before using this cache. */
export async function imagePreview(open: () => Promise<Readable>, width: ImagePreviewWidth, etag?: string): Promise<Buffer> {
  const key = etag === undefined ? undefined : `${etag}:${width}:webp-v1`;
  const cached = key === undefined ? undefined : previews.get(key);
  if (cached !== undefined) {
    previews.delete(key!);
    previews.set(key!, cached);
    return cached;
  }
  const existing = key === undefined ? undefined : pending.get(key);
  if (existing !== undefined) return existing;
  // Limit both file streams and native transforms on distinct cache misses.
  if (waitingPreviews.length >= MAX_QUEUED_PREVIEWS) throw new ImagePreviewBusyError();
  const work = runPreview(async () => {
    const source = await open();
    const transform = sharp({ limitInputPixels: 40_000_000 }).rotate()
      .resize({ width, height: width, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 });
    const bytes = await pipeline(source, transform, buffer);
    if (key !== undefined && bytes.length <= MAX_CACHE_BYTES) {
      while (previews.size > 0 && (cacheBytes + bytes.length > MAX_CACHE_BYTES || previews.size >= 64)) {
        const oldest = previews.keys().next().value!;
        cacheBytes -= previews.get(oldest)!.length;
        previews.delete(oldest);
      }
      previews.set(key, bytes);
      cacheBytes += bytes.length;
    }
    return bytes;
  });
  if (key !== undefined) pending.set(key, work);
  try { return await work; }
  finally { if (key !== undefined) pending.delete(key); }
}

export function previewContentEtag(etag: string | undefined, width: ImagePreviewWidth | undefined): string | undefined {
  return width === undefined ? etag : etag?.replace(/"$/u, `-preview-${width}-v1"`);
}
