import assert from 'node:assert/strict';
import test from 'node:test';
import { coordinatesFromPropertyMapUrl } from '@sadat-real-estate/contracts';
import { resolvePropertyMapCoordinates } from '../../src/modules/properties/map-coordinates.js';
import { PropertyServiceError } from '../../src/modules/properties/service.js';
import type { AccessTokenClaims, AccessTokenService } from '../../src/modules/auth/crypto.js';
import type { PropertyRouterDependencies } from '../../src/modules/properties/router.js';
import { createApiServer, startApiServer, stopApiServer } from '../../src/server.js';

const provider = '0123456789abcdef01234567';
const propertyId = '2123456789abcdef01234567';
const property = { id: propertyId, kind: 'property' as const, name: { en: 'Apartment' }, slug: 'apartment', transactionType: 'sale' as const, source: { providerId: provider, sourceType: 'individual_broker' as const }, status: 'draft' as const, active: true, version: 0, createdAt: '2026-08-14T08:00:00.000Z', updatedAt: '2026-08-14T08:00:00.000Z' };
const tokens: AccessTokenService = {
  issue() { return 'x'; },
  verify(token) { return { iss: 'sadat-real-estate-api', aud: 'sadat-real-estate', sub: provider, sid: '4123456789abcdef01234567', role: token === 'admin' ? 'admin' : 'provider', status: token === 'pending' ? 'pending_review' : 'verified', iat: 1, exp: 2, jti: 'j' } as AccessTokenClaims; }
};
const service: PropertyRouterDependencies['service'] = {
  async startEdit() { return { ...property, status: 'needs_changes' as const, version: 1, availableActions: ['update', 'submit'] as const }; },
  async requestDeactivation() { return { ...property, status: 'published' as const, version: 1, availableActions: [], deactivationRequest: { status: 'pending' as const, reason: 'Property has been sold', requestedAt: '2026-10-13T08:00:00.000Z' } }; },
  async adminEdit(_adminId, _id, input) { return { ...property, ...(input as object), version: 1, availableActions: ['update'] }; },
  async list() { return { data: { items: [{ ...property, availableActions: ['update', 'submit'] as const }] }, page: 1, limit: 20, total: 1 }; },
  async adminList() { return { data: { items: [{ ...property, availableActions: ['archive'] as const }] }, page: 1, limit: 20, total: 1 }; },
  async adminGet() { return { ...property, availableActions: ['archive'] as const }; },
  async duplicates() { return { propertyId, items: [{ candidateId: propertyId, signals: ['same_slug'] as const, explanation: 'Deterministic signals: same_slug' }], total: 1 }; },
  async create() { return property; },
  async get() { return property; },
  async saveStep() { return { ...property, version: 1, locationId: '3123456789abcdef01234567' }; },
  async validate() { return { valid: true, issues: [] }; },
  async submit() { return { ...property, status: 'pending_review' as const, submittedAt: '2026-08-14T08:00:00.000Z', version: 1 }; },
  async review() { return { ...property, status: 'approved' as const, reviewedBy: provider, reviewedAt: '2026-08-14T08:00:00.000Z', reviewReason: 'Approve reviewed property', version: 1 }; },
  async visibility(_adminId: string, _id: string, input: { action: string }) { return { ...property, status: (input.action === 'hide' ? 'hidden' : input.action === 'archive' ? 'archived' : 'published') as 'hidden' | 'archived' | 'published', active: input.action === 'restore', version: 1 }; }
};

async function run(fn: (url: string) => Promise<void>, overrides: Partial<PropertyRouterDependencies> = {}): Promise<void> {
  const server = createApiServer({ database: { isReady: async () => true }, properties: { service, accessTokens: tokens, ...overrides } });
  const address = await startApiServer(server, { host: '127.0.0.1', port: 0 });
  try { await fn(`http://127.0.0.1:${address.port}`); } finally { await stopApiServer(server); }
}
const request = (url: string, method: string, path: string, token: string, body?: unknown) => fetch(url + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });

