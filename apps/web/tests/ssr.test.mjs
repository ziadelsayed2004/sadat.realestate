import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';

const { render } = await import('../dist/server/entry-server.js');
const { requestClientAddress } = await import('../client-address.mjs');

test('SSR preserves the real visitor only from the trusted native proxy and rejects spoofed or malformed headers', () => {
  const request = (peer, forwarded) => ({ socket: { remoteAddress: peer }, headers: { 'x-real-ip': forwarded } });
  assert.equal(requestClientAddress(request('127.0.0.1', '198.51.100.1')), '198.51.100.1');
  assert.equal(requestClientAddress(request('::ffff:127.0.0.1', '2001:db8::1')), '2001:db8::1');
  assert.equal(requestClientAddress(request('198.51.100.2', '198.51.100.1')), '198.51.100.2');
  assert.equal(requestClientAddress(request('127.0.0.1', '198.51.100.1, 198.51.100.2')), '127.0.0.1');
});

test('SSR forwards the visitor to every API load without exposing the address in hydrated data', async () => {
  const addresses = [];
  const api = createServer((request, response) => {
    addresses.push(request.headers['x-forwarded-for']);
    response.setHeader('content-type', 'application/json');
    if (request.url.startsWith('/api/v1/public/properties?')) {
      response.end(JSON.stringify({ data: { items: [], page: 1, limit: 20, total: 0 }, meta: { requestId: 'ssr-visitor-properties' } }));
    } else {
      response.statusCode = 404;
      response.end('{}');
    }
  });
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
  try {
    const result = await render('/properties?lang=en', { apiOrigin: `http://127.0.0.1:${api.address().port}`, clientAddress: '198.51.100.7' });
    assert.ok(addresses.length >= 3);
    assert.ok(addresses.every(address => address === '198.51.100.7'));
    assert.equal(JSON.stringify(result).includes('198.51.100.7'), false);
    assert.equal(result.statusCode, 200);
  } finally { await new Promise(resolve => api.close(resolve)); }
});

const propertyDetailsData = {
  id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  slug: 'published-home',
  kind: 'property',
  name: { ar: 'منزل منشور', en: 'Published home' },
  transactionType: 'sale',
  description: { ar: 'وصف المنزل', en: 'A published home description' },
  area: { value: 120, unit: 'sqm' },
  layout: { bedrooms: 3, bathrooms: 2, floor: 4 },
  price: { amount: 1250000, currency: 'EGP' },
  source: { sourceType: 'developer_company', organizationId: 'bbbbbbbbbbbbbbbbbbbbbbbb' },
  features: [],
  services: [],
  seo: {
    title: { ar: 'تفاصيل منزل منشور', en: 'Published home details' },
    description: { ar: 'وصف محرك البحث', en: 'Search description' },
    slug: 'published-home'
  },
  project: {
    id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    slug: 'central-project',
    name: { ar: 'المشروع المركزي', en: 'Central project' },
    description: { ar: 'نبذة المشروع', en: 'Project description' }
  },
  media: [],
  relatedProperties: []
};

const propertyComparisonData = {
  items: [
    {
      id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      slug: 'garden-villa',
      kind: 'property',
      name: { ar: 'Garden villa', en: 'Garden villa',},
      transactionType: 'sale',
      area: { value: 180, unit: 'sqm' },
      layout: { bedrooms: 4, bathrooms: 3, floor: 1 },
      price: { amount: 2500000, currency: 'EGP' }
    },
    {
      id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
      slug: 'city-apartment',
      kind: 'unit',
      name: { ar: 'City apartment', en: 'City apartment',},
      transactionType: 'rent',
      area: { value: 120, unit: 'sqm' },
      layout: { bedrooms: 3, bathrooms: 2, floor: 8 },
      price: { amount: 20000, currency: 'EGP' }
    }
  ],
  fields: ['name', 'transactionType', 'price', 'area', 'layout']
};

const developerListData = {
  items: [{
    id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    kind: 'developer_company',
    slug: 'approved-builder',
    name: { ar: 'Ø´Ø±ÙƒØ© Ù…Ø¹ØªÙ…Ø¯Ø©', en: 'Approved builder',},
    description: { en: 'Published developer description.' },
    verified: true,
    projectCount: 1,
    propertyCount: 2
  }],
  page: 1,
  limit: 20,
  total: 1
};

const developerProfileData = {
  ...developerListData.items[0],
  locations: [{ en: 'Central district' }],
  projects: [{
    id: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    slug: 'central-project',
    name: { en: 'Central project' },
    description: { en: 'Project description.' },
    website: 'https://example.com/central-project'
  }],
  properties: [{
    id: 'cccccccccccccccccccccccc',
    slug: 'published-home',
    kind: 'property',
    name: { en: 'Published home' },
    transactionType: 'sale',
    projectId: 'bbbbbbbbbbbbbbbbbbbbbbbb'
  }],
  stats: {
    publishedProjects: 1,
    availableProperties: 2,
    saleProperties: 2,
    rentalProperties: 0
  }
};

