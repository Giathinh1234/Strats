#!/usr/bin/env node
/**
 * Start The Strats host as a browser-only server from a source checkout or unpacked folder.
 *
 * Linux on Apple Silicon (Asahi Linux) has no inference engine backend yet. On that system the host still serves the
 * web UI, the Server tab, the MCP endpoint and status tools, and reports host-only mode; model loading and inference
 * are refused with a clear error. On macOS/Windows the same command runs the full host with the desktop shell absent.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hostOnlyBannerLines } from './server/platform-support.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const earlyBanner = hostOnlyBannerLines();

if (earlyBanner.length) {
  console.warn('');
  for (const line of earlyBanner) console.warn(line);
  console.warn('');
}

process.env.STRATA_STRATS ??= '1';
process.env.STRATA_PORT ??= '47837';                 // The Strats' own port; upstream Strata uses 47831
process.env.STRATA_BIND ??= '127.0.0.1';
process.env.STRATA_UI_MODE ??= 'browser';

if (!existsSync(join(dist, 'index.html'))) {
  console.error('The web UI is not built yet. From the repository root run:');
  console.error('  npm --prefix app/thestats ci && node app/desktop/scripts/build-ui.mjs');
  process.exit(1);
}
if (!process.argv.slice(2).includes('--dist')) process.argv.push('--dist', dist);

await import(pathToFileURL(join(root, 'server', 'index.mjs')).href);
