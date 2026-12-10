import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import type { AccessTokenClaims } from '../../src/modules/auth/crypto.js';
import {
  createDeterministicMalwareScanner,
  createInMemoryStorageAdapter,
  createPrivateDownloadSigner,
  createUnavailableStorageAdapter
} from '../../src/modules/uploads/adapters.js';
import type {
  ProviderDocumentEntity,
  ProviderDocumentRepository,
  RegisterProviderDocumentInput
} from '../../src/modules/uploads/repository.js';
import {
  createProviderDocumentService,
  UploadServiceError
} from '../../src/modules/uploads/service.js';

const providerId = '1'.repeat(24);
const otherProviderId = '2'.repeat(24);
const applicationId = '3'.repeat(24);
const claims: AccessTokenClaims = {
  iss: 'sadat-real-estate-api', aud: 'sadat-real-estate', sub: providerId,
  sid: '4'.repeat(24), role: 'provider', status: 'draft', iat: 1, exp: 9_999_999_999, jti: 'test'
};
const adminClaims: AccessTokenClaims = {
  iss: 'sadat-real-estate-api', aud: 'sadat-real-estate', sub: 'a'.repeat(24),
  sid: 'b'.repeat(24), role: 'admin', status: 'verified', iat: 1, exp: 9_999_999_999, jti: 'admin-test'
};
const pdf = Buffer.from('%PDF-1.7\nsynthetic private fixture\n%%EOF');

function repository() {
  let sequence = 0;
  const documents = new Map<string, ProviderDocumentEntity>();
  const heldDocumentIds = new Set<string>();
  const repo: ProviderDocumentRepository = {
    async listOwned(ownerId, appId) {
      return [...documents.values()].filter(document => document.providerId === ownerId && document.applicationId === appId && document.active && !document.deletedAt && document.securityState !== 'deleted');
    },
    async findOwnedApplication(ownerId) {
      return ownerId === providerId ? {
        id: applicationId,
        providerId,
        providerType: 'individual_broker',
        status: 'draft',
        requirementVersion: '2026-08-13.1'
      } : undefined;
    },
    async register(input: RegisterProviderDocumentInput) {
      const replay = [...documents.values()].find((item) => (
        item.providerId === input.application.providerId
        && item.category === input.category
        && item.sha256 === input.sha256
        && item.active
      ));
      if (replay) return { kind: 'replay' as const, document: replay };
      const prior = [...documents.values()].find((item) => item.category === input.category && item.active);
      if (prior) prior.active = false;
      sequence += 1;
      const document: ProviderDocumentEntity = {
        id: sequence.toString(16).padStart(24, '0'),
        applicationId,
        providerId,
        category: input.category,
        requirementVersion: input.requirementVersion,
        originalFilename: input.originalFilename,
        normalizedExtension: input.normalizedExtension,
        declaredMime: input.declaredMime,
        detectedMime: input.detectedMime,
        byteSize: input.byteSize,
        sha256: input.sha256,
        storageKey: input.storageKey,
        version: (prior?.version ?? 0) + 1,
        securityState: 'quarantined',
        reviewState: 'uploaded',
        uploadedAt: input.uploadedAt.toISOString(),
        active: true
      };
      documents.set(document.id, document);
      return { kind: 'created' as const, document };
    },
    async updateSecurity(id, securityState) {
      const document = documents.get(id);
      if (!document) return undefined;
      document.securityState = securityState;
      return document;
    },
    async findOwned(ownerId, documentId) {
      const document = documents.get(documentId);
      return document?.providerId === ownerId ? document : undefined;
    },
    async findById(documentId) { return documents.get(documentId); },
    async markDeleted(ownerId, documentId, now) {
      const document = documents.get(documentId);
      if (!document || document.providerId !== ownerId) return { kind: 'not_found' };
      if (heldDocumentIds.has(documentId)) return { kind: 'conflict' };
      document.securityState = 'deleted';
      document.active = false;
      document.deletedAt ??= now;
      return { kind: 'deleted', storageKey: document.storageKey };
    }
  };
  return { repo, documents, heldDocumentIds };
}

function fixture(
  scanner = createDeterministicMalwareScanner('clean'),
  authorize: (adminId: string) => Promise<boolean> = async () => true
) {
  const state = repository();
  const storage = createInMemoryStorageAdapter();
  const audits: Array<Record<string, unknown>> = [];
  let now = new Date('2026-08-13T12:00:00.000Z');
  const service = createProviderDocumentService({
    repository: state.repo,
    storage,
    scanner,
    signer: createPrivateDownloadSigner(Buffer.alloc(32, 7)),
    authorization: { authorize: async (adminId) => authorize(adminId) },
    audit: { record(event) { audits.push(event); } },
    now: () => now,
    createObjectKey: (() => {
      let value = 0;
      return () => `quarantine/${(++value).toString(16).padStart(32, '0')}`;
    })()
  });
  return { ...state, service, storage, audits, setNow(value: Date) { now = value; } };
}

