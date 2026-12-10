import type { RbacService } from '../rbac/service.js';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { propertyReasonSchema, propertyMediaDataSchema, propertyMediaObjectIdSchema, propertyMediaOrderSchema, propertyMediaUpdateSchema, propertyMediaUploadHeadersSchema, type PropertyMediaData, type PropertyMediaOrder, type PropertyMediaUpdate, type PropertyMediaUploadHeaders } from '@sadat-real-estate/contracts';
import type { AccessTokenClaims } from '../auth/crypto.js';
import type { MalwareScannerAdapter, StorageAdapter } from '../uploads/adapters.js';
import { ProviderDocumentValidationTransform, UploadValidationError } from '../uploads/validation.js';
import { PropertyVideoValidationTransform } from './video-validation.js';
import { DEFAULT_PROPERTY_RUNTIME_SETTINGS, type PropertySettingsReader } from '../settings/property-policy.js';
import type { MediaMutationMetadata, MediaWriteResult, PropertyMediaRepository, StoredPropertyMedia } from './repository.js';

export type PropertyMediaServiceErrorCode = 'MEDIA_FORBIDDEN' | 'MEDIA_PROPERTY_NOT_FOUND' | 'MEDIA_PROPERTY_NOT_EDITABLE' | 'MEDIA_NOT_FOUND' | 'MEDIA_VERSION_CONFLICT' | 'MEDIA_CAPACITY' | 'MEDIA_PROCESSING_FAILED' | 'MEDIA_INVALID_UPLOAD' | 'MEDIA_STORAGE_UNAVAILABLE';
export class PropertyMediaServiceError extends Error { constructor(readonly code: PropertyMediaServiceErrorCode) { super(code); this.name = 'PropertyMediaServiceError'; } }
export interface MediaMutationContext { reason?: string; replaceMediaId?: string; requestId: string; traceId: string }
export interface PropertyMediaService {
  upload(claims: AccessTokenClaims, propertyId: string, headers: PropertyMediaUploadHeaders, source: Readable, context: MediaMutationContext): Promise<PropertyMediaData>;
  list(claims: AccessTokenClaims, propertyId: string): Promise<PropertyMediaData[]>;
  update(claims: AccessTokenClaims, propertyId: string, mediaId: string, input: unknown, context: MediaMutationContext): Promise<PropertyMediaData>;
  reorder(claims: AccessTokenClaims, propertyId: string, input: unknown, context: MediaMutationContext): Promise<PropertyMediaData[]>;
  remove(claims: AccessTokenClaims, propertyId: string, mediaId: string, context: MediaMutationContext): Promise<PropertyMediaData>;
  listPublic(propertyId: string): Promise<PropertyMediaData[]>;
}
function provider(claims: AccessTokenClaims): void { if (claims.role !== 'provider' || claims.status !== 'verified') throw new PropertyMediaServiceError('MEDIA_FORBIDDEN'); }
function metadata(claims: AccessTokenClaims, reason: string, context: MediaMutationContext, changedAt: Date): MediaMutationMetadata { return { actorId: claims.sub, actorType: claims.role === 'admin' ? 'admin' : 'provider', reason: claims.role === 'admin' ? propertyReasonSchema.parse(context.reason) : reason, requestId: context.requestId, traceId: context.traceId, changedAt }; }
function data(media: StoredPropertyMedia): PropertyMediaData { return propertyMediaDataSchema.parse({ id: media.id, propertyId: media.propertyId, kind: media.kind, originalFilename: media.originalFilename, detectedMime: media.detectedMime, byteSize: media.byteSize, sha256: media.sha256, sortOrder: media.sortOrder, isCover: media.isCover, processingState: media.processingState, ...(media.failureCode ? { failureCode: media.failureCode } : {}), active: media.active, version: media.version, createdAt: media.createdAt.toISOString(), updatedAt: media.updatedAt.toISOString() }); }
function write(result: MediaWriteResult): StoredPropertyMedia { if (result.kind === 'not_found') throw new PropertyMediaServiceError('MEDIA_NOT_FOUND'); if (result.kind === 'version_conflict') throw new PropertyMediaServiceError('MEDIA_VERSION_CONFLICT'); if (result.kind === 'capacity') throw new PropertyMediaServiceError('MEDIA_CAPACITY'); return result.media; }
function validationCode(error: unknown): PropertyMediaServiceError { if (error instanceof UploadValidationError) return new PropertyMediaServiceError('MEDIA_INVALID_UPLOAD'); return error instanceof PropertyMediaServiceError ? error : new PropertyMediaServiceError('MEDIA_PROCESSING_FAILED'); }