const articleListData = [
  {
    id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    categoryId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    slug: 'buying-in-sadat',
    title: { en: 'Buying in Sadat City' },
    body: { en: 'A practical guide to published homes.' },
    seoTitle: { en: 'Buying in Sadat City' },
    seoDescription: { en: 'A practical buying guide.' },
    publishedAt: '2026-08-01T10:00:00+00:00'
  },
  {
    id: 'cccccccccccccccccccccccc',
    categoryId: 'dddddddddddddddddddddddd',
    slug: 'rental-tips',
    title: { en: 'Rental tips' },
    body: { en: 'A short rental checklist.' },
    publishedAt: '2026-07-20T10:00:00+00:00'
  }
];

const articleDetailsData = articleListData[0];

const communityData = {
  items: [{
    id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    title: 'Published community question',
    body: 'A safe community body.',
    createdAt: '2026-08-01T10:00:00+00:00',
    commentCount: 0
  }],
  page: 1,
  limit: 20,
  total: 1
};

const aboutData = {
  items: [{ key: 'mission', title: { en: 'Our mission' }, body: { en: 'A published mission.' }, order: 0 }]
};

const teamData = {
  items: [{ key: 'leader', title: { en: 'Platform lead' }, name: { en: 'Published team member' }, role: { en: 'Platform lead' }, bio: { en: 'A public biography.' }, order: 0 }]
};

test('SSR starts the homepage in Arabic RTL on a first visit', async () => {
  const result = await render('/');
  assert.equal(result.locale, 'ar');
  assert.equal(result.direction, 'rtl');
  assert.match(result.html, /data-locale="ar"/);
});

test('SSR renders the public shell with requested locale and LTR direction', async () => {
  const result = await render('/properties?lang=en');
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.equal(result.direction, 'ltr');
  assert.match(result.html, /data-surface="public"/);
  assert.match(result.html, /data-locale="en"/);
  assert.match(result.html, /src="\/assets\/sadat-real-estate-logo\.png"/);
  assert.equal(result.seo?.canonicalPath, '/properties');
  assert.equal(result.seo?.robots, 'index,follow');
  assert.equal(result.seo?.alternatePaths.at(-1)?.hrefLang, 'x-default');
});

test('SSR keeps protected dashboard routes stable while session restoration is pending', async () => {
  const result = await render('/admin/audit-logs');
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'ar');
  assert.equal(result.direction, 'rtl');
  assert.match(result.html, /data-auth-resolution="pending"/);
  assert.match(result.html, /aria-busy="true"/);
  assert.doesNotMatch(result.html, /route-heading|Platform shell|واجهة المنصة|العقد الخلفي/);
});

test('SSR uses the locale preference when the URL has no explicit language', async () => {
  const preferred = await render('/properties', { preferredLocale: 'en' });
  const explicit = await render('/properties?lang=ar', { preferredLocale: 'en' });
  assert.equal(preferred.locale, 'en');
  assert.equal(preferred.direction, 'ltr');
  assert.equal(explicit.locale, 'ar');
  assert.equal(explicit.direction, 'rtl');
});

test('SSR returns a real 404 result for unknown routes', async () => {
  const result = await render('/missing-route');
  assert.equal(result.statusCode, 404);
  assert.equal(result.locale, 'ar');
  assert.match(result.html, /data-state="error"/);
  assert.equal(result.seo?.robots, 'noindex,nofollow');
  assert.equal(result.seo?.canonicalPath, '/missing-route');
});

test('SSR renders the homepage shell and hydrates CMS data only when supplied', async () => {
  const result = await render('/?lang=en', {
    homepageData: {
      sections: [{ key: 'hero', title: { en: 'Published homes' }, order: 0 }],
      properties: [],
      developers: [],
      content: [],
      banners: [],
      categories: [],
      metrics: []
    }
  });
  assert.equal(result.statusCode, 200);
  assert.match(result.html, /data-page="public-home"/);
  assert.match(result.html, /Published homes/);
  assert.deepEqual(result.homepageData?.sections[0]?.title, { en: 'Published homes' });
  assert.equal(result.seo?.canonicalPath, '/');
  assert.match(result.seo?.description, /properties for sale and rent in Sadat City/i);
});