const headers = {
  category: 'government_id_front' as const,
  filename: 'identity.pdf',
  contentType: 'application/pdf' as const,
  contentLength: pdf.byteLength
};

test('scans Arabic and timestamped WhatsApp documents while rejecting additional extensions and encrypted content', async () => {
  for (const filename of ['السجل التجاري.pdf', 'WhatsApp Document 2026-10-10 at 11.16.39 AM.pdf']) {
    const state = fixture();
    const document = await state.service.upload(claims, { ...headers, filename }, Readable.from(pdf));
    assert.equal(document.originalFilename, filename);
    assert.equal(document.securityState, 'clean');
    assert.equal(document.sha256.length, 64);
  }
  const state = fixture();
  await assert.rejects(state.service.upload(claims, { ...headers, filename: 'document.exe.11.16.39.pdf' }, Readable.from(pdf)), /DOUBLE_EXTENSION_REJECTED/);
  const encrypted = Buffer.from('%PDF-1.7\n/Encrypt\n%%EOF');
  await assert.rejects(state.service.upload(claims, { ...headers, filename: 'document 11.16.39.pdf', contentLength: encrypted.length }, Readable.from(encrypted)), /ENCRYPTED_PDF_REJECTED/);
  assert.equal(state.documents.size, 0);
});

test('owned document listing restores active metadata without private storage details', async () => {
  const state = fixture();
  const uploaded = await state.service.upload(claims, headers, Readable.from(pdf));
  const listed = await state.service.list(claims);
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0]?.id, uploaded.id);
  assert.equal(listed.items[0]?.securityState, 'clean');
  assert.equal('storageKey' in listed.items[0]!, false);
  assert.equal('providerId' in listed.items[0]!, false);
  await assert.rejects(state.service.list({ ...claims, sub: otherProviderId }), /PROVIDER_APPLICATION_NOT_FOUND/);
  await assert.rejects(state.service.list({ ...claims, role: 'seeker' }), /PROVIDER_APPLICATION_NOT_FOUND/);
  await state.service.delete(claims, uploaded.id);
  assert.deepEqual(await state.service.list(claims), { items: [] });
});

test('uploads to quarantine, scans clean, fingerprints metadata, and treats checksum replay idempotently', async () => {
  const value = fixture();
  const created = await value.service.upload(claims, headers, Readable.from(pdf));
  assert.equal(created.securityState, 'clean');
  assert.equal(created.reviewState, 'uploaded');
  assert.equal(created.sha256.length, 64);
  assert.equal(created.idempotentReplay, false);
  assert.equal('storageKey' in created, false);
  const replay = await value.service.upload(claims, headers, Readable.from(pdf));
  assert.equal(replay.id, created.id);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(value.documents.size, 1);
});

test('fails closed for unavailable or failed scanning and never grants non-clean access', async () => {
  const unavailable = fixture();
  const closed = createProviderDocumentService({
    repository: unavailable.repo,
    storage: createUnavailableStorageAdapter(),
    scanner: createDeterministicMalwareScanner('clean'),
    signer: createPrivateDownloadSigner(Buffer.alloc(32, 1)),
    authorization: { authorize: async () => true },
    audit: { record() {} }
  });
  await assert.rejects(closed.upload(claims, headers, Readable.from(pdf)), (error: unknown) => (
    error instanceof UploadServiceError && error.code === 'UPLOAD_CAPABILITY_UNAVAILABLE'
  ));

  const infected = fixture(createDeterministicMalwareScanner('infected'));
  const document = await infected.service.upload(claims, headers, Readable.from(pdf));
  assert.equal(document.securityState, 'infected');
  await assert.rejects(
    infected.service.createAccessGrant(claims, document.id, 'provider_review', { requestId: 'r' }),
    (error: unknown) => error instanceof UploadServiceError && error.code === 'DOCUMENT_NOT_CLEAN'
  );

  for (const outcome of ['timeout', 'failed'] as const) {
    const failed = fixture(createDeterministicMalwareScanner(outcome));
    await assert.rejects(failed.service.upload(claims, headers, Readable.from(pdf)), (error: unknown) => (
      error instanceof UploadServiceError && error.code === 'MALWARE_SCAN_FAILED'
    ));
    assert.equal([...failed.documents.values()][0]?.securityState, 'scan_failed');
  }
});

