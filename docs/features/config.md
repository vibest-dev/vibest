# vibest.json

`~/.vibest/vibest.json` holds the user's settings. It is JSON with comments and trailing commas allowed. vibestd reads it
when a setting is used and watches it, so an edit applies without a restart, except for `relays`. A bad key is one problem shown by
`vibest doctor`; that key is not applied and its last valid value stays in effect, and an unknown key is named and
ignored. Each capability below says what it is and when it counts as working.

## CFG1. Keys

| Key                    | What it sets                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins`              | Plugins to load: paths (`./`, `../`, `/`, `file://`), opt-in builtin ids (`vibest.`), or `-<id>` to remove one ([plugins.md](plugins.md)) |
| `concurrency`          | Limits on how many sessions run at once, such as `[{ "max": 4 }]`                                                                         |
| `defaultVibestHarness` | The harness a new root session (bare `vibest`) uses when none is given; a child keeps its parent's                                        |
| `defaultVibestRuntime` | The terminal runtime bare `vibest` uses when none is given and none is detected                                                           |
| `defaultVibestAgent`   | The agent a new root session (bare `vibest`) runs as, preselected in its picker (default `general`); `vibest run` starts `general`        |
| `providers`            | Model providers, keyed by provider id ([providers.md](providers.md))                                                                      |
| `codemode`             | CodeMode settings: `vibest` lists the vibest operations it offers ([codemode.md](codemode.md))                                            |
| `worktree`             | Where vibest makes new worktrees (CFG2)                                                                                                   |
| `relays`               | The only iroh relay servers for environments added by code; an edit needs `vibest server restart` ([environments.md](environments.md))    |

The descriptions come from `Config.Info` (`packages/schema/src/config.ts`). Working means each key above takes effect
and a wrong value is reported by `vibest doctor` without stopping the other keys.

## CFG2. Where new worktrees go

`{ "worktree": { "directory": "/Volumes/SSD/vibest-worktrees" } }` puts new worktrees at
`<directory>/<repository>/<4 hex>` instead of `~/.vibest/worktrees/<repository>/<4 hex>`. The directory is absolute,
`~/...` (the user's home), or relative to the project's checkout (the repository, or the `vibest project create` folder).
A change applies to the next `vibest run`; running sessions keep their worktrees. Worktrees under `~/.vibest/worktrees`
and `<directory>/<repository>/<4 hex>` folders count as vibest's (a project's own checkout never does): archive removes them, the Changes picker lists them and Pi does not
ask to trust them. After the setting changes a second time, worktrees under the earlier custom directory count as the
user's.

When the directory does not exist, vibest creates it only if its parent exists; otherwise `vibest run` fails with
`worktree.directory in vibest.json resolves to <path>, which does not exist and cannot be created (is its volume
mounted?)` and does not fall back to `~/.vibest/worktrees`. Working means a run lands in the configured directory
without a restart, archive removes that worktree, and an unmounted volume path refuses the run with that message.

## CFG3. `vibest config`

`vibest config` prints the three defaults of a bare `vibest`, one per line by their `vibest.json` keys: `defaultVibestAgent`, `defaultVibestHarness` and `defaultVibestRuntime`, each with its value,
under a line naming the file they are kept in.
An unset agent shows `general (default)`, which is what a new session then runs as; an unset harness or runtime shows `not set`. The last
line says how to change one. It reads the file and does not start vibestd.

```text
Defaults (~/.vibest/vibest.json):
defaultVibestAgent    general (default)
defaultVibestHarness  claude
defaultVibestRuntime  not set
Set one: vibest config set <key> <value>
```

`vibest config set <key> <value>` sets one of them (`defaultVibestAgent`, `defaultVibestHarness`, `defaultVibestRuntime`) and keeps
every other key. It asks nothing, so it works without a terminal and outside a git repository, for a user or an agent. It refuses
another key, and a value that is not a known agent, harness or runtime, listing the valid ones; a known harness or runtime that is
not installed is accepted. A file with comments is refused and left as it is. Working means each key is saved beside the
others and each refusal changes nothing.
