# Release

1. The version committed on `main` is the release. Keep the CLI, plugin and schema manifests at the same version. There is no separate development version.
2. [Generated platform packages](packaging-and-platforms.md) take the CLI version and are never committed.
3. The Release workflow (`.github/workflows/release.yml`) is the only way to release, and the file is never renamed (npm
   trusted publishing binds each package to it). There is no local release or publish path: nobody tags or publishes from
   a machine.
4. **Bugs are fixed on `main` and rolled forward.** There are no release branches. A released version is never rebuilt,
   re-tagged or patched in place; changed code needs a new version.
5. Agents never approve the `release` environment, push `v*` tags, or publish to npm.
6. Follow the [testing rules](testing.md). The [workflow](../../.github/workflows/release.yml) splits verification across jobs and checks the assembled artifacts before publishing. Each new E2E area belongs in one [suite](../../.github/workflows/e2e.yml). Account for [deferred checks](../../.github/e2e-elsewhere); never silently narrow the gate to pass a run.

How to cut a release: the [`release`](../skills/release/SKILL.md) skill.

Status: in force.
