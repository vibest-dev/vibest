# vibest.json

`~/.vibest/vibest.json` accepts comments and trailing commas. Vibest reads settings when needed and watches for edits.
`vibest doctor` names unknown keys and invalid values. An unknown key is ignored. An invalid setting keeps its last
valid value, with three exceptions: [provider errors](providers.md) can block decisions, invalid relays prevent a
new iroh endpoint from opening, and an invalid `search` switches the search off. A missing file means no settings.

## CFG1. Keys

| Key                    | What it sets                                                                                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins`              | Plugins to load: paths (`./`, `../`, `/`, `file://`), opt-in builtin ids (`vibest.`), or `-<id>` to remove one ([plugins.md](plugins.md))     |
| `concurrency`          | Limits child starts, counting root sessions too, e.g. `[{ "max": 4 }]` ([S9](sessions.md#s9-a-limit-on-running-harnesses))                    |
| `defaultVibestHarness` | Fallback for a new root session after flags, the agent definition and plugins ([H7](harnesses.md#h7-there-is-no-built-in-default-harness))    |
| `defaultVibestRuntime` | The terminal runtime bare `vibest` uses when none is given and none is detected                                                               |
| `defaultVibestAgent`   | Agent for a new root session. When unset, an interactive terminal asks each time ([S69](entry.md#s69-the-first-run-asks-only-what-it-needs)). |
| `providers`            | Model providers, keyed by provider id ([providers.md](providers.md))                                                                          |
| `codemode`             | CodeMode settings: `vibest` lists the vibest operations it offers ([codemode.md](codemode.md))                                                |
| `worktree`             | Where vibest makes new worktrees (CFG2)                                                                                                       |
| `search`               | `false` switches the [search](sessions.md#s99-search-what-was-said-in-sessions) off and removes its copy, after `vibest server restart`       |
| `relays`               | Allowed iroh relays. Restart an active endpoint with `vibest server restart` after editing ([environments.md](environments.md)).              |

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
An unset one shows `not set`. The last line says how to change one. It reads the file and does not start vibestd.

```text
Defaults (~/.vibest/vibest.json):
defaultVibestAgent    not set
defaultVibestHarness  claude
defaultVibestRuntime  not set
Set one: vibest config set <key> <value>
```

`vibest config set <key> <value>` sets one of them (`defaultVibestAgent`, `defaultVibestHarness`, `defaultVibestRuntime`) and keeps
every other key. It asks nothing, so it works without a terminal and outside a git repository, for a user or an agent. It refuses
another key, and a value that is not a known agent, harness or runtime, listing the valid ones; a known harness or runtime that is
not installed is accepted. A file with comments is refused and left as it is. Working means each key is saved beside the
others and each refusal changes nothing.