test('SSR renders the property listing with the implemented query and safe list data', async () => {
  const result = await render('/properties?lang=en&search=home&sort=price', {
    propertyListData: {
      items: [],
      categories: [],
      propertyTypes: [],
      page: 1,
      limit: 20,
      total: 0
    }
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.propertyListQuery?.search, 'home');
  assert.equal(result.propertyListQuery?.sort, 'price');
  assert.match(result.html, /data-page="public-properties"/);
  assert.match(result.html, /data-listing-state="empty"/);
});

test('SSR renders property details with localized SEO evidence and safe bootstrap state', async () => {
  const result = await render('/properties/published-home?lang=en', { propertyDetailsData });
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.equal(result.direction, 'ltr');
  assert.match(result.html, /data-page="public-property-details"/);
  assert.match(result.html, /data-details-state="success"/);
  assert.match(result.html, /Published home/);
  assert.equal(result.seo?.canonicalPath, '/properties/published-home');
  assert.equal(result.seo?.description, 'Search description');
  assert.equal(result.seo?.robots, 'index,follow');
  assert.equal(result.seo?.openGraph.type, 'website');
  assert.equal(result.seo?.jsonLd.name, 'Published home details');
  assert.equal(result.seo?.jsonLd.identifier, 'published-home');
  assert.deepEqual(result.propertyDetailsData?.seo.slug, 'published-home');
});

test('SSR renders the comparison projection and comparison bootstrap state', async () => {
  const result = await render('/compare?lang=en&propertyIds=aaaaaaaaaaaaaaaaaaaaaaaa&propertyIds=bbbbbbbbbbbbbbbbbbbbbbbb', { propertyComparisonData });
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.equal(result.direction, 'ltr');
  assert.match(result.html, /data-page="public-comparison"/);
  assert.match(result.html, /data-comparison-state="success"/);
  assert.match(result.html, /data-comparison-count="2"/);
  assert.match(result.html, /Garden villa/);
  assert.deepEqual(result.propertyComparisonData?.items.map(item => item.slug), ['garden-villa', 'city-apartment']);
  assert.equal(result.propertyComparisonInitialState, undefined);
});

test('SSR renders the public developer directory with the implemented query', async () => {
  const result = await render('/developers?lang=en&search=builder&sort=name', { developerListData });
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.equal(result.direction, 'ltr');
  assert.equal(result.developerListQuery?.search, 'builder');
  assert.equal(result.developerListQuery?.sort, 'name');
  assert.match(result.html, /data-page="public-developers"/);
  assert.match(result.html, /data-developers-state="success"/);
  assert.match(result.html, /Approved builder/);
  assert.deepEqual(result.developerListData?.items.map(item => item.slug), ['approved-builder']);
});

test('SSR renders a project detail route with project metadata and only its linked units', async () => {
  const data = { ...developerProfileData, properties: [...developerProfileData.properties, { ...developerProfileData.properties[0], id: 'd'.repeat(24), slug: 'unrelated-unit', name: { en: 'Other project unit' }, projectId: 'e'.repeat(24) }] };
  const result = await render('/developers/approved-builder/projects/central-project?lang=en', { developerProfileData: data });
  assert.equal(result.statusCode, 200);
  assert.equal(result.title, 'Central project');
  assert.equal(result.seo?.canonicalPath, '/developers/approved-builder/projects/central-project');
  assert.equal(result.seo?.description, 'Project description.');
  assert.equal(result.seo?.jsonLd['@type'], 'WebPage');
  assert.match(result.html, /data-page="public-project-details"/);
  assert.match(result.html, /<h1>Central project<\/h1>/);
  assert.match(result.html, /Published home/);
  assert.doesNotMatch(result.html, /Other project unit/);
});

test('SSR returns 404 and noindex when the project is absent from the published developer projection', async () => {
  for (const slug of ['unpublished-project', '%2fetc']) {
    const result = await render(`/developers/approved-builder/projects/${slug}?lang=en`, { developerProfileData });
    assert.equal(result.statusCode, 404);
    assert.equal(result.title, 'Project unavailable');
    assert.equal(result.seo?.robots, 'noindex,follow');
    assert.match(result.html, /Project unavailable/);
    assert.doesNotMatch(result.html, /Published home|Project description\./);
  }
});

test('SSR renders the public developer profile and truthful profile projection', async () => {
  const data = { ...developerProfileData, properties: [...developerProfileData.properties, { ...developerProfileData.properties[0], id: 'dddddddddddddddddddddddd', slug: 'standalone-home', name: { en: 'Standalone home' }, projectId: undefined }] };
  const result = await render('/developers/approved-builder?lang=en', { developerProfileData: data });
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.match(result.html, /data-page="public-developer-profile"/);
  assert.match(result.html, /data-developer-profile-state="success"/);
  assert.match(result.html, /Approved builder/);
  assert.match(result.html, /Central project/);
  assert.doesNotMatch(result.html, /Published home/);
  assert.match(result.html, /Standalone home/);
  assert.equal(result.developerProfileInitialState, undefined);
  assert.equal(result.seo?.canonicalPath, '/developers/approved-builder');
  assert.equal(result.seo?.jsonLd['@type'], 'Organization');
});

test('SSR renders the public article listing with query and safe public projection', async () => {
  const result = await render('/articles?lang=en&categoryId=bbbbbbbbbbbbbbbbbbbbbbbb&page=2', { articleListData });
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.equal(result.direction, 'ltr');
  assert.equal(result.articleListQuery?.categoryId, 'bbbbbbbbbbbbbbbbbbbbbbbb');
  assert.equal(result.articleListQuery?.page, 2);
  assert.match(result.html, /data-page="public-articles"/);
  assert.match(result.html, /data-articles-state="success"/);
  assert.match(result.html, /Buying in Sadat City/);
  assert.doesNotMatch(result.html, /authorId/);
  assert.deepEqual(result.articleListData?.map(item => item.slug), ['buying-in-sadat', 'rental-tips']);
});

test('SSR renders the public community projection and create guard without private fields', async () => {
  const result = await render('/community?lang=en&create=1', { communityData });
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.equal(result.direction, 'ltr');
  assert.match(result.html, /data-page="public-community"/);
  assert.match(result.html, /Published community question/);
  assert.match(result.html, /data-page="public-community"/);
  assert.match(result.html, /Sign-in required/);
  assert.doesNotMatch(result.html, /authorId/);
  assert.deepEqual(result.communityData?.items.map(item => item.id), ['aaaaaaaaaaaaaaaaaaaaaaaa']);
});

test('SSR and client bootstrap agree on community retry while the API is unavailable', async () => {
  const api = createServer((_request, response) => {
    response.writeHead(429, { 'Retry-After': '60' }).end();
  });
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
  try {
    const result = await render('/community?lang=en&create=1', { apiOrigin: `http://127.0.0.1:${api.address().port}` });
    assert.equal(result.communityInitialState, 'retry');
    assert.match(result.html, /class="public-community__state" data-state="retry"/);
    assert.match(result.html, /Sign-in required/);
  } finally { await new Promise(resolve => api.close(resolve)); }
});

test('SSR renders the public About projection and safe bootstrap', async () => {
  const result = await render('/about?lang=en', { aboutData });
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.equal(result.direction, 'ltr');
  assert.match(result.html, /data-page="public-about"/);
  assert.match(result.html, /data-about-state="success"/);
  assert.match(result.html, /A gateway to trust and transparency/);
  // CSS pseudo-classes and ARIA selectors are not private CMS fields.
  assert.doesNotMatch(result.html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gu, ''), /updatedBy|status|active/);
  assert.deepEqual(result.aboutData?.items.map(item => item.key), ['mission']);
});

