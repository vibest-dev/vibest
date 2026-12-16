# Release

1. **The version committed on `main` is the release.** Only `packages/cli/package.json`, `packages/plugin/package.json` and `packages/schema/package.json`
   carry it, all the same. The root and every private package, including apps, harnesses and tools, have no `version`.
   The six platform packages are generated at pack time with the CLI version; they are not committed. There is no separate
   development version. Bump the three published manifests together, then merge that commit to `main` before publishing.
   The `0.0.3` triple is that backfill.

   `pnpm exec bumpp packages/cli/package.json packages/plugin/package.json packages/schema/package.json --release <x.y.z|x.y.z-beta.n> --no-commit --no-tag --no-push --yes`

   Running it again on that version changes nothing. bumpp does not tag, push, or commit. The release version is
   `packages/cli/package.json`; the plan refuses a plugin or schema version that differs. The workflow does not choose, write, or
   commit a version, and it never force-pushes or rewrites a release tag. `-f version=`, when passed, must equal the CLI
   version; with no version input the committed one is used. `x.y.z-beta.n` is a beta and `x.y.z` is stable, so a build
   from `main` follows the channel of the version it carries. A newer version sorts after every release before it, so
   `vibest upgrade` does not offer a downgrade. Two builds of one version do not tell each other apart.

2. **The Release workflow** (`.github/workflows/release.yml`) is the only way to release, started by the owner on
   `main` from the Actions page or with `gh workflow run release.yml -R vibest-dev/vibest --ref main`. It releases one
   known-good commit of `main` (`-f commit=<sha>`, an ancestor of `main`; without it, the head of `main`). The version
   is the one in that commit's `packages/cli/package.json`, which `packages/plugin/package.json` and `packages/schema/package.json` must match. `-f version=<x.y.z-beta.n|x.y.z>`, when passed, must be that
   version. A stable release needs notes (`-f release_notes=<markdown>`
   or a CHANGELOG.md section `## <version>`). The workflow's jobs are the procedure: they run the whole of
   `pnpm verify --no-cache` on that commit (its E2E suites name every area exactly once, `e2e/test/suites.test.ts`), wait
   for the owner's approval (environment `release`), and only then tag that commit and publish exactly the files verify
   checked. Nothing is rebuilt or repacked after verify. Registry reads can lag a publish: never verify a new tarball
   by reading it back. Only the Public Beta alias step reads dist-tags after publishing, before it moves `beta`.

   After the GitHub Release, the publish job puts that release's layout archive into
   [vibest-dev/vibest-herdr-app-layout](https://github.com/vibest-dev/vibest-herdr-app-layout) (what herdr.dev installs):
   one commit `vibest <version>` tagged `v<version>`, pushed to its `main` with the deploy key
   `HERDR_APP_LAYOUT_DEPLOY_KEY`, a secret of the `release` environment. RECIPE.md and preview.png there are kept.

   There is no local release or publish path: nobody tags or publishes from a machine.

3. Within one run, the publish job tries each npm package up to four times, pausing 30 s, 60 s and 120 s between
   attempts, when npm fails for a transient reason (a transparency-log error such as `TLOG_CREATE_ENTRY_ERROR`, a 5xx,
   a network error, or "cannot publish over the previously published version", which a publish that reached the
   registry but reported an error causes); every attempt first keeps a package already on npm with this tarball. Any
   other failure (authentication, a 4xx, a different tarball on npm) fails at once.
   `-f provenance=false` publishes through trusted publishing without a provenance attestation, for when the
   transparency log is down: npm then contacts no transparency log (an explicit `--provenance=false` turns off the
   provenance trusted publishing adds by default), and the run summary says so. Everything else is the same.
   A release that stopped partway is finished by re-running the failed publish job of the same run
   ("Re-run failed jobs"). It keeps a tag already on that commit, each package already
   on npm with the same tarball integrity, and a published GitHub Release whose tag and assets match the checked files. Anything
   else (a tag on another commit, a different tarball, a different or extra asset) fails the job. Never start a new run
   to finish a release: it builds new bytes, and it refuses a version that is already tagged or on npm. Changed code
   needs a new version.

   During Public Beta, a failed alias step leaves the GitHub Release and npm packages available. A successful publish
   is enough to point `beta` at that version; the step does not read `latest` back. Re-run the failed job of the same
   run to finish a missing permission. It keeps matching aliases. On a re-run, a newer release tag or a newer `beta`
   refuses the alias.

4. The version decides the channel: `x.y.z-beta.n` is a beta, a plain `x.y.z` is
   stable, and the workflow refuses any other shape. During **Public Beta**, a plain version uses the stable channel:
   publish each checked tarball once under npm's `latest`, publish the regular GitHub Release marked Latest, then point
   npm's `beta` at the same version for every package in `publish-order`. A prerelease goes only to npm's `beta`
   (never moving `latest`) and is a GitHub prerelease. `install.sh` installs the newest stable (Latest)
   and fails, naming `--beta`, when there is none; `install.sh --beta` installs the newest release of either channel,
   read from the release list (`releases.atom`). `vibest upgrade` follows the channel of the installed version: a stable
   updates to the newest stable only, a beta to the newest release of either
   channel, so a beta user moves to a stable once it is newer. An npm install
   reads the same from `@vibest/cli`'s dist-tags (`latest` for stable, the newer of `latest` and `beta` for either
   channel). Both channels stay in this same workflow file: npm trusted publishing binds each package to one workflow
   file name, `release.yml`, so the file is never renamed.
