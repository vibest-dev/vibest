# Release

1. **The version committed on `main` is the release.** Only `packages/cli/package.json`, `packages/plugin/package.json` and
   `packages/schema/package.json` carry it, all the same. The root and every other workspace package, including apps,
   harnesses and tools, are private and have no `version`; a new workspace package is too. There is no separate
   development version.
2. The six `@vibest/cli-<target>` packages are generated at pack time by `packages/cli/script/pack.ts` with the CLI
   version; they are not committed.
3. The Release workflow (`.github/workflows/release.yml`) is the only way to release, and the file is never renamed (npm
   trusted publishing binds each package to it). There is no local release or publish path: nobody tags or publishes from
   a machine.
4. **Bugs are fixed on `main` and rolled forward.** There are no release branches. A released version is never rebuilt,
   re-tagged or patched in place; changed code needs a new version.
5. Agents never approve the `release` environment, push `v*` tags, or publish to npm.
6. The gate is `pnpm verify` as it is: the workflow runs its stages, legs and areas in parallel jobs and replaces no part
   of it with other commands. A new E2E area goes into a suite of the matrix in `.github/workflows/e2e.yml`
   (`e2e/test/suites.test.ts`). A part the runner cannot run fails the run; fix the runner or verify, never narrow the gate.

How to cut a release: the [`release`](../skills/release/SKILL.md) skill.

Status: in force.
