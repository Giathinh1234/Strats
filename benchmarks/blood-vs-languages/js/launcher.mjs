// Minimal stdio JSON-response launcher for process-spawn latency measurement.
import { readFileSync } from 'node:fs';
const input = readFileSync(0);
process.stdout.write('{"ok":true,"result":2048}\n');
if (input.length > (1 << 30)) process.exit(1);
