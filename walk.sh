set -euo pipefail
export D="$RUNNER_TEMP/files" CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_BUILD_JOBS=4
export VIBEST_HOME="$D/home" HC_SOCKET="$D/hc.sock" PATH="$HOME/files-cli/debug:$PATH"
mkdir -p "$D" walk-out
export OUT="$PWD/walk-out"
cd packages/desktop
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
rustup toolchain install 1.100.1 --profile minimal --component clippy,rustfmt
bash scripts/rune.sh
cargo fmt --all --check
cargo build --locked -p vibest-desktop
cargo build --locked --manifest-path "$HOME"/.cargo/git/checkouts/rune-*/591bc51/Cargo.toml --target-dir "$HOME/files-cli" -p rune-cli
python3 ../../walk.py
