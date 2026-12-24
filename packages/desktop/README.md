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
bash scripts/play.sh                                                     # the scripts of all pages, without a window
```

`cargo run -- --help` lists what else Rune can do without a window: scenes, scripts and videos.

`Vibest.app` is made by Rune's own tool, installed at the revision of `Cargo.toml`; `[package.metadata.rune.bundle]` of
`apps/desktop` says what is in it. It is signed for this computer only:

```sh
cargo install --locked --git https://github.com/anomalyco/rune --rev 591bc516d500b169855c176a50eab40f38c11dec rune-cli
cargo build --locked --profile release-quick
rune bundle -p vibest-desktop --bin-path target/release-quick/vibest-desktop    # target/bundle/Vibest.app
```

Most of the code is copied from OpenCode's desktop app and herdr-app. Each copied file names its source, and
[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES) has the licences.
