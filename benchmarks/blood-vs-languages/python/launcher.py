# Minimal stdio JSON-response launcher for process-spawn latency measurement.
import os
import sys

data = sys.stdin.buffer.read()
sys.stdout.write('{"ok":true,"result":2048}\n')
if len(data) > (1 << 30):
    sys.exit(1)
