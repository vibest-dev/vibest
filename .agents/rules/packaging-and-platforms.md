# Packaging, AoT, and Platforms

1. **[Bun AoT, Reproducible Builds, and Untrusted-CWD Safety](../../docs/design/distribution.md)**
2. **Zero-`postinstall` POSIX npm wrapper**:
   - [PLATFORM_TARGETS](../../packages/cli/script/platform-target.ts) defines the six Unix targets. Generate the `@vibest/cli-<target>` packages at pack time with `libc` on Linux. Their names must match one-to-one with the wrapper's `optionalDependencies`.
   - `@vibest/cli`'s npm README is the root `README.md`, copied by `pack.ts` with its relative links and images made absolute. Do not keep a second copy.
3. **Published Package Boundary**:
   - Only `@vibest/cli`, its generated platform packages, `@vibest/plugin` and `@vibest/schema` are published. Keep the root and all other workspaces, including new ones, `"private": true` with no `version`. See [release](release.md) for versioning and [release-artifacts.ts](../../tools/verify/src/release-artifacts.ts) for the package checks.
   - `@vibest/schema` and `@vibest/plugin` build JavaScript and normalized declarations once in `dist/library` using `@vibest/library`. `pack:npm` stages only the indexed build files under the published `dist/`, plus package metadata and the workspace `NOTICE`. It replaces `dist/npm` on every run because restoring tarballs over an older version would leave both versions in the directory. Source dependencies stay `workspace:*` and `catalog:`; `pnpm pack` records the exact version. The published schema entry is `.` only: `Session`, `PluginContext`, `Generate` (the types of a decision call), and the public event types `PublicEventOf` and `PublicEventType`. Plugin depends on that package and peers the exact `effect` version. Its published entry is `.`. The plugin host, builtins, testing entry and fakes are not published. `@opencode/schema` is a devDependency of `@vibest/schema`: only workspace `provider.ts` imports it, and the published schema entry does not, so a consumer install does not fetch it or its Effect 4.1.0. `generate-public.ts` therefore writes out the decision request and answer; the plugin adapter does not typecheck when they no longer fit `@opencode/schema`.
4. **Workspace dependencies**:
   - Declare each workspace dependency in the consumer's `package.json` with `workspace:*`. Use the package's exported
     entries or commands, never a relative path into another package. This applies to tests, fixtures, scripts and
     configuration too. Keep shared code below its consumers in the [dependency graph](../../docs/design/architecture.md#2-layers).
     Enforce package boundaries with tooling.
   - Pin `@opencode/*` in the [workspace catalog](../../pnpm-workspace.yaml); consumers use `catalog:`.
5. **TypeScript**: Keep `typescript` and `tsrs` as root-only devDependencies. Run routine typechecks with `tsrs`; do not
   duplicate them with `tsc`. Inherit shared compiler options by package name from the private
   [`@vibest/typescript`](../../tools/typescript/package.json) workspace. A package has `tsconfig.json`, `tsconfig.build.json`
   when it builds, and `tsconfig.check.json` only when it needs one.
6. **Root**: keep the toolchain, shared configuration and thin script entry points at the root, not implementation code.
   Shared tooling and its standard tasks live in private workspaces.

Status: in force.