test('returned scanner failures remain quarantined and retry the same file without another document version', async () => {
  for (const outcome of ['failed', 'timeout'] as const) {
    let recovered = false, scanCount = 0;
    const state = fixture({
      ...createDeterministicMalwareScanner(),
      async scan(source) {
        for await (const chunk of source) assert(Buffer.byteLength(chunk) > 0);
        scanCount++;
        return recovered ? 'clean' : outcome;
      }
    });
    await assert.rejects(state.service.upload(claims, headers, Readable.from(pdf)), /MALWARE_SCAN_FAILED/);
    const saved = (await state.service.list(claims)).items[0]!;
    assert.equal(saved.securityState, 'scan_failed');
    await assert.rejects(state.service.createAccessGrant(claims, saved.id, 'provider_review', { requestId: 'failed-scan' }), /DOCUMENT_NOT_CLEAN/);
    recovered = true;
    const retry = await state.service.upload(claims, headers, Readable.from(pdf));
    assert.equal(retry.id, saved.id);
    assert.equal(retry.version, 1);
    assert.equal(retry.idempotentReplay, true);
    assert.equal(retry.securityState, 'clean');
    assert.equal(state.documents.size, 1);
    assert.equal(state.storage.has(`quarantine/${'2'.padStart(32, '0')}`), false);
    await state.service.upload(claims, headers, Readable.from(pdf));
    assert.equal(scanCount, 2, 'clean replays are not scanned again');
  }
});

test('an infected replay cannot be rescanned as clean by retrying the same file', async () => {
  let scanCount = 0;
  const state = fixture(createDeterministicMalwareScanner(() => ++scanCount === 1 ? 'infected' : 'clean'));
  const first = await state.service.upload(claims, headers, Readable.from(pdf));
  const replay = await state.service.upload(claims, headers, Readable.from(pdf));
  assert.equal(replay.id, first.id);
  assert.equal(replay.securityState, 'infected');
  assert.equal(scanCount, 1);
});

test('a lost scan claim does not run another scanner', async () => {
  const state = fixture();
  let scans = 0;
  const service = createProviderDocumentService({
    repository: { ...state.repo, async updateSecurity() { return undefined; } },
    storage: state.storage,
    scanner: { ...createDeterministicMalwareScanner(), async scan() { scans++; return 'clean'; } },
    signer: createPrivateDownloadSigner(Buffer.alloc(32, 1)),
    authorization: { authorize: async () => true }, audit: { record() {} }
  });
  await assert.rejects(service.upload(claims, headers, Readable.from(pdf)), /DOCUMENT_CONCURRENT_UPLOAD/);
  assert.equal(scans, 0);
});

test('grants only owner-scoped clean downloads for 300 seconds and audits without the bearer URL', async () => {
  const value = fixture();
  const document = await value.service.upload(claims, headers, Readable.from(pdf));
  const grant = await value.service.createAccessGrant(
    claims, document.id, 'provider_review', { requestId: 'request-1', traceId: 'trace-1' }
  );
  assert.equal(grant.method, 'GET');
  assert.equal(new Date(grant.expiresAt).getTime() - new Date('2026-08-13T12:00:00.000Z').getTime(), 300_000);
  assert.equal(JSON.stringify(value.audits).includes(grant.url), false);
  const url = new URL(grant.url, 'http://private.test');
  const download = await value.service.resolveDownload(
    document.id, url.searchParams.get('expires')!, url.searchParams.get('signature')!
  );
  const chunks: Buffer[] = [];
  for await (const chunk of download.source) chunks.push(Buffer.from(chunk));
  assert.deepEqual(Buffer.concat(chunks), pdf);

  value.setNow(new Date('2026-08-13T12:05:01.000Z'));
  await assert.rejects(value.service.resolveDownload(
    document.id, url.searchParams.get('expires')!, url.searchParams.get('signature')!
  ), /INVALID_DOWNLOAD_GRANT/);
  await assert.rejects(value.service.createAccessGrant(
    { ...claims, sub: otherProviderId }, document.id, 'provider_review', { requestId: 'r' }
  ), /DOCUMENT_NOT_FOUND/);
});

test('grants reviewer-scoped clean downloads without provider ownership leakage', async () => {
  const value = fixture();
  const document = await value.service.upload(claims, headers, Readable.from(pdf));
  const grant = await value.service.createAdminAccessGrant(
    adminClaims,
    document.id,
    'document_review',
    { requestId: 'admin-request', traceId: 'admin-trace' }
  );
  assert.equal(grant.method, 'GET');
  assert.equal(new Date(grant.expiresAt).getTime() - new Date('2026-08-13T12:00:00.000Z').getTime(), 300_000);
  assert.equal(value.audits.at(-1)?.actorType, 'admin');
  assert.equal(value.audits.at(-1)?.actorId, adminClaims.sub);
  assert.equal(JSON.stringify(value.audits).includes(grant.url), false);

  const denied = fixture(undefined, async () => false);
  await assert.rejects(
    denied.service.createAdminAccessGrant(adminClaims, document.id, 'document_review', { requestId: 'r' }),
    (error: unknown) => error instanceof UploadServiceError && error.code === 'DOCUMENT_REVIEW_FORBIDDEN'
  );

  const inactive = fixture();
  const inactiveDocument = await inactive.service.upload(claims, headers, Readable.from(pdf));
  inactive.documents.get(inactiveDocument.id)!.active = false;
  await assert.rejects(
    inactive.service.createAdminAccessGrant(adminClaims, inactiveDocument.id, 'document_review', { requestId: 'r' }),
    (error: unknown) => error instanceof UploadServiceError && error.code === 'DOCUMENT_NOT_FOUND'
  );
});