test('returns the server summary and scoped total even when the requested page has no rows', async () => {
  const summary = { byStatus: { published: 53 }, publishedVisible: 53 };
  await run(async url => {
    const response = await request(url, 'GET', '/api/v1/admin/properties?publicOnly=true&page=4', 'admin');
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.data, { items: [], summary });
    assert.equal(result.meta.total, 53);
    assert.equal(result.meta.page, 4);
  }, { service: {
    ...service,
    async adminList(_actorId, query) {
      assert.deepEqual(query, { publicOnly: true, page: 4, limit: 20, sort: 'updatedAt', direction: 'desc' });
      return { data: { items: [], summary }, page: 4, limit: 20, total: 53 };
    }
  } });
});

test('map coordinates prefer the actual pin and never invent coordinates from place names or camera positions', () => {
  const expected = { latitude: 30.62, longitude: 30.74 };
  for (const url of ['https://www.google.com/maps/search/30.62,+30.74?entry=tts', 'https://www.google.com/maps/search/?api=1&query=30.62%2C30.74', 'https://maps.google.com/?q=30.62,30.74', 'https://www.google.com/maps/@30.62,30.74,15z', 'https://www.google.com/maps/place/Home/@31,32,15z/data=!4m2!3d30.62!4d30.74', 'https://maps.apple.com/?ll=30.62,30.74', 'https://maps.apple.com/place?coordinate=30.62,30.74', 'https://www.google.com/maps/dir/?api=1&destination=30.62,30.74']) {
    assert.deepEqual(coordinatesFromPropertyMapUrl(url), expected, url);
  }
  for (const url of ['https://www.google.com/maps/place/Home/@31,32,15z', 'https://www.google.com/maps/dir/A/B/@31,32,15z', 'https://maps.google.com/?q=Sadat', 'https://maps.google.com/?q=91,32', 'https://maps.google.com/?q=30,181', 'https://maps.apple.com/?q=Home', 'https://example.com/?q=30.62,30.74']) assert.equal(coordinatesFromPropertyMapUrl(url), null, url);
  assert.deepEqual(coordinatesFromPropertyMapUrl('https://maps.google.com/?q=-30.62,-30.74'), { latitude: -30.62, longitude: -30.74 });
});

test('short map links follow bounded allowlisted redirects without fetching final maps or external destinations', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.redirect, 'manual'); assert(init?.signal);
    return new Response(null, { status: 302, headers: { location: 'https://www.google.com/maps/place/Home/data=!3d30.62!4d30.74' } });
  };
  assert.deepEqual(await resolvePropertyMapCoordinates('https://maps.app.goo.gl/Abc123xyz', fetcher), { latitude: 30.62, longitude: 30.74 });
  assert.equal(calls.length, 1);
  for (const target of ['http://127.0.0.1/', 'https://example.com/', 'https://www.google.com/url?url=https://example.com/', 'https://maps.google.com.evil.test/?q=30,31']) {
    let count = 0;
    assert.equal(await resolvePropertyMapCoordinates('https://goo.gl/maps/Abc123xyz', async () => { count++; return new Response(null, { status: 302, headers: { location: target } }); }), null);
    assert.equal(count, 1);
  }
  let count = 0;
  assert.equal(await resolvePropertyMapCoordinates('https://maps.app.goo.gl/Abc123xyz', async () => { count++; return new Response(null, { status: 302, headers: { location: 'https://maps.app.goo.gl/Abc123xyz' } }); }), null);
  assert.equal(count, 1);
  count = 0;
  assert.equal(await resolvePropertyMapCoordinates('https://maps.app.goo.gl/Start123', async () => { count++; return new Response(null, { status: 302, headers: { location: `https://maps.app.goo.gl/Next123${count}` } }); }), null);
  assert.equal(count, 5);
  assert.equal(await resolvePropertyMapCoordinates('https://maps.apple/Abc123xyz', fetcher).catch(() => null), null);
  assert.equal(await resolvePropertyMapCoordinates('https://maps.apple/p/Abc123xyz', async () => { throw new Error('timeout'); }), null);
});

