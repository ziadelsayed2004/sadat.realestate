import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import type { Connection } from 'mongoose';
import sharp from 'sharp';
import type { AccessTokenClaims } from '../../src/modules/auth/crypto.js';
import { createTeamPhotos } from '../../src/modules/cms/team-photos.js';
import { ApiContractError } from '../../src/modules/contracts/error-boundary.js';
import { createInMemoryStorageAdapter, createDeterministicMalwareScanner } from '../../src/modules/uploads/adapters.js';

const claims: AccessTokenClaims = { iss: 'sadat-real-estate-api', aud: 'sadat-real-estate', sub: 'a'.repeat(24), sid: 'b'.repeat(24), role: 'admin', status: 'verified', iat: 1, exp: 9999999999, jti: 'team-photo-test' };
const context = { requestId: 'team-photo-test', traceId: 'a'.repeat(32) };
const fails = (status: number) => (error: unknown) => error instanceof ApiContractError && error.statusCode === status;
type ArticleReference = { status: 'published' | 'draft'; categoryActive?: boolean };

function harness(options: { allowed?: boolean; infected?: boolean; auditFails?: boolean; kind?: 'taxonomy' | 'article' } = {}) {
  let row: Record<string, unknown> | undefined;
  let published = false;
  let articleReferences: ArticleReference[] = [];
  const storage = createInMemoryStorageAdapter();
  const audits: string[] = [];
  const photoCollection = options.kind === 'article' ? 'cms_article_photos' : options.kind === 'taxonomy' ? 'taxonomy_photos' : 'cms_team_photos';
  const connection = {
    collection(name: string) {
      if (name === 'articles') return {
        aggregate(stages: Record<string, unknown>[]) {
          assert.deepEqual(stages, [
            { $match: { status: 'published', $or: [{ coverAssetId: row?._id }, { galleryAssetIds: row?._id }] } },
            { $lookup: { from: 'article_categories', localField: 'categoryId', foreignField: '_id', as: 'publicCategory' } },
            { $match: { 'publicCategory.active': true } },
            { $limit: 1 },
            { $project: { _id: 1 } }
          ]);
          return { async next() { return articleReferences.some(ref => ref.status === 'published' && ref.categoryActive) ? { _id: 'article' } : null; } };
        }
      };
      return name === photoCollection ? {
        async insertOne(value: Record<string, unknown>) { row = value; },
        async findOne(filter: Record<string, unknown>) { return row && String(filter._id) === String(row._id) && storage.has(String(row.storageKey)) ? row : null; }
      } : {
        async findOne(filter: Record<string, unknown>) {
          assert.equal(filter.active, true);
          if (options.kind === 'taxonomy') assert.equal(filter.imageUrl, `/api/v1/public/taxonomy-photos/${row?._id}`);
          else { assert.equal(filter.status, 'published'); assert.equal(String(filter.photoAssetId), String(row?._id)); }
          return published ? { _id: 'team' } : null;
        }
      };
    },
    async startSession() { return { async withTransaction(operation: () => Promise<void>) { await operation(); }, async endSession() {} }; }
  } as unknown as Connection;
  const service = createTeamPhotos({ connection, storage,
    ...(options.kind ? { kind: options.kind } : {}),
    scanner: createDeterministicMalwareScanner(options.infected ? 'infected' : 'clean'),
    authorization: { async authorize(_id, permission) { if (options.kind === 'taxonomy') assert.match(permission, /^admin:taxonomy\.(manage|view)$/); return options.allowed ?? true; } },
    audit: { async record(input) { if (options.auditFails) throw new Error('Audit failed'); audits.push(input.action); return 'audit'; } }
  });
  return {
    service, audits, storage, row: () => row,
    publish: (value: boolean) => { published = value; },
    setArticleReferences: (references: ArticleReference[]) => { articleReferences = references; }
  };
}
async function png() { return sharp({ create: { width: 200, height: 300, channels: 3, background: '#123456' } }).png().toBuffer(); }
test('uploads a scanned portrait and allows public downloads only while attached to a published active member', async () => {
  const fixture = harness();
  const photo = await fixture.service.upload(claims, Readable.from(await png()), 'image/png', context);
  assert.match(photo.id, /^[a-f0-9]{24}$/);
  assert.equal(photo.imageUrl, `/api/v1/public/team-photos/${photo.id}`);
  await fixture.service.validateAttach(photo.id);
  await assert.rejects(fixture.service.open(photo.id), fails(404));
  const preview = await fixture.service.open(photo.id, claims);
  const chunks: Buffer[] = []; for await (const chunk of preview.stream) chunks.push(Buffer.from(chunk));
  assert.equal((await sharp(Buffer.concat(chunks)).metadata()).format, 'webp');
  fixture.publish(true);
  assert.equal((await fixture.service.open(photo.id)).mime, 'image/webp');
  fixture.publish(false);
  await assert.rejects(fixture.service.open(photo.id), fails(404));
  assert.deepEqual(fixture.audits, ['cms.team.photo.upload']);
});

