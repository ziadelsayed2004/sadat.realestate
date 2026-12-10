import assert from 'node:assert/strict';
import type { AccessTokenClaims } from '../../src/modules/auth/crypto.js';
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { propertyMediaOrderSchema, propertyMediaUpdateSchema, propertyMediaUploadHeadersSchema } from '@sadat-real-estate/contracts';
import { createInMemoryStorageAdapter, createDeterministicMalwareScanner } from '../../src/modules/uploads/adapters.js';
import { propertyMediaSchema } from '../../src/modules/media/models.js';
import type { PropertyMediaRepository, StoredPropertyMedia } from '../../src/modules/media/repository.js';
import { createPropertyMediaService, PropertyMediaServiceError } from '../../src/modules/media/service.js';
import { DEFAULT_PROPERTY_RUNTIME_SETTINGS, type PropertyRuntimeSettings } from '../../src/modules/settings/property-policy.js';

const provider = '0123456789abcdef01234567'; const property = '1123456789abcdef01234567'; const mediaId = '2123456789abcdef01234567'; const now = new Date('2026-08-14T09:00:00.000Z');
const claims = (status: 'verified' | 'pending_review' = 'verified') => ({ sub: provider, role: 'provider', status, iss: 'sadat-real-estate-api', aud: 'sadat-real-estate', sid: '3123456789abcdef01234567', iat: 1, exp: 2, jti: 'media-test' } as never);
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0xff, 0xd9]);
function media(overrides: Partial<StoredPropertyMedia> = {}): StoredPropertyMedia { return { id: mediaId, propertyId: property, kind: 'image', originalFilename: 'photo.jpg', detectedMime: 'image/jpeg', byteSize: bytes.byteLength, sha256: 'a'.repeat(64), sortOrder: 0, isCover: true, processingState: 'ready', active: true, version: 1, storageKey: 'quarantine/' + 'a'.repeat(32), createdAt: now, updatedAt: now, ...overrides }; }
function fixture(scanner = createDeterministicMalwareScanner('clean'), settings: PropertyRuntimeSettings = DEFAULT_PROPERTY_RUNTIME_SETTINGS) {
  const rows = new Map<string, StoredPropertyMedia>(); const storage = createInMemoryStorageAdapter();
  const repository: PropertyMediaRepository = {
    async findOwnedProperty(owner, target) { return owner === provider && target === property ? { id: property, status: 'draft', active: true } : null; },
    async create(input) {
      const ready = [...rows.values()].filter(row => row.active && row.processingState === 'ready');
      const replay = ready.find(row => row.sha256 === input.sha256);
      if (replay) return { kind: 'replay', media: replay };
      if (ready.length >= input.capacity) return { kind: 'capacity' };
      const id = rows.size ? rows.size.toString(16).padStart(24, '0') : mediaId;
      const value = media({ id, propertyId: input.propertyId, kind: input.kind, originalFilename: input.originalFilename, detectedMime: input.detectedMime, byteSize: input.byteSize, sha256: input.sha256, storageKey: input.storageKey, processingState: input.scanned ? 'ready' : 'processing', isCover: ready.length === 0 && input.kind === 'image', sortOrder: ready.length });
      rows.set(value.id, value);
      return { kind: 'written', media: value };
    },
    async updateProcessing(input) { const current = rows.get(input.mediaId); if (!current) return { kind: 'not_found' }; const value = { ...current, processingState: input.state, ...(input.failureCode ? { failureCode: input.failureCode } : {}), version: current.version + 1, updatedAt: input.metadata.changedAt }; rows.set(value.id, value); return { kind: 'written', media: value }; },
    async listOwned(owner, target) { return owner === provider && target === property ? [...rows.values()] : []; },
    async listPublic() { return [...rows.values()].filter(row => row.active && row.processingState === 'ready').map(({ storageKey: _storageKey, createdAt, updatedAt, ...value }) => ({ ...value, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() })); },
    async update(input) { const current = rows.get(input.mediaId); if (!current || current.version !== input.expectedVersion) return { kind: 'version_conflict' }; const value = { ...current, ...Object.fromEntries(Object.entries(input.changes).filter(([key]) => !['version', 'reason'].includes(key))), version: current.version + 1, updatedAt: input.metadata.changedAt }; rows.set(value.id, value); return { kind: 'written', media: value }; },
    async reorder(input) { const out = input.changes.items.map(item => { const current = rows.get(item.mediaId); if (!current) return { kind: 'not_found' as const }; const value = { ...current, sortOrder: item.sortOrder, ...(item.isCover !== undefined ? { isCover: item.isCover } : {}), version: current.version + 1, updatedAt: input.metadata.changedAt }; rows.set(value.id, value); return { kind: 'written' as const, media: value }; }); return out; },
    async markDeleted(input) { const current = rows.get(input.mediaId); if (!current) return { kind: 'not_found' }; const value = { ...current, active: false, isCover: false, processingState: 'deleted' as const, version: current.version + 1, updatedAt: input.metadata.changedAt }; rows.set(value.id, value); return { kind: 'written', media: value }; }
  };
  let objectCount = 0;
  return { repository, storage, scanner, rows, service: createPropertyMediaService({ repository, storage, scanner, settings: { async read() { return settings; } }, now: () => now, createObjectKey: () => 'quarantine/' + (++objectCount).toString(16).padStart(32, '0') }) };
}

