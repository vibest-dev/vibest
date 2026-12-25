set -euo pipefail
export D="$RUNNER_TEMP/files" CARGO_BUILD_JOBS=4
export VIBEST_HOME="$D/home" HC_SOCKET="$D/hc.sock" PATH="$HOME/files-cli/debug:$PATH"
artifacts="$PWD/walk-out"
cd packages/desktop
export OUT="$PWD/walk-captures"
mkdir -p "$D" "$OUT" "$artifacts"
trap 'cp -R "$OUT/." "$artifacts/"' EXIT
if [[ $RUNNER_OS == Linux ]]; then
  # The Linux rehearsal uses fixture editor paths in place of Launch Services.
  sed -i 's/!cfg!(target_os = "macos")/false/g' crates/client/src/editors.rs features/files/src/menu.rs
else
  export CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0
fi
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
rustup toolchain install 1.100.1 --profile minimal --component clippy,rustfmt
bash scripts/rune.sh
cargo fmt --all --check
cargo build --locked -p vibest-desktop
cargo build --locked --manifest-path "$HOME"/.cargo/git/checkouts/rune-*/591bc51/Cargo.toml --target-dir "$HOME/files-cli" -p rune-cli
if [[ $RUNNER_OS == Linux ]]; then
  xvfb-run -a python3 ../../walk.py
else
  python3 ../../walk.py
fi
