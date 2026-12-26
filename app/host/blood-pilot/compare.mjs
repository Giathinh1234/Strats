import { spawnSync } from 'node:child_process';
import { apiPath } from '../server/api-paths.mjs';

const binary = process.argv[2];
if (!binary) {
  console.error('usage: node compare.mjs <path-to-strats-blood-api-path-binary>');
  process.exit(2);
}

const fixtures = [
  '/v1/v1/messages',
  '/v1/v1/messages/',
  '/v1/v1/messages///',
  '/v1/v1/messages/count_tokens',
  '/v1/v1/messages/count_tokens/',
  '/v1/messages',
  '/v1/messages/',
  '/v1/v1/chat/completions',
  '/v1/v1/models',
  '/v1/v1/responses',
  '/v1/v1/v1/messages',
  '/',
  '',
  '/café/v1/v1/messages',
];

let failures = 0;
for (const path of fixtures) {
  const expected = apiPath(path);
  const run = spawnSync(binary, [path], { encoding: 'utf8' });
  const got = run.status === 0 && run.stdout.endsWith('\n') ? run.stdout.slice(0, -1) : null;
  if (got !== expected) {
    failures++;
    console.error(`MISMATCH ${JSON.stringify(path)}: Node=${JSON.stringify(expected)} Blood=${JSON.stringify(got)} status=${run.status} stderr=${JSON.stringify(run.stderr)}`);
  }
}

if (failures) {
  console.error(`${failures} of ${fixtures.length} fixtures mismatched.`);
  process.exit(1);
}
console.log(`All ${fixtures.length} fixtures match between Node apiPath and Blood api_path.`);
