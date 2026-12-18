import { chromium } from 'playwright-core';

const chrome = process.env.CHROME || `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const base = process.env.BASE || 'http://127.0.0.1:47837';
const REPORT_URL = 'https://github.com/Giathinh1234/Strats/issues/new/choose';

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

const catalog = {
  families: [
    {
      family: 'qwen4-35b-a3b',
      title: 'Qwen4-35B-A3B',
      sizes: [
        { id: 'qwen4-35b-a3b-compact', model: 'Compact', about: 'compact', download_gb: 12.1, fit_gb: 10.2, on_this_pc: true, installed: true },
      ],
    },
    {
      family: 'qwen',
      title: 'Qwen3.8-Flash-Next',
      sizes: [
        { id: 'qwen3.8-flash-next-q2_0', model: 'Q2_0', about: 'base', download_gb: 4.3, fit_gb: 4.0, on_this_pc: true, installed: true },
      ],
    },
  ],
};

const native = {
  available: true,
  summary: 'ready',
  instances: [],
  jobs: [],
  installed: { models: [{ model: 'qwen3.8-flash-next-q2_0', model_name: 'Qwen3.8-Flash-Next', diskGb: 4.2, context: 32768, ready: true, backend: 'gguf' }] },
  catalog,
};

async function main() {
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const openRequests = [];
  const guardRequests = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (p === '/api/health') return json(route, { ok: true, version: '0.1.2' });
    if (p === '/api/monitor') return json(route, { phase: 'idle', hardware: { ramUsedGb: 9, ramTotalGb: 32 } });
    if (p === '/api/thermal/state') return json(route, {});
    if (p === '/api/native') return json(route, native);
    if (p === '/api/qwen4/status') return json(route, { present: false });
    if (p === '/api/machine-guard/state') return json(route, { mode: 'normal', swapUsedMb: 700, reducedGb: 0, effectiveCapGb: 10, reason: null });
    if (p === '/api/machine-guard/settings' && req.method() === 'POST') {
      const body = req.postDataJSON();
      guardRequests.push(body);
      return json(route, { mode: body.mode ?? 'normal', swapUsedMb: 700, reducedGb: 0, effectiveCapGb: Math.min(10, Number(body.capGb) || 10), reason: null });
    }
    if (p === '/api/artifacts/open' && req.method() === 'POST') {
      openRequests.push(req.postDataJSON());
      return json(route, { ok: true });
    }
    if (p === '/api/models') return json(route, { variants: [] });
    if (p === '/api/setup/link-state') return json(route, { state: 'fresh', hasExisting: false });
    if (p === '/api/chats') return json(route, []);
    if (p === '/api/updates/check') return json(route, { checkedAt: new Date().toISOString(), strata: { status: 'up-to-date' }, engine: { status: 'up-to-date' } });
    if (p.startsWith('/api/opencode/')) return json(route, { ok: true, status: 'unlinked' });
    return json(route, {});
  });

  const fail = (message) => { throw new Error(message); };

  async function dismissModals() {
    const notNow = page.getByRole('button', { name: 'Not now' });
    if (await notNow.isVisible().catch(() => false)) await notNow.click().catch(() => {});
    const allow = page.getByRole('button', { name: /allow|enable|accept/i }).first();
    if (await allow.isVisible().catch(() => false)) await allow.click().catch(() => {});
    if (await page.locator('.modal').first().isVisible().catch(() => false)) {
      await page.keyboard.press('Escape').catch(() => {});
      const any = page.locator('.modal__surface button').first();
      if (await any.isVisible().catch(() => false)) await any.click().catch(() => {});
    }
    await page.waitForTimeout(200);
  }

  try {
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await dismissModals();
    await page.waitForTimeout(600);

    // Topbar: no static Live badge, working Report/Suggestion action.
    const topbarBadges = await page.locator('.topbar__actions .badge').count();
    console.log('topbar-live-badges', topbarBadges);
    if (topbarBadges !== 0) fail('topbar still shows a Live badge');
    await page.locator('.topbar__actions a', { hasText: 'Report / Suggestion' }).click();
    await page.waitForTimeout(250);
    console.log('topbar-open-requests', JSON.stringify(openRequests));
    if (!openRequests.some((r) => r?.action === 'open' && r?.url === REPORT_URL)) fail('topbar Report / Suggestion did not call the host external opener');

    // Sidebar: no hardcoded Chat "3" badge; report icon opens externally.
    const navBadges = await page.locator('.navitem__badge').count();
    const chatText = (await page.locator('.navitem').filter({ hasText: 'Chat' }).first().innerText()).trim();
    console.log('sidebar-nav-badges', navBadges, 'chat-label', JSON.stringify(chatText));
    if (navBadges !== 0) fail('sidebar still has a hardcoded nav badge');
    if (/3\s*$/.test(chatText)) fail(`chat nav still shows a count: ${chatText}`);
    const beforeSidebar = openRequests.length;
    await page.locator('.sidebar a[aria-label="Report issue or suggestion"]').click();
    await page.waitForTimeout(250);
    if (!openRequests.slice(beforeSidebar).some((r) => r?.action === 'open' && r?.url === REPORT_URL)) fail('sidebar report icon did not call the host external opener');

    // Models: slider domain must cover a 32 GB Mac; moving it persists and reaches the guard.
    await page.locator('.navitem').filter({ hasText: 'Models' }).first().click();
    await page.waitForTimeout(900);
    const fit = await page.locator('.fitbox').first();
    const fitClass = await fit.getAttribute('class');
    const fitText = (await fit.innerText()).replace(/\s+/g, ' ').trim();
    console.log('models-fit-class', fitClass, 'text', JSON.stringify(fitText));
    if (!String(fitClass).includes('fitbox--bad') || !fitText.includes('Over cap')) fail(`models memory fit should show Over cap for 21.8 GB planned vs capped budget, got ${fitClass} / ${fitText}`);

    const slider = page.locator('input[aria-label="Process memory cap"]').first();
    const max = Number(await slider.getAttribute('max'));
    console.log('slider-max', max);
    if (!(max >= 32)) fail(`process cap slider max should cover this 32 GB Mac, got ${max}`);
    await slider.evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, '24.5');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(900);
    const label = await page.locator('.field__label', { hasText: 'Process cap' }).first().innerText();
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('thestats.prefs.v1') || '{}'));
    console.log('slider-label', JSON.stringify(label), 'stored-cap', prefs?.settings?.capGb, 'stored-auto', prefs?.settings?.capAuto, 'guard-requests', JSON.stringify(guardRequests.slice(-2)));
    if (!label.includes('24.5')) fail(`slider label did not update: ${label}`);
    if (prefs?.settings?.capGb !== 24.5 || prefs?.settings?.capAuto !== false) fail('slider value was not persisted');
    if (!guardRequests.some((r) => r?.capGb === 24.5)) fail('slider cap was not sent to the machine guard');
    const sliderValue = Number(await slider.inputValue());
    if (sliderValue !== 24.5) fail(`slider snapped away from 24.5: ${sliderValue}`);

    // Settings: About version and both links work.
    await page.locator('.navitem').filter({ hasText: 'Settings' }).first().click();
    await page.waitForTimeout(600);
    const bodyText = (await page.locator('.screen.settings').innerText()).replace(/\s+/g, ' ');
    if (!bodyText.includes('v0.1.2')) fail('Settings About still does not show v0.1.2');
    const beforeSettings = openRequests.length;
    await page.locator('.screen.settings a', { hasText: 'Report issue / suggestion' }).first().click();
    await page.waitForTimeout(200);
    await page.locator('.screen.settings a', { hasText: 'Fork on GitHub' }).first().click();
    await page.waitForTimeout(250);
    const settingsOpens = openRequests.slice(beforeSettings).map((r) => r?.url);
    console.log('settings-open-requests', JSON.stringify(settingsOpens));
    if (!settingsOpens.includes(REPORT_URL) || !settingsOpens.includes('https://github.com/Giathinh1234/Strats')) fail('settings external links did not open through the host');

    const fatal = [...pageErrors, ...consoleErrors.filter((e) => !/favicon|third-party|ResizeObserver/i.test(e))];
    console.log('console-errors', JSON.stringify(fatal));
    if (fatal.length) fail(`console/page errors: ${JSON.stringify(fatal)}`);
    console.log('NIGHTLY_PROBE_PASS');
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
