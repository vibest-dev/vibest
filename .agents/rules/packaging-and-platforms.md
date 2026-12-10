# Packaging, AoT, and Platforms

1. **[Bun AoT, Reproducible Builds, and Untrusted-CWD Safety](../../docs/design/distribution.md)**
2. **Zero-`postinstall` POSIX npm Wrapper and 6-Target Unix Matrix**:
   - The Unix targets are `PLATFORM_TARGETS` (`packages/cli/src/platform-target.ts`), packed by `packages/cli/script/pack.ts` with `libc` on Linux packages; `tools/verify/src/release-artifacts.ts` checks that they go 1:1 into `@vibest/cli`'s `optionalDependencies`.
3. **Published Package Boundary**:
   - Only `@vibest/cli`, its `@vibest/cli-<target>` packages, and `@vibest/plugin` are public npm packages; every other workspace package is `"private": true`. `tools/verify/src/release-artifacts.ts` checks the packed manifests and files.
   - `@vibest/plugin` packs compiled `dist` with `@vibest/schema` inlined (`packages/plugin/script/pack.ts`).

Status: in force.
