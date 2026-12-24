# Vibest desktop on Rune

The native macOS client drawn with [Rune](https://github.com/anomalyco/rune). It is being built beside
[the present client](../../apps/vibest-desktop) and replaces it once it does everything that one does. [AGENTS.md](AGENTS.md)
has the layers and the rules.

It needs macOS 13 or later, Xcode or its Command Line Tools, and the Rust version in `rust-toolchain.toml`, which rustup
installs by itself. In this folder:

```sh
cargo run
cargo run -- --fixture ../state/fixtures/focus.json                      # without a vibestd
cargo run -- --fixture ../state/fixtures/focus.json --snap window.png    # a picture, without a window
cargo test --workspace
```

`cargo run -- --help` lists what else Rune can do without a window: scenes, scripts and videos.

Most of the code is copied from OpenCode's desktop app and herdr-app. Each copied file names its source, and
[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES) has the licences.
