set -u
mkdir -p walk-out
{
cd packages/cli
for h in claude pi agy opencode grok; do
  echo "== $h"
  rm -rf /tmp/walk-every
  bun walk-every.ts make-shots $h 40
  for w in list whole part; do bun walk-every.ts shots $h $w; done
  rm -rf /tmp/walk-every
  bun walk-every.ts make $h 3
  bun walk-every.ts whole $h
done
} 2>&1 | tee walk-out/log.txt
true