export function createPropertyMediaService(dependencies: { repository: PropertyMediaRepository; storage: StorageAdapter; scanner: MalwareScannerAdapter; settings?: PropertySettingsReader; authorization?: Pick<RbacService, 'authorize'>; now?: () => Date; createObjectKey?: () => string }): PropertyMediaService {
  const now = dependencies.now ?? (() => new Date());
  const createObjectKey = dependencies.createObjectKey ?? (() => `quarantine/${randomUUID().replaceAll('-', '')}`);
  async function accessFor(claims: AccessTokenClaims, propertyId: string, manage: boolean, context?: MediaMutationContext) {
    propertyMediaObjectIdSchema.parse(propertyId);
    if (claims.role === 'admin' && claims.status === 'verified') {
      if (!await dependencies.authorization?.authorize(claims.sub, manage ? 'admin:properties.manage' : 'admin:properties.view')) throw new PropertyMediaServiceError('MEDIA_FORBIDDEN');
      if (manage) propertyReasonSchema.parse(context?.reason);
      const owner = await dependencies.repository.findAdminProperty?.(propertyId);
      if (!owner) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_FOUND');
      return { owner, providerId: owner.providerId };
    }
    provider(claims);
    const owner = await dependencies.repository.findOwnedProperty(claims.sub, propertyId);
    if (!owner) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_FOUND');
    return { owner, providerId: claims.sub };
  }
  return {
    async upload(claims, propertyId, unparsedHeaders, source, context) {
      const { owner, providerId } = await accessFor(claims, propertyId, true, context);
      if (!owner) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_FOUND');
      if (claims.role !== 'admin' && !owner.active) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_EDITABLE');
      if (owner.status === 'archived' || (claims.role !== 'admin' && !['draft', 'needs_changes'].includes(owner.status))) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_EDITABLE');
      if (context.replaceMediaId !== undefined) {
        if (claims.role !== 'admin') throw new PropertyMediaServiceError('MEDIA_FORBIDDEN');
        propertyMediaObjectIdSchema.parse(context.replaceMediaId);
      }
      const headers = propertyMediaUploadHeadersSchema.parse(unparsedHeaders);
      const settings = dependencies.settings ? await dependencies.settings.read() : DEFAULT_PROPERTY_RUNTIME_SETTINGS;
      if (headers.contentLength !== undefined && headers.contentLength > (headers.kind === 'video' ? 10 * 1024 * 1024 : settings.maxImageBytes)) throw new PropertyMediaServiceError('MEDIA_INVALID_UPLOAD');
      if (!await dependencies.storage.isReady() || !await dependencies.scanner.isReady()) throw new PropertyMediaServiceError('MEDIA_STORAGE_UNAVAILABLE');
      const objectKey = createObjectKey();
      let stored = false;
      try {
        const validator = headers.kind === 'video'
          ? new PropertyVideoValidationTransform(headers.filename)
          : new ProviderDocumentValidationTransform(headers.filename, headers.contentType, {
            allowTimestampDots: true, maxBytes: settings.maxImageBytes,
            ...(headers.kind === 'image' ? { allowedMimes: settings.acceptedImageMimes } : {})
          });
        // Forward client disconnects to storage without destroying the HTTP request on a validation error.
        const abortUpload = (error: Error) => validator.destroy(error);
        source.once('error', abortUpload);
        try {
          await dependencies.storage.putPrivateQuarantine(objectKey, source.pipe(validator));
        } finally {
          source.off('error', abortUpload);
        }
        const validated = validator.result();
        const scan = await dependencies.scanner.scan(await dependencies.storage.openPrivate(objectKey));
        if (scan !== 'clean') throw new PropertyMediaServiceError('MEDIA_PROCESSING_FAILED');
        const created = write(await dependencies.repository.create({
          propertyId, providerId, kind: headers.kind, originalFilename: validated.originalFilename,
          declaredMime: headers.contentType, detectedMime: validated.detectedMime, byteSize: validated.byteSize,
          sha256: validated.sha256, storageKey: objectKey, capacity: settings.maxImages, scanned: true,
          ...(context.replaceMediaId === undefined ? {} : { replaceMediaId: context.replaceMediaId }),
          metadata: metadata(claims, 'Upload property media', context, now())
        }));
        stored = created.storageKey === objectKey;
        return data(created);
      } catch (error) {
        // An ambiguous commit can already reference this object. Preserve it for a retry.
        if (error instanceof Error && 'hasErrorLabel' in error && typeof error.hasErrorLabel === 'function' && error.hasErrorLabel('UnknownTransactionCommitResult')) stored = true;
        throw validationCode(error);
      } finally {
        if (!stored) await dependencies.storage.deletePrivate(objectKey).catch(() => undefined);
      }
    },
    async list(claims, propertyId) { const { owner, providerId } = await accessFor(claims, propertyId, false); if (!owner) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_FOUND'); return (await dependencies.repository.listOwned(providerId, propertyId)).map(data); },
    async update(claims, propertyId, mediaId, unparsedInput, context) {  propertyMediaObjectIdSchema.parse(mediaId); const { owner, providerId } = await accessFor(claims, propertyId, true, context); if (!owner) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_FOUND'); if (owner.status === 'archived' || (claims.role !== 'admin' && (!owner.active || !['draft', 'needs_changes'].includes(owner.status)))) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_EDITABLE'); const input = propertyMediaUpdateSchema.parse(unparsedInput) as PropertyMediaUpdate; const current = (await dependencies.repository.listOwned(providerId, propertyId)).find(item => item.id === mediaId); if (!current) throw new PropertyMediaServiceError('MEDIA_NOT_FOUND'); if (input.isCover && current.kind !== 'image') throw new PropertyMediaServiceError('MEDIA_INVALID_UPLOAD'); return data(write(await dependencies.repository.update({ providerId, propertyId, mediaId, expectedVersion: input.version, changes: input, before: current, metadata: metadata(claims, input.reason, context, now()) }))); },
    async reorder(claims, propertyId, unparsedInput, context) {  const { owner, providerId } = await accessFor(claims, propertyId, true, context); if (!owner) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_FOUND'); if (owner.status === 'archived' || (claims.role !== 'admin' && (!owner.active || !['draft', 'needs_changes'].includes(owner.status)))) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_EDITABLE'); const input = propertyMediaOrderSchema.parse(unparsedInput) as PropertyMediaOrder; const owned = await dependencies.repository.listOwned(providerId, propertyId); if (input.items.some(item => item.isCover && owned.find(media => media.id === item.mediaId)?.kind !== 'image')) throw new PropertyMediaServiceError('MEDIA_INVALID_UPLOAD'); const results = await dependencies.repository.reorder({ providerId, propertyId, expectedVersion: input.version, changes: input, metadata: metadata(claims, input.reason, context, now()) }); if (results.some(result => result.kind !== 'written')) throw new PropertyMediaServiceError(results[0]?.kind === 'version_conflict' ? 'MEDIA_VERSION_CONFLICT' : 'MEDIA_NOT_FOUND'); return results.map(result => data(write(result))); },
    async remove(claims, propertyId, mediaId, context) {  propertyMediaObjectIdSchema.parse(mediaId); const { owner, providerId } = await accessFor(claims, propertyId, true, context); if (!owner) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_FOUND'); if (owner.status === 'archived' || (claims.role !== 'admin' && (!owner.active || !['draft', 'needs_changes'].includes(owner.status)))) throw new PropertyMediaServiceError('MEDIA_PROPERTY_NOT_EDITABLE'); return data(write(await dependencies.repository.markDeleted({ providerId, propertyId, mediaId, metadata: metadata(claims, 'Delete property media', context, now()) }))); },
    async listPublic(propertyId) { propertyMediaObjectIdSchema.parse(propertyId); return dependencies.repository.listPublic(propertyId); }
  };
}
