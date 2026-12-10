// Requires local MongoDB and Playwright Chromium plus a production web build.
// node --import tsx scripts/verify-performance-local.mjs [snapshot-directory under .tmp]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, devices } from '@playwright/test';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { runDevelopmentSeed } from '../apps/api/src/modules/database/seed.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const scratch = path.join(root, '.tmp');
const loopback = '127.0.0.1';
const [snapshot, ...extra] = process.argv.slice(2);
assert.equal(extra.length, 0, 'Use a local snapshot directory name only.');
if (snapshot !== undefined) assert.match(snapshot, /^[a-z0-9-]+$/u);
const archivedBaseline = snapshot?.startsWith('performance-baseline-') ?? false;
const webRoot = snapshot === undefined ? path.join(root, 'apps', 'web') : path.join(scratch, snapshot);
const dbName = `sadat_perf_${randomBytes(12).toString('hex')}`;
const publicApi = '/api/v1/public';
const propertySlug = 'demo-open-view-apartment';
const listingPath = `${publicApi}/properties`;
const detailPath = `${listingPath}/${propertySlug}`;
const processes = [];
const childLogs = [];
const servers = [];

async function listen(server) {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, loopback, resolve));
  return server.address().port;
}

async function reservePort() {
  const server = createServer();
  const port = await listen(server);
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

function launch(args, config, executable = process.execPath) {
  const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'PATH'].filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
  const child = spawn(executable, args, { cwd: root, env: { ...env, ...config }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  processes.push(child);
  child.on('error', error => childLogs.push(error.message));
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
    childLogs.push(chunk.toString());
    if (childLogs.length > 200) childLogs.shift();
  });
  return child;
}

async function stop(child) {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    child.once('exit', resolve);
    child.kill();
  });
}

async function waitUntilHealthy(url, child) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Local runtime exited before ${url} became healthy.`);
    const response = await fetch(url, { signal: globalThis.AbortSignal.timeout(1000) }).catch(() => undefined);
    await response?.body?.cancel();
    if (response?.ok) return;
    await delay(250);
  }
  throw new Error(`Local runtime did not become healthy at ${url}.`);
}

async function localMongoBinary() {
  if (process.platform !== 'win32') return 'mongod';
  const directory = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'MongoDB', 'Server');
  const versions = await readdir(directory).catch(() => []);
  versions.sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
  return versions[0] === undefined ? 'mongod.exe' : path.join(directory, versions[0], 'bin', 'mongod.exe');
}

async function connectLocalReplica(uri, process) {
  let connection;
  try {
    for (let attempt = 0; attempt < 20 && connection === undefined; attempt++) {
      assert.ok(process.pid && process.exitCode === null, 'Disposable mongod failed to start. Install MongoDB locally.');
      const candidate = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 500 });
      try { connection = await candidate.asPromise(); } catch { await candidate.close(); await delay(250); }
    }
    assert.ok(connection, 'Disposable mongod startup timed out.');
    const admin = connection.db.admin();
    const host = new URL(uri).host;
    await admin.command({ replSetInitiate: { _id: 'localperf', members: [{ _id: 0, host }] } });
    for (let attempt = 0; attempt < 30; attempt++) {
      if ((await admin.command({ hello: 1 })).isWritablePrimary) return connection;
      await delay(250);
    }
    throw new Error('Disposable MongoDB did not elect a primary.');
  } catch (error) {
    await connection?.close();
    throw error;
  }
}

async function addGallery(connection, uploadRoot) {
  const db = connection.db;
  await db.collection('cms_population_source_cache').updateOne(
    { _id: 'world_population_review_sadat_city' },
    { $set: { value: 79120, year: 2026, checkedAt: new Date().toISOString() } }, { upsert: true });
  const property = await db.collection('properties').findOne({ slug: propertySlug });
  assert.ok(property, 'Synthetic property missing from the development seed.');
  await db.collection('property_media').deleteMany({ propertyId: property._id });
  await mkdir(path.join(uploadRoot, 'quarantine'), { recursive: true });
  const source = path.join(root, 'apps/web/public/assets/canonical/public/sadat-city-entrance.jpg');
  let coverId;
  for (let index = 0; index < 7; index++) {
    const photo = await sharp(source).rotate().resize({ width: 1850 - index * 50 }).jpeg({ quality: 87 }).toBuffer();
    const storageKey = `quarantine/${randomBytes(16).toString('hex')}`;
    const id = new mongoose.Types.ObjectId();
    await writeFile(path.join(uploadRoot, storageKey), photo);
    await db.collection('property_media').insertOne({
      _id: id, propertyId: property._id, providerId: property.providerId,
      kind: 'image', originalFilename: `performance-${index + 1}.jpg`, declaredMime: 'image/jpeg', detectedMime: 'image/jpeg',
      byteSize: photo.byteLength, sha256: createHash('sha256').update(photo).digest('hex'), storageKey, sortOrder: index,
      isCover: index === 0, processingState: 'ready', active: true, createdAt: new Date(), updatedAt: new Date(), version: 1
    });
    coverId ??= id;
  }
  const contentPath = `${listingPath}/${property._id}/media/${coverId}/content`;
  await db.collection('properties').updateOne({ _id: property._id }, { $set: { imageUrl: contentPath } });
  return contentPath;
}

function createFaultProxy(apiPort) {
  const condition = { mode: 'normal', hits: 0 };
  const server = createServer((request, response) => {
    const handle = async () => {
      // Only synthetic property-list reads receive a fault. All destinations are this run's loopback API.
      const listing = request.method === 'GET' && new URL(request.url, `http://${loopback}`).pathname === listingPath;
      if (listing && condition.mode !== 'normal') {
        condition.hits++;
        if (condition.mode === 'disconnect') { request.socket.destroy(); return; }
        if (condition.mode === 'delay' || condition.mode === 'stall') {
          const cancelled = new globalThis.AbortController();
          response.once('close', () => cancelled.abort());
          await delay(condition.mode === 'delay' ? 1900 : 16000, undefined, { signal: cancelled.signal });
        }
        else {
          const throttled = condition.mode === 'throttled';
          response.writeHead(throttled ? 429 : 503, {
            'content-type': 'application/json', 'cache-control': 'no-store', ...(throttled ? { 'retry-after': '60' } : {})
          });
          response.end('{}');
          return;
        }
      }
      if (response.destroyed) return;
      const upstream = httpRequest({ hostname: loopback, port: apiPort, path: request.url, method: request.method, headers: request.headers, timeout: 5000 }, incoming => {
        response.writeHead(incoming.statusCode ?? 502, incoming.headers);
        incoming.on('error', error => response.destroy(error));
        incoming.pipe(response);
      });
      upstream.on('timeout', () => upstream.destroy());
      upstream.on('error', () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      response.on('close', () => upstream.destroy());
      request.pipe(upstream);
    };
    void handle().catch(() => response.destroy());
  });
  servers.push(server);
  return { server, condition };
}

