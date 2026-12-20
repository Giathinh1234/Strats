import { chromium } from 'playwright-core';

const chrome = process.env.CHROME || `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const base = process.env.BASE || 'http://127.0.0.1:47837';

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

const baseCatalog = {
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
};

const Q38_INSTALLED = 'qwen3.8-flash-next-q2_0';
const Q38_MODEL = 'qwen3.8-flash-next-ud-q2_0';
const healthyGuard = { mode: 'normal', swapUsedMb: 700, reducedGb: 0, effectiveCapGb: 10, reason: null };
const modelFolders = {
  current: '/Users/test/Documents/The Strats/Models',
  strats: '/Users/test/Documents/The Strats/Models',
  strata: '/Users/test/Documents/Strata/Models',
};
const qwen4Present = { present: true, running: null, quant: 'q4k', engine: '/tmp/engine', variants: { a: { present: true, path: '/tmp/a' }, b: { present: false }, control: { present: true, path: '/tmp/c' } }, contexts: [32768, 65536, 131072, 262144], contextMax: 262144, command: 'echo hi' };

function nativeState({ job, jobs, installedIds = [Q38_INSTALLED], catalog = baseCatalog } = {}) {
  return {
    available: true,
    summary: 'ready',
    instances: [],
    jobs: jobs ?? (job ? [job] : []),
    installed: {
      models: installedIds.map((id) => ({ model: id, model_name: id, diskGb: 4.2, context: 32768, ready: true, backend: 'gguf' })),
    },
    catalog,
  };
}

function commonApiRoutes(route, p) {
  if (p === '/api/models') return json(route, { variants: [] });
  if (p === '/api/native/models-folder') return json(route, modelFolders);
  if (p === '/api/setup/link-state') return json(route, { state: 'fresh', hasExisting: false });
  if (p === '/api/chats') return json(route, []);
  if (p === '/api/updates/check') return json(route, { checkedAt: new Date().toISOString(), strata: { status: 'up-to-date' }, engine: { status: 'up-to-date' } });
  if (p.startsWith('/api/opencode/')) return json(route, { ok: true, status: 'unlinked' });
  return null;
}

async function dismissModals(page) {
  const notNow = page.getByRole('button', { name: 'Not now' });
  if (await notNow.isVisible().catch(() => false)) await notNow.click().catch(() => {});
  const startFresh = page.getByRole('button', { name: 'Start fresh' });
  if (await startFresh.isVisible().catch(() => false)) await page.keyboard.press('Escape').catch(() => {});
  const allow = page.getByRole('button', { name: /allow|enable|accept/i }).first();
  if (await allow.isVisible().catch(() => false)) await allow.click().catch(() => {});
  const anyModalButton = page.locator('.modal__surface button').first();
  if (await anyModalButton.isVisible().catch(() => false)) await anyModalButton.click().catch(() => {});
}

async function gotoModels(page) {
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  await dismissModals(page);
  await page.waitForTimeout(200);
  await dismissModals(page);
  await page.locator('.navitem').filter({ hasText: 'Models' }).first().click();
  await page.waitForTimeout(500);
}

async function task2(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  const pageErrors = [];
  const errors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

  await page.route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/health') return json(route, { ok: true, version: '0.1.2' });
    if (p === '/api/models') return json(route, { variants: [] });
    if (p === '/api/native') return json(route, nativeState());
    if (p === '/api/qwen4/status') return json(route, { present: true, running: null, quant: 'q4k', engine: '/tmp/engine', variants: { a: { present: true, path: '/tmp/a' }, b: { present: false }, control: { present: true, path: '/tmp/c' } }, contexts: [32768, 65536, 131072, 262144], contextMax: 262144, command: 'echo hi' });
    if (p === '/api/machine-guard/state') return json(route, { mode: 'normal', swapUsedMb: 700, reducedGb: 0, effectiveCapGb: 10, reason: null });
    if (p === '/api/setup/link-state') return json(route, { state: 'fresh', hasExisting: false });
    if (p === '/api/chats') return json(route, []);
    if (p === '/api/updates/check') return json(route, { checkedAt: new Date().toISOString(), strata: { status: 'up-to-date' }, engine: { status: 'up-to-date' } });
    if (p.startsWith('/api/opencode/')) return json(route, { ok: true, status: 'unlinked' });
    return json(route, {});
  });

  try {
    await gotoModels(page);
    const tabCount = await page.locator('.generation-tabs button').count();
    console.log('generation-tab-count', tabCount);
    if (tabCount <= 1) throw new Error(`expected >1 generation tabs, got ${tabCount}`);

    await page.locator('.generation-tabs button', { hasText: 'Qwen3.8 Flash Next' }).first().click();
    await page.waitForTimeout(300);
    const cards = page.locator('.version-card');
    const cardCount = await cards.count();
    console.log('qwen38-version-card-count', cardCount);
    if (cardCount < 2) throw new Error(`expected >=2 Qwen3.8 version cards, got ${cardCount}`);
    const sources = [];
    for (let i = 0; i < cardCount; i++) sources.push((await cards.nth(i).locator('.version-card__source').innerText()).trim());
    console.log('qwen38-sources', JSON.stringify(sources));
    if (new Set(sources.filter(Boolean)).size < 2) throw new Error(`expected distinct sources, got ${JSON.stringify(sources)}`);

    const localUnder38 = await page.locator('.local-pack-card').isVisible().catch(() => false);
    console.log('local-pack-visible-under-qwen38', localUnder38);
    if (localUnder38) throw new Error('local-pack-card should not be visible under Qwen3.8 tab');

    await page.locator('.generation-tabs button', { hasText: 'Qwen4' }).first().click();
    await page.waitForTimeout(300);
    const localUnder4 = await page.locator('.local-pack-card').isVisible().catch(() => false);
    console.log('local-pack-visible-under-qwen4', localUnder4);
    if (!localUnder4) throw new Error('local-pack-card should be visible under Qwen4 tab');

    const fatal = [...pageErrors, ...errors.filter((e) => !/favicon|third-party|ResizeObserver/i.test(e))];
    console.log('console-errors', JSON.stringify(fatal));
    if (fatal.length) throw new Error(`console/page errors: ${JSON.stringify(fatal)}`);
  } finally {
    await context.close().catch(() => {});
  }
}

async function task3(browser) {
  // Phase A: safe install -> auto-load -> navigate chat
  await runInstallPhase(browser, {
    name: 'safe',
    guard: { mode: 'normal', swapUsedMb: 700, reducedGb: 0, effectiveCapGb: 10, reason: null },
    expectLoad: true,
    expectNavChat: true,
  });
  // Phase B: unsafe swap -> no load
  await runInstallPhase(browser, {
    name: 'unsafe-swap',
    guard: { mode: 'normal', swapUsedMb: 1600, reducedGb: 0, effectiveCapGb: 10, reason: 'swap high' },
    expectLoad: false,
    expectNavChat: false,
  });
  // Phase C: failed install -> no load, error shown
  await runInstallPhase(browser, {
    name: 'failed',
    guard: { mode: 'normal', swapUsedMb: 700, reducedGb: 0, effectiveCapGb: 10, reason: null },
    expectLoad: false,
    expectNavChat: false,
    failInstall: true,
  });
}

async function runInstallPhase(browser, opts) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  const ops = [];
  let nativePoll = 0;
  let jobState = null; // null | running | done | error
  let loaded = false;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (p === '/api/health') return json(route, { ok: true, version: '0.1.2' });
    if (p === '/api/models') return json(route, { variants: [] });
    if (p === '/api/native/models-folder') return json(route, modelFolders);
    if (p === '/api/qwen4/status') return json(route, { present: false });
    if (p === '/api/machine-guard/state') return json(route, opts.guard);
    if (p === '/api/setup/link-state') return json(route, { state: 'fresh', hasExisting: false });
    if (p === '/api/chats') return json(route, []);
    if (p === '/api/updates/check') return json(route, { checkedAt: new Date().toISOString(), strata: { status: 'up-to-date' }, engine: { status: 'up-to-date' } });
    if (p.startsWith('/api/opencode/')) return json(route, { ok: true, status: 'unlinked' });
    if (p === '/api/native/operations' && req.method() === 'POST') {
      const body = req.postDataJSON();
      ops.push(body);
      if (body.kind === 'install') {
        jobState = 'running';
        nativePoll = 0;
        return json(route, { id: 'job-install-1', state: 'running' });
      }
      if (body.kind === 'load') {
        loaded = true;
        return json(route, { id: 'job-load-1', state: 'running' });
      }
      return json(route, { ok: true });
    }
    if (p === '/api/native') {
      nativePoll++;
      const installedIds = (jobState === 'done') ? ['qwen3.8-flash-next-q2_0', 'qwen3.8-flash-next-ud-q2_0'] : ['qwen3.8-flash-next-q2_0'];
      let job = null;
      if (jobState === 'running') {
        // after a couple polls, finish
        if (nativePoll >= 2) {
          jobState = opts.failInstall ? 'error' : 'done';
        } else {
          job = { id: 'job-install-1', kind: 'install', model: 'qwen3.8-flash-next-ud-q2_0', state: 'running', summary: 'Downloading 12%' };
        }
      }
      if (jobState === 'error') {
        job = { id: 'job-install-1', kind: 'install', model: 'qwen3.8-flash-next-ud-q2_0', state: 'error', summary: 'Download failed', error: 'network broke' };
      }
      if (jobState === 'done') {
        job = { id: 'job-install-1', kind: 'install', model: 'qwen3.8-flash-next-ud-q2_0', state: 'done', summary: 'Installed' };
      }
      const state = nativeState({ job, installedIds });
      if (loaded) state.instances = [{ id: 'qwen3.8-flash-next-ud-q2_0', model: 'qwen3.8-flash-next-ud-q2_0', apiModelId: 'qwen3.8-flash-next-ud-q2_0', label: 'Qwen3.8 Flash Next Q2_0', status: 'ready', context: 32768, gpus: [0], vision: false, aliases: [] }];
      return json(route, state);
    }
    return json(route, {});
  });

  try {
    await gotoModels(page);
    await page.locator('.generation-tabs button', { hasText: 'Qwen3.8 Flash Next' }).first().click();
    await page.waitForTimeout(300);
    // find the UD-Q2_0 row (not installed)
    const row = page.locator('.version-card').filter({ hasText: 'UD-Q2_0' }).first();
    await row.waitFor({ state: 'visible', timeout: 5000 });
    const installBtn = row.getByRole('button', { name: 'Install', exact: true });
    await installBtn.click();

    // wait for install op
    await page.waitForTimeout(300);
    const installOp = ops.find((o) => o.kind === 'install');
    console.log(`[${opts.name}] install-op`, JSON.stringify(installOp || null));
    if (!installOp) throw new Error(`[${opts.name}] expected install op`);
    if (installOp.args?.family !== 'unsloth' || installOp.args?.model !== 'UD-Q2_0') {
      throw new Error(`[${opts.name}] wrong install payload: ${JSON.stringify(installOp)}`);
    }

    // should show installing state
    await page.waitForTimeout(400);
    const installingVisible = await row.getByText('Installing…', { exact: false }).isVisible().catch(() => false);
    console.log(`[${opts.name}] installing-visible`, installingVisible);
    if (!installingVisible) throw new Error(`[${opts.name}] expected Installing… visible`);

    // wait for poll to finish (mock flips after >=2 polls, poll interval 3s in app but we can wait)
    await page.waitForTimeout(8000);

    const loadOps = ops.filter((o) => o.kind === 'load');
    console.log(`[${opts.name}] load-ops`, JSON.stringify(loadOps));

    if (opts.failInstall) {
      const errVisible = await row.getByText('network broke', { exact: false }).isVisible().catch(() => false);
      console.log(`[${opts.name}] error-visible`, errVisible);
      if (!errVisible) throw new Error(`[${opts.name}] expected error visible`);
      if (loadOps.length !== 0) throw new Error(`[${opts.name}] expected no load on failed install`);
    } else if (opts.expectLoad) {
      if (loadOps.length !== 1 || loadOps[0].args?.model !== 'qwen3.8-flash-next-ud-q2_0') {
        throw new Error(`[${opts.name}] expected one load op for installed model, got ${JSON.stringify(loadOps)}`);
      }
      // navigated to chat
      await page.waitForTimeout(500);
      const hash = await page.evaluate(() => location.hash);
      console.log(`[${opts.name}] hash`, hash);
      if (opts.expectNavChat && hash !== '#/chat') throw new Error(`[${opts.name}] expected navigation to #/chat, got ${hash}`);
    } else {
      if (loadOps.length !== 0) throw new Error(`[${opts.name}] expected no load, got ${JSON.stringify(loadOps)}`);
      const useNowVisible = await row.getByRole('button', { name: 'Use now', exact: false }).isVisible().catch(() => false);
      console.log(`[${opts.name}] use-now-visible`, useNowVisible);
      if (!useNowVisible) throw new Error(`[${opts.name}] expected Use now visible after unsafe install`);
      const hash = await page.evaluate(() => location.hash);
      console.log(`[${opts.name}] hash`, hash);
      if (hash === '#/chat') throw new Error(`[${opts.name}] should not navigate to chat`);
    }
  } finally {
    await context.close().catch(() => {});
  }
}