test('validates strict media kinds, MIME policy, ordering, and mass-assignment rejection', () => {
  assert.equal(propertyMediaUploadHeadersSchema.safeParse({ kind: 'image', filename: 'photo.jpg', contentType: 'image/jpeg' }).success, true);
  assert.equal(propertyMediaUploadHeadersSchema.safeParse({ kind: 'image', filename: 'plan.pdf', contentType: 'application/pdf' }).success, false);
  assert.equal(propertyMediaUploadHeadersSchema.safeParse({ kind: 'floor_plan', filename: 'plan.pdf', contentType: 'application/pdf', secret: 'x' }).success, false);
  assert.equal(propertyMediaOrderSchema.safeParse({ version: 1, items: [{ mediaId, sortOrder: 0, isCover: true }], reason: 'Order property media' }).success, true);
  assert.equal(propertyMediaUpdateSchema.safeParse({ version: 1, sortOrder: 1, reason: 'Order media' }).success, true);
  assert.equal(propertyMediaUpdateSchema.safeParse({ version: 1, reason: 'Unknown', unexpected: true }).success, false);
  assert.equal(propertyMediaSchema.options.strict, 'throw');
  assert.ok(propertyMediaSchema.indexes().some(([keys]) => keys.propertyId === 1 && keys.sortOrder === 1));
});

test('uploads a real MP4, lists and deletes it, checks scanning and rejects video as an image or cover', async () => {
  const video = await readFile(new URL('../../../web/tests/fixtures/property-tour.mp4', import.meta.url));
  const { service } = fixture();
  const uploaded = await service.upload(claims(), property, { kind: 'video', filename: 'tour.mp4', contentType: 'video/mp4' }, Readable.from(video), { requestId: 'video-upload', traceId: 'a'.repeat(32) });
  assert.equal(uploaded.isCover, false); assert.equal(uploaded.detectedMime, 'video/mp4'); assert.equal(uploaded.processingState, 'ready');
  assert.equal((await service.list(claims(), property))[0]?.kind, 'video');
  await assert.rejects(service.reorder(claims(), property, { version: 1, items: [{ mediaId: uploaded.id, sortOrder: 0, isCover: true }], reason: 'Set video cover' }, { requestId: 'video-cover', traceId: 'a'.repeat(32) }));
  assert.equal(propertyMediaUploadHeadersSchema.safeParse({ kind: 'image', filename: 'tour.mp4', contentType: 'video/mp4' }).success, false);
  assert.equal(propertyMediaUploadHeadersSchema.safeParse({ kind: 'video', filename: 'photo.jpg', contentType: 'image/jpeg' }).success, false);
  const failed = fixture(createDeterministicMalwareScanner('infected'));
  await assert.rejects(failed.service.upload(claims(), property, { kind: 'video', filename: 'tour.mp4', contentType: 'video/mp4' }, Readable.from(video), { requestId: 'infected-video', traceId: 'a'.repeat(32) }), error => error instanceof PropertyMediaServiceError && error.code === 'MEDIA_PROCESSING_FAILED');
  assert.equal(failed.rows.size, 0);
  assert.equal((await service.remove(claims(), property, uploaded.id, { requestId: 'remove-video', traceId: 'a'.repeat(32) })).active, false);
});