function percentile(values, fraction) {
  const sorted = [...values].sort((left, right) => left - right);
  return Math.round(sorted[Math.ceil(sorted.length * fraction) - 1]);
}

async function readLoad(origin, paths, concurrency, requests) {
  const duration = [];
  const status = {};
  let validRetryAfter = 0;
  let cursor = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (cursor < requests) {
      const index = cursor++;
      const sent = performance.now();
      const response = await fetch(new URL(paths[index % paths.length], origin), { signal: globalThis.AbortSignal.timeout(5000) }).catch(() => undefined);
      let code = response?.status ?? 'network_error';
      if (response) try { await response.arrayBuffer(); } catch { code = 'body_error'; }
      status[code] = (status[code] ?? 0) + 1;
      if (code === 200) duration.push(performance.now() - sent);
      if (code === 429 && Number(response.headers.get('retry-after')) > 0) validRetryAfter++;
    }
  }));
  const elapsedMs = performance.now() - start;
  return {
    concurrency, requests, status, validRetryAfter, successP95Ms: percentile(duration, 0.95), successP99Ms: percentile(duration, 0.99),
    requestsPerSecond: Math.round(requests * 1000 / elapsedMs),
    servedPerSecond: Math.round(duration.length * 1000 / elapsedMs)
  };
}

async function openContext(browser, origin, mobile = false) {
  const context = await browser.newContext(mobile ? devices['Pixel 5'] : { viewport: { width: 1366, height: 900 } });
  // Ignore external embeds. A fresh context and route interception give reproducible cold reads.
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
  const page = await context.newPage();
  if (mobile) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 80, downloadThroughput: 1_000_000, uploadThroughput: 200_000 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 3 });
  }
  return { context, page };
}

