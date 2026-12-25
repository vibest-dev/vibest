set -uo pipefail
export OUT=$PWD/walk-out REPO=$PWD
mkdir -p "$OUT" "$HOME/.local/bin"
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target linux-x64 --no-wrapper --archives dist/github > "$OUT/build.txt" 2>&1 || { tail -60 "$OUT/build.txt"; exit 1; }
bash trial/world.sh packages/cli/dist/github/vibest-linux-x64.tar.gz > "$OUT/world.txt" 2>&1 || { tail -40 "$OUT/world.txt"; exit 1; }
