/**
 * Which operating systems The Strats can run on, and what works there.
 *
 * The app and host are Node and run on macOS, Windows and Linux. The inference engine is a separate
 * program: on Apple Silicon it exists only for macOS (Metal). On Asahi Linux (Linux on Apple Silicon)
 * the web host, Server tab, MCP endpoint and settings run, but no engine backend exists yet, so
 * inference stays off instead of pretending the CPU can run it or offering the NVIDIA DGX Spark build.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const APPLE_LINUX_MARKERS = [/apple,/i, /asahi/i, /apple\s+(m\d|silicon)/i];
const DEVICE_TREE_FILES = [
  '/proc/device-tree/compatible',
  '/sys/firmware/devicetree/base/compatible',
  '/proc/device-tree/model',
  '/sys/firmware/devicetree/base/model',
];

/** Linux on an Apple Silicon Mac (Asahi Linux or another Apple device-tree Linux). Read-only and safe to call anywhere. */
export function appleSiliconLinux({ platform = process.platform, arch = process.arch, env = process.env, read = readFileSync } = {}) {
  // Tests only: simulate the platform on a developer machine (the same idea as STRATA_TEST_HARDWARE).
  if (env.STRATA_TEST_ASAHI_LINUX === '1') return true;
  if (platform !== 'linux' || !['arm64', 'aarch64'].includes(arch)) return false;
  for (const file of DEVICE_TREE_FILES) {
    try {
      const raw = String(read(file, 'utf8')).replace(/\0/g, ' ');
      if (APPLE_LINUX_MARKERS.some(re => re.test(raw))) return true;
    } catch { /* file may not exist on non-Apple systems */ }
  }
  try {
    const cpu = String(read('/proc/cpuinfo', 'utf8'));
    if (/^(?:Hardware|Model)\s*:\s*.*Apple/i.test(cpu) || /Apple\s+M\d/i.test(cpu)) return true;
  } catch { /* no /proc/cpuinfo */ }
  return false;
}

/** The host-only state for this computer. `enabled:false` on every system that has or may have an engine. */
export function hostOnlyStatus(opts = {}) {
  if (!appleSiliconLinux(opts)) {
    return { enabled: false, kind: null, reason: null, detail: null, backend: null };
  }
  return {
    enabled: true,
    kind: 'asahi-linux',
    backend: 'none',
    reason: 'No inference engine for Apple Silicon Linux (Asahi) yet.',
    detail: 'Strata’s engine uses Apple Metal, which exists only on macOS. On Asahi Linux the web host, Server tab and MCP endpoint run, but models cannot load or answer until an Apple GPU engine backend for Linux exists. Linux may report a driver/GEM reservation as VRAM; on Apple Silicon that memory is still the same physical system RAM, not an extra memory pool.',
  };
}

/** The Strats' own data folder, per user (macOS Library, Linux XDG data home, Windows LocalAppData). */
export function stratsAppDataDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'ai.strats.desktop');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'ai.strats.desktop');
  return join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'ai.strats.desktop');
}

export function hostOnlyRefusal(hostOnly = hostOnlyStatus()) {
  if (!hostOnly?.enabled) return null;
  return `${hostOnly.reason} ${hostOnly.detail}`;
}

/** Short startup banner lines for launchers that start before the HTTP server is ready. */
export function hostOnlyBannerLines(hostOnly = hostOnlyStatus()) {
  if (!hostOnly?.enabled) return [];
  return [
    'The Strats is starting in HOST-ONLY mode on Apple Silicon Linux (Asahi).',
    `  ${hostOnly.reason}`,
    `  ${hostOnly.detail}`,
    '  Linux may label system-RAM-backed DRM/GEM memory as VRAM; it is the same physical pool, not extra RAM.',
    '  No Strata compute backend exists for the Asahi/Apple GPU yet, so inference stays disabled.',
    '  The web UI, Server tab and MCP endpoint still start; model load, chat and fine-tune return 503.',
    '  See docs/ASAHI_LINUX.md and docs/LINUX_AI_HANDOFF.md.',
  ];
}
