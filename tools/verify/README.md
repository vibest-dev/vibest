# @vibest/verify

Private workspace package. Not published. `pnpm verify` proves vibest works the way a user gets it; it is the superset
of every other gate.

```sh
pnpm verify          # everything
pnpm verify vibestd integration   # install as a user, then only these areas of E2E checks
pnpm verify --no-cache           # before a release: every check runs, as in the Release workflow
pnpm verify --elsewhere RX1     # leave these checks out, reported as not run (the workflows pass the ids in
                                 # .github/e2e-elsewhere, which says why each is left out)
pnpm verify --keep-archive <dir> # build this platform's release archive into <dir> and keep it: the Release workflow
                                 # publishes the archive the curl install was checked with
pnpm verify --packs <dir>        # empty <dir>: pack this host's CLI packages plus @vibest/schema and
                                 # @vibest/plugin into it once and keep the tarballs; with tarballs in it: pack
                                 # nothing. Either way the npm install takes @vibest/cli and this platform's
                                 # binary package from <dir>, so the Release workflow publishes what it checked
```

verify is a deterministic program: CI runs it and it passes or fails. It does not read the capability docs in
`docs/features/`; an agent does, with the `verify-features` skill (`.agents/skills/verify-features/SKILL.md`), and uses
verify's results as evidence.

A failed build, typecheck, test, pack or install stops the run; a failed E2E leg does not stop the other leg, and the
run fails at the end naming each failed leg:

1. Run the selected gates in order: `build`, `typecheck`, `test`. Giving areas or ids skips typecheck and test.
   Tests and packing can both rebuild `dist/library`, so packing waits for the gates even when `build` is omitted.
   With `--no-cache`, packing reuses a successful build from this run. The two install paths run in parallel in
   temporary directories:
   - **curl**: this platform's release archive (`script/build-archive.ts`), installed by `install.sh` run as
     `curl … | sh` with its internal arguments: `--from` the archive's folder, `--root` the temp directory, and `--releases`
     a `file://` stand-in that names this checkout's version as the latest, so the install's update check and
     `vibest upgrade` never reach GitHub.
   - **npm**: `pnpm pack` of `@vibest/cli` and this platform's binary package, then `npm install` of both tarballs.
2. Both installs at the same time, `e2e --strict` with `VIBEST_E2E_METHOD` (`curl` or `npm`) and
   `VIBEST_E2E_INSTALL`: every check drives the installed `vibest` on `PATH` and the plugins it ships, with real herdr
   and real harnesses; a skipped check fails. The curl install runs the whole gate. The npm install holds the same
   binary bytes, so it runs only the checks whose behaviour depends on how vibest is installed and launched
   (`NPM_CHECKS` in `src/verify.ts`: the vibestd start D1, harness and plugin lookup H1, H8, I1, I2, I3, I7, I9, I11,
   a root session typed into a terminal S10-launch, `vibest upgrade` U1, U2, U12); with areas or ids
   given, both installs run those. Checks whose key is unchanged are cache hits (docs/testing/e2e-plan.md §3).
3. Prints `verify: passed.` when every leg passed.

Areas: `vibestd`, `project`, `plugins`, `harness`, `integration`, `update`, `start`, `inbox`, `exits`, `restart`, `hc`,
`sessions`, `delivery`, `routing`, `entry`, `machines`, `terminal-status`; or check ids.

Nothing is published: no GitHub Release, no npm package, nothing in `~/.local`.

`bun tools/verify/src/release-artifacts.ts <version> --from <dir>` is the Release workflow's check before Publish, on
the combined tarballs assembled from all six native platform builds; it packs nothing. It checks `<dir>` holds exactly
one tarball of each published package, that each holds what its package.json declares (files, bin, main, exports, `os`,
`cpu`, `libc`, the harness plugins) and `<version>`, installs `@vibest/cli` with this platform's binary package from
them into an empty npm prefix and checks that `vibest --version` prints `<version>`. It writes `publish-order`
(dependencies first), which the publish job publishes in that order, or checks an existing one. No harness, no model.
With `--libraries` it checks only the `@vibest/schema` and `@vibest/plugin` tarballs and installs nothing; CI runs that
on each pull request. With `--platform <target>` it checks one `@vibest/cli-<target>` tarball without installing or
writing `publish-order`; each native platform build job in the Release workflow runs that before uploading.
