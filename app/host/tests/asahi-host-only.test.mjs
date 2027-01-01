import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appleSiliconLinux, hostOnlyStatus, hostOnlyRefusal, hostOnlyBannerLines, stratsAppDataDir } from '../server/platform-support.mjs';
import { detect, invalidate } from '../server/hardware.mjs';
import { harnessInfo } from '../server/harness-info.mjs';
import { ROOMY_HOST } from './helpers/hardware.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const delay = ms => new Promise(r => setTimeout(r, ms));
async function freePort() { const s = createServer(); await new Promise(r => s.listen(0, '127.0.0.1', r)); const p = s.address().port; await new Promise(r => s.close(r)); return p; }

test('appleSiliconLinux detects Asahi from a Linux arm64 device tree, not from other Linux or macOS', () => {
  const files = { '/proc/device-tree/compatible': 'apple,t8103\0apple,arm64\0' };
  const read = file => { if (file in files) return files[file]; throw new Error('ENOENT'); };
  assert.equal(appleSiliconLinux({ platform: 'linux', arch: 'arm64', env: {}, read }), true);
  assert.equal(appleSiliconLinux({ platform: 'linux', arch: 'aarch64', env: {}, read: () => { throw new Error('ENOENT'); } }), false);
  assert.equal(appleSiliconLinux({ platform: 'linux', arch: 'x64', env: {}, read }), false);
  assert.equal(appleSiliconLinux({ platform: 'darwin', arch: 'arm64', env: {}, read }), false);
  assert.equal(appleSiliconLinux({ platform: 'darwin', arch: 'arm64', env: { STRATA_TEST_ASAHI_LINUX: '1' }, read }), true);
  const cpuinfo = { '/proc/cpuinfo': 'Hardware\t: Apple M2\n' };
  assert.equal(appleSiliconLinux({ platform: 'linux', arch: 'arm64', env: {}, read: file => { if (file in cpuinfo) return cpuinfo[file]; throw new Error('ENOENT'); } }), true);
});

test('hostOnlyStatus names the missing engine and hostOnlyRefusal is its message', () => {
  const off = hostOnlyStatus({ platform: 'darwin', arch: 'arm64', env: {}, read: () => { throw new Error('ENOENT'); } });
  assert.equal(off.enabled, false);
  assert.equal(hostOnlyRefusal(off), null);
  const on = hostOnlyStatus({ platform: 'linux', arch: 'arm64', env: {}, read: () => 'apple,arm64' });
  assert.equal(on.enabled, true);
  assert.equal(on.kind, 'asahi-linux');
  assert.equal(on.backend, 'none');
  assert.match(on.reason, /No inference engine/);
  assert.match(hostOnlyRefusal(on), /No inference engine/);
});

test('the early launcher banner explains Linux VRAM accounting without promising an engine', () => {
  const off = hostOnlyBannerLines({ enabled: false });
  assert.deepEqual(off, []);
  const on = hostOnlyBannerLines({
    enabled: true,
    reason: 'No inference engine for Apple Silicon Linux (Asahi) yet.',
    detail: 'Metal is macOS only.',
  }).join('\n');
  assert.match(on, /HOST-ONLY/);
  assert.match(on, /system-RAM-backed DRM\/GEM memory as VRAM/);
  assert.match(on, /same physical pool/);
  assert.match(on, /Metal is macOS only/);
});

test('The Strats data folder follows the platform (macOS Library, Linux XDG, Windows LocalAppData)', () => {
  assert.equal(stratsAppDataDir({ platform: 'darwin', env: {}, home: '/Users/me' }), '/Users/me/Library/Application Support/ai.strats.desktop');
  assert.equal(stratsAppDataDir({ platform: 'linux', env: {}, home: '/home/me' }), '/home/me/.local/share/ai.strats.desktop');
  assert.equal(stratsAppDataDir({ platform: 'linux', env: { XDG_DATA_HOME: '/data' }, home: '/home/me' }), '/data/ai.strats.desktop');
  assert.equal(stratsAppDataDir({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, home: 'C:\\Users\\me' }), join('C:\\Users\\me\\AppData\\Local', 'ai.strats.desktop'));
});

test('hardware reports Asahi Linux as host-only with no CPU fallback and a failing verdict', async () => {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'STRATA_TEST_ASAHI_LINUX');
  const before = process.env.STRATA_TEST_ASAHI_LINUX;
  process.env.STRATA_TEST_ASAHI_LINUX = '1';
  invalidate();
  try {
    const hw = await detect({ force: true });
    assert.equal(hw.hostOnly.enabled, true);
    assert.equal(hw.hostOnly.kind, 'asahi-linux');
    assert.equal(hw.accelerator.backend, 'none');
    assert.equal(hw.verdict.ok, false);
    assert.equal(hw.verdict.hostOnly, true);
    const gpu = hw.checks.find(c => c.id === 'gpu');
    assert.equal(gpu.state, 'fail');
    assert.match(gpu.detail, /No inference engine/);
  } finally {
    if (had) process.env.STRATA_TEST_ASAHI_LINUX = before; else delete process.env.STRATA_TEST_ASAHI_LINUX;
    invalidate();
  }
});