async function measurePage(browser, origin, route, mobile) {
  const { context, page } = await openContext(browser, origin, mobile);
  try {
    await page.addInitScript(() => {
      globalThis.__perf = { lcp: 0, lcpElement: '', shift: 0, shifts: [] };
      new globalThis.PerformanceObserver(list => {
        const entry = list.getEntries().at(-1);
        globalThis.__perf.lcp = entry?.startTime ?? 0;
        globalThis.__perf.lcpElement = entry?.element?.tagName ?? '';
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      let sessionStart = 0;
      let previousShift = 0;
      let sessionValue = 0;
      const describeSource = node => {
        const selectors = [];
        for (let current = node?.localName ? node : node?.parentElement; current && selectors.length < 3; current = current.parentElement) {
          selectors.unshift(current.localName + (current.id ? '#' + current.id : [...current.classList].slice(0, 3).map(name => '.' + name).join('')));
        }
        return selectors.join(' > ');
      };
      const rect = ({ x, y, width, height }) => [x, y, width, height].map(Math.round);
      new globalThis.PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (entry.hadRecentInput) continue;
          if (sessionValue === 0 || entry.startTime - previousShift >= 1000 || entry.startTime - sessionStart >= 5000) {
            sessionStart = entry.startTime;
            sessionValue = 0;
          }
          previousShift = entry.startTime;
          sessionValue += entry.value;
          globalThis.__perf.shift = Math.max(globalThis.__perf.shift, sessionValue);
          if (globalThis.__perf.shifts.length < 30) globalThis.__perf.shifts.push({
            timeMs: Math.round(entry.startTime),
            value: Number(entry.value.toFixed(4)),
            sources: entry.sources.map(source => ({
              selector: describeSource(source.node), previous: rect(source.previousRect), current: rect(source.currentRect)
            }))
          });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    const response = await page.goto(`${origin}${route}?lang=ar`, { waitUntil: 'load', timeout: 30000 });
    assert.equal(response.status(), 200);
    let primarySelector;
    if (route === '/') {
      await page.locator('[data-homepage-state="success"]').waitFor();
      primarySelector = '.public-homepage__hero-image[data-active]';
    }
    else if (route === '/properties') await page.locator('[data-listing-state="success"]').waitFor();
    else {
      await page.locator('[data-details-state="success"]').waitFor();
      primarySelector = '[data-gallery="true"] .public-property-details__gallery-main img';
    }
    const primaryUrl = primarySelector === undefined ? undefined : await page.waitForFunction(selector => {
      const image = document.querySelector(selector);
      return image?.complete && image.naturalWidth > 0 ? image.currentSrc : false;
    }, primarySelector, { timeout: 15000 }).then(handle => handle.jsonValue());
    if (route === '/') assert.match(primaryUrl, /\/home-hero-sadat-city(?:-[a-z0-9-]+)?\.(?:png|webp)$/u, 'Same stock scene required for the before/after comparison.');
    if (route.startsWith('/properties/')) assert.match(primaryUrl, /\/media\/[^/]+\/content\?width=\d+/u, 'Expected a real synthetic gallery photo.');
    await page.waitForFunction(() => globalThis.__perf.lcp > 0, null, { timeout: 5000 });
    await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))));
    const measurement = await page.evaluate(primary => {
      const navigation = performance.getEntriesByType('navigation')[0];
      const resources = performance.getEntriesByType('resource');
      const pathOf = resource => new URL(resource.name).pathname;
      const media = resources.filter(resource => /\/media\/[^/]+\/content$/u.test(pathOf(resource)) && new URL(resource.name).searchParams.has('width'));
      const images = resources.filter(resource => media.includes(resource) || resource.initiatorType === 'img' || /\.(?:png|jpe?g|webp|svg|avif|gif|ico)$/iu.test(pathOf(resource)));
      const scripts = resources.filter(resource => /\.m?js$/iu.test(pathOf(resource)));
      const stylesheets = resources.filter(resource => /\.css$/iu.test(pathOf(resource)));
      const dashboardChunks = [...scripts, ...stylesheets].map(resource => pathOf(resource).split('/').at(-1))
        .filter(file => /^(?:feature-(?:admin|provider|seeker|account-tools|payment-copy|featured-identity|user-guide)|(?:admin|provider|seeker)-dashboard-pages)-/u.test(file));
      const payloadBytes = entries => entries.reduce((total, resource) => total + (resource.transferSize > 0 ? resource.encodedBodySize : 0), 0);
      return {
        ttfbMs: Math.round(navigation.responseStart - navigation.startTime),
        lcpMs: Math.round(globalThis.__perf.lcp),
        lcpElement: globalThis.__perf.lcpElement,
        layoutShift: Number(globalThis.__perf.shift.toFixed(4)),
        layoutShiftEntries: globalThis.__perf.shifts,
        htmlBytes: navigation.encodedBodySize,
        scriptBytes: payloadBytes(scripts),
        dashboardChunks,
        stylesheetBytes: payloadBytes(stylesheets),
        imageBytes: payloadBytes(images),
        propertyMediaBytes: payloadBytes(media),
        propertyMediaWidths: media.map(resource => new URL(resource.name).searchParams.get('width')),
        ...(primary ? {
          primaryImage: new URL(primary).pathname.split('/').at(-1),
          primaryImageWidth: new URL(primary).searchParams.get('width'),
          primaryImageBytes: payloadBytes(resources.filter(resource => resource.name === primary))
        } : {})
      };
    }, primaryUrl);
    if (!archivedBaseline) assert.deepEqual(measurement.dashboardChunks, [], `Public route ${route} fetched dashboard code or styles.`);
    return measurement;
  } finally { await context.close(); }
}

