import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { PropertyMediaData } from '@sadat-real-estate/contracts';
import { adminPropertyFixture, localeForAdminProperties } from './admin-properties.fixtures.ts';

const firstPhoto = { name: 'cover.png', mimeType: 'image/png', buffer: readFileSync(new URL('../../public/assets/sadat-real-estate-logo.png', import.meta.url)) };
const replacement = {
  name: 'صورة الغلاف الجديدة.png',
  mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64')
};

for (const account of ['admin', 'assistant'] as const) {
  test(`${account} can add and replace a published property's cover through administrative review`, async ({ page }, info) => {
    const locale = localeForAdminProperties(info.project.name);
    const ar = locale === 'ar';
    const property = {
      ...adminPropertyFixture(),
      status: 'published',
      availableActions: account === 'admin' ? ['update', 'hide', 'archive'] : ['update']
    };
    const token = `admin.image-test.${account}`;
    const envelope = (data: unknown) => ({ data, meta: { requestId: 'admin-image-browser' } });
    const path = `/api/v1/admin/properties/${property.id}`;
    const coverUrl = (photoId: string) => `/api/v1/public/properties/${property.id}/media/${photoId}/content`;
    const photos: PropertyMediaData[] = [];
    const writes: string[] = [];
    let rejectReplacement = true;
    let version = property.version;

    await page.route('**/api/v1/auth/refresh', route => route.fulfill({
      json: envelope({
        accessToken: token,
        tokenType: 'Bearer',
        expiresInSeconds: 900,
        user: { id: (account === 'admin' ? '9' : '8').repeat(24), roleType: 'admin', status: 'verified' }
      })
    }));
    await page.route('**/api/v1/public/properties?**', route => route.fulfill({
      json: envelope({ items: [], categories: [], propertyTypes: [], total: 0, page: 1, limit: 1 })
    }));
    await page.route(`**${path}`, route => {
      expect(route.request().headers().authorization).toBe(`Bearer ${token}`);
      expect(route.request().method()).toBe('GET');
      const cover = photos.find(photo => photo.isCover) ?? photos[0];
      return route.fulfill({ json: envelope({ ...property, version, imageUrl: cover ? coverUrl(cover.id) : undefined }) });
    });
    await page.route(`**${path}/media`, async route => {
      const request = route.request();
      expect(request.headers().authorization).toBe(`Bearer ${token}`);
      if (request.method() === 'GET') return route.fulfill({ json: envelope({ items: photos }) });

      expect(request.method()).toBe('POST');
      const file = photos.length ? replacement : firstPhoto;
      const headers = request.headers();
      expect(headers['content-type']).toBe(file.mimeType);
      expect(headers['x-media-kind']).toBe('image');
      expect(decodeURIComponent(headers['x-file-name']!)).toBe(file.name);
      expect(request.postDataBuffer()).toEqual(file.buffer);
      expect(headers['x-replace-media-id']).toBe(file === replacement ? 'd'.repeat(24) : undefined);
      writes.push(`upload:${file.name}`);
      if (file === replacement && rejectReplacement) {
        rejectReplacement = false;
        return route.fulfill({ status: 503, json: { error: { code: 'MEDIA_STORAGE_UNAVAILABLE', messageKey: 'errors.media.storageUnavailable', details: [], requestId: 'image-upload-retry' } } });
      }

      const photo: PropertyMediaData = {
        id: (file === replacement ? 'e' : 'd').repeat(24), propertyId: property.id, kind: 'image',
        originalFilename: file.name, detectedMime: 'image/png', byteSize: file.buffer.length, sha256: createHash('sha256').update(file.buffer).digest('hex'),
        sortOrder: 0, isCover: true, processingState: 'ready', active: true,
        version: 1, createdAt: property.createdAt, updatedAt: property.updatedAt
      };
      photos.splice(0, 1, photo);
      version++;
      return route.fulfill({ status: 201, json: envelope(photo) });
    });
    await page.route(`**${path}/media/${'d'.repeat(24)}`, route => {
      expect(route.request().headers().authorization).toBe(`Bearer ${token}`);
      expect(route.request().method()).toBe('DELETE');
      writes.push('remove:cover.png');
      return route.fulfill({ status: 409 });
    });
    for (const [id, file] of [['d'.repeat(24), firstPhoto], ['e'.repeat(24), replacement]] as const) {
      await page.route(url => url.pathname === `${path}/media/${id}/content`, route => route.fulfill({ contentType: file.mimeType, body: file.buffer }));
      await page.route(`**${coverUrl(id)}`, route => route.fulfill({ contentType: file.mimeType, body: file.buffer }));
    }

    await page.goto(`/admin/properties/review?propertyId=${property.id}&lang=${locale}`);
    const editor = page.locator('#admin-property-editor');
    const upload = editor.getByLabel(ar ? 'إضافة صورة (JPG / PNG، حتى 10 ميجابايت)' : 'Add image (JPG / PNG, up to 10 MB)');
    const save = editor.getByRole('button', { name: ar ? 'حفظ التعديلات' : 'Save changes', exact: true });
    const remove = { name: ar ? 'إزالة' : 'Remove', exact: true };
    const cover = editor.getByText(ar ? 'صورة الغلاف' : 'Cover image', { exact: true });
    const saved = () => expect(editor.getByRole('status')).toContainText(ar ? 'تم حفظ' : 'Changes saved');
    await expect(upload).toBeEnabled();

    await upload.setInputFiles(firstPhoto);
    await expect(editor.getByRole('button', remove)).toBeVisible();
    await save.click();
    await saved();
    await cover.scrollIntoViewIfNeeded();
    const oldPreview = editor.getByRole('img', { name: firstPhoto.name, exact: true });
    await expect(oldPreview).toBeVisible();
    await editor.locator('article').filter({ has: page.getByRole('img', { name: firstPhoto.name, exact: true }) }).getByRole('button', remove).click();
    await upload.setInputFiles(replacement);
    await expect(editor.getByRole('button', remove)).toBeVisible();
    await save.click();
    await expect(editor.getByRole('alert')).toContainText(ar ? 'خدمة رفع الصور غير متاحة' : 'Image uploads are temporarily unavailable');
    expect(photos.map(photo => photo.originalFilename)).toEqual([firstPhoto.name]);
    expect(writes).toEqual([`upload:${firstPhoto.name}`, `upload:${replacement.name}`]);

    await save.click();
    await saved();
    expect(writes).toEqual([`upload:${firstPhoto.name}`, `upload:${replacement.name}`, `upload:${replacement.name}`]);
    await page.reload();
    await cover.scrollIntoViewIfNeeded();
    const currentPreview = editor.getByRole('img', { name: replacement.name, exact: true });
    await expect(currentPreview).toBeVisible();
    await expect(oldPreview).toHaveCount(0);
    await expect(cover).toBeVisible();
  });
}