async function task4StaleJob(browser) {
  // The install op returns a job id. An older job for the same model is
  // listed first; following it would show a stale error and abandon install.
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  const ops = [];
  let installStarted = false;
  let installPoll = 0;
  let loaded = false;
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const common = commonApiRoutes(route, p);
    if (common) return common;
    if (p === '/api/qwen4/status') return json(route, { present: false });
    if (p === '/api/machine-guard/state') return json(route, healthyGuard);
    if (p === '/api/native/operations' && req.method() === 'POST') {
      const body = req.postDataJSON();
      ops.push(body);
      if (body.kind === 'install') {
        installStarted = true;
        installPoll = 0;
        return json(route, { id: 'job-new', state: 'running' });
      }
      if (body.kind === 'load') { loaded = true; return json(route, { id: 'job-load-1', state: 'running' }); }
      return json(route, { ok: true });
    }
    if (p === '/api/native') {
      if (!installStarted) return json(route, nativeState());
      installPoll++;
      const done = installPoll >= 2;
      const jobs = [
        { id: 'job-old', kind: 'install', model: Q38_MODEL, state: 'error', summary: 'Stale failure', error: 'STALE ERROR', startedAt: '2026-12-13T10:00:00Z' },
        { id: 'job-new', kind: 'install', model: Q38_MODEL, state: done ? 'done' : 'running', summary: done ? 'Fresh install done' : 'Fresh install running', startedAt: '2026-12-13T11:00:00Z' },
      ];
      const installedIds = done ? [Q38_INSTALLED, Q38_MODEL] : [Q38_INSTALLED];
      const state = nativeState({ jobs, installedIds });
      if (loaded) state.instances = [{ id: Q38_MODEL, model: Q38_MODEL, apiModelId: Q38_MODEL, label: 'Qwen3.8 Flash Next Q2_0', status: 'ready', context: 32768, gpus: [0], vision: false, aliases: [] }];
      return json(route, state);
    }
    return json(route, {});
  });

  try {
    await gotoModels(page);
    await page.locator('.generation-tabs button', { hasText: 'Qwen3.8 Flash Next' }).first().click();
    const row = page.locator('.version-card').filter({ hasText: 'UD-Q2_0' }).first();
    await row.waitFor({ state: 'visible', timeout: 5000 });
    await row.getByRole('button', { name: 'Install', exact: true }).click();
    // The app polls every 3s; the first native read resolves the job.
    await page.waitForTimeout(3500);
    const staleVisible = await page.getByText('STALE ERROR', { exact: false }).first().isVisible().catch(() => false);
    console.log('[stale-job] stale-error-visible', staleVisible);
    if (staleVisible) throw new Error('stale same-model job won over the install op id');
    const freshVisible = await row.getByText('Fresh install running', { exact: false }).first().isVisible().catch(() => false);
    console.log('[stale-job] fresh-summary-visible', freshVisible);
    if (!freshVisible) throw new Error('expected the job matching the install op id to be followed');
    await page.waitForTimeout(5000);
    const loadOps = ops.filter((o) => o.kind === 'load');
    console.log('[stale-job] load-ops', JSON.stringify(loadOps));
    if (loadOps.length !== 1 || loadOps[0].args?.model !== Q38_MODEL) {
      throw new Error(`expected the fresh job to finish the install, got ${JSON.stringify(loadOps)}`);
    }
  } finally {
    await context.close().catch(() => {});
  }
}

