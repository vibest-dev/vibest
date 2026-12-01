# Rust Workspace and Boundary

1. **Hybrid Monorepo Layout**: `packages/*` stays pure TypeScript managed by pnpm (`pnpm-workspace.yaml` never includes `crates/*`). `crates/*` is the Cargo workspace rooted at [Cargo.toml](../../Cargo.toml), with the toolchain configured in [rust-toolchain.toml](../../rust-toolchain.toml) and [mise.toml](../../mise.toml). `target/` is ignored by git, oxlint, and oxfmt.
2. **TypeScript vs. Rust Boundary**: Core, `vibestd` server, protocol/schema definitions, and plugins stay in Effect TypeScript. Rust is reserved for latency- or memory-sensitive native helpers such as harness hook transports (`crates/vibest-harness-hook`), connect proxies, and thin CLI hot paths.
3. **Crate Discipline**: Keep hot-path binaries dependency-free (pure `std`) or minimal-dependency so startup stays in the low milliseconds and release binaries stay small. Keep protocol constants aligned with `packages/schema/src/version.ts` (verified by test). Express intent through clear names and small functions rather than code comments (see [no-comments.md](no-comments.md)).
4. **Verification**: Every Rust change must pass `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`, `cargo test --workspace`, and `cargo build --workspace --release` (also exposed as `pnpm run rust:fmt`, `rust:lint`, `rust:test`, `rust:build`). CI enforces the first three in the parallel `rust` job in `.github/workflows/ci.yml`.

Status: in force.
