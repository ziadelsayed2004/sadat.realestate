import { expect, test } from '@playwright/test';
import { getPublicPropertyDetailsCopy } from '../../src/features/public/details-copy.ts';

const propertyId = 'a'.repeat(24);
const title = { ar: 'عقار بمعرض صور', en: 'Property with a gallery' };
const media = ['b', 'c', 'd', 'e', 'f', '1', '2'].map((letter, index) => ({
  id: letter.repeat(24), propertyId, kind: 'image', originalFilename: `photo-${index + 1}.jpg`,
  imageUrl: `/api/v1/public/properties/${propertyId}/media/${letter.repeat(24)}/content`,
  detectedMime: 'image/jpeg', byteSize: 400, sortOrder: index, isCover: index === 0
}));

test('keeps the photo frame stable and the gallery controls usable at each viewport', async ({ page }, testInfo) => {
  const locale = testInfo.project.name.endsWith('-en') ? 'en' : 'ar';
  const desktop = testInfo.project.name.startsWith('desktop');
  const copy = getPublicPropertyDetailsCopy(locale);
  await page.route('**/api/v1/public/properties/gallery-home', route => route.fulfill({
    json: {
      data: { id: propertyId, slug: 'gallery-home', kind: 'property', name: title, transactionType: 'sale',
        source: { sourceType: 'individual_broker' }, seo: { title, slug: 'gallery-home' },
        project: null, media, features: [], services: [], relatedProperties: [] },
      meta: { requestId: 'public-gallery-test' }
    }
  }));
  await page.route(`**/api/v1/public/properties/${propertyId}/media/*/content*`, route => {
    const url = new URL(route.request().url());
    if (url.pathname.includes('d'.repeat(24))) return route.fulfill({ status: 404 });
    const width = Number(url.searchParams.get('width') ?? '960');
    const portrait = url.pathname.includes('c'.repeat(24));
    return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${portrait ? width / 2 : width}" height="${portrait ? width : width / 2}"><rect width="100%" height="100%" fill="${portrait ? '#236058' : '#e1aa55'}"/></svg>` });
  });

  await page.goto(`/properties/gallery-home?lang=${locale}`);
  const gallery = page.locator('[data-gallery]');
  const frame = gallery.locator('.public-property-details__gallery-main').first();
  const firstImage = frame.getByRole('img', { name: copy.mediaItem(1) });
  await expect(firstImage).toBeVisible();
  await expect(firstImage).toHaveAttribute('fetchpriority', 'high');
  await expect(firstImage).toHaveAttribute('srcset', /width=320 320w, .+width=960 960w$/u);

  if (desktop) {
    for (const width of [1100, 1101, 1200, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      const bounds = await page.locator('.public-property-details__layout').evaluate(layout => {
        const items = Array.from(layout.children, child => child.getBoundingClientRect());
        return { left: Math.min(...items.map(rect => rect.left)), right: Math.max(...items.map(rect => rect.right)), viewport: document.documentElement.clientWidth };
      });
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(bounds.viewport + 1);
    }
    const contact = page.locator('.public-property-details__contact');
    const submit = contact.getByRole('button', { name: copy.submitContact });
    await expect(submit).toBeVisible();
    const contactBox = (await contact.boundingBox())!;
    const submitBox = (await submit.boundingBox())!;
    expect(submitBox.y + submitBox.height).toBeLessThan(contactBox.y + contactBox.height);
  } else {
    const report = page.locator('.public-property-report');
    await expect(report).toBeVisible();
    expect((await gallery.boundingBox())!.y).toBeLessThan((await report.boundingBox())!.y);
  }

  const height = (await frame.boundingBox())!.height;
  const next = frame.getByRole('button', { name: copy.nextMedia });
  if (!desktop) {
    const box = (await frame.boundingBox())!;
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await frame.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, clientX: center.x, clientY: center.y });
    await frame.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, clientX: center.x + (locale === 'ar' ? 65 : -65), clientY: center.y });
  } else await next.click();
  const second = frame.getByRole('img', { name: copy.mediaItem(2) });
  await expect(second).toBeVisible();
  await expect(second).toHaveCSS('object-fit', 'contain');
  await expect(frame.getByText(copy.mediaPosition(2, 7))).toBeAttached();
  expect((await frame.boundingBox())!.height).toBeCloseTo(height, 0);
  await expect(gallery.getByRole('button', { name: copy.mediaItem(2) })).toHaveAttribute('aria-pressed', 'true');

  const open = frame.getByRole('button', { name: copy.openImage });
  await next.click();
  await expect(frame.getByText(copy.imageUnavailable)).toBeVisible();
  await expect(open).toBeHidden();
  await frame.getByRole('button', { name: copy.previousMedia }).click();
  await expect(open).toBeVisible();
  await open.focus();
  await open.press('Enter');
  const dialog = page.getByRole('dialog', { name: copy.galleryTitle });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('End');
  await expect(dialog.getByRole('img', { name: copy.mediaItem(7) })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(frame.getByRole('img', { name: copy.mediaItem(7) })).toBeVisible();
});
