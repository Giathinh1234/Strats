import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultModelDirectory, defaultWorkspacePath, stratsDataRoot } from '../server/model-directory-default.mjs';
import { qwen4Paths } from '../server/qwen4-status.mjs';

const readNone = () => { throw new Error('no configuration'); };

test('The Strats uses Documents/The Strats for models, data and workspace', () => {
  const env = { STRATA_STRATS: '1' };
  assert.equal(stratsDataRoot({ platform: 'darwin', home: '/Users/me', env, read: readNone }), '/Users/me/Documents/The Strats');
  assert.equal(defaultModelDirectory({ platform: 'darwin', home: '/Users/me', env, read: readNone }), '/Users/me/Documents/The Strats/Models');
  const made = [];
  const ws = defaultWorkspacePath({ user: '/Users/me', platform: 'darwin', env, exists: () => false, mkdir: (dir) => { made.push(dir); } });
  assert.equal(ws, '/Users/me/Documents/The Strats/Workspace');
  assert.deepEqual(made, [ws]);
  // Unset STRATA_STRATS keeps the upstream layout for Strata and tests.
  assert.equal(stratsDataRoot({ platform: 'darwin', home: '/Users/me', env: {}, read: readNone }), '/Users/me/Documents/Strata');
  assert.equal(defaultWorkspacePath({ user: '/Users/me', platform: 'darwin', env: {}, exists: () => false, mkdir: () => {} }), '/Users/me/Documents/Strata/Workspace');
});

test('qwen4 custom model paths follow The Strats own data folder', () => {
  const previous = process.env.STRATA_STRATS;
  const previousDocs = process.env.STRATA_DOCUMENTS_DIR;
  delete process.env.STRATA_DOCUMENTS_DIR;
  process.env.STRATA_STRATS = '1';
  try {
    const paths = qwen4Paths('/Users/me', { engineId: 'fork' });
    assert.equal(paths.pack, '/Users/me/Documents/The Strats/packs/qwen4-q4k');
    assert.equal(paths.shardsDir, '/Users/me/Documents/The Strats/qwen4-35b-a3b-q4k/UD-Q4_K_XL');
    assert.equal(paths.profile, '/Users/me/Documents/The Strats/qwen4-profile.bin');
  } finally {
    if (previous === undefined) delete process.env.STRATA_STRATS; else process.env.STRATA_STRATS = previous;
    if (previousDocs !== undefined) process.env.STRATA_DOCUMENTS_DIR = previousDocs;
  }
});
