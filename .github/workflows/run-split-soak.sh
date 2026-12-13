#!/usr/bin/env bash
set -euo pipefail

export RUNTIME_SECONDS="$1"
export RUNTIME_OUTPUT_ROOT="$RUNNER_TEMP/split-soak/$RUNTIME_SECONDS"
bash .github/workflows/run-split-runtime.sh split

python3 - <<'PY'
import json
import os
from pathlib import Path

root = Path(os.environ['RUNTIME_OUTPUT_ROOT']) / 'split'
run = json.loads((root / 'runtime.json').read_text())
assert run['status'] == 'Success', run['status']
assert run['summary']['verifiedLimit']
assert run['summary']['peak']['container'] <= 512 * 1048576 * .8
assert run['summary']['windows']['mixedLate']['container']['current']['p50'] <= 512 * 1048576 * .7
assert (root / 'postgres.txt').read_text().startswith('oom=false restart=0')
PY