test('enforces applicable categories and deletion revokes every download path idempotently', async () => {
  const value = fixture();
  await assert.rejects(value.service.upload(claims, {
    ...headers, category: 'commercial_registration'
  }, Readable.from(pdf)), /DOCUMENT_CATEGORY_NOT_APPLICABLE/);
  const document = await value.service.upload(claims, headers, Readable.from(pdf));
  const grant = await value.service.createAccessGrant(claims, document.id, 'replace_document', { requestId: 'r' });
  const url = new URL(grant.url, 'http://private.test');
  assert.deepEqual(await value.service.delete(claims, document.id), { documentId: document.id, deleted: true });
  await assert.rejects(value.service.resolveDownload(
    document.id, url.searchParams.get('expires')!, url.searchParams.get('signature')!
  ), /DOCUMENT_NOT_FOUND/);
});

test('versions replacements and maps an atomic concurrent loser without leaving its binary', async () => {
  const value = fixture();
  const first = await value.service.upload(claims, headers, Readable.from(pdf));
  const changed = Buffer.from('%PDF-1.7\nchanged synthetic fixture\n%%EOF');
  const second = await value.service.upload(claims, {
    ...headers, contentLength: changed.byteLength
  }, Readable.from(changed));
  assert.equal(first.version, 1);
  assert.equal(second.version, 2);
  assert.equal([...value.documents.values()].filter((item) => item.active).length, 1);

  const conflictStorage = createInMemoryStorageAdapter();
  const conflict = createProviderDocumentService({
    repository: {
      ...value.repo,
      async register() { return { kind: 'concurrency_conflict' as const }; }
    },
    storage: conflictStorage,
    scanner: createDeterministicMalwareScanner('clean'),
    signer: createPrivateDownloadSigner(Buffer.alloc(32, 1)),
    authorization: { authorize: async () => true },
    audit: { record() {} },
    createObjectKey: () => `quarantine/${'f'.repeat(32)}`
  });
  await assert.rejects(conflict.upload(claims, headers, Readable.from(pdf)), (error: unknown) => (
    error instanceof UploadServiceError && error.code === 'DOCUMENT_CONCURRENT_UPLOAD'
  ));
  assert.equal(conflictStorage.has(`quarantine/${'f'.repeat(32)}`), false);
});

test('revokes a signed download immediately when its document is retired or deleted', async () => {
  for (const change of ['inactive', 'deletedAt'] as const) {
    const value = fixture();
    const uploaded = await value.service.upload(claims, headers, Readable.from(pdf));
    const grant = await value.service.createAccessGrant(claims, uploaded.id, 'provider_review', { requestId: 'revoke-test' });
    const url = new URL(grant.url, 'http://private.test');
    const document = value.documents.get(uploaded.id)!;
    if (change === 'inactive') document.active = false;
    else document.deletedAt = new Date('2026-08-13T12:00:01Z');
    await assert.rejects(value.service.resolveDownload(uploaded.id, url.searchParams.get('expires')!, url.searchParams.get('signature')!), /DOCUMENT_NOT_FOUND/);
    await assert.rejects(value.service.createAccessGrant(claims, uploaded.id, 'provider_review', { requestId: 'new-grant' }), /DOCUMENT_NOT_FOUND/);
  }
});

test('retains a held document and removes its bytes only after an authorized tombstone', async () => {
  const value = fixture();
  const uploaded = await value.service.upload(claims, headers, Readable.from(pdf));
  const document = value.documents.get(uploaded.id)!;
  value.heldDocumentIds.add(uploaded.id);

  await assert.rejects(value.service.delete(claims, uploaded.id), /DOCUMENT_NOT_EDITABLE/u);
  assert.equal(document.securityState, 'clean');
  assert.equal(value.storage.has(document.storageKey), true);

  value.heldDocumentIds.delete(uploaded.id);
  assert.deepEqual(await value.service.delete(claims, uploaded.id), { documentId: uploaded.id, deleted: true });
  assert.equal(document.securityState, 'deleted');
  assert.equal(value.storage.has(document.storageKey), false);
  assert.deepEqual(await value.service.delete(claims, uploaded.id), { documentId: uploaded.id, deleted: true });
});
