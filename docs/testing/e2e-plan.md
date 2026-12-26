# End-to-end checks

## 1. Isolation

Each check runs in its own [World](../../e2e/src/world.ts): a private temporary directory with its own
`VIBEST_HOME`, scratch repositories and terminal sessions. Never point a check at the user's Vibest home, repositories,
terminals or running servers. Use the World's launch helpers: they supply a dedicated herdr session for an unsplit
launch unless a session or another runtime is specified. Give herdr-core its own socket and XDG directories.
Use local release and registry fixtures for upgrades.

The World is not a sandbox. Checks can inherit the user's `HOME`, shell startup files and Git configuration. The runner
[filters the login environment](../../e2e/src/world/user-env.ts) and uses [shadow settings](../../e2e/src/world/shadow.ts)
for Claude and Pi. Use an isolated home when a check would otherwise change user files. Keep shell history inside the
World and credentials out of commands and evidence. To mask additional values in output and evidence, set
`VIBEST_E2E_ENV` to newline-separated `KEY=VALUE` pairs. Redaction is not a leak check for every secret.

A check that hands vibestd a program through `PATH` also gives it a `SHELL` that only runs `exec env`, as H8 and H23 do: vibestd puts the login shell's `PATH` first.

Close only the processes and terminals the check started. [Track](../../tools/vitest/src/reap.ts) any process that
could outlive it by PID, command and start time. The [runner](../../e2e/src/runner/run.ts) checks for stray terminals,
leftover processes and herdr sessions. After the run it checks selected user settings, shell history for World names
and evidence for the user's model and provider names. The settings check is I6, not a selectable scenario.

## 2. Tiers

- **Gate** (default): checks that need no live model. A check may use a real harness with a scripted model.
- **Agent**: checks that need a live model or a real harness login. Run them only with permission and record the
  evidence. They are never cached.

## 3. Runner

From the repository root, list the [catalog](../../e2e/src/catalog.ts) or run checks against a current build:

```sh
bun e2e/src/main.ts --list
pnpm e2e S10
pnpm e2e --tier gate --shard 1/2 --strict
```

- `--list` prints each check’s ID, area, tier and `covers` as JSON. With no selectors, `pnpm e2e` runs the gate.
- Pass one or more areas or IDs. Exact check IDs and IDs in `covers` select checks regardless of tier. Areas and groups
  of suffixed IDs respect `--tier gate|agent|all`. For example, `S10` also selects variants such as `S10-pi`.
- `--shard i/n` takes every nth selected check starting at i. Worktrees of the same repository share slots and a load
  limit. `--jobs N` runs up to N checks at once without either limit.
- Passing gate checks are [cached](../../e2e/src/runner/cache.ts) across worktrees. `--no-cache` reruns them.
  `--strict` makes a skip fail the run.

## 4. Evidence

Read `report.json` and each check's commands and output under `e2e/evidence/<run>/`. A skip is not a pass. A check that
passes only on the isolated retry still fails the run. Failed checks leave their World for inspection. The runner
[cleans up](../../e2e/src/runner/cleanup.ts) old Worlds on subsequent runs.

For installed builds, [pnpm verify](../../tools/verify/README.md) runs the gate except npm-only checks on the curl
install and [the npm selection](../../tools/verify/src/verify.ts) on the npm install.

## 5. What scripts do not prove

Tools read the [capability headings](../features/) and command examples. People compare the prose with the actual
assertions. An ID in a name or `covers` associates a check with a capability; it does not prove every sentence.
The [coverage register](../../e2e/test/capabilities.test.ts) identifies checks that can be skipped on the gate and
where to look for other evidence, including unit tests. Count only what a passing check observed.

A fixture cannot prove a live service or installer works, and a state projection cannot prove what a person can do in
the interface. Follow the [verification guide](../../.agents/skills/verify-features/SKILL.md) for the remaining steps in
an isolated environment. Record the evidence or mark the behaviour unverified.
