# CLI

The command surface: what each command is for, and who calls it. Help text (`vibest --help`) is the short form of this. Three callers:

- **User.** A terminal that is not a session. Bare `vibest` opens the project's entry session there.
- **Agent.** A session. Its environment has `VIBEST_SESSION_ID`. `vibest run` is how it starts another session.
- **Harness integration.** The plugin or hook vibest installed in a harness. It reports prompts, execution ends and tool calls. An agent does not run these commands.

A session sends to, interrupts, peeks at and archives only the sessions it started, and may also send to the session that started it. The entry session is not interrupted, peeked at or archived this way: end it in its own terminal.

An id is the session id (`ses_…`), or a unique prefix of it that starts with `ses_`. A text argument is literal, or `-` to read stdin. Put `--` before text that starts with `-`.

## Naming

A verb names what happens to the user's thing, as `docker stop` and `docker rm`, and Paseo `stop`. One name per operation. No aliases. Nothing is deleted from the ledger: ending a session, forgetting a machine, or any later removal keeps the record.

`vibest rm` is not a command. It used to be another name for `archive`, and `rm` says delete. An old `vibest rm` is an unknown command.

Three aliases are still accepted, and are the same operations: `vibest upgrade` is `vibest update`, `vibest harness ls` is `vibest harness list`, and `vibest agent ls` is `vibest agent list`.

`vibest machine rm` is not a session command. It forgets a machine.

## Help

`vibest --help` is the map, not the manual: the commands in groups (Sessions, Project, Agents & Tools,
System), each on one line from its `summary`, then the paths of the vibest home and a section for AI agents that
points at `vibest skill`. `vibest <command> --help` keeps the full description and flags. `connect` and `herdr` are
callable and keep their own help but are left out of the root list: the first is run by another machine's vibestd over
ssh, the second by the herdr plugin. A command's `group`, `summary` and `hidden` are set on its `Spec.make`; the
footer is added by the help formatter for the root command only.

## Lifecycle

Three levels, three verbs. Each leaves more of the session in place than the one below it.

### interrupt

Execution level. `vibest interrupt <id>` stops the running execution. The session stays, and its terminal stays. That execution sends no reply. The next `vibest send` continues the same session.

The user, or a session for a session it started.

### stop

Process level. Planned, not a command on this tree: another pull request adds it. `vibest stop <id>` ends the session's process and its terminal. The session stays. The next `vibest send` resumes it.

This is not the herdr plugin action `vibest herdr stop`, which interrupts the session in the focused pane and keeps its terminal.

### archive

Session level. `vibest archive <id>` ends the session for good. It closes the terminal and removes a clean worktree. It keeps the record, the messages, the replies and the branch. A worktree with unsaved work stays, and the command says why. `--keep-worktree` keeps it anyway. Nothing about an archived session comes back; start a new one. `vibest ls --all` still lists it, as exited.

The user, or a session for a session it started.

`vibest run --archive-on-idle` is not a flag. It used to archive that session the first time it was idle after a completed execution. An old `--archive-on-idle` is an unknown flag. A session is archived only with `vibest archive <id>`.

## Commands

### Opening a project

