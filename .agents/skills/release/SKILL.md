---
name: release
description: Cut a vibest release when the owner types /release beta or /release patch - bump the version, open the version PR, start the Release workflow on main once it merges, and hand the release environment approval to the owner. Also covers dry runs, finishing a failed publish and the owner's GitHub and npm settings.
argument-hint: "beta | patch"
disable-model-invocation: true
---

# Release

Run this only when the owner typed `/release <beta|patch>` (Claude Code: `/release`; Pi: `/skill:release`), never on
your own. The argument is: $ARGUMENTS (in Pi it is the text after these instructions). Anything other than `beta` or
`patch` stops here and asks the owner.

The constraints are in [`.agents/rules/release.md`](../../rules/release.md). Agents may prepare a release (fixes, the
changelog) and start a run when the owner asks, and may run it with `-f dry_run=true` on any branch. Agents never approve
the `release` environment, push `v*` tags, or publish to npm. Only the owner's runs do anything: anyone else's run is
skipped.

## 1. Compute the version

Read `version` in `packages/cli/package.json` on the current `main` (`git fetch vibest-dev main`, then
`git show FETCH_HEAD:packages/cli/package.json`):

| Current        | `/release beta`                                      | `/release patch`                   |
| -------------- | ---------------------------------------------------- | ---------------------------------- |
| `x.y.z-beta.n` | `x.y.z-beta.<n+1>` (`0.0.4-beta.4` → `0.0.4-beta.5`) | `x.y.z` (`0.0.4-beta.4` → `0.0.4`) |
| `x.y.z`        | `x.y.<z+1>-beta.1` (`0.0.3` → `0.0.4-beta.1`)        | `x.y.<z+1>` (`0.0.3` → `0.0.4`)    |

The first beta after a stable is `beta.1`, not `beta.0`. Pass the computed version to bumpp exactly.

## 2. The version PR

First run the end-to-end suites on the commit to be released, since pull requests do not run them, and go on when they pass:
`gh workflow run ci.yml -R vibest-dev/vibest --ref main`.

On a branch `chore/version-<version>` from `main`, run `pnpm bump <version>` from the repository root.

- It runs bumpp in recursive mode: every workspace `package.json` that has a `version` field gets `<version>`
  (`packages/cli`, `packages/plugin` and `packages/schema`); the rest have none and are skipped. Running it again on that version changes nothing. It does not tag, push, or commit.
- The release version is `packages/cli/package.json`; the plan refuses a plugin or schema version that differs.
- `x.y.z-beta.n` is a beta and `x.y.z` is stable; the workflow refuses any other shape. A build from `main` follows the
  channel of the version it carries.
- A newer version sorts after every release before it, so `vibest upgrade` does not offer a downgrade. Two builds of one
  version do not tell each other apart.
- A stable release needs notes: `-f release_notes=<markdown>` or a CHANGELOG.md section `## <version>`. For
  `/release patch`, add that section to `CHANGELOG.md` in the same commit, as below. A beta's notes are optional.

The notes (`<last>` is the last stable version):

1. Give every pull request merged since `v<last>` one label:
   - `internal`: the title starts with chore, ci, test, refactor, build or docs, or a user of the released program cannot
     notice the change.
   - `desktop`: it changes only `packages/desktop` and its docs. The desktop client is not released yet.
   - `enhancement`: something new. `bug`: everything else.

   The first command lists those without a label and the folders they changed, the second sets a label:

   ```sh
   gh pr list -R vibest-dev/vibest --state merged --base main -L 200 \
     --search "merged:>$(gh release view v<last> -R vibest-dev/vibest --json createdAt --jq .createdAt) -label:internal -label:desktop -label:enhancement -label:bug" \
     --json number,title,files --jq '.[] | "#\(.number) \(.title): \([.files[].path | split("/")[:2] | join("/")] | unique | join(" "))"'
   gh pr edit <number> -R vibest-dev/vibest --add-label <label>
   ```

   The list is made of the titles: change one that does not read like a line for a user with
   `gh pr edit <number> -R vibest-dev/vibest --title '<title>'`.

2. Get the list. `<commit>` is the head of `main`; GitHub reads
   [`.github/release.yml`](../../../.github/release.yml) from it. The call writes nothing on GitHub. The second line cuts each
   entry down to its title and number:

   ```sh
   gh api -X POST repos/vibest-dev/vibest/releases/generate-notes -f tag_name=v<version> -f target_commitish=<commit> -f previous_tag_name=v<last> --jq .body |
     perl -ne 's/ by @\S+ in \S+\/(\d+)$/ (#$1)/; s/ \(I-[^)]*\)//; s/^\* (?:[a-z]+(?:\([^)]*\))?!?: )?(.)/- \u$1/; s/^### (.*)/\n**$1**\n/; s/^\*\*Full Changelog\*\*/Full diff/; print unless /^(## |<!--)/'
   ```

