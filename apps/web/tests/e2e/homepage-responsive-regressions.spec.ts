import { expect, test } from '@playwright/test';
import { routePublicHomepageApi } from './public-fixtures';

test('desktop navigation stays on one row at the compact header widths', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('desktop-'), 'Use the two desktop language directions.');
  const locale = info.project.name.endsWith('-en') ? 'en' : 'ar';
  await routePublicHomepageApi(page);
  await page.goto(`/?lang=${locale}`);
  await page.evaluate(() => document.fonts.ready);
  const navigation = page.locator('#public-site-navigation');
  for (const width of [1051, 1101, 1152, 1280, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    const fits = await navigation.evaluate(element => {
      const links = Array.from(element.querySelectorAll(':scope > a'), link => link.getBoundingClientRect());
      const bounds = element.getBoundingClientRect();
      const center = (link: DOMRect) => link.top + link.height / 2;
      return links.length === 7 && links.every(link => link.left >= bounds.left - 1 && link.right <= bounds.right + 1 && Math.abs(center(link) - center(links[0]!)) < 1);
    });
    expect(fits, `Header layout at ${width}px in ${locale}`).toBe(true);
  }
});

test('category labels wrap inside their cards in English and Arabic', async ({ page }) => {
  const locale = test.info().project.name.endsWith('-en') ? 'en' : 'ar';
  await routePublicHomepageApi(page);
  await page.goto(`/?lang=${locale}`);
  const card = page.locator('.public-homepage__category-card').filter({ hasText: locale === 'en' ? 'Full commercial building' : 'مبنى تجاري كامل' });
  await expect(card).toHaveCount(1);
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('category-label.png') });
  const geometry = await card.evaluate(element => {
    const label = element.querySelector('strong')!;
    const bounds = element.getBoundingClientRect();
    const labelBounds = label.getBoundingClientRect();
    return { cardWidth: element.clientWidth, contentWidth: element.scrollWidth,
      contained: labelBounds.left >= bounds.left && labelBounds.right <= bounds.right,
      nowrap: getComputedStyle(label).whiteSpace === 'nowrap' };
  });
  expect(geometry.contained).toBe(true);
  expect(geometry.nowrap).toBe(false);
  expect(geometry.contentWidth).toBeLessThanOrEqual(geometry.cardWidth + 1);
});

test('homepage statistics and community cards stay readable on narrow screens', async ({ page }) => {
  test.skip(!['mobile-ar', 'mobile-en'].includes(test.info().project.name), 'Homepage narrow-layout regression runs on the two supported copy directions.');
  const locale = test.info().project.name.endsWith('-en') ? 'en' : 'ar';
  await routePublicHomepageApi(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/?lang=${locale}`, { waitUntil: 'domcontentloaded' });

  const summary = page.locator('.public-homepage__summary');
  const community = page.locator('.public-homepage__section--community');
  await expect(summary).toBeVisible();
  await expect(community).toBeVisible();

  const geometry = await page.evaluate(() => {
    const grid = document.querySelector<HTMLElement>('.public-homepage__section--community .public-homepage__content-grid');
    const cards = Array.from(grid?.querySelectorAll<HTMLElement>('.public-homepage__content-card') ?? []);
    const summaryItems = Array.from(document.querySelectorAll<HTMLElement>('.public-homepage__summary-item'));
    const headersAreSeparated = cards.every(card => {
      const badge = card.querySelector<HTMLElement>('.public-homepage__community-header > .public-homepage__content-type');
      const author = card.querySelector<HTMLElement>('.public-homepage__community-author');
      if (badge === null || author === null) return false;
      const badgeRect = badge.getBoundingClientRect();
      const authorRect = author.getBoundingClientRect();
      return badgeRect.right <= authorRect.left + 0.5 || authorRect.right <= badgeRect.left + 0.5;
    });

    const valueTops = summaryItems.map(item => Math.round(item.querySelector('strong')?.getBoundingClientRect().top ?? -1));
    const labelTops = summaryItems.map(item => Math.round(item.querySelector('span')?.getBoundingClientRect().top ?? -1));
    return {
      viewportWidth: document.documentElement.clientWidth,
      documentWidth: document.documentElement.scrollWidth,
      communityColumns: grid === null ? 0 : getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      communityCardCount: cards.length,
      headersAreSeparated,
      summaryItemsFit: summaryItems.every(item => item.scrollWidth <= item.clientWidth + 1),
      summaryRowsAligned: new Set(valueTops).size === 1 && new Set(labelTops).size === 1
    };
  });

  expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth);
  expect(geometry.communityColumns).toBe(1);
  expect(geometry.communityCardCount).toBe(2);
  expect(geometry.headersAreSeparated).toBe(true);
  expect(geometry.summaryItemsFit).toBe(true);
  expect(geometry.summaryRowsAligned).toBe(true);
});
