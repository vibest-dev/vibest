#!/bin/bash
. "$(dirname "$0")/common.sh"
H=kimi
export KIMI_MODEL_NAME=fake-model KIMI_MODEL_BASE_URL=http://127.0.0.1:8765/v1 KIMI_MODEL_API_KEY=not-a-secret
export KIMI_MODEL_PROVIDER_TYPE=openai KIMI_CODE_MODEL_STREAM=1 KIMI_CODE_MODEL_CATALOG_REFRESH_ON_START=0
export KIMI_LOOP_MAX_ATTEMPTS_PER_STEP=2
npm install -g --no-audit --no-fund @moonshot-ai/kimi-code@2.12.0 | tail -1
kimi --version
nohup python3 "$kit/kimi/model.py" > "$OUT/model.out" 2>&1 < /dev/null &
shop
say "before the setup"; entry
say "setup answered no"; python3 "$kit/answer.py" n vibest harness setup kimi; ls ~/.kimi-code/plugins 2>&1
say "setup answered yes"; python3 "$kit/answer.py" y vibest harness setup kimi
cat ~/.kimi-code/plugins/installed.json; entry
session
cat ~/.kimi-code/plugins/installed.json
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