async function task5Qwen4Tab(browser) {
  // Control reports other generations but no qwen4 family; the local pack
  // must still have a tab and be selected by default.
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  const noQwen4Catalog = { families: [baseCatalog.families[1], baseCatalog.families[2]] };
  await page.route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    const common = commonApiRoutes(route, p);
    if (common) return common;
    if (p === '/api/native') return json(route, nativeState({ catalog: noQwen4Catalog }));
    if (p === '/api/qwen4/status') return json(route, qwen4Present);
    if (p === '/api/machine-guard/state') return json(route, healthyGuard);
    return json(route, {});
  });

  try {
    await gotoModels(page);
    const qwen4Tabs = page.locator('.generation-tabs button').filter({ hasText: 'Qwen4' });
    const tabCount = await qwen4Tabs.count();
    console.log('[qwen4-tab] qwen4-tab-count', tabCount);
    if (tabCount !== 1) throw new Error(`expected exactly one Qwen4 tab, got ${tabCount}`);
    const byDefault = await page.locator('.local-pack-card').isVisible().catch(() => false);
    console.log('[qwen4-tab] local-pack-visible-by-default', byDefault);
    if (!byDefault) throw new Error('Qwen4 local pack unreachable when the catalog has no qwen4 family');
    await page.locator('.generation-tabs button', { hasText: 'Qwen3.8 Flash Next' }).first().click();
    await page.waitForTimeout(250);
    const under38 = await page.locator('.local-pack-card').isVisible().catch(() => false);
    console.log('[qwen4-tab] local-pack-under-qwen38', under38);
    if (under38) throw new Error('local pack should be hidden under the Qwen3.8 tab');
    const rowCount = await page.locator('.version-card').count();
    console.log('[qwen4-tab] qwen38-version-card-count', rowCount);
    if (rowCount < 2) throw new Error(`expected version rows to still render, got ${rowCount}`);
    await page.locator('.generation-tabs button', { hasText: 'Qwen4' }).first().click();
    await page.waitForTimeout(250);
    const afterSelect = await page.locator('.local-pack-card').isVisible().catch(() => false);
    console.log('[qwen4-tab] local-pack-after-select', afterSelect);
    if (!afterSelect) throw new Error('local pack not visible after selecting the Qwen4 tab');
  } finally {
    await context.close().catch(() => {});
  }
}