async function verifyRecovery(browser, origin, condition, mode) {
  const { context, page } = await openContext(browser, origin);
  const started = performance.now();
  condition.mode = mode;
  condition.hits = 0;
  try {
    await page.goto(`${origin}/properties?lang=en&transactionType=sale`, { waitUntil: 'domcontentloaded', timeout: 6000 });
    const listing = page.locator('[data-page="public-properties"]');
    const sale = listing.locator('input[name="transactionType"][value="sale"]');
    if (mode === 'delay') {
      await page.waitForFunction(() => document.querySelector('[data-page="public-properties"]')?.dataset.listingState === 'success', null, { timeout: 12000 });
    } else {
      const retry = listing.getByRole('button', { name: /try again|retry/i });
      const warningBudgetMs = mode === 'throttled' ? 7250 : 16000;
      try {
        await retry.waitFor({ state: 'visible', timeout: warningBudgetMs });
      } catch (error) {
        if (archivedBaseline && ['throttled', 'stall'].includes(mode) && error.name === 'TimeoutError') {
          return { mode, faultedReads: condition.hits, recovered: false, warningBudgetMs };
        }
        throw error;
      }
      condition.mode = 'normal';
      await retry.click();
      await page.waitForFunction(() => document.querySelector('[data-page="public-properties"]')?.dataset.listingState === 'success', null, { timeout: 10000 });
    }
    assert.equal(await sale.isChecked(), true, 'Selected sale filter should survive fallback and retry.');
    assert.ok(condition.hits > 0);
    return { mode, faultedReads: condition.hits, recovered: true, recoveryMs: Math.round(performance.now() - started), filterRetained: true };
  } finally {
    condition.mode = 'normal';
    await context.close();
  }
}