test('map coordinate preview requires a verified owner and does not mutate the property', async () => {
  const path = `/api/v1/provider/properties/${propertyId}/map-coordinates`;
  await run(async url => {
    assert.equal((await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mapUrl: 'https://maps.google.com/?q=30.62,30.74' }) })).status, 401);
    for (const token of ['pending', 'admin']) assert.equal((await request(url, 'POST', path, token, { mapUrl: 'https://maps.google.com/?q=30.62,30.74' })).status, 403);
    const response = await request(url, 'POST', path, 'provider', { mapUrl: 'https://maps.google.com/?q=30.62,30.74' });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { coordinates: { latitude: 30.62, longitude: 30.74 } });
    assert.equal((await request(url, 'POST', path, 'provider', { mapUrl: 'https://example.com/' })).status, 400);
  });
  let fetched = false;
  await run(async url => {
    assert.equal((await request(url, 'POST', path, 'provider', { mapUrl: 'https://maps.app.goo.gl/Abc123xyz' })).status, 403);
  }, { service: { ...service, async get() { throw new PropertyServiceError('PROPERTY_FORBIDDEN'); } }, mapFetcher: async () => { fetched = true; return new Response(); } });
  assert.equal(fetched, false);
});

test('the unified edit route authenticates administrators and rejects publication and ownership fields', async () => run(async url => {
  const path = `/api/v1/admin/properties/${propertyId}`;
  const input = { version: 0, reason: 'Administrative property edit', name: { en: 'Updated apartment' }, price: { amount: 2000, currency: 'EGP' }, area: { value: 145, unit: 'sqm' }, layout: { bedrooms: 3, bathrooms: 2, floor: 4, totalFloors: 9 } };
  assert.equal((await request(url, 'PATCH', path, 'provider', input)).status, 403);
  const saved = await request(url, 'PATCH', path, 'admin', input);
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json() as { data: { layout: unknown } }).data.layout, input.layout);
  for (const invalid of [{ ...input, status: 'published' }, { ...input, providerId: provider }, { ...input, price: { amount: -1, currency: 'EGP' } }, { version: 0, reason: input.reason }]) {
    assert.equal((await request(url, 'PATCH', path, 'admin', invalid)).status, 400);
  }
}));

test('property draft routes require verified provider authentication', async () => run(async url => {
  assert.equal((await fetch(url + '/api/v1/provider/properties/' + propertyId)).status, 401);
  assert.equal((await request(url, 'GET', '/api/v1/provider/properties/' + propertyId, 'admin')).status, 403);
  assert.equal((await request(url, 'GET', '/api/v1/provider/properties/' + propertyId, 'pending')).status, 403);
}));

test('property draft routes expose strict create, get, and step-save envelopes', async () => run(async url => {
  assert.equal((await request(url, 'GET', '/api/v1/provider/properties?status=draft&limit=20', 'provider')).status, 200);
  assert.equal((await request(url, 'POST', '/api/v1/provider/properties', 'provider', { name: { en: 'Apartment' }, slug: 'apartment', transactionType: 'sale', source: { providerId: provider, sourceType: 'individual_broker' }, reason: 'Create property draft' })).status, 201);
  assert.equal((await request(url, 'GET', '/api/v1/provider/properties/' + propertyId, 'provider')).status, 200);
  assert.equal((await request(url, 'PATCH', `/api/v1/provider/properties/${propertyId}/steps/basic`, 'provider', { version: 0, name: { en: 'Updated' }, reason: 'Save basic property data' })).status, 200);
  assert.equal((await request(url, 'PATCH', `/api/v1/provider/properties/${propertyId}/steps/details`, 'provider', { version: 1, area: { value: 85, unit: 'sqm' }, reason: 'Save property details' })).status, 200);
  assert.equal((await request(url, 'PATCH', `/api/v1/provider/properties/${propertyId}/steps/price-payment`, 'provider', { version: 2, price: { amount: 1_000_000, currency: 'EGP' }, reason: 'Save property pricing' })).status, 200);
  assert.equal((await request(url, 'PATCH', `/api/v1/provider/properties/${propertyId}/steps/features-services`, 'provider', { version: 3, featureIds: [provider], serviceIds: ['3123456789abcdef01234567'], reason: 'Save property features' })).status, 200);
  assert.equal((await request(url, 'PATCH', `/api/v1/provider/properties/${propertyId}/steps/contact`, 'provider', { version: 4, contact: { phone: '+201234567890' }, reason: 'Save property contact' })).status, 200);
  assert.equal((await request(url, 'PATCH', `/api/v1/provider/properties/${propertyId}/steps/location`, 'provider', { version: 0, reason: 'Save location', extra: true })).status, 400);
  assert.equal((await request(url, 'POST', `/api/v1/provider/properties/${propertyId}/submit`, 'provider', { version: 0, reason: 'Submit property for review' })).status, 200);
}));

