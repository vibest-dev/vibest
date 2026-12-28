# Vibest desktop on Rune

The native macOS client drawn with [Rune](https://github.com/anomalyco/rune). [AGENTS.md](AGENTS.md) has the layers and
the rules.

The app is made for vibest 0.0.6 or later.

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

`bash scripts/bundle.sh` makes `target/bundle/Vibest.app` with Rune's own tool; `[package.metadata.rune.bundle]` of
`apps/desktop` says what is in it, and `bundle.sh` packages the matching CLI release (`vibest-darwin-arm64.tar.gz`,
`SHA256SUMS`, `install.sh` of the same commit and `version`) in `Contents/Resources/vibest` (from `--vibest <dir>` when
given, else downloaded from GitHub release `v<version>`). Pass `--published` to leave the developer tools (`--scene`,
`--playground`, `--fixture`, `--script`, `--inspect-socket` and stories) out of the built app. "About Vibest" shows the
version of vibest and the commit. GitHub makes one for Apple silicon from every push to `main` or `desktop/rune` that
changes the client, which the run keeps as `Vibest.app` (`.github/workflows/desktop-app.yml`). It has no developer's
signature: when it came with a browser, macOS opens it only after `xattr -dr com.apple.quarantine Vibest.app`.

Most of the code is copied from OpenCode's desktop app and herdr-app. Each copied file names its source, and
[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES) has the licences.