3. Write the section `## <version>` in `CHANGELOG.md`, in the form of 0.0.8: `### Highlights` with at most five points written by
   hand, `### Breaking changes` when there are any, `### Changelog` with the list.

Commit `chore: version <version>`, push, and open the PR against `main`. The owner reads the highlights before it is merged.
Wait until it is merged; the version must be on `main` before the release starts.

## 3. Start the Release workflow

Once the version PR is merged, start the workflow on `main` at the merge commit:

`gh workflow run release.yml -R vibest-dev/vibest --ref main -f commit=<merge sha> -f version=<version>`

The full input list (the owner can also start it from the Actions page):

`gh workflow run release.yml -R vibest-dev/vibest --ref main [-f commit=<sha>] [-f version=<x.y.z-beta.n|x.y.z>] [-f release_notes=<markdown>] [-f provenance=false] [-f dry_run=true]`

- `commit`: the known-good commit of `main` to release, an ancestor of `main`; without it, the head of `main`. The
  version is the one in that commit's `packages/cli/package.json`, which `packages/plugin/package.json` and
  `packages/schema/package.json` must match.
- `version`: when passed, must equal that CLI version; with no version input the committed one is used. The workflow does
  not choose, write, or commit a version, and it never force-pushes or rewrites a release tag.
- `dry_run=true`: run the release checks, then stop: nothing tagged or published. A dry run only warns when the version is already
  released. It skips publishing and cannot confirm either npm permission.
- `provenance=false`: publishes through trusted publishing without a provenance attestation, for when the transparency
  log is down. npm then contacts no transparency log (an explicit `--provenance=false` turns off the provenance trusted
  publishing adds by default), and the run summary says so. Everything else is the same.

The workflow runs the [release checks](../../rules/release.md) on that commit, waits for the owner's approval
(environment `release`), then tags the commit and publishes the checked files. Nothing is rebuilt or repacked. npm hands
out a large package only minutes after it took it, so the publish job waits, for up to 45 minutes, until all six platform
packages can be downloaded, and only then publishes `@vibest/cli`. Only the Public Beta alias step reads dist-tags after
publishing, before it moves `beta`.

## 4. Hand the approval to the owner

Find the run (`gh run list -R vibest-dev/vibest --workflow release.yml --limit 1`) and tell the owner: the version, the
commit, the run URL, and that the run waits for them to approve the `release` environment once verify passes. Agents
never approve it.

## 5. herdr-app layout publish

See the [layout publication and install guide](../../../apps/vibest-herdr-app-layout/README.md). Publishing to the
layout repository requires `HERDR_APP_LAYOUT_DEPLOY_KEY` in the `release` environment.

## 6. A failed publish

Within one run, the publish job tries each npm package up to four times, pausing 30 s, 60 s and 120 s between attempts,
when npm fails for a transient reason (a transparency-log error such as `TLOG_CREATE_ENTRY_ERROR`, a 5xx, a network error,
or "cannot publish over the previously published version", which a publish that reached the registry but reported an
error causes); every attempt first keeps a package already on npm with this tarball. Any other failure (authentication, a
4xx, a different tarball on npm) fails at once. When npm still does not hand out a platform package after the 45 minutes,
re-run the failed job later, as below.

A release that stopped partway is finished by re-running the failed publish job of the same run ("Re-run failed jobs").
It keeps a tag already on that commit, each package already on npm with the same tarball integrity, and a published GitHub
Release whose tag and assets match the checked files. Anything else (a tag on another commit, a different tarball, a
different or extra asset) fails the job. **Never start a new run to finish a release**: it builds new bytes, and it refuses
a version that is already tagged or on npm. Changed code needs a new version.

## 7. Channels during Public Beta

- A plain `x.y.z` uses the stable channel: each checked tarball is published once under npm's `latest`, the regular
  GitHub Release is published marked Latest, then npm's `beta` points at the same version for every package in
  `publish-order`.
- A prerelease goes only to npm's `beta` (never moving `latest`) and is a GitHub prerelease.
- A failed alias step leaves the GitHub Release and npm packages available. A successful publish is enough to point `beta`
  at that version; the step does not read `latest` back. Re-run the failed job of the same run to finish a missing
  permission. It keeps matching aliases. On a re-run, a newer release tag or a newer `beta` refuses the alias.

What users get: `install.sh` installs the newest stable (Latest) and fails, naming `--beta`, when there is none;
`install.sh --beta` installs the newest release of either channel, read from the release list (`releases.atom`).
`vibest upgrade` follows the channel of the installed version: a stable updates to the newest stable only, a beta to the
newest release of either channel, so a beta user moves to a stable once it is newer. An npm install reads the same from
`@vibest/cli`'s dist-tags (`latest` for stable, the newer of `latest` and `beta` for either channel).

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

## Report

Say what was run (the command and its inputs, or the dry run), the run URL, the commit and version, and where it stopped:
waiting for the owner's approval, published, or failed (the job and its error).