test('uploads taxonomy photos with taxonomy permissions and publishes only attached active photos', async () => {
  const fixture = harness({ kind: 'taxonomy' });
  const photo = await fixture.service.upload(claims, Readable.from(await png()), 'image/png', context);
  assert.equal(photo.imageUrl, `/api/v1/public/taxonomy-photos/${photo.id}`);
  await fixture.service.validateAttach(photo.id);
  await assert.rejects(fixture.service.open(photo.id), fails(404));
  assert.equal((await fixture.service.open(photo.id, claims)).mime, 'image/webp');
  fixture.publish(true);
  assert.equal((await fixture.service.open(photo.id)).mime, 'image/webp');
  fixture.publish(false);
  await assert.rejects(fixture.service.open(photo.id), fails(404));
  assert.deepEqual(fixture.audits, ['taxonomy.photo.upload']);
  await assert.rejects(harness({ kind: 'taxonomy', allowed: false }).service.upload(claims, Readable.from(await png()), 'image/png', context), fails(403));
  await assert.rejects(harness({ kind: 'taxonomy', infected: true }).service.upload(claims, Readable.from(await png()), 'image/png', context), fails(400));
});

test('article photos follow the public category and publication of any referencing article', async () => {
  const fixture = harness({ kind: 'article' });
  const photo = await fixture.service.upload(claims, Readable.from(await png()), 'image/png', context);
  const nonpublicReferences: ArticleReference[] = [
    { status: 'published', categoryActive: false }, { status: 'published' }, { status: 'draft', categoryActive: true }
  ];
  fixture.setArticleReferences(nonpublicReferences);
  await assert.rejects(fixture.service.open(photo.id), fails(404));
  assert.equal((await fixture.service.open(photo.id, claims)).mime, 'image/webp');

  fixture.setArticleReferences([...nonpublicReferences, { status: 'published', categoryActive: true }]);
  assert.equal((await fixture.service.open(photo.id)).mime, 'image/webp');
});
test('rejects unsupported, corrupt, oversized, mismatched and infected files before storing them', async () => {
  const fixture = harness();
  for (const [bytes, mime] of [[Buffer.from('bad'), 'image/png'], [await png(), 'image/jpeg'], [await png(), 'text/plain'], [Buffer.alloc(10 * 1024 * 1024 + 1), 'image/png']] as const) {
    await assert.rejects(fixture.service.upload(claims, Readable.from(bytes), mime, context), fails(400));
  }
  assert.equal(fixture.row(), undefined);
  const infected = harness({ infected: true });
  await assert.rejects(infected.service.upload(claims, Readable.from(await png()), 'image/png', context), fails(400));
  assert.equal(infected.row(), undefined);
});
test('enforces administrator permissions and cleans up storage on audit failure', async () => {
  const fixture = harness({ allowed: false });
  await assert.rejects(fixture.service.upload(claims, Readable.from(await png()), 'image/png', context), fails(403));
  await assert.rejects(harness().service.upload({ ...claims, role: 'seeker' }, Readable.from(await png()), 'image/png', context), fails(403));
  const failed = harness({ auditFails: true });
  await assert.rejects(failed.service.upload(claims, Readable.from(await png()), 'image/png', context), /Audit failed/);
  assert.equal(failed.storage.has(String(failed.row()?.storageKey)), false);
});