async function task6Cancel(browser) {
  // Cancel must clear the install UI now and stop the 3s poll loop. The
  // mocked job never completes on its own; only the cancel POST flips it.
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  const ops = [];
  const cancelOps = [];
  const nativeGets = [];
  let installStarted = false;
  let cancelled = false;
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const common = commonApiRoutes(route, p);
    if (common) return common;
    if (p === '/api/qwen4/status') return json(route, { present: false });
    if (p === '/api/machine-guard/state') return json(route, healthyGuard);
    if (p === '/api/native/operations' && req.method() === 'POST') {
      const body = req.postDataJSON();
      ops.push(body);
      if (body.kind === 'install') {
        installStarted = true;
        return json(route, { id: 'job-cancel-1', state: 'running' });
      }
      return json(route, { ok: true });
    }
    if (p === '/api/native/operations/job-cancel-1/cancel' && req.method() === 'POST') {
      cancelOps.push(p);
      cancelled = true;
      return json(route, { ok: true });
    }
    if (p === '/api/native') {
      nativeGets.push(Date.now());
      if (!installStarted) return json(route, nativeState());
      const job = { id: 'job-cancel-1', kind: 'install', model: Q38_MODEL, state: cancelled ? 'cancelled' : 'running', summary: 'Still running', startedAt: '2026-12-13T11:00:00Z' };
      return json(route, nativeState({ job }));
    }
    return json(route, {});
  });

  try {
    await gotoModels(page);
    await page.locator('.generation-tabs button', { hasText: 'Qwen3.8 Flash Next' }).first().click();
    const row = page.locator('.version-card').filter({ hasText: 'UD-Q2_0' }).first();
    await row.waitFor({ state: 'visible', timeout: 5000 });
    await row.getByRole('button', { name: 'Install', exact: true }).click();
    await page.waitForTimeout(400);
    const installingBefore = await row.getByText('Installing…', { exact: false }).first().isVisible().catch(() => false);
    const cancelBefore = await row.getByRole('button', { name: 'Cancel', exact: true }).isVisible().catch(() => false);
    console.log('[cancel] installing-before', installingBefore, 'cancel-before', cancelBefore);
    if (!installingBefore || !cancelBefore) throw new Error('expected Installing… and Cancel before cancelling');
    await page.waitForTimeout(1000);
    await row.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForTimeout(700);
    console.log('[cancel] cancel-posts', JSON.stringify(cancelOps));
    if (cancelOps.length !== 1) throw new Error(`expected one cancel POST, got ${JSON.stringify(cancelOps)}`);
    const installingAfter = await row.getByText('Installing…', { exact: false }).first().isVisible().catch(() => false);
    const cancelAfter = await row.getByRole('button', { name: 'Cancel', exact: true }).isVisible().catch(() => false);
    const installAfter = await row.getByRole('button', { name: 'Install', exact: true }).isVisible().catch(() => false);
    console.log('[cancel] installing-after', installingAfter, 'cancel-after', cancelAfter, 'install-after', installAfter);
    if (installingAfter || cancelAfter || !installAfter) throw new Error('Cancel did not clear the install UI');
    const mark = nativeGets.length;
    await page.waitForTimeout(7000);
    const pollsAfter = nativeGets.length - mark;
    console.log('[cancel] native-gets-after-cancel', pollsAfter);
    if (pollsAfter > 1) throw new Error(`install poll loop kept running after cancel: ${pollsAfter} native reads`);
    if (ops.some((o) => o.kind === 'load')) throw new Error('cancelled install must not load a model');
  } finally {
    await context.close().catch(() => {});
  }
}

