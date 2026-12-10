import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import sharp from 'sharp';
import { ImagePreviewBusyError, imagePreview } from '../../src/modules/media/image-preview.js';

test('image preview limits source work, coalesces pending previews and releases capacity after failure', async () => {
  const original = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#267457' } }).png().toBuffer();
  const gate = Promise.withResolvers<void>();
  let opened = 0;
  const open = async () => {
    opened += 1;
    await gate.promise;
    return Readable.from(original);
  };
  const storageFailure = new Error('Fixture storage unavailable');
  const failing = imagePreview(async () => { await open(); throw storageFailure; }, 160, 'failure');
  const pending = Array.from({ length: 33 }, (_, index) => imagePreview(open, 160, `fixture-${index}`));
  const duplicate = imagePreview(open, 160, 'fixture-32');
  const completed = Promise.allSettled([failing, ...pending, duplicate]);
  try {
    assert.equal(opened, 2);
    await assert.rejects(imagePreview(open, 160, 'extra'), error =>
      error instanceof ImagePreviewBusyError && error.statusCode === 503 && error.code === 'SERVICE_UNAVAILABLE');
    assert.equal(opened, 2);
  } finally {
    gate.resolve();
    await completed;
  }
  const outcomes = await completed;
  assert.deepEqual(outcomes[0], { status: 'rejected', reason: storageFailure });
  assert.ok(outcomes.slice(1).every(outcome => outcome.status === 'fulfilled'));
  assert.equal(opened, 34);
  const recovered = await imagePreview(open, 160, 'failure');
  assert.equal((await sharp(recovered).metadata()).format, 'webp');
});