test('uploads ready media, supports cover ordering, ownership, replay, deletion, and failed processing', async () => {
  const { service } = fixture();
  const uploaded = await service.upload(claims(), property, { kind: 'image', filename: 'photo.jpg', contentType: 'image/jpeg' }, Readable.from(bytes), { requestId: 'media-1', traceId: 'a'.repeat(32) });
  assert.equal(uploaded.processingState, 'ready'); assert.equal(uploaded.isCover, true);
  const ordered = await service.reorder(claims(), property, { version: 1, items: [{ mediaId: uploaded.id, sortOrder: 4, isCover: true }], reason: 'Order property media' }, { requestId: 'media-2', traceId: 'b'.repeat(32) });
  assert.equal(ordered[0]?.sortOrder, 4);
  const listed = await service.list(claims(), property); assert.equal(listed.length, 1);
  const replay = await service.upload(claims(), property, { kind: 'image', filename: 'photo.jpg', contentType: 'image/jpeg' }, Readable.from(bytes), { requestId: 'media-3', traceId: 'c'.repeat(32) }); assert.equal(replay.id, uploaded.id);
  const deleted = await service.remove(claims(), property, uploaded.id, { requestId: 'media-4', traceId: 'd'.repeat(32) }); assert.equal(deleted.processingState, 'deleted');
  await assert.rejects(service.list(claims('pending_review'), property), error => error instanceof PropertyMediaServiceError && error.code === 'MEDIA_FORBIDDEN');
  const failed = fixture(createDeterministicMalwareScanner('infected'));
  await assert.rejects(failed.service.upload(claims(), property, { kind: 'image', filename: 'bad.jpg', contentType: 'image/jpeg' }, Readable.from(bytes), { requestId: 'media-5', traceId: 'e'.repeat(32) }), error => error instanceof PropertyMediaServiceError && error.code === 'MEDIA_PROCESSING_FAILED');
});

test('enforces the configured image count, MIME, and byte-size policy', async () => {
  const pngOnly = { ...DEFAULT_PROPERTY_RUNTIME_SETTINGS, maxImages: 1, acceptedImageMimes: ['image/png' as const], maxImageBytes: 5 };
  const restricted = fixture(createDeterministicMalwareScanner('clean'), pngOnly);
  await assert.rejects(restricted.service.upload(claims(), property, { kind: 'image', filename: 'photo.jpg', contentType: 'image/jpeg' }, Readable.from(bytes), { requestId: 'media-policy-mime', traceId: 'f'.repeat(32) }), error => error instanceof PropertyMediaServiceError && error.code === 'MEDIA_INVALID_UPLOAD');
  await assert.rejects(restricted.service.upload(claims(), property, { kind: 'image', filename: 'photo.jpg', contentType: 'image/jpeg', contentLength: 6 }, Readable.from(bytes), { requestId: 'media-policy-size', traceId: '1'.repeat(32) }), error => error instanceof PropertyMediaServiceError && error.code === 'MEDIA_INVALID_UPLOAD');

  const oneImage = fixture(createDeterministicMalwareScanner('clean'), { ...DEFAULT_PROPERTY_RUNTIME_SETTINGS, maxImages: 1 });
  await oneImage.service.upload(claims(), property, { kind: 'image', filename: 'photo.jpg', contentType: 'image/jpeg' }, Readable.from(bytes), { requestId: 'media-policy-first', traceId: '2'.repeat(32) });
  const secondBytes = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9]);
  await assert.rejects(oneImage.service.upload(claims(), property, { kind: 'image', filename: 'second.jpg', contentType: 'image/jpeg' }, Readable.from(secondBytes), { requestId: 'media-policy-capacity', traceId: '3'.repeat(32) }), error => error instanceof PropertyMediaServiceError && error.code === 'MEDIA_CAPACITY');
});