test('admin review and visibility routes require admin authentication and strict reasons', async () => run(async url => {
  assert.equal((await request(url, 'GET', '/api/v1/admin/properties?status=draft&limit=20', 'admin')).status, 200);
  const detail = await request(url, 'GET', `/api/v1/admin/properties/${propertyId}`, 'admin');
  assert.equal(detail.status, 200);
  assert.equal((await detail.json() as { data: { id: string } }).data.id, propertyId);
  assert.equal((await request(url, 'GET', `/api/v1/admin/properties/${propertyId}`, 'provider')).status, 403);
  assert.equal((await request(url, 'GET', `/api/v1/admin/properties/possible-duplicates?propertyId=${propertyId}&limit=20`, 'admin')).status, 200);
  assert.equal((await request(url, 'POST', `/api/v1/admin/properties/${propertyId}/review`, 'provider', { version: 0, action: 'approve', reason: 'Approve property' })).status, 403);
  assert.equal((await request(url, 'POST', `/api/v1/admin/properties/${propertyId}/review`, 'admin', { version: 0, action: 'approve', reason: 'Approve property' })).status, 200);
  assert.equal((await request(url, 'POST', `/api/v1/admin/properties/${propertyId}/visibility`, 'admin', { version: 0, action: 'hide', reason: 'Hide property' })).status, 200);
  assert.equal((await request(url, 'POST', `/api/v1/admin/properties/${propertyId}/visibility`, 'admin', { version: 0, action: 'hide' })).status, 400);
}));


test('administrative property step edits reject providers and preserve strict write contracts', async () => run(async url => {
  const path = `/api/v1/admin/properties/${propertyId}/steps/basic`;
  const input = { version: 0, name: { en: 'Corrected apartment' }, reason: 'Correct published title' };
  assert.equal((await request(url, 'PATCH', path, 'provider', input)).status, 403);
  assert.equal((await request(url, 'PATCH', path, 'admin', input)).status, 200);
  assert.equal((await request(url, 'PATCH', path, 'admin', { ...input, providerId: provider })).status, 400);
  assert.equal((await request(url, 'PATCH', path, 'admin', { ...input, status: 'published' })).status, 400);
}));


test('published provider mutation routes enforce authentication, verification and strict version/reason inputs', async () => run(async url => {
  for (const suffix of ['deactivation-request', 'start-edit']) {
    const path = `/api/v1/provider/properties/${propertyId}/${suffix}`;
    const input = { version: 0, reason: 'Property has been sold' };
    assert.equal((await fetch(url + path, { method: 'POST' })).status, 401);
    assert.equal((await request(url, 'POST', path, 'admin', input)).status, 403);
    assert.equal((await request(url, 'POST', path, 'pending', input)).status, 403);
    assert.equal((await request(url, 'POST', path, 'provider', input)).status, 200);
    assert.equal((await request(url, 'POST', path, 'provider', { ...input, active: false })).status, 400);
    assert.equal((await request(url, 'POST', path, 'provider', { reason: input.reason })).status, 400);
  }
}));
