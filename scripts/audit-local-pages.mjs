import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { chromium } from '@playwright/test';

// Browser audit of seeded Local pages. Status-specific property fixtures are
// temporary and removed in finally. Registration uses dedicated journey suites.
const base = process.env.LOCAL_AUDIT_URL ?? 'http://localhost:8180';
const mailBase = process.env.LOCAL_AUDIT_MAIL_URL ?? 'http://localhost:8125';
const localHosts = ['127.0.0.1', 'localhost'];
for (const url of [base, mailBase]) {
  assert.ok(localHosts.includes(new URL(url).hostname), 'The page audit requires a loopback runtime.');
}
const mongoUri = process.env.LOCAL_AUDIT_MONGODB_URI;
assert.ok(mongoUri, 'Set LOCAL_AUDIT_MONGODB_URI to a disposable seeded audit database.');
const mongoTarget = new URL(mongoUri);
assert.ok(mongoTarget.protocol === 'mongodb:' && localHosts.includes(mongoTarget.hostname)
  && /^\/sadat_ui_audit(?:_[a-z0-9]+)?$/u.test(mongoTarget.pathname), 'Use a separate loopback database named sadat_ui_audit or sadat_ui_audit_<suffix>.');
const matrix = JSON.parse(await readFile('docs/quality/figma_parity/SCREEN_ROUTE_API_JOURNEY_MATRIX.json', 'utf8'));
const runName = process.env.LOCAL_AUDIT_RUN ?? 'latest';
assert.match(runName, /^[a-z0-9]+(?:-[a-z0-9]+)*$/u, 'Use a simple run name.');
const outputRoot = `.tmp/ui-stability-audit/${runName}`;
const snapshots = `${outputRoot}/screenshots`;
const output = `${outputRoot}/results.json`;
const mongo = await mongoose.createConnection(mongoUri, { serverSelectionTimeoutMS: 5000 }).asPromise();
const db = mongo.db;
const property = await db.collection('properties').findOne({ status: 'published', synthetic: true });
assert.ok(property, 'Seed the disposable audit runtime before starting the crawl.');
const comparedProperties = await db.collection('properties').find({ status: 'published', active: true, synthetic: true }, { projection: { _id: 1 } }).limit(2).toArray();
const provider = await db.collection('users').findOne({ _id: property.providerId });
const statusFixtureIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
const statusFixtureRows = ['pending_review', 'rejected'].map((status, index) => {
  const original = { ...property };
  delete original.publishedAt;
  delete original.reviewedAt;
  return {
    ...original,
    _id: statusFixtureIds[index],
    slug: `local-audit-${status.replaceAll('_', '-')}-${statusFixtureIds[index]}`,
    publicCode: `AUDIT-${statusFixtureIds[index].toString().slice(-8)}`,
    seedKey: `local-page-audit-${statusFixtureIds[index]}`,
    status,
    synthetic: true,
    submittedAt: new Date(),
    ...(status === 'rejected' ? { reviewedAt: new Date(), reviewReason: 'Local audit status fixture' } : {})
  };
});
await db.collection('properties').insertMany(statusFixtureRows);
const article = await db.collection('articles').findOne({ status: 'published' });
const requests = db.collection('requests');
const request = await requests.findOne({ synthetic: true, status: 'under_review' });
const contactedRequestId = new mongoose.Types.ObjectId();
if (request) await requests.insertOne({ ...request, _id: contactedRequestId, status: 'contacted', seedKey: `local-page-audit-${contactedRequestId}` });
let report = await db.collection('account_reports').findOne({ synthetic: true });
let reportFixtureId;
if (!report) {
  const now = new Date();
  const fixture = { synthetic: true, seedKey: 'local-page-audit', accountId: provider._id, accountRoleType: 'provider', reason: 'Local synthetic report for browser auditing', status: 'open', relatedReports: 1, version: 0, createdAt: now, updatedAt: now };
  const inserted = await db.collection('account_reports').insertOne(fixture);
  reportFixtureId = inserted.insertedId;
  report = { ...fixture, _id: inserted.insertedId };
}
const project = await db.collection('projects').findOne({});
const admin = await db.collection('users').findOne({ normalizedEmail: 'admin.demo@example.invalid' });
const assistant = await db.collection('users').findOne({ normalizedEmail: 'admin.operations@example.invalid' });
const role = await db.collection('roles').findOne({});
const projectOrganization = project && await db.collection('organizations').findOne({ _id: project.organizationId });
const organization = await db.collection('organizations').findOne({ kind: 'developer_company', status: 'approved', directoryVisible: true, providerId: projectOrganization?.providerId });
const subscriptions = db.collection('provider_identity_subscriptions');
let subscriptionFixtureId;
if (projectOrganization?.providerId && !await subscriptions.findOne({ _id: provider._id })) {
  const now = Date.now();
  const fixture = await subscriptions.insertOne({ _id: provider._id, status: 'active', paymentConfirmed: true, startAt: new Date(now - 86_400_000), endAt: new Date(now + 86_400_000), version: 1, activationNotificationVersion: 1, synthetic: true });
  subscriptionFixtureId = fixture.insertedId;
}
const auditLogs = db.collection('audit_logs');
let auditLog = await auditLogs.findOne({});
let auditLogFixtureId;
if (!auditLog) {
  const fixture = {
    _id: new mongoose.Types.ObjectId(),
    actorType: 'admin', actorId: admin._id, targetType: 'property', targetId: String(property._id),
    action: 'property.admin_update', reason: 'Synthetic note for the UI audit',
    before: { description: 'Existing property description' }, after: { description: 'Updated property description' },
    requestId: 'ui-audit-fixture', traceId: 'a'.repeat(32), createdAt: new Date(), synthetic: true
  };
  auditLogFixtureId = (await auditLogs.insertOne(fixture)).insertedId;
  auditLog = fixture;
}
const owner = await db.collection('users').findOne({ normalizedEmail: 'broker.demo@example.invalid' });
const ad = await db.collection('ad_requests').findOne({ providerId: owner?._id });
const browser = await chromium.launch();
const supplemental = [
  { screenId: 'public-project-details', surface: 'public', route: projectOrganization && project?.slug ? `/developers/${projectOrganization.slug}/projects/${project.slug}` : undefined },
  { screenId: 'auth-forgot-password', surface: 'auth', route: '/auth/forgot-password' },
  { screenId: 'seeker-user-guide', surface: 'seeker', route: '/seeker/user-guide' },
  { screenId: 'provider-user-guide', surface: 'provider', route: '/provider/user-guide' },
  { screenId: 'provider-ad-detail', surface: 'provider', profile: 'owner', route: ad ? `/provider/ads/${ad._id}` : undefined },
  { screenId: 'admin-user-guide', surface: 'admin', route: '/admin/user-guide' },
  { screenId: 'admin-featured-ads', surface: 'admin', route: '/admin/ads/featured' },
  { screenId: 'admin-user-detail', surface: 'admin', route: `/admin/users/${provider._id}` },
  { screenId: 'admin-provider-detail', surface: 'admin', route: `/admin/providers/${provider._id}` },
  { screenId: 'admin-audit-log-detail', surface: 'admin', route: auditLog ? `/admin/audit-logs/${auditLog._id}` : undefined }
];
const deviceViewports = [['desktop', 1440, 1000], ['tablet', 768, 1024], ['mobile', 360, 800]];
const entryAuth = new Set(['AUTH-01', 'AUTH-02', 'AUTH-04', 'AUTH-07']);
const result = {
  startedAt: new Date().toISOString(),
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  worktreeChanges: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean),
  environment: 'isolated-local-browser-api-mongodb',
  origin: new URL(base).origin,
  selection: process.argv.slice(2),
  mockedRoutes: false,
  canonicalScreens: matrix.rows.length,
  excluded: [
    ...matrix.rows.filter(row => row.surface === 'auth' && !entryAuth.has(row.screenId)).map(row => ({ screen: row.screenId, reason: 'Requires interactive registration or application state' })),
    ...supplemental.filter(row => !row.route).map(row => ({ screen: row.screenId, reason: 'No matching fixture available' }))
  ],
  cases: [],
  issues: []
};
const recheck = process.argv.includes('--recheck');
const visitableRows = [...matrix.rows.filter(row => row.surface !== 'auth' || entryAuth.has(row.screenId)), ...supplemental.filter(row => row.route)];
const selectedSurfaces = new Set(process.argv.filter(arg => arg.startsWith('--surface=')).map(arg => arg.slice('--surface='.length)));
const selectedScreens = new Set(process.argv.filter(arg => arg.startsWith('--screen=')).map(arg => arg.slice('--screen='.length)));
const profiles = [
  { surface: 'public', profile: 'guest' },
  { surface: 'auth', profile: 'guest' },
  { surface: 'seeker', profile: 'seeker', email: 'seeker.demo@example.invalid', roleType: 'seeker' },
  { surface: 'provider', profile: 'developer', email: provider.normalizedEmail, roleType: 'provider' },
  { surface: 'provider', profile: 'owner', email: 'broker.demo@example.invalid', roleType: 'provider', screens: new Set(['PRV-01', 'PRV-02', 'PRV-03', 'PRV-16', 'PRV-22-1']) },
  { surface: 'provider', profile: 'office', email: 'office.demo@example.invalid', roleType: 'provider', screens: new Set(['PRV-01', 'PRV-02', 'PRV-03', 'PRV-16', 'PRV-22-1']) },
  { surface: 'admin', profile: 'admin', email: admin.normalizedEmail, roleType: 'admin' },
  { surface: 'admin', profile: 'assistant', email: assistant.normalizedEmail, roleType: 'admin', screens: new Set(['ADM-18', 'ADM-27', 'ADM-39']) },
  { surface: 'admin', profile: 'viewer', email: 'admin.viewer@example.invalid', roleType: 'admin', screens: new Set(['ADM-01', 'ADM-14', 'ADM-15']) }
];
let recheckScreens;
if (recheck) {
  const previous = JSON.parse(await readFile(output, 'utf8'));
  recheckScreens = new Set([
    ...previous.issues.map(item => item.screen),
    ...selectedScreens,
    ...visitableRows
      .filter(row => !['ar', 'en'].every(locale => previous.cases.some(item => item.screen === row.screenId && item.locale === locale))).map(row => row.screenId)
  ]);
  result.cases = previous.cases.filter(item => !recheckScreens.has(item.screen));
  result.issues = result.cases.filter(item => item.issues.length);
}
await mkdir(snapshots, { recursive: true });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function save() { await writeFile(output, `${JSON.stringify(result, null, 2)}\n`); }
async function post(context, path, data) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await context.request.post(new URL(path, base).href, { data });
    if (response.status() !== 429 || attempt === 2) return response;
    const delay = Number(response.headers()['retry-after']) || 1;
    console.log(`RATE_LIMIT_PAUSE ${delay}s ${path}`);
    await sleep((delay + 1) * 1000);
  }
}
async function login(context, email, roleType) {
  if (roleType === 'admin') {
    const response = await post(context, '/api/v1/auth/login', { email, password: 'LocalPreview-Admin-Only-2026!' });
    assert.equal(response.status(), 200, 'Local admin login');
    return;
  }
  assert.ok(email.endsWith('@example.invalid'));
  const identity = { email, roleType, purpose: 'login' };
  const before = await fetch(new URL('/api/messages', mailBase)).then(response => response.json());
  const existingMessages = new Set(before.messages.map(item => item.id));
  const sent = await post(context, '/api/v1/auth/otp/send', identity);
  assert.equal(sent.status(), 202, 'Local inbox OTP send');
  const challenge = (await sent.json()).data;
  let code;
  for (let attempt = 0; attempt < 20 && !code; attempt += 1) {
    const body = await fetch(new URL('/api/messages', mailBase)).then(response => response.json());
    code = body.messages.find(item => item.to.includes(email) && !existingMessages.has(item.id))?.raw.match(/\b(\d{6})\b/u)?.[1];
    if (!code) await sleep(250);
  }
  assert.ok(code, 'OTP captured locally');
  const verified = await post(context, '/api/v1/auth/otp/verify', { ...identity, challengeId: challenge.challengeId, code });
  assert.equal(verified.status(), 200, 'Local OTP verify');
}
function routeFor(row) {
  let route = row.route;
  const id = row.screenId;
  if (id === 'PUB-03') route = `/properties/${property.slug}`;
  if (id === 'PUB-06') route = `/developers/${organization.slug}`;
  if (id === 'PUB-08') route = `/articles/${article.slug}`;
  if (id === 'PUB-04') route = `/compare?${new URLSearchParams(comparedProperties.map(item => ['propertyIds', String(item._id)]))}`;
  if (id === 'SEK-03' || id === 'SEK-04') route = `/seeker/requests/${id === 'SEK-04' ? contactedRequestId : request._id}`;
  if (route.startsWith('/provider/properties/:id/')) route = route.replace(':id', property._id.toString());
  if (id === 'PRV-12' || id === 'PRV-13') route = `/provider/properties/${statusFixtureIds[id === 'PRV-12' ? 0 : 1]}/${id === 'PRV-12' ? 'submitted' : 'rejected'}`;
  if (id.startsWith('PRV-22')) route = `/provider/settings?tab=${id.endsWith('1') ? 'account' : id.endsWith('2') ? 'contact' : 'security'}`;
  if (id === 'ADM-07') route = `/admin/account-reports?reportId=${report._id}`;
  if (id === 'ADM-13') route += `?projectId=${project._id}`;
  if (id === 'ADM-15' || id === 'ADM-16') route += `?propertyId=${property._id}`;
  if (id === 'ADM-42') route = `/admin/commissions/account?accountId=${provider._id}`;
  if (id === 'ADM-61' || id === 'ADM-62') route = `/admin/admin-users/${id === 'ADM-62' ? assistant._id : admin._id}`;
  if (id === 'ADM-64') route = `/admin/roles/${role._id}`;
  return route;
}
function expectedUnconfiguredSettings(response, surface) {
  return surface === 'admin' && response.status === 404 && /^\/api\/v1\/admin\/settings\/(?:platform|contact|social|properties|requests|advertising|seo|privacy-security|display)$/u.test(response.path);
}
try {
  for (const { surface, profile, email, roleType, screens: profileScreens } of profiles) {
    if (selectedSurfaces.size && !selectedSurfaces.has(surface)) continue;
    const rows = visitableRows.filter(row => row.surface === surface && (!row.profile || row.profile === profile)
      && (!recheckScreens || recheckScreens.has(row.screenId)) && (recheck || !selectedScreens.size || selectedScreens.has(row.screenId))
      && (!profileScreens || profileScreens.has(row.screenId) || row.profile === profile));
    if (!rows.length) continue;
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    if (roleType) await login(context, email, roleType);
    const page = await context.newPage();
    let responses = [];
    let assetErrors = [];
    let pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message.slice(0, 300)));
    page.on('response', response => {
      if (new URL(response.url()).pathname.startsWith('/api/v1/')) responses.push({ path: new URL(response.url()).pathname, status: response.status(), retryAfter: Number(response.headers()['retry-after'] ?? 1) });
      if (response.status() >= 400 && ['script', 'stylesheet'].includes(response.request().resourceType())) assetErrors.push({ path: new URL(response.url()).pathname, status: response.status() });
    });
    for (const locale of ['ar', 'en']) for (const row of rows) {
      const route = new URL(routeFor(row), base);
      route.searchParams.set('lang', locale);
      responses = []; pageErrors = []; assetErrors = [];
      await page.setViewportSize({ width: 1440, height: 1000 });
      let documentStatus;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        documentStatus = (await page.goto(route.href, { waitUntil: 'networkidle' }))?.status();
        const limited = responses.filter(item => item.status === 429).at(-1);
        if (!limited || attempt === 2) break;
        console.log(`RATE_LIMIT_PAUSE ${limited.retryAfter}s ${row.screenId}`);
        await sleep((limited.retryAfter + 1) * 1000);
        responses = []; pageErrors = []; assetErrors = [];
      }
      await page.locator('.session-loading').waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
      for (const [device, width, height] of deviceViewports) {
        await page.setViewportSize({ width, height });
        await sleep(100);
        const facts = await page.evaluate(() => ({
          viewport: innerWidth, documentWidth: document.documentElement.scrollWidth,
          lang: document.documentElement.lang, dir: document.documentElement.dir,
          screens: [...document.querySelectorAll('[data-screen-id]')].map(element => element.getAttribute('data-screen-id')),
          mainReady: Boolean(document.querySelector('main')?.textContent?.trim().length > 20),
          headings: [...document.querySelectorAll('h1')].map(element => element.textContent?.trim()),
          overflowers: document.documentElement.scrollWidth > innerWidth + 1 ? [...document.querySelectorAll('main *')].filter(element => {
            const box = element.getBoundingClientRect();
            return box.width > 0 && (box.left < -1 || box.right > innerWidth + 1) && getComputedStyle(element).position !== 'fixed';
          }).slice(0, 12).map(element => ({ tag: element.tagName, className: element.getAttribute('class'), width: Math.round(element.getBoundingClientRect().width) })) : [],
          technicalPlaceholder: Boolean(document.querySelector('.route-heading')),
          sessionPending: Boolean(document.querySelector('.session-loading')),
          errorStates: [...document.querySelectorAll('[data-state="error"], [data-admin-state="error"], [data-page="not-found"]')].map(element => element.textContent?.trim().slice(0, 220)),
          brokenImages: [...document.images].filter(image => image.complete && !image.naturalWidth && image.getBoundingClientRect().width > 0).map(image => image.getAttribute('src')),
          dialogs: [...document.querySelectorAll('[role="dialog"]')].map(element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; })
        }));
        const issues = [];
        if (facts.documentWidth > width + 1) issues.push('horizontal-overflow');
        if (facts.technicalPlaceholder) issues.push('technical-placeholder');
        if (facts.lang !== locale || facts.dir !== (locale === 'ar' ? 'rtl' : 'ltr')) issues.push('wrong-locale-direction');
        if (documentStatus !== 200) issues.push('page-http-error');
        if (facts.sessionPending || !facts.mainReady || (!facts.screens.length && !facts.headings.length)) issues.push('screen-not-ready');
        if (assetErrors.length) issues.push('asset-error');
        if (pageErrors.length) issues.push('browser-exception');
        if (facts.errorStates.length) issues.push('error-state');
        if (facts.brokenImages.length) issues.push('broken-image');
        if (responses.some(item => item.status >= 500)) issues.push('server-error');
        if (responses.some(item => item.status >= 400 && !expectedUnconfiguredSettings(item, surface))) issues.push('api-error');
        const item = { screen: row.screenId, surface, profile, route: route.pathname + route.search, locale, device, documentStatus, ...facts, apiErrors: responses.filter(item => item.status >= 400), assetErrors, pageErrors, issues };
        result.cases.push(item);
        if (issues.length) result.issues.push(item);
        if (issues.length || (['PUB-01', 'PUB-02', 'PUB-03', 'PUB-08', 'ADM-15', 'PRV-08'].includes(row.screenId) && process.env.LOCAL_AUDIT_CAPTURE === 'true')) {
          try {
            await page.screenshot({ path: `${snapshots}/${row.screenId}-${profile}-${locale}-${device}.png`, fullPage: true, animations: 'disabled', timeout: 10000 });
          } catch (error) {
            console.warn(`SCREENSHOT_SKIPPED ${row.screenId} ${locale} ${device}: ${error.message.split('\n')[0]}`);
          }
        }
      }
      console.log(`VISITED ${row.screenId} ${profile} ${locale} cases=${result.cases.length} issues=${result.issues.length}`);
      await save();
    }
    await context.close();
  }
  result.finishedAt = new Date().toISOString();
  result.status = result.issues.length ? 'ISSUES_FOUND' : 'PASS';
} catch (error) {
  result.status = 'AUDIT_INTERRUPTED';
  result.failure = error.message;
  process.exitCode = 1;
} finally {
  await save();
  await browser.close();
  await db.collection('properties').deleteMany({ _id: { $in: statusFixtureIds } });
  if (request) await requests.deleteOne({ _id: contactedRequestId, synthetic: true });
  if (reportFixtureId) await db.collection('account_reports').deleteOne({ _id: reportFixtureId, synthetic: true });
  if (auditLogFixtureId) await auditLogs.deleteOne({ _id: auditLogFixtureId, synthetic: true });
  if (subscriptionFixtureId) await subscriptions.deleteOne({ _id: subscriptionFixtureId, synthetic: true });
  await mongo.close();
}
console.log(`LOCAL_PAGE_AUDIT ${result.status} cases=${result.cases.length} issues=${result.issues.length}`);
