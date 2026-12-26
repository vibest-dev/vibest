set -u
mkdir -p walk-out
{
cd packages/cli
for h in claude pi agy opencode grok; do
  rm -rf /tmp/walk-every
  bun walk-every.ts make $h 600
  bun walk-every.ts made $h first
  for n in 30 300; do
    rm -rf /tmp/walk-every
    RUNNING=$n bun walk-every.ts make $h 6
    bun walk-every.ts made $h refresh
  done
done
} 2>&1 | tee walk-out/log.txt
true