async function task7StorageCard(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  let current = modelFolders.strats;
  const plans = [];
  const starts = [];
  let moveStarted = false;
  let movePoll = 0;
  let moveDone = false;
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    if (p === '/api/native/models-folder') return json(route, { current, strats: modelFolders.strats, strata: modelFolders.strata });
    const common = commonApiRoutes(route, p);
    if (common) return common;
    if (p === '/api/qwen4/status') return json(route, { present: false });
    if (p === '/api/machine-guard/state') return json(route, healthyGuard);
    if (p === '/api/native/models-folder/plan' && req.method() === 'POST') {
      const body = req.postDataJSON();
      plans.push(body);
      return json(route, { plan: { current, folder: body.path, models: [{ group: 'qwen', bytes: 1e9 }], choices: { move: { possible: true } } } });
    }
    if (p === '/api/native/models-folder/start' && req.method() === 'POST') {
      const body = req.postDataJSON();
      starts.push(body);
      moveStarted = true;
      return json(route, { id: 'job-move-1', kind: 'models-move', state: 'running' });
    }
    if (p === '/api/native') {
      const jobs = [];
      if (moveStarted) {
        movePoll++;
        if (movePoll >= 2) {
          moveDone = true;
          current = starts[0]?.path ?? current;
          jobs.push({ id: 'job-move-1', kind: 'models-move', state: 'done', summary: 'Your models are moved.' });
        } else {
          jobs.push({ id: 'job-move-1', kind: 'models-move', state: 'running', summary: 'Moving 1 of 1 GB' });
        }
      }
      return json(route, { ...nativeState({ jobs }), downloadDirectory: current });
    }
    return json(route, {});
  });

  try {
    await gotoModels(page);
    const card = page.locator('.storage-card');
    await card.waitFor({ state: 'visible', timeout: 5000 });
    const toStrats = card.getByRole('button', { name: 'Move to The Strats' });
    const toStrata = card.getByRole('button', { name: 'Move back to Strata' });
    console.log('[storage] current-disabled', await toStrats.isDisabled().catch(() => false), 'other-enabled', await toStrata.isEnabled().catch(() => false));
    if (!(await toStrats.isDisabled())) throw new Error('Move to The Strats should be disabled while already there');
    if (!(await toStrata.isEnabled())) throw new Error('Move back to Strata should be enabled');
    await toStrata.click();
    await page.waitForTimeout(300);
    if (plans.length !== 1 || plans[0].path !== modelFolders.strata) throw new Error(`expected plan for strata folder, got ${JSON.stringify(plans)}`);
    const modal = page.locator('.modal__surface');
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    await modal.getByRole('button', { name: 'Move models' }).click();
    await page.waitForTimeout(500);
    console.log('[storage] start-payload', JSON.stringify(starts[0] || null));
    if (starts.length !== 1 || starts[0].path !== modelFolders.strata || starts[0].choice !== 'move' || starts[0].stopRunning !== true) {
      throw new Error(`unexpected move start payload: ${JSON.stringify(starts)}`);
    }
    await page.waitForTimeout(6500);
    if (!moveDone) throw new Error('mocked move did not complete');
    const text = await card.innerText();
    console.log('[storage] current-refreshed', text.includes('Strata/Models'));
    if (!text.includes('Strata/Models')) throw new Error(`storage card did not refresh to Strata folder: ${text}`);
  } finally {
    await context.close().catch(() => {});
  }
}

const browser = await chromium.launch({ executablePath: chrome, headless: true });
try {
  await task2(browser);
  console.log('TASK2_PASS');
  await task3(browser);
  console.log('TASK3_PASS');
  await task4StaleJob(browser);
  console.log('TASK4_PASS');
  await task5Qwen4Tab(browser);
  console.log('TASK5_PASS');
  await task6Cancel(browser);
  console.log('TASK6_PASS');
  await task7StorageCard(browser);
  console.log('TASK7_PASS');
  console.log('PROBE_PASS');
} finally {
  await browser.close().catch(() => {});
}
