# Packaging, AoT, and Platforms

1. **[Bun AoT, Reproducible Builds, and Untrusted-CWD Safety](../../docs/design/distribution.md)**
2. **Zero-`postinstall` POSIX npm Wrapper and 6-Target Unix Matrix**:
   - The Unix targets are `PLATFORM_TARGETS` (`packages/cli/src/platform-target.ts`), packed by `packages/cli/script/pack.ts` with `libc` on Linux packages; `tools/verify/src/release-artifacts.ts` checks that they go 1:1 into `@vibest/cli`'s `optionalDependencies`.
3. **Published Package Boundary**:
   - The public npm packages are `@vibest/cli`, its six `@vibest/cli-<target>` packages, `@vibest/plugin` and `@vibest/schema`. Every other workspace package, including core, server, harnesses, runtimes, util, protocol and client, is `"private": true` and has no `version`. `tools/verify/src/release-artifacts.ts` checks the packed manifests and files.
   - `@vibest/schema` and `@vibest/plugin` build JavaScript and normalized declarations once in `dist/library` using `@vibest/library`. `pack:npm` stages only the indexed build files under the published `dist/`, plus package metadata and the workspace `NOTICE`. It replaces `dist/npm` on every run because restoring tarballs over an older version would leave both versions in the directory. Source dependencies stay `workspace:*` and `catalog:`; `pnpm pack` records the exact version. The published schema entry is `.` only: `Session`, `PluginContext`, and the public event types `PublicEventOf` and `PublicEventType`. Plugin depends on that package and peers the exact `effect` version. Its published entry is `.`. The plugin host, builtins, testing entry and fakes are not published. `@opencode/schema` is a devDependency of `@vibest/schema`: only workspace `provider.ts` imports it, and the published schema entry does not, so a consumer install does not fetch it or its Effect 4.1.0.

Status: in force.