test('retries a scanned property photo after a failed write and ignores stale unready rows', async () => {
  const f = fixture(createDeterministicMalwareScanner('clean'), { ...DEFAULT_PROPERTY_RUNTIME_SETTINGS, maxImages: 1 });
  f.rows.set(mediaId, media({ sha256: 'b'.repeat(64), processingState: 'processing', isCover: false }));
  const results: Array<{ key: string; ready: boolean }> = [];
  const create = f.repository.create;
  f.repository.create = async input => {
    results.push({ key: input.storageKey, ready: input.scanned === true });
    assert.equal(f.storage.has(input.storageKey), true);
    if (results.length === 1) throw new Error('Temporary database failure');
    return create(input);
  };
  const headers = { kind: 'image', filename: 'retry.jpg', contentType: 'image/jpeg' } as const;
  const context = { requestId: 'media-retry', traceId: 'a'.repeat(32) };
  await assert.rejects(f.service.upload(claims(), property, headers, Readable.from(bytes), context), error => error instanceof PropertyMediaServiceError && error.code === 'MEDIA_PROCESSING_FAILED');
  assert.equal(f.rows.size, 1);
  assert.equal(f.storage.has(results[0]!.key), false);
  const recovered = await f.service.upload(claims(), property, headers, Readable.from(bytes), context);
  assert.equal(recovered.processingState, 'ready');
  assert.equal(f.storage.has(results[1]!.key), true);
  const replay = await f.service.upload(claims(), property, headers, Readable.from(bytes), context);
  assert.equal(replay.id, recovered.id);
  assert.deepEqual(results.map(item => item.ready), [true, true, true]);
  assert.equal(f.storage.has(results[1]!.key), true);
  assert.equal(f.storage.has(results[2]!.key), false);
});


test('administrative media edits preserve ownership, require manage permission and a reason, and keep provider publication restrictions', async () => {
  const f = fixture();
  f.repository.findAdminProperty = async id => id === property ? { id, providerId: provider, status: 'published', active: true } : null;
  f.repository.findOwnedProperty = async () => ({ id: property, status: 'published', active: true });
  const admin = { ...(claims() as AccessTokenClaims), sub: '4123456789abcdef01234567', role: 'admin' } as never;
  const context = { reason: 'Correct property photos', requestId: 'admin-photo-edit', traceId: 'f'.repeat(32) };
  const attempts: Parameters<PropertyMediaRepository['create']>[0][] = [];
  const originalCreate = f.repository.create;
  f.repository.create = async input => { attempts.push(input); return originalCreate(input); };
  const service = createPropertyMediaService({ ...f, authorization: { async authorize(actor, permission) { return actor === (admin as { sub: string }).sub && ['admin:properties.view', 'admin:properties.manage'].includes(permission); } } });
  const uploaded = await service.upload(admin, property, { kind: 'image', filename: 'WhatsApp Image 2026-10-08 at 3.16.50 PM.jpeg', contentType: 'image/jpeg' }, Readable.from(bytes), context);
  assert.equal(attempts[0]?.providerId, provider);
  assert.equal(attempts[0]?.metadata.actorType, 'admin');
  assert.equal(attempts[0]?.metadata.actorId, (admin as { sub: string }).sub);
  assert.equal(attempts[0]?.metadata.reason, context.reason);
  assert.equal((await service.list(admin, property))[0]?.id, uploaded.id);
  const readonly = createPropertyMediaService({ ...f, authorization: { async authorize(_actor, permission) { return permission === 'admin:properties.view'; } } });
  assert.equal((await readonly.list(admin, property)).length, 1);
  await assert.rejects(readonly.remove(admin, property, uploaded.id, context), error => error instanceof PropertyMediaServiceError && error.code === 'MEDIA_FORBIDDEN');
  await assert.rejects(service.remove(admin, property, uploaded.id, { ...context, reason: '' }));
  await assert.rejects(service.upload(claims(), property, { kind: 'image', filename: 'photo.jpg', contentType: 'image/jpeg' }, Readable.from(bytes), context), error => error instanceof PropertyMediaServiceError && error.code === 'MEDIA_PROPERTY_NOT_EDITABLE');
  assert.equal((await service.remove(admin, property, uploaded.id, context)).active, false);
});
