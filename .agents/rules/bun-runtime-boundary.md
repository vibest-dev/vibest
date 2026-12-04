# Bun Runtime Boundary

The monorepo uses `pnpm` for package management. Bun is used only as:

1. The test runner (Vitest’s JS entry, via `pnpm run test`).
2. The standalone binary compiler (`bun build --compile`).
3. The runtime of the compiled `vibestd` server, behind `packages/platform-bun` ([packaging-and-platforms.md](packaging-and-platforms.md)).
4. The runtime of repository scripts (`bun script/…`, `bun e2e/src/main.ts`, `bun tools/…`).

Business code has zero intrusion from proprietary Bun APIs:

- Bun imports and `Bun.*` APIs belong in `platform/` directories, `packages/platform-bun`, build scripts and `bun.ts` / `*.bun.ts` adapters; everywhere else code uses standard Node.js / Web / POSIX APIs. Scoped `no-restricted-imports` overrides in `.oxlintrc.json` refuse `bun:` and `@effect/(platform|sql-sqlite)-bun` imports in `packages/*/src` and `tools/verify/src` outside those places (a bare `bun` import and test files are left to review); a `Bun.*` global fails the typecheck of the runtime-neutral packages (below), and elsewhere is left to review.
- Commands built for agents or prompt text (`VibestCommand`) may use PATH lookup or an absolute binary path, but must never leak internal compiled packaging paths such as `/$bunfs/`.
- Bun keeps a TTY stdin that was read referenced after the stream ends or `pause()`, so the platform's Stdio unrefs stdin when a read finishes; otherwise `vibest` would not exit after a `[y/N]` answer.
- `packages/core` (and leaf packages like `packages/util`, `packages/schema`, `packages/protocol`, `packages/client` core) typecheck with no runtime's own types: `tools/tsconfig/web-globals.d.ts` declares only the web-standard globals Bun, Node and Deno all provide, so a runtime-specific global fails the typecheck.