test('SSR renders the public Team projection without private fields or asset URLs', async () => {
  const result = await render('/team?lang=en', { teamData });
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.equal(result.direction, 'ltr');
  assert.match(result.html, /data-page="public-team"/);
  assert.match(result.html, /data-team-state="success"/);
  assert.match(result.html, /Published team member/);
  assert.doesNotMatch(result.html, /updatedBy|photoAssetId/);
  assert.deepEqual(result.teamData?.items.map(item => item.key), ['leader']);
});

test('SSR renders article details with localized SEO and related-content bootstrap', async () => {
  const result = await render('/articles/buying-in-sadat?lang=en', { articleDetailsData, relatedArticles: articleListData });
  assert.equal(result.statusCode, 200);
  assert.equal(result.locale, 'en');
  assert.equal(result.direction, 'ltr');
  assert.match(result.html, /data-page="public-article-details"/);
  assert.match(result.html, /data-article-details-state="success"/);
  assert.match(result.html, /Buying in Sadat City/);
  assert.match(result.html, /Rental tips/);
  assert.equal(result.seo?.canonicalPath, '/articles/buying-in-sadat');
  assert.equal(result.seo?.description, 'A practical buying guide.');
  assert.equal(result.seo?.robots, 'index,follow');
  assert.equal(result.seo?.openGraph.type, 'article');
  assert.equal(result.seo?.jsonLd['@type'], 'Article');
  assert.equal(result.seo?.jsonLd.headline, 'Buying in Sadat City');
  assert.deepEqual(result.relatedArticles?.map(item => item.slug), ['buying-in-sadat', 'rental-tips']);
});

test('SSR returns 404 for an article slug that does not match the safe slug contract', async () => {
  const result = await render('/articles/not%20a%20slug?lang=en');
  assert.equal(result.statusCode, 404);
  assert.equal(result.articleDetailsInitialState, 'not_found');
  assert.match(result.html, /data-state="not_found"/);
  assert.equal(result.seo?.robots, 'noindex,follow');
});
