set -u
mkdir -p walk-out
{
try() { for p in core plugin-harnesses; do (cd packages/$p && timeout 200 bun ./node_modules/vitest/vitest.mjs run --config @vibest/vitest/config packages/$p/test/) 2>&1 | grep -v "^ *✓\|^$" | tail -40; done; }
echo "== repaired"; try
git show origin/main:package.json >/dev/null 2>&1
sed -i 's|ref.replace(FILE_OF_CALL, "")|ref|' packages/core/src/session/transcript.ts
git diff --stat
echo "== as it was"; try
} 2>&1 | tee walk-out/log.txt
true
