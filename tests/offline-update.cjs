const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const path = require('node:path');

(async () => {
  const root = path.join(__dirname, '..');
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  const current = html.match(/name="app-version" content="([^"]+)"/)[1];
  const previous = 'offline-test-old';
  let version = previous;
  let delayNavigation = false;
  let navigationRequests = 0;
  let shellRequests = 0;
  const types = { html: 'text/html', js: 'application/javascript', css: 'text/css', json: 'application/json', png: 'image/png' };
  const server = createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
    try {
      const type = types[name.split('.').pop()];
      let body = readFileSync(path.join(root, path.basename(name)));
      if (name === 'index.html' || name === 'sw.js') body = body.toString().replaceAll(current, version);
      const send = () => res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
      if (name === 'index.html' && !new URL(req.url, 'http://localhost').search) {
        shellRequests++;
        if (req.headers['sec-fetch-mode'] === 'navigate') navigationRequests++;
        if (delayNavigation) { setTimeout(send, 4000).unref(); return; }
      }
      send();
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    const cached = v => page.waitForFunction(async v => {
      if (!navigator.serviceWorker.controller) return false;
      const names = await caches.keys();
      return names.includes('rep-tally-' + v) && names.length === 1;
    }, v);
    const total = page.locator('.ex[data-ex="push"] .total');
    const add = page.locator('.ex[data-ex="push"] button[data-n="10"]:not(.doneset)');

    await page.goto(url);
    await cached(previous);
    assert.equal(navigationRequests, 1, 'a first visit uses the network');
    await add.click();

    const requestsBeforeReload = shellRequests;
    delayNavigation = true;
    const start = performance.now();
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 2500 });
    assert.equal(await total.textContent({ timeout: 1000 }), '10');
    const cachedLaunchMs = Math.round(performance.now() - start);
    assert.equal(shellRequests, requestsBeforeReload, 'a warm launch must not request HTML via navigation');
    delayNavigation = false;

    await context.setOffline(true);
    await page.reload();
    assert.equal(await total.textContent(), '10');
    assert.equal(await page.locator('#ver-txt').textContent(), 'Version ' + previous);

    await context.setOffline(false);
    version = current;
    await page.locator('#more-btn').click();
    await page.locator('#ver-btn').click();
    await page.waitForFunction(v => document.querySelector('meta[name="app-version"]').content === v, current);
    await cached(current);
    assert.equal(await total.textContent(), '10');

    await context.setOffline(true);
    await page.reload();
    assert.equal(await page.locator('#ver-txt').textContent(), 'Version ' + current);
    await add.click();
    assert.equal(await total.textContent(), '20');
    assert.deepEqual(errors, []);
    await context.setOffline(false);
    await page.evaluate(v => caches.delete('rep-tally-' + v), current);
    const requestsBeforeMiss = shellRequests;
    await page.reload();
    assert.equal(shellRequests, requestsBeforeMiss + 1, 'missing shell falls back to the network');
    assert.equal(await total.textContent(), '20');
    console.log(`Cache-first launch (${cachedLaunchMs} ms), cache miss, offline use and update checks passed`);
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
