import test from 'node:test';
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { modelFolderTargets } from '../server/model-directory-default.mjs';

test('the storage card knows both model folders', () => {
  const targets = modelFolderTargets({ platform: 'darwin', home: '/Users/test', env: {}, read: () => '' });
  assert.equal(targets.strats, posix.join('/Users/test', 'Documents', 'The Strats', 'Models'));
  assert.equal(targets.strata, posix.join('/Users/test', 'Documents', 'Strata', 'Models'));
});
