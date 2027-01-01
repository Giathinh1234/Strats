import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDrmGpu, parseDrmVendor } from '../server/device-probes.mjs';

test('Apple DRM vendor and device-tree compatible strings are recognized', () => {
  assert.equal(parseDrmVendor('0x106b'), 'apple');
  assert.equal(parseDrmVendor('0x106B'), 'apple');
  assert.equal(parseDrmVendor('', 'apple,t8112\0apple,arm64'), 'apple');
  assert.equal(parseDrmVendor('0x1002'), 'amd');
  assert.equal(parseDrmVendor('0x10de'), 'nvidia');
  assert.equal(parseDrmVendor('0x8086'), 'intel');
  assert.equal(parseDrmVendor('', 'asahi,gpu'), 'apple');
  assert.equal(parseDrmVendor('', ''), 'unknown');
});

test('Asahi/Apple DRM VRAM is reported as system-RAM-backed and not as a Strata compute backend', () => {
  const gpu = parseDrmGpu({
    busId: 'platform-soc-gpu',
    vendorId: '0x106b',
    name: 'Apple M5 GPU',
    vramTotalBytes: 2 * 1024 ** 3,
    vramUsedBytes: 1.25 * 1024 ** 3,
    sensorPath: '/sys/class/drm/card0/device',
  });
  assert.ok(gpu);
  assert.equal(gpu.vendor, 'apple');
  assert.equal(gpu.unified, true);
  assert.equal(gpu.memoryType, 'system');
  assert.equal(gpu.vramBacking, 'system-ram');
  assert.equal(gpu.vramGb, 2);
  assert.equal(gpu.vramUsedGb, 1.25);
  assert.equal(gpu.backend, 'none');
  assert.equal(gpu.linuxGraphics, 'vulkan');
  assert.match(gpu.memoryNote, /same physical memory pool/);
});

test('Apple platform DRM devices without mem_info_vram_total are still listed', () => {
  const gpu = parseDrmGpu({
    busId: 'platform-apple-gpu',
    vendorId: '',
    compatible: 'apple,t8103\0apple,arm64',
    vramTotalBytes: null,
  });
  assert.ok(gpu);
  assert.equal(gpu.vendor, 'apple');
  assert.equal(gpu.vramGb, 0);
  assert.equal(gpu.unified, true);
  assert.equal(gpu.backend, 'none');
});

test('discrete DRM cards keep dedicated VRAM accounting and Vulkan backend', () => {
  const gpu = parseDrmGpu({
    busId: '0000:03:00.0',
    vendorId: '0x1002',
    name: 'Radeon RX',
    vramTotalBytes: 16 * 1024 ** 3,
  });
  assert.ok(gpu);
  assert.equal(gpu.vendor, 'amd');
  assert.equal(gpu.unified, false);
  assert.equal(gpu.memoryType, 'dedicated');
  assert.equal(gpu.vramBacking, 'dedicated-vram');
  assert.equal(gpu.vramGb, 16);
  assert.equal(gpu.backend, 'vulkan');
  assert.equal(gpu.memoryNote, undefined);
});

test('unknown DRM devices without VRAM are not treated as compute adapters', () => {
  assert.equal(parseDrmGpu({ vendorId: '0x1234', vramTotalBytes: null }), null);
  const withMemory = parseDrmGpu({ vendorId: '0x1234', vramTotalBytes: 512 * 1024 ** 2 });
  assert.ok(withMemory);
  assert.equal(withMemory.memoryType, 'dedicated');
});
