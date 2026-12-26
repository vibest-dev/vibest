set -u
mkdir -p walk-out
{
try() { (cd packages/core && timeout 60 bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/core/test/transcript) 2>&1 | tail -40; }
echo "== repaired"; try
sed -i 's/bytes.subarray(0, -1).indexOf(NEWLINE)/bytes.indexOf(NEWLINE)/' packages/core/src/session/transcript-file.ts
git diff --stat
echo "== as it was"; try
} 2>&1 | tee walk-out/log.txt
true