5. **Bugs are fixed on `main` and rolled forward.** There are no release branches: a bug found in a release is fixed on
   `main` like any change, and a new release ships it, cut from a known-good commit of `main` that contains the fix. A
   released version is never rebuilt, re-tagged or patched in place.
6. Agents may prepare a release (fixes, the changelog) and start a run when the owner asks, and may run it
   with `-f dry_run=true` (every gate, then stop: nothing tagged or published) on any branch; a dry run only warns when
   the version is already released. Agents never approve the `release` environment, push `v*` tags, or publish to npm
   themselves.
7. Only the owner's runs do anything: anyone else's run is skipped.
8. A new workspace package is private and has no `version`. Only `@vibest/cli`, `@vibest/plugin` and `@vibest/schema` are versioned, and a
   release publishes the CLI version. The six `@vibest/cli-<target>` packages are produced by `packages/cli/script/pack.ts`.
9. The gate is `pnpm verify` as it is: the workflow runs its stages (`--stage`, `--leg`, areas) in parallel jobs and
   replaces no part of it with other commands. Every stage, every leg and every area must run: a new area goes into
   a suite of the matrix in `.github/workflows/e2e.yml`, which release.yml and ci.yml started by hand both call (e2e/test/suites.test.ts). A part the runner cannot run fails the run; fix the runner or verify, never narrow the gate.

## Owner checklist

Settings the workflow needs and cannot set itself. Check them before the first release and after any change:

- [ ] Environment `release`: required reviewer the owner; "Prevent self-review" off (the owner both starts and approves
      the run); deployment branches: selected, `main` only; "Allow administrators to bypass" off.
- [ ] Immutable releases on (Settings, General, Releases): a published release's tag and assets cannot change, and the
      release gets an attestation. Drafts stay editable, which recovery relies on.
- [ ] In each package's npm settings, check the GitHub Actions trusted publisher for repository `vibest-dev/vibest`,
      workflow `release.yml`, environment `release`. Enable **Allow npm publish** and **Allow npm dist-tag** on that
      same configuration. [Dist-tag access](https://docs.npmjs.com/trusted-publishers/#managing-dist-tags-with-trusted-publishing)
      is off by default. Publish permission or permission on a different workflow does not grant it. A dry run skips
      publishing and cannot confirm either permission.

      Check all nine, for both npm publish and dist-tag: `@vibest/cli`, `@vibest/plugin`, `@vibest/schema`,
      `@vibest/cli-darwin-arm64`, `@vibest/cli-darwin-x64`, `@vibest/cli-linux-arm64`,
      `@vibest/cli-linux-arm64-musl`, `@vibest/cli-linux-x64` and `@vibest/cli-linux-x64-musl`.
      Create new package names before configuring trust. Each package.json `repository.url` is
      `git+https://github.com/vibest-dev/vibest.git`, which provenance requires.

- [ ] Repository vibest-dev/vibest-herdr-app-layout: a deploy key with write access, its private key stored as the
      secret `HERDR_APP_LAYOUT_DEPLOY_KEY` of the environment `release`.
- [ ] Once a release has published with OIDC: revoke any npm token that could publish these packages.
- [ ] The publish job pins Node 26.15.0 and checks its bundled npm 11.21.3. OIDC dist-tags require npm 11.21.0 or
      later on npm 11, or 12.2.0 or later on npm 12.
- [ ] No deploy key, no `RELEASE_PUSH_KEY` secret and no DeployKey bypass on "CI required on main": the workflow never
      pushes to `main`.

Status: in force.