| Command                                                  | For                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Who           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest`                                                 | In a project directory, open its entry session in this terminal. `--new` starts a new conversation. Leave `--harness` out to keep the current one; on a project's first start, leave it out to use Claude when Claude can start. `--provider` and `--model` apply only when passed: leaving them out, including with `--new`, does not keep the previous ones. `--agent` starts a new conversation as that definition (default coordinator); the conversation keeps it, so another needs `--new`. | User          |
| `vibest project create <directory> --from <repository>…` | Several repositories worked on together. Copies each into the new directory as its own folder and leaves the originals untouched. One git repository is already a project.                                                                                                                                                                                                                                                                                                                        | User          |
| `vibest project add [directory]`                         | Record a checkout as a project without opening an entry session, so another machine can run agents in it.                                                                                                                                                                                                                                                                                                                                                                                         | User          |
| `vibest project move <old-directory>`                    | Continue, here, the project recorded at an old directory that is gone. Same id, memories and sessions. Run it inside the repository at its new place.                                                                                                                                                                                                                                                                                                                                             | User          |
| `vibest project archive [<project>] [--force]`           | Archive a project (id, prefix or directory; default here): its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list; repository and project folder are kept. Refused while a live session is running, unless `--force` archives live sessions too.                                                                                                                                                                   | User          |
| `vibest project unarchive <project>`                     | Bring back an archived project by id or prefix; running `vibest` in its directory does the same.                                                                                                                                                                                                                                                                                                                                                                                                  | User          |
| `vibest project list [--all]`                            | The projects as JSON (id, directory, archivedAt); `--all` includes archived ones. Alias `ls`.                                                                                                                                                                                                                                                                                                                                                                                                     | User          |
| `vibest project clone <url>`                             | Clone a repository and record it as a project, here or with `--machine` on another machine. The folder is `--dir`, or the repository name under that machine's clone directory. A non-empty folder is refused.                                                                                                                                                                                                                                                                                    | User or agent |

### Sessions

| Command                           | For                                                                                                                                                                                                                                                                                                                                                                               | Who           |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest run [<harness>] <prompt>` | Start a session on a task and print `{"id":"…"}` at once. Its own worktree, detached, on no branch. In a project of several repositories, one worktree of each, side by side. An execution end sends nothing: the session messages with `vibest send` when it decides to. `--task <n>` links it to a project task, names the task in its session facts and sets `VIBEST_TASK_ID`. | Agent         |
| `vibest send <id> <message>`      | Queue a message. Delivered when the session is idle; it does not interrupt a running execution. For a resumable session started with vibest run, sending after its pane closes or its harness exits reopens the conversation in a new pane. Prints at once.                                                                                                                       | User or agent |
| `vibest result <id>`              | A session object, as JSON, for an id that exists. `reply` is null until the first result; test `reply`, not the object.                                                                                                                                                                                                                                                           | User or agent |
| `vibest ls`                       | Sessions that have not exited, as JSON: task (cut to 500 characters), status, latest result. `--all` includes exited ones.                                                                                                                                                                                                                                                        | User or agent |
| `vibest peek <id>`                | The last lines of the session's terminal, read now, as plain text. Where to look when a result says the execution ended with no reply or did not start. Not the entry session.                                                                                                                                                                                                    | User or agent |
| `vibest interrupt <id>`           | See [Lifecycle](#interrupt).                                                                                                                                                                                                                                                                                                                                                      | User or agent |
| `vibest archive <id>`             | See [Lifecycle](#archive).                                                                                                                                                                                                                                                                                                                                                        | User or agent |

`vibest run` options a caller needs: leave the harness out and the session uses the caller's harness, provider and model; name a harness to switch, and then leaving `--provider` and `--model` out uses that harness's default. `--title` names the pane; `--env KEY=VALUE` reaches the harness and is not saved; `--share <id>` runs in that session's directory instead of a new worktree; `--file` attaches a file, copied into the project folder; `--machine` runs it on another machine, and `--project` picks which of that machine's projects when it has several; `--agent` picks the agent definition (`general` by default); `--runtime` picks the terminal runtime; `--session` picks the runtime's session.

### Project folder

| Command                         | For                                                                                                                                    | Who           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest project get`            | Paths of the project folder and of preferences.md, notes.md, memories and artifacts. For an agent that folder is `VIBEST_PROJECT_DIR`. | User or agent |
| `vibest project search <query>` | Case-insensitive search of that folder. `--kind` is `memories` or `artifacts`.                                                         | User or agent |

### Tasks and attention

| Command                                   | For                                                                                                                                                                                                                          | Who           |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest task create <title>`              | A numbered task (T-1, T-2, …) in this project, `todo` unless `--status` says otherwise. `--session` and `--artifact` (`artifacts/<path>` or an http(s) URL) link it, each repeatable.                                        | User or agent |
| `vibest task update <task>`               | Change its `--title`, `--status`, or `--add-session`/`--remove-session`/`--add-artifact`/`--remove-artifact`. `<task>` is `1`, `T-1` or a `tsk_` id prefix. Closing it (done or canceled) resolves its open attention items. | User or agent |
| `vibest task list` / `get <task>`         | The project's tasks by number (`--status` limits it), or one.                                                                                                                                                                | User or agent |
| `vibest attention open <summary>`         | Ask the user for a decision, a review or help with a blocker; `--task` names the task. From a session the item names that session, which has at most one open item: opening again updates it.                                | User or agent |
| `vibest attention reply <id> <message>`   | Send the message to the item's session as the user, and resolve it.                                                                                                                                                          | User          |
| `vibest attention resolve [<id>] [--all]` | Close an item without an answer: an agent withdraws its own; the user dismisses any, or every open one with `--all`.                                                                                                         | User or agent |
| `vibest attention list` / `get <id>`      | Open items, most recently changed first (`--all` adds resolved ones), or one. A user message to the session (sent or typed in its terminal), its task closing, or its session's archive also resolves an item.               | User or agent |

### Agent definitions

| Command                 | For                                                                                                                                                                                        | Who           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `vibest agent list`     | Each definition: description, who added it, and the harness, provider and model a run uses when it names none. Invalid files are listed with the reason. `--machine` asks another machine. | User or agent |
| `vibest agent get <id>` | One definition, including the prompt its sessions get before their session facts.                                                                                                          | User or agent |

Definitions are the builtin ones, one file `~/.vibest/agents/<id>.md` each, and any a plugin adds.

### Worktrees

| Command                | For                                                                                                                                                                                          | Who           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest worktree list` | The worktrees vibest made, grouped by project, as JSON: path, git state (dirty, unsaved, or clean) and the sessions recorded there. `--project` limits it. `--machine` asks another machine. | User or agent |

### Harnesses and models

| Command                             | For                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Who           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest harness list`               | Each harness: binary, whether it can start, default model, and why not when it cannot. `--machine` asks another machine. vibest does not read a repository's own harness settings.                                                                                                                                                                                                                                                                                                                                                                                      | User or agent |
| `vibest harness models [<harness>]` | Models each harness reports, or one harness's (also `--harness`). A row's harness, provider and model are what `vibest run` takes. Provider null means leave it out.                                                                                                                                                                                                                                                                                                                                                                                                    | User or agent |
| `vibest harness usage`              | Each harness login and its usage limits, as last read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | User or agent |
| `vibest harness setup [<harness>]`  | Set up an installed harness that needs a change outside vibest (agy: its `~/.gemini/config/plugins.json`): shows the file and diff, asks `[y/N]`, and writes only on `y`. Without a harness, every installed one that needs it. Refused off a terminal.                                                                                                                                                                                                                                                                                                                 | User          |
| `vibest harness update [<harness>]` | Update a harness older than the minimum version vibest needs (claude >= 2.1.316, agy >= 1.5.20): shows `<id>: <installed> -> >= <min>` and the harness's own update command (`claude update`, `agy update`), asks `[y/N]`, runs it only on `y`, then checks the version again; exits non-zero when the command fails or the version is still below the minimum. A harness with no update command is told to update itself and nothing runs. Without a harness, every installed one below its minimum; a named one is offered even when current. Refused off a terminal. | User          |

### Machines

Only the user. Another machine's vibestd is reached over ssh.

| Command                              | For                                                                                                            |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `vibest machine add <name> <target>` | Connect once and keep the machine. `<target>` is `user@host`, `user@host:port`, or a Host from the ssh config. |
| `vibest machine ls`                  | Connection, runtimes, whether this machine shows their terminals, and their load. JSON.                        |
| `vibest machine rm <name>`           | Forget the machine and stop the connection. Agents there keep running; adding it again delivers their results. |
| `vibest connect`                     | What the other machine's vibestd runs over ssh. Not for direct use.                                            |

`vibest run --machine` starts a session there. `send`, `result`, `peek`, `interrupt`, `stop` and `archive` take `--machine <machine>` (never `<machine>/<id>`); `session link` and `session unlink` take `--machine` and `--to-machine` (or resolve an unambiguous 8+ char prefix across connected machines). `ls` takes no id; its list includes sessions on other machines.

### Maintenance

| Command                      | For                                                                                                                                                                                                                                                                                                                           | Who           |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest status`              | This vibest, whether vibestd is running, this machine's load when it is, and the terminal runtimes it has. Does not start vibestd.                                                                                                                                                                                            | User or agent |
| `vibest onboard`             | Choose where agents run (offering to install herdr-core when no runtime is found) and which harness starts, and save them as `defaultRuntime` and `defaultHarness` in `vibest.json`; offers `vibest harness setup` for an installed harness that needs it. Works outside a git repository.                                    | User          |
| `vibest doctor`              | Whether vibest can work here. Each problem says how to fix it. Starts vibestd when it is not running.                                                                                                                                                                                                                         | User or agent |
| `vibest completion <shell>`  | The completion script for `bash`, `zsh` or `fish`, generated by `effect/cli` from the command tree (the same as `vibest --completions <shell>`). Hidden commands are left out.                                                                                                                                                | User          |
| `vibest daemon`              | Start vibestd in the background. Exits 0 when it is already running. `--foreground` runs it in this process.                                                                                                                                                                                                                  | User          |
| `vibest daemon restart`      | Replace the running vibestd with this vibest, after a confirmation. May refuse while work is still finishing. Then asks whether to restart agents still on the old version, keeping their conversations.                                                                                                                      | User          |
| `vibest daemon import-check` | Check that this vibest can open the current database.                                                                                                                                                                                                                                                                         | User          |
| `vibest update`              | Update vibest the way it was installed, try the new one aside (it must open the database), replace the running vibestd, then ask about restarting agents still on the old version. A stable install takes the newest stable release; a beta install takes the newest of either channel. `--yes` answers the restart question. | User          |
| `vibest event list`          | The event log as JSON lines. `--session` and `--after <seq>` read one session from a cursor; `--follow` keeps printing.                                                                                                                                                                                                       | User          |
| `vibest plugin list`         | Plugins loaded from `~/.vibest/plugins` and `vibest.json`, with hook counts since vibestd started.                                                                                                                                                                                                                            | User or agent |

Install completions once per shell:

```sh
mkdir -p ~/.zfunc && vibest completion zsh > ~/.zfunc/_vibest   # with fpath=(~/.zfunc $fpath) before compinit in ~/.zshrc
mkdir -p ~/.local/share/bash-completion/completions && vibest completion bash > ~/.local/share/bash-completion/completions/vibest
mkdir -p ~/.config/fish/completions && vibest completion fish > ~/.config/fish/completions/vibest.fish
```

### Skills

| Command                    | For                                                                                                                                                | Who           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest skill list`        | The built-in skills with their descriptions, as JSON. Needs no vibestd and no repository.                                                          | User or agent |
| `vibest skill get <name>`  | A skill's `SKILL.md` as Markdown.                                                                                                                  | User or agent |
| `vibest skill path [name]` | The directory the skills are in, or one skill's. The compiled binary materializes them under `<VIBEST_HOME>/cache/assets/<version>-<hash>/skills`. | User or agent |

`packages/skills` is the one source. `core` is the overview that routes to `delegate`, `pipeline` and `mcp`; like them it
is also copied into each harness plugin, where only its description is in context until an agent reads it.

### herdr plugin

`vibest herdr <verb>` is what the herdr plugin runs. Only the user. The project directory comes from the herdr context, not the working directory. `open-entry` opens or focuses the entry session. `run` is not a way to start a session: it calls as the user and is refused. An agent starts a session with `vibest run`. `stop` interrupts the session in the focused pane and keeps its terminal; it is not [stop](#stop). `runs` lists live sessions. `subscriptions` prints usage. `palette` is the menu of those actions. `startup` republishes pane labels.
