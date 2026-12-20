# Bun Runtime Boundary

Bun is used only as:

1. The test runner.
2. The standalone AOT native binary compiler (`compile.aot: true`, `compile.aotAllowCodeFromDisk: true`, built natively per target).
3. The runtime of the compiled `vibestd` server, whose composition root and Bun adapters live in `packages/cli/src/vibestd` ([distribution.md](../../docs/design/distribution.md)).
4. The runtime of repository scripts (`bun script/…`, `bun e2e/src/main.ts`, `bun tools/…`).

Business code has zero intrusion from proprietary Bun APIs:

- Bun imports and `Bun.*` APIs belong in `platform/` directories, build scripts and `bun.ts` / `*.bun.ts` adapters; everywhere else code uses standard Node.js / Web / POSIX APIs.
- Commands built for agents or prompt text (`VibestCommand`) may use PATH lookup or an absolute binary path, but must never leak internal compiled packaging paths such as `/$bunfs/`.
- Bun keeps a TTY stdin that was read referenced after the stream ends or `pause()`, so the platform's Stdio unrefs stdin when a read finishes; otherwise `vibest` would not exit after a `[y/N]` answer.
