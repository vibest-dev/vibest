# Acceptance slots

Simulated-user acceptance drives an isolated herdr-app and the vibest CLI as a person would. Seed a fresh slot for
each check and remove it when the check ends. The CLI recipe builds the starting data, then the check creates only
the live things it needs. Never pre-seed the result a check is testing.

## Commands

Build first (`pnpm install && pnpm build`; the slot copies `packages/cli/dist` and the herdr-app layout from
`apps/vibest-herdr-app-layout/dist`). A slot name is 1 to 16 of `a-z`, `0-9` and `-`.

```sh
bun acceptance/src/main.ts seed <slot>             # create a fresh work/ and stopped baseline for this check
bun acceptance/src/main.ts start <slot> [--app]    # hc core and vibestd; --app also opens herdr-app
bun acceptance/src/main.ts exec <slot> <dir> <command…>   # run a command in work/<dir> with the slot's environment only
bun acceptance/src/main.ts remove <slot>           # stop the slot and delete /tmp/dg/<slot>
bun acceptance/src/main.ts stop <slot>             # stop the slot but keep its files
bun acceptance/src/main.ts restore <slot>          # stop the slot and reset work/ to the baseline
```

Seeding an existing name stops that slot and replaces its entire directory, including the old baseline and any work
since the last restore. Use a different name to keep a run. `stop` (also used by `seed`, `restore` and `remove`) ends
only the processes the slot started: herdr-app, vibestd and the hc core with everything under them. If another process
holds a file in `work/`, such as a person's shell, it lists the process and refuses. `exec` refuses a directory outside
`work/`.

## The slot

Slot state lives under `/tmp/dg/<slot>/work`, and `exec`, `start` and the recipe give every process only the slot's
environment, nothing inherited from the caller: `HOME` and `ZDOTDIR` (`work/home`), `TMPDIR`, `XDG_CONFIG_HOME`,
`XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME`, `XDG_RUNTIME_DIR`, `VIBEST_HOME` (`work/vibest`), `HERDR_APP_HOME`
(`work/herdr-app`), `HC_SOCKET` (`work/run/hc.sock`) and `PI_CODING_AGENT_DIR` (`work/pi`). `PATH` is the built
vibest first, then the directories of `hc`, `pi`, `grok`, `herdr-app`, `git` and `node`, then the system's. Herdr's
release, telemetry and feedback URLs and the npm registry point at an unreachable loopback port. No owner file,
credential, login or session id reaches the slot.

`vibest.json` keeps Pi (the default) and Grok Build and the hc runtime; the other harnesses and runtimes are off.
herdr-app opens on the vibest layout with its welcome skipped. On the first `start --app` after a restore, the slot
lets herdr-app write its platform defaults, then merges the seeded layout's shortcuts into `keys.json` for live reload.

Only Grok Build's unpacked runtime is shared. In both `work/` and `baseline/`, `home/.grok/runtime` links to
`/tmp/dg/.grok-runtime`. Grok populates that cache on first use. Its settings, logs and sign-in state stay in each
slot. The seed recipe disables Grok during vibestd startup so model discovery cannot write to the cache. After
shutdown it enables Grok and creates the link. Seed and restore copy the link, never its target. `remove` deletes the
slot directory without following links, so the cache survives. **Seed older slots again** before restoring them.

## The baseline

`seed` builds, in this order: two fixture repositories with their own Git metadata and no remote (`repos/shop`,
`repos/docs`); `vibest project add` in each; issues in every status (shop: todo, in_progress, in_review, blocked, done,
backlog, canceled; docs: todo, in_progress); one static attention item, `Review docs` on docs I-2, opened outside any
session (it can be shown and dismissed, not replied to); and the history of one Pi root session in shop on hc that
answered one message from a loopback fake model and was stopped. It then stops every process it started, checkpoints
`vibest.db` and copies `work/` to `baseline/`, leaving out `vibestd.json`, the socket, `run/`, `tmp/` and hc's
terminal state.

The empty `vibest.db-wal` and its `vibest.db-shm` stay in the baseline: vibestd checks the schema through a read-only
connection, which cannot open a WAL database whose `-shm` file is missing.

Restore puts the copy back at the same paths (copy-on-write: `cp -c` on macOS, `--reflink=auto` elsewhere). Seed again
after a new build, a schema or layout change, or a change to the recipe.

## In a check

1. `seed`, then `start` (`--app` for a GUI check). Bind the GUI driver to the pid in `work/run/herdr-app.pid` and
   its window, never to an app found by name.
2. Wait for the expected CLI listings (`exec <slot> repos/shop vibest issue ls`) and the expected window state.
3. Create what the check needs live, for example a worker on an issue; let vibest allocate its worktree and terminal
   and use the ids it returns. A check written in Bun calls `new Slot(name).liveModel()` for a loopback fake model on a
   new port; it rewrites the Pi profile and must stay running while the check does.
4. Replay the behavior under test. Run `remove` when done, even if the check failed.

Measured on an M-series Mac (2026-12-16): `du -sh` reported 21 MB for a restored slot (baseline and work together)
and 351 MB for the shared Grok runtime. `start` took about 0.55 s; `stop` 0.65 to 0.85 s; herdr-app showed both projects
within 8 s of `start --app`.
