set -uo pipefail
cd packages/desktop
mkdir -p captures
bash scripts/rune.sh > /dev/null 2>&1
cargo clippy --locked --all-targets --keep-going --no-deps > captures/clippy.txt 2>&1
code=$?
grep -vE "^ *(Compiling|Checking|Downloaded|Downloading)" captures/clippy.txt | sed -n '/generated 1 warning/,$p' | head -c 60000
echo "clippy $code"
[ $code = 0 ] || exit 1
cargo test --locked --no-fail-fast > captures/test.txt 2>&1
echo "test $?"
grep -E "^test .*FAILED|panicked at|^ +(left|right):|^error" -A3 captures/test.txt | head -200
bash scripts/play.sh ${PLAY:-} > captures/play.txt 2>&1
echo "play $?"
grep -vE "^(captures|apps|crates|features)/[^ ]+$" captures/play.txt | head -c 30000
