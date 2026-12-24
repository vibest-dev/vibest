# vibest.json

`~/.vibest/vibest.json` accepts comments and trailing commas. Vibest reads settings when needed and watches for edits.
`vibest doctor` names unknown keys and invalid values. An unknown key is ignored. An invalid setting keeps its last
valid value, with two exceptions: [provider errors](providers.md) can block decisions, and invalid relays prevent a
new iroh endpoint from opening. A missing file means no settings.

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
| `worktree`             | Where vibest makes new worktrees (CFG2) and the command it runs in each (CFG4)                                                                |
| `keepAwake`            | `false` lets a Mac go to sleep while agents work (CFG5)                                                                                       |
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

## CFG4. A setup command for new worktrees

`{ "worktree": { "setup": "pnpm install" } }` names one command that runs in each new worktree before its agent starts. It counts
in two files of the same format, and only one of them runs:

- `.vibest/vibest.json` in the project's checkout (the project's folder when it has several repositories) goes first. An empty
  string means no command for this project. Vibest reads only `worktree.setup` there and ignores every other key.
- `~/.vibest/vibest.json` is for every project that names none of its own.

Vibest reads the repository's file from the checkout as it is on disk, not from the new worktree; a session in another environment
uses both files of that environment. Vibest does not ask before it runs a repository's command: the file is already in the
checkout you work in, which Vibest trusts.

The command runs once per worktree with `/bin/sh -c` in the session's directory, after the `.worktreeinclude` files are copied and
when the session has its slot, with vibestd's environment and the PATH agents get. `vibest run` answers before it runs, and
messages sent meanwhile wait for the agent. There is no time limit: `vibest archive` ends it. It does not run for a root session,
with `vibest run --worktree`, or when a session is resumed.

Its output goes to `sessions/<session id>/setup.log` in the project folder. When it exits other than 0, no agent starts, the
worktree stays, and whoever started the session gets a message with the exit code, the command, that file's path and the last
10 lines. A repository's file that cannot be read, or a `setup` in it that is not a string, is reported the same way and names the
file; the other command does not run instead. The next message to the session starts the agent there without the command.
Working means the agent finds what the command installed, and without a command nothing changes.

## CFG5. A Mac stays awake while agents work

While at least one session of this environment works, vibestd keeps the Mac it runs on from going to sleep by itself. A
session works from the moment its agent is started until its execution ends. A session queued for a free place does not
count, and neither does one whose terminal runtime reports that it waits for an answer. When no session works any more,
the Mac may sleep as usual.

The screen still turns off, and closing the lid or choosing Sleep still puts the Mac to sleep. Battery power makes no
difference. vibestd uses macOS's `caffeinate`, bound to its own process, so the hold ends with vibestd too;
`pmset -g assertions` lists it. On Linux nothing happens.

`{ "keepAwake": false }` turns it off, and an edit applies at once. Working means `caffeinate -i -w <pid of vibestd>`
runs while an agent works, is gone when all of them wait or have ended, and never runs with the setting off.