test('harnessInfo exposes host-only mode with no models', () => {
  const info = harnessInfo({
    port: 47837,
    state: { instances: [], installed: { models: [{ model: 'q2_0', model_name: 'Qwen3.8', ready: true }] } },
    hostOnly: {
      enabled: true,
      kind: 'asahi-linux',
      reason: 'No inference engine for Apple Silicon Linux (Asahi) yet.',
      detail: 'Web host only.',
      vramIsSystemBacked: true,
      reportedVramGb: 2,
    },
  });
  assert.equal(info.hostOnly.enabled, true);
  assert.equal(info.hostOnly.reportedVramGb, 2);
  assert.deepEqual(info.models, []);
  assert.equal(info.autoStart, false);
  assert.equal(info.baseUrl, 'http://127.0.0.1:47837/v1');
  assert.equal(info.mcpUrl, 'http://127.0.0.1:47837/mcp');
  assert.match(info.note, /Host-only mode/);
});

test('host-only Asahi server runs settings/MCP/status but refuses model, chat and inference work', { timeout: 60000 }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'strats-asahi-'));
  const port = await freePort();
  let host;
  let exited;
  t.after(async () => {
    if (host && host.exitCode === null) { host.kill(); await exited; }
    await rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  });
  const env = {
    ...process.env,
    STRATA_STRATS: '1',
    STRATA_HOME: home,
    STRATA_MODELS_DIR: join(home, 'models'),
    STRATA_WORKSPACE: join(home, 'work'),
    STRATA_SETTINGS_FILE: join(home, 'settings.json'),
    STRATA_COMPONENTS_DIR: join(home, 'components'),
    STRATA_CONTROL_DIR: join(home, 'no-control'),
    STRATA_HARNESS_DIR: join(home, 'no-harness'),
    STRATA_NATIVE_REPO: join(home, 'no-repo'),
    STRATA_PORT: String(port),
    STRATA_SHARE_PORT: String(await freePort()),
    STRATA_TUNNEL_PORT: String(await freePort()),
    STRATA_BIND: '127.0.0.1',
    STRATA_REAL_ENGINE: '0',
    STRATA_TEST_HARDWARE: ROOMY_HOST,
    STRATA_TEST_ASAHI_LINUX: '1',
    STRATA_AGENT: 'off',
    STRATA_NO_ACQUIRE: '1',
    XDG_DATA_HOME: join(home, 'xdg-data'),
  };
  host = spawn(process.execPath, ['server/index.mjs'], { cwd: root, stdio: 'ignore', env });
  exited = new Promise(r => host.once('exit', r));
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { try { up = (await fetch(`${base}/api/health`)).ok; } catch { /* not yet */ } if (!up) await delay(100); }
  assert.ok(up, 'host-only host started');

  const get = async path => (await fetch(`${base}${path}`)).json();
  const post = (path, body = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const mcp = async (payload) => {
    const response = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    assert.equal(response.status, 200);
    return response.json();
  };

  const harness = await get('/api/harness');
  assert.equal(harness.hostOnly.enabled, true);
  assert.equal(harness.hostOnly.kind, 'asahi-linux');
  assert.equal(harness.hostOnly.vramIsSystemBacked, true);
  assert.equal(harness.hostOnly.memoryAccounting, 'linux-drm-system-ram');
  assert.deepEqual(harness.models, []);
  assert.equal(harness.autoStart, false);
  assert.equal(harness.mcpUrl, `${base}/mcp`);

  const hardware = await get('/api/hardware');
  assert.equal(hardware.hostOnly.enabled, true);
  assert.equal(hardware.accelerator.backend, 'none');
  assert.equal(hardware.verdict.ok, false);

  const status = await get('/api/control/status');
  assert.equal(status.hostOnly.enabled, true);
  assert.equal(status.control, null);
  assert.equal(status.engine.usable, false);
  assert.equal(status.anyUsableEngine, false);

  const nativeState = await get('/api/native');
  assert.equal(nativeState.available, false);
  assert.equal(nativeState.hostOnly.enabled, true);
  assert.match(nativeState.error, /No inference engine/);

  const updates = await get('/api/updates/check');
  assert.equal(updates.hostOnly.enabled, true);
  assert.equal(updates.strata.canInstall, false);
  assert.equal(updates.engine.canInstall, false);
  assert.equal(updates.engine.status, 'unavailable');
  assert.doesNotMatch(JSON.stringify(updates), /0\.2\.35/);

  const init = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.result.serverInfo.name, 'the-strats');
  const mcpStatus = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'strats_server_status' } });
  const mcpPayload = JSON.parse(mcpStatus.result.content[0].text);
  assert.equal(mcpPayload.running, true);
  assert.equal(mcpPayload.engine, false);
  assert.equal(mcpPayload.hostOnly, true);
  assert.match(mcpPayload.hostOnlyReason, /No inference engine/);
  assert.deepEqual(mcpPayload.models, []);
  const list = await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'strats_list_models' } });
  assert.deepEqual(JSON.parse(list.result.content[0].text), []);
  const chat = await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'strats_chat', arguments: { model: 'q2_0', messages: [{ role: 'user', content: 'hi' }] } } });
  assert.equal(chat.result.isError, true);
  assert.match(chat.result.content[0].text, /Host-only mode/);

  for (const path of ['/api/native/operations', '/api/models/q2_0/load', '/api/runtime/load', '/api/chat/stream', '/v1/chat/completions']) {
    const body = path === '/api/native/operations' ? { kind: 'load', args: {} }
      : path === '/api/runtime/load' ? { config: {} }
      : path === '/api/chat/stream' ? { message: 'hello', sessionId: 'chat-1' }
      : { model: 'q2_0', messages: [{ role: 'user', content: 'hello' }] };
    const response = await post(path, body);
    assert.equal(response.status, 503, `${path} refused`);
    const failure = await response.json();
    assert.equal(failure.code, 'host_only', `${path} has host_only code`);
    assert.match(failure.error, /No inference engine/);
  }
});
