import { chromium } from 'playwright-core';

const chrome = process.env.CHROME || `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const base = process.env.BASE || 'http://127.0.0.1:47837';

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

const native = {
  available: true,
  summary: 'ready',
  instances: [],
  jobs: [],
  installed: { models: [] },
  catalog: {
    families: [
      {
        family: 'qwen4-35b-a3b',
        title: 'Qwen4-35B-A3B',
        sizes: [
          { id: 'qwen4-35b-a3b-compact', model: 'Compact', about: 'small', download_gb: 12.1, fit_gb: 10.2, on_this_pc: true, installed: false },
          { id: 'qwen4-35b-a3b-ud-q4-k-xl', model: 'UD-Q4_K_XL', about: 'xl', download_gb: 21.4, fit_gb: 18.1, on_this_pc: false, installed: false },
        ],
      },
      {
        family: 'qwen',
        title: 'Qwen3.8-Flash-Next',
        sizes: [
          { id: 'qwen3.8-flash-next-q2_0', model: 'Q2_0', about: 'base quant', download_gb: 4.3, fit_gb: 4.0, on_this_pc: true, installed: true },
        ],
      },
      {
        family: 'unsloth',
        title: 'Qwen3.8-Flash-Next (Unsloth)',
        sizes: [
          { id: 'qwen3.8-flash-next-ud-q2_0', model: 'UD-Q2_0', about: 'unsloth quant', download_gb: 4.2, fit_gb: 3.9, on_this_pc: true, installed: false },
        ],
      },
    ],
  },
};

async function mockApi(page) {
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    if (p === '/api/health') return json(route, { ok: true, version: '0.1.2' });
    if (p === '/api/models') return json(route, { variants: [] });
    if (p === '/api/native') return json(route, native);
    if (p === '/api/qwen4/status') return json(route, { present: true, running: null, quant: 'q4k', engine: '/tmp/engine', variants: { a: { present: true, path: '/tmp/a' }, b: { present: false }, control: { present: true, path: '/tmp/c' } }, contexts: [32768, 65536, 131072, 262144], contextMax: 262144, command: 'echo hi' });
    if (p === '/api/machine-guard/state') return json(route, { mode: 'normal', swapUsedMb: 700, reducedGb: 0, effectiveCapGb: 10, reason: null });
    if (p === '/api/setup/link-state') return json(route, { state: 'fresh', hasExisting: false, hasTerminalConfig: false, hasStrataConfig: false });
    if (p === '/api/chats') return json(route, []);
    if (p === '/api/updates/check') return json(route, { checkedAt: new Date().toISOString(), strata: { status: 'up-to-date' }, engine: { status: 'up-to-date' } });
    if (p.startsWith('/api/opencode/')) return json(route, { ok: true, status: 'unlinked' });
    return json(route, {});
  });
}

async function dismissModals(page) {
  // first-run consent modal if present
  const notNow = page.getByRole('button', { name: 'Not now' });
  if (await notNow.isVisible().catch(() => false)) await notNow.click();
  const fresh = page.getByRole('button', { name: 'Start fresh' });
  if (await fresh.isVisible().catch(() => false)) { await page.keyboard.press('Escape').catch(() => {}); }
}

const browser = await chromium.launch({ executablePath: chrome, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage();
const errors = [];
const pageErrors = [];
page.on('console', (msg) => { if (msg.type() === 'error' || msg.type() === 'warning') { const t = msg.text(); if (msg.type() === 'error') errors.push(t); } });
page.on('pageerror', (err) => pageErrors.push(String(err)));

try {
  await mockApi(page);
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(600);
  await dismissModals(page);
  await page.waitForTimeout(200);
  await dismissModals(page);

  // Go to Models
  const modelsNav = page.locator('.navitem').filter({ hasText: 'Models' }).first();
  await modelsNav.click();
  await page.waitForTimeout(400);

  const tabs = page.locator('.generation-tabs button');
  const tabCount = await tabs.count();
  console.log('generation-tab-count', tabCount);
  if (tabCount <= 1) throw new Error(`expected >1 generation tabs, got ${tabCount}`);

  // Click Qwen3.8 Flash Next tab
  const qwen38 = page.locator('.generation-tabs button', { hasText: 'Qwen3.8 Flash Next' }).first();
  await qwen38.waitFor({ state: 'visible', timeout: 5000 });
  await qwen38.click();
  await page.waitForTimeout(300);

  const cards = page.locator('.version-card');
  const cardCount = await cards.count();
  console.log('qwen38-version-card-count', cardCount);
  if (cardCount < 2) throw new Error(`expected >=2 Qwen3.8 version cards, got ${cardCount}`);

  const sources = [];
  for (let i = 0; i < cardCount; i++) {
    const src = (await cards.nth(i).locator('.version-card__source').innerText()).trim();
    sources.push(src);
  }
  console.log('qwen38-sources', JSON.stringify(sources));
  const distinct = new Set(sources.filter(Boolean));
  if (distinct.size < 2) throw new Error(`expected distinct sources, got ${JSON.stringify(sources)}`);

  // local-pack-card should NOT be visible under Qwen3.8
  const localUnder38 = await page.locator('.local-pack-card').isVisible().catch(() => false);
  console.log('local-pack-visible-under-qwen38', localUnder38);
  if (localUnder38) throw new Error('local-pack-card should not be visible under Qwen3.8 tab');

  // Click Qwen4 tab
  const qwen4Tab = page.locator('.generation-tabs button', { hasText: 'Qwen4' }).first();
  await qwen4Tab.waitFor({ state: 'visible', timeout: 5000 });
  await qwen4Tab.click();
  await page.waitForTimeout(300);
  const localUnder4 = await page.locator('.local-pack-card').isVisible().catch(() => false);
  console.log('local-pack-visible-under-qwen4', localUnder4);
  if (!localUnder4) throw new Error('local-pack-card should be visible under Qwen4 tab');

  const fatal = [...pageErrors, ...errors.filter((e) => !/favicon|third-party|ResizeObserver/i.test(e))];
  console.log('console-errors', JSON.stringify(fatal));
  if (fatal.length) throw new Error(`console/page errors: ${JSON.stringify(fatal)}`);

  console.log('PROBE_PASS');
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
}
