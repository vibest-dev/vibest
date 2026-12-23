# @vibest/verify

See the [testing rules](../../.agents/rules/testing.md) for when to use this private runner. It checks installed
copies of Vibest. It does not publish anything or assess capability text; the
[verification skill](../../.agents/skills/verify-features/SKILL.md) maps results to capabilities.

```sh
pnpm verify                      # default stages and install checks
pnpm verify server integration   # select E2E areas or give individual check IDs
pnpm verify --no-cache           # bypass caches for the selected tasks and checks
pnpm verify --elsewhere RX1      # report a check as not run
pnpm verify --keep-archive <dir> # keep the archive used for the curl install
pnpm verify --packs <dir>        # keep npm tarballs or reuse those already in the directory
```

By default the runner builds, typechecks and tests before packing. Giving areas or IDs skips typecheck and test.
See the [catalogue](../../e2e/src/catalog.ts) for areas and `bun e2e/src/main.ts --list` for checks.

The two paths use temporary installs and run in parallel:

- **curl** installs this platform's archive with `install.sh` and a local release feed.
- **npm** installs the CLI and this platform's binary package from tarballs.

The [runner](src/verify.ts) selects the default npm checks (`NPM_CHECKS`) and excludes npm-only checks
(`NPM_ONLY`) from curl. The workflows also report [deferred checks](../../.github/e2e-elsewhere).
Both legs run E2E in strict mode: a skipped check fails. A failed E2E leg does not stop the other leg;
the runner reports failed legs at the end.

`bun tools/verify/src/release-artifacts.ts <version> --from <dir>` is the Release workflow's check before Publish, on
the combined tarballs assembled from all six native platform builds; it packs nothing. It checks `<dir>` holds exactly
one tarball of each published package, that each holds what its package.json declares (files, bin, main, exports, `os`,
`cpu`, `libc`, the harness plugins) and `<version>`, installs `@vibest/cli` with this platform's binary package from
them into an empty npm prefix and checks that `vibest --version` prints `<version>`. It writes `publish-order`
(dependencies first), which the publish job publishes in that order, or checks an existing one. No harness, no model.
With `--libraries` it checks only the `@vibest/schema` and `@vibest/plugin` tarballs and installs nothing; CI runs that
on each pull request.
