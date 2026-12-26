set -u
mkdir -p walk-out
{
cd packages/cli
for h in claude pi agy opencode grok; do
  echo "== $h"
  rm -rf /tmp/walk-every
  bun walk-every.ts make-large $h 200
  for w in end get refresh page listen nobody; do bun walk-every.ts large $h $w; done
done
for n in 1 10 40; do rm -rf /tmp/walk-every; bun walk-every.ts pictures claude $n; done
} 2>&1 | tee ../../walk-out/log.txt
true