await mkdir(scratch, { recursive: true });
const work = await mkdtemp(path.join(scratch, 'local-performance-'));
const uploadRoot = path.join(work, 'uploads');
const mongoRoot = path.join(work, 'mongodb');
const reportPath = path.join(work, 'report.json');
const report = { source: snapshot ?? 'working build', web: [], load: [], recovery: [] };
const saveReport = () => writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
let connection;
let browser;
try {
  const mongoPort = await reservePort();
  const mongo = `mongodb://${loopback}:${mongoPort}/${dbName}?directConnection=true`;
  await mkdir(mongoRoot);
  const mongoProcess = launch(['--bind_ip', loopback, '--port', String(mongoPort), '--dbpath', mongoRoot,
    '--replSet', 'localperf', '--oplogSize', '64', '--wiredTigerCacheSizeGB', '0.25', '--quiet'], {}, await localMongoBinary());
  connection = await connectLocalReplica(mongo, mongoProcess);
  await runDevelopmentSeed('local', connection);
  const contentPath = await addGallery(connection, uploadRoot);
  const apiPort = await reservePort();
  const webPort = await reservePort();
  const apiOrigin = `http://${loopback}:${apiPort}`;
  const webOrigin = `http://${loopback}:${webPort}`;
  const proxy = createFaultProxy(apiPort);
  const proxyPort = await listen(proxy.server);
  const guard = path.join(work, 'loopback-fetch.mjs');
  await writeFile(guard, `const fetchLocal = globalThis.fetch;
globalThis.fetch = (resource, options) => {
  const url = new URL(typeof resource === 'object' && 'url' in resource ? resource.url : resource);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('Performance run allows only loopback fetches');
  return fetchLocal(resource, { ...options, redirect: 'error' });
};\n`);
  const runtimeEnv = {
    APP_ENV: 'local', MONGODB_URI: mongo, API_HOST: loopback, API_PORT: String(apiPort),
    OTP_PROVIDER: 'deterministic-fake', AUTH_ACCESS_TOKEN_SECRET: randomBytes(32).toString('base64url'),
    PRIVATE_STORAGE_MODE: 'local-filesystem', PRIVATE_STORAGE_LOCAL_ROOT: uploadRoot, MALWARE_SCANNER_MODE: 'deterministic-fake'
  };
  const startApi = () => launch(['--import', 'tsx', '--import', pathToFileURL(guard).href, 'apps/api/src/server.ts'], runtimeEnv);
  let api = startApi();
  await waitUntilHealthy(`${apiOrigin}/ready`, api);
  const web = launch(['--import', pathToFileURL(guard).href, path.join(webRoot, 'server.mjs'), '--mode', 'production'], {
    WEB_HOST: loopback, WEB_PORT: String(webPort), WEB_PUBLIC_ORIGIN: webOrigin, WEB_API_ORIGIN: `http://${loopback}:${proxyPort}`
  });
  await waitUntilHealthy(`${webOrigin}/health`, web);
  browser = await chromium.launch();
  for (const mobile of [false, true]) for (const route of ['/', '/properties', `/properties/${propertySlug}`]) {
    const samples = [];
    for (let sample = 0; sample < 3; sample++) samples.push(await measurePage(browser, webOrigin, route, mobile));
    const device = mobile ? 'throttled-mobile' : 'desktop';
    report.web.push({ route, device, samples });
    await saveReport();
    if (!archivedBaseline) {
      const highest = Math.max(...samples.map(sample => sample.layoutShift));
      assert.ok(highest <= 0.1, `${route} ${device} exceeded the layout-shift budget (0.1): ${highest}. See ${path.relative(root, reportPath)}.`);
    }
  }
  for (const mode of ['delay', 'unavailable', 'disconnect', 'throttled', 'stall']) {
    report.recovery.push(await verifyRecovery(browser, webOrigin, proxy.condition, mode));
    await saveReport();
  }
  // Start the bounded read waves with a fresh limiter and derivative cache independent of browser setup.
  await stop(api);
  api = startApi();
  await waitUntilHealthy(`${apiOrigin}/ready`, api);
  for (const [concurrency, requests] of [[1, 40], [4, 80], [8, 120]]) {
    const load = await readLoad(apiOrigin, [`${publicApi}/home`, `${listingPath}?limit=12`, detailPath, `${contentPath}?width=960`, '/ready'], concurrency, requests);
    report.load.push(load);
    await saveReport();
    const acceptedThrottling = concurrency === 8 ? load.validRetryAfter : 0;
    assert.equal((load.status[200] ?? 0) + acceptedThrottling, requests, 'Read wave had unexpected errors.');
  }
  await stop(api);
  const downtime = performance.now();
  const unavailable = await fetch(`${webOrigin}${listingPath}?limit=1`, { signal: globalThis.AbortSignal.timeout(3000) });
  assert.equal(unavailable.status, 502);
  const restarted = startApi();
  await waitUntilHealthy(`${apiOrigin}/ready`, restarted);
  const recovered = await fetch(`${webOrigin}${listingPath}?limit=1`, { signal: globalThis.AbortSignal.timeout(3000) });
  assert.equal(recovered.status, 200);
  report.recovery.push({ mode: 'api-restart', downtimeStatus: unavailable.status, recoveredStatus: recovered.status, recoveryMs: Math.round(performance.now() - downtime) });
  await saveReport();
  console.log(`LOCAL_PERFORMANCE_OK ${path.relative(root, reportPath)}`);
} catch (error) {
  await writeFile(path.join(work, 'diagnostics.log'), childLogs.join(''));
  throw error;
} finally {
  await browser?.close();
  await connection?.close();
  await Promise.all(processes.map(stop));
  await Promise.all(servers.map(server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); })));
  const workRoot = await realpath(work);
  for (const directory of [mongoRoot, uploadRoot]) {
    const target = await realpath(directory).catch(() => undefined);
    if (target === path.join(workRoot, path.basename(directory))) await rm(target, { recursive: true, force: true, maxRetries: 3 });
  }
}
