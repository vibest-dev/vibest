# Vibest desktop

The native macOS client, in Rust on [GPUI](https://crates.io/crates/gpui) and
[gpui-kit](https://crates.io/crates/gpui-kit). It reads the local vibestd through `crates/state`, the Rust port of
`@vibest/state` ([shared fixtures](../../docs/testing/client-state-fixtures.md)), and shows a session's own terminal
through herdr-app's terminal view and herdr-core
([S91](../../docs/features/herdr-core.md#s91-live-terminals-in-the-desktop-app)).

## Build

Needs macOS on Apple silicon or Intel, with:

- Xcode or its Command Line Tools (the Metal compiler, and libclang for the bindings).
- The Rust version in `rust-toolchain.toml`, which rustup installs by itself.
- [Zig](https://ziglang.org/download/) 0.16.0 on `PATH`, or its path in `ZIG`. It builds libghostty-vt, and downloads
  its packages the first time, from GitHub, Codeberg and deps.files.ghostty.org. Where Zig cannot download them, get
  each URL the failed build names with `curl -fLO`, give the file to `zig fetch`, and build again; it takes a few
  rounds, because each build names only what it needs next.
- The Ghostty sources, a submodule only the desktop needs:

```sh
git submodule update --init --depth 1 apps/vibest-desktop/vendor/ghostty
```

Then, in `apps/vibest-desktop`:

```sh
cargo run --release
cargo run -- --fixture ../../packages/state/fixtures/focus.json # without a vibestd
cargo run -- --fixture fixtures/chat.json # the same, with conversations
cargo test --workspace
```

[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES) has the licences of what does not come from crates.io.
