# CLI

The command surface: what each command is for, and who calls it. Help text (`vibest --help`) is the short form of this. Three callers:

- **User.** A terminal that is not a session. Bare `vibest` opens the project's entry session there.
- **Agent.** A session. Its environment has `VIBEST_SESSION_ID`. `vibest run` is how it starts another session.
- **Harness integration.** The plugin or hook vibest installed in a harness. It reports prompts, execution ends and tool calls. An agent does not run these commands.

A session interrupts, reads and archives the sessions whose nearest unarchived creator it is (the sessions it started, and theirs once those are archived), and sends only to the sessions it is linked to (`vibest run` links a new session and the session that started it both ways). The entry session is not interrupted, shown at or archived this way: end it in its own terminal.

A `<sessionId>` is the session id (`ses_…`), or a unique prefix of it that starts with `ses_`. A text argument is literal, or `-` to read stdin. Put `--` before text that starts with `-`.

## Naming

A verb names what happens to the user's thing, as `docker stop`, and Paseo `stop`. A command that is one vibestd operation is named after it ([http-api-and-naming.md](../../.agents/rules/http-api-and-naming.md) 6): `vibest <resource> <operation>`, a listing is `list` and a removal `remove`; the session operations are top-level verbs (`run`, `send`, `read`, `interrupt`, `stop`, `handoff`, `archive`, `link`, `unlink`, `list`, `get`). Path parameters are positional (`<sessionId>`); body and query fields are flags spelled as the field (`--runtime-session`, `--to-session-id`), an array the same plural flag repeated (`--files`, `--sessions`). One name per operation and no aliases; the only second name is the hidden `vibest login` for `vibest auth login`. The only short flags are `-h`, and `-d` and `-v` on bare `vibest`. Nothing is deleted from the event log: ending a session, forgetting a machine, or any later removal keeps the record.

`vibest rm` is not a command. It used to be another name for `archive`, and `rm` says delete. An old `vibest rm` is an unknown command.

`vibest machine remove` is not a session command. It forgets a machine.

An operation command prints the success response's JSON unchanged on stdout: the envelope, nulls and cursor included (a listing is a page `{data, cursor}`, `vibest list` adds `machines`), and nothing for a reply with no content. A failure exits non-zero with the API's error tag and message on stderr. A session has no state string: agents read `status`, `waiting`, `exitReason`, `archivedAt` and `execution`.

## Help

`vibest --help` is the map, not the manual; `vibest <command> --help` is the manual. `go/cli/cobra.go` turns the
command tree into [cobra](https://github.com/spf13/cobra) commands with [pflag](https://github.com/spf13/pflag) flags:
help, usage errors, command suggestions and the bash, zsh and fish completion scripts are cobra's own, with its
layout and wording. A switch is turned on by its name and off with `--<switch>=false`; a repeated flag that takes one
value keeps the last; a positional that starts with `-` goes after `--`. A usage error exits 2 with cobra's error and
the command's usage on stderr; control characters in it are escaped, so a crafted argument cannot write an escape
sequence to the terminal. `-h`/`--help` works on every command and `help <command>` prints the same page;
`-v`/`--version` is on the root only. `go/cli/help_facts_test.go` checks that every command, flag, alias and
description is on its page, not the layout. The root page has PATHS and FOR AI AGENTS before the command list. A command that is one vibestd call is generated: `packages/protocol/script/gen-go.ts` reads
`packages/protocol/openapi.json` and writes `go/cli/endpoints.gen.go`, which turns each operation's `x-cli` extension (written as `described(…, { cli })` next
to the endpoint in `packages/protocol/src/groups/*.ts`) into a subcommand whose arguments and flags are the request's
path, query and body fields; `about` is its page and `brief` its line in a listing when the two differ. Query values
are encoded like `encodeURIComponent`. `output: "array"`, `"object"` or `"page"` refuses a reply of another JSON shape and an
empty reply is refused, both with exit 1; an operation with no content prints nothing. The other
commands are declared in the command tree in `go/cli/tree.go`, each with its handler in its own file of `go/cli`.
`packages/cli/test/help-and-skills.test.ts` checks the root page (`connect` hidden since another machine's vibestd
runs it, the paths and the agent section last).

## Lifecycle

Three levels, three verbs. Each leaves more of the session in place than the one below it.

### interrupt

Execution level. `vibest interrupt <sessionId>` stops the running execution. The session stays, and its terminal stays. That execution sends no reply. The next `vibest send` continues the same session.

`vibest send --steer <sessionId> <message>` is a send and an interrupt in one vibestd call, with the access rules of both. vibestd notes the execution open at the call, queues the message marked `steer` on its `session.inbox.enqueued` fact only when that execution is open, and only once that insert is committed interrupts that execution. It does not interrupt when the send repeats a request already queued (decided inside the insert transaction), when no execution was open (then the message is not marked either, so the send is a plain send: on a session with no live process the message is pending input that Dispatch starts or resumes the session with, and a session waiting for a free slot keeps its place), or a later execution. A pending steered row is taken before every other pending row, the newest steered row first, and alone, so whichever path hands the inbox over next (a push after the interrupted execution ends, or a harness that pulls its inbox when idle) delivers it first. Messages already queued stay untouched and are delivered afterwards as any other delivery would. A session on another machine is refused.

The user, or a session for a session it started.

### stop

Process level. `vibest stop <sessionId>` ends the session's process with reason `stopped`. The session and its worktree stay. Input that arrived before the stop is held back, and nothing starts the session again until the next `vibest send`, which resumes it. A session with no live process (still waiting for a slot, or already ended) is not stopped: one waiting for a slot answers "not running; archive it to cancel the queued start".

The user, or a session for a session it started.

### archive

Session level. `vibest archive <sessionId>` ends the session for good. It closes the terminal and removes a clean worktree. It keeps the record, the messages, the replies and the branch. A worktree with unsaved work stays, and the command says why. `--keep-worktree` keeps it anyway. Nothing about an archived session comes back; start a new one. `vibest list --stopped` still lists it, with `archivedAt` set.

The user, or a session for a session it started.

`vibest run --archive-on-idle` is not a flag. It used to archive that session the first time it was idle after a completed execution. An old `--archive-on-idle` is an unknown flag. A session is archived only with `vibest archive <sessionId>`.

## Handoff

`vibest handoff <sessionId> [--harness <h>] [--provider <p>] [--model <m>] [--machine <name>]` hands this session over to another harness, provider or model; the session id and conversation continue. Leaving `--harness` out keeps the current harness, and then `--provider` and `--model` change only what is passed.

Make before break. The current process keeps running, untouched, while vibestd checks the new choice (`session.start.before`, preflight) and starts a new process in the same worktree, without taking another admission slot. When the new process fails to start or is not ready in time, it is ended with the reason, the command exits non-zero with that reason, and the session, its current process, inbox and edges are unchanged. When it is ready, vibestd writes `session.handoff` in one transaction with the switch, an open execution is recorded `interrupted` (reason handoff), and the old process ends with reason `handoff`. The new harness gets a handoff input built from vibestd's own records: the task, the issues the session is on, the messages it received and sent, each execution's reply or failure, and a note naming the previous harness and model that asks it to read `git status` and `git diff`. Handing back to a harness and provider the session ran on before resumes that harness session. A session with no live process takes the new choice at once; its next input starts it. A second handoff while one is in progress is refused. A handoff to another machine (`--machine` naming a machine other than the one the session runs on) is refused ([multi-machine.md](multi-machine.md)).

The user, or a session for a session it started. A plugin calls `ctx.session.handoff`. vibest never hands a session over on its own.

## Commands

### Opening a project

| Command                                                  | For                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Who           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest`                                                 | In a project directory, open its entry session in this terminal. `--new` starts a new conversation. Leave `--harness` out to keep the current one; on a project's first start, leave it out to use Claude when Claude can start. `--provider` and `--model` apply only when passed: leaving them out, including with `--new`, does not keep the previous ones. `--agent` starts a new conversation as that definition (default coordinator); the conversation keeps it, so another needs `--new`. | User          |
| `vibest project create <directory> --from <repository>…` | Several repositories worked on together. Copies each into the new directory as its own folder and leaves the originals untouched. One git repository is already a project.                                                                                                                                                                                                                                                                                                                        | User          |
| `vibest project open [directory]`                        | Record a checkout as a project without opening an entry session, so another machine can run agents in it.                                                                                                                                                                                                                                                                                                                                                                                         | User          |
| `vibest project move <old-directory>`                    | Continue, here, the project recorded at an old directory that is gone. Same id, memory and sessions. Run it inside the repository at its new place.                                                                                                                                                                                                                                                                                                                                               | User          |
| `vibest project archive [<project>] [--force]`           | Archive a project (id, prefix or directory; default here): its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list; repository and project folder are kept. Refused while a live session is running, unless `--force` archives live sessions too.                                                                                                                                                                   | User          |
| `vibest project list [--all]`                            | The projects, a page `{data, cursor}` (id, directory, archivedAt); `--all` includes archived ones.                                                                                                                                                                                                                                                                                                                                                                                                | User          |
| `vibest project clone <url>`                             | Clone a repository and record it as a project, here or with `--machine` on another machine. The folder is `--directory`, or the repository name under that machine's clone directory. A non-empty folder is refused.                                                                                                                                                                                                                                                                              | User or agent |

### Sessions

| Command                               | For                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Who           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest run [<harness>] <prompt>`     | Start a session on a task and print the run at once: `sessionId`, `machine`, `harness`, `provider`, `model`, the routing (`decidedBy`, `trace`) and `notes`. vibestd makes its own worktree, detached, on no branch, before it accepts the run; in a project of several repositories, one worktree of each, side by side. The session starts now when a slot is free, else it waits for one. An execution end sends nothing: the session messages with `vibest send` when it decides to. `--issue <n>` puts it on that project issue in the same transaction, names the issue in its session facts and sets `VIBEST_ISSUE_ID`; without it the session is on no issue, whatever issues the caller is on. | Agent         |
| `vibest send <sessionId> <message>`   | Queue a message. Delivered when the session is idle; it does not interrupt a running execution unless `--steer` is given (see [Lifecycle](#interrupt)). A session with no live process (stopped, or its harness exited) is resumed with the message, within the admission limit. Prints `{sessionId}` at once, with `machine` and `notes` when set; a note is `{plugin, message, fix}`.                                                                                                                                                                                                                                                                                                                 | User or agent |
| `vibest get <sessionId>`              | A session object with its latest `reply`, as JSON, for an id that exists. `reply` is null until the first result; test `reply`, not the object.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | User or agent |
| `vibest list`                         | This project's sessions that have not exited, a page `{data, cursor, machines}`: agent, issues, `status`, `execution` (its `outcome` null while it runs), `waiting` (for a slot), `exitReason`, `archivedAt`, machine, harness, provider and model, task (cut to 500 characters). `--stopped` includes exited ones; `--all` lists every project's; `--issue` the sessions on one issue; `--cursor` the next page.                                                                                                                                                                                                                                                                                       | User or agent |
| `vibest read <sessionId>`             | The last lines of the session's terminal, read now, as plain text (`--lines`, default 30). Where to look when a result says the execution ended with no reply or did not start. Not the entry session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | User or agent |
| `vibest interrupt <sessionId>`        | See [Lifecycle](#interrupt).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | User or agent |
| `vibest stop <sessionId>`             | See [Lifecycle](#stop).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | User or agent |
| `vibest handoff <sessionId>`          | Hand this session over to another harness, provider or model; the session id and conversation continue. See [Handoff](#handoff).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | User or agent |
| `vibest archive <sessionId>`          | See [Lifecycle](#archive).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | User or agent |
| `vibest link <sessionId>…` / `unlink` | Add or remove messaging links: the ids with each other both ways, `--to` from each id to that session, `--chain` a directed chain. Prints the response.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | User or agent |

`vibest run --help` lists its options.

### Issues and attention

| Command                                          | For                                                                                                                                                                                                                                  | Who           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `vibest issue create <title>`                    | A numbered issue (I-1, I-2, …) in this project, `todo` unless `--status` says otherwise. `--sessions` and `--artifacts` (`artifacts/<path>` or an http(s) URL) link it, each repeated per value.                                     | User or agent |
| `vibest issue update <issueId>`                  | Change its `--title`, `--status`, or `--add-sessions`/`--remove-sessions`/`--add-artifacts`/`--remove-artifacts`. `<issueId>` is `1`, `I-1` or an `iss_` id prefix. Closing it (done or canceled) resolves its open attention items. | User or agent |
| `vibest issue list` / `get <issueId>`            | The project's issues by number, a page `{data, cursor}` (`--status` limits it), or one with its sessions.                                                                                                                            | User or agent |
| `vibest attention open <summary>`                | Ask the user for a decision, a review or help with a blocker; `--issue` names the issue. From a session the item names that session, which has at most one open item: opening again updates it.                                      | User or agent |
| `vibest attention reply <attentionId> <message>` | Send the message to the item's session as the user, and resolve it.                                                                                                                                                                  | User          |
| `vibest attention resolve [<id>] [--all]`        | Close an item without an answer: an agent withdraws its own; the user dismisses any, or every open one with `--all`.                                                                                                                 | User or agent |
| `vibest attention list`                          | Open items, most recently changed first, a page `{data, cursor}` (`--all` adds resolved ones). A user message to the session (sent or typed in its terminal), its issue closing, or its session's archive also resolves an item.     | User or agent |

### Agent definitions

| Command             | For                                                                                                                                                                                                                                                               | Who           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest agent list` | Each definition, a page `{data, cursor, invalid}`: description, system prompt, who added it, and the harness, provider and model a run uses when it names none. `invalid` lists each file that failed to load, with the reason. `--machine` asks another machine. | User or agent |

Definitions are the builtin ones, one file `~/.vibest/agents/<id>.md` each, and any a plugin adds.

### Worktrees

| Command | For | Who |
| ------- | --- | --- |

### Harnesses and models

| Command                             | For                                                                                                                                                                                                                                                     | Who           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest harness list`               | Each harness, a page `{data, cursor}`: binary, whether it can start, default model, and why not when it cannot. `--machine` asks another machine. vibest does not read a repository's own harness settings.                                             | User or agent |
| `vibest harness models [<harness>]` | Models each harness reports, or one harness's. A row's harness, provider and model are what `vibest run` takes. Provider null means leave it out.                                                                                                       | User or agent |
| `vibest harness setup [<harness>]`  | Set up an installed harness that needs a change outside vibest (agy: its `~/.gemini/config/plugins.json`): shows the file and diff, asks `[y/N]`, and writes only on `y`. Without a harness, every installed one that needs it. Refused off a terminal. | User          |

### Machines

Only the user. Another machine's vibestd is reached over ssh.

| Command                                  | For                                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `vibest machine add <name> <target>`     | Connect once and keep the machine. `<target>` is `user@host`, `user@host:port`, or a Host from the ssh config.      |
| `vibest machine list`                    | Connection, runtimes and whether this machine shows their terminals, a page `{data, cursor}`.                       |
| `vibest machine load [--machine <name>]` | A machine's load (cores, CPU in use, memory, working executions); this one by default.                              |
| `vibest machine update <name>`           | Install this vibest's version there over ssh, restart its vibestd, reconnect. `add --install` does it while adding. |
| `vibest machine remove <machine>`        | Forget the machine and stop the connection. Agents there keep running; adding it again delivers their results.      |
| `vibest connect`                         | What the other machine's vibestd runs over ssh. Not for direct use.                                                 |

`vibest run --machine` starts a session there. The session keeps one id on both machines, and this machine knows where each of its sessions runs, so `send`, `get`, `read`, `interrupt`, `stop`, `archive`, `link` and `unlink` take the id alone. `list` takes no id; its page includes sessions on other machines and their `machines`. `--machine` remains on `run`, `handoff`, `project clone`, `harness list`, `agent list` and `machine load`.

### MCP, CodeMode, automations, secrets and diagnostics

| Command             | For                                                                                                                                                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vibest mcp`        | MCP servers: `list`, `add`, `remove`, `tools [--server]`, `describe <server> <tool>`, `call <server> <tool> [arguments]`, `events <server>`, `skills <server>`, `search`, `read` ([mcp.md](../features/mcp.md)).                   |
| `vibest codemode`   | `execute [code]` runs JavaScript over the mounted MCP tools (`--file`, `--servers`, `--bindings`, `--state`, `--limits`); `declarations [--server]` prints their TypeScript declarations ([codemode.md](../features/codemode.md)). |
| `vibest automation` | Scheduled and MCP event automations: `list`, `get`, `create`, `update`, `pause`, `resume`, `run-now`, `remove`; `--to-session-id` or `--to-agent` names the target ([automation.md](../features/automation.md)).                   |
| `vibest secret`     | Secrets used by name: `list`, `set`, `reveal`, `remove`, `has`, `import`, `read`, `write` ([secrets.md](secrets.md)).                                                                                                              |
| `vibest debug`      | `heap-dump [path]` writes vibestd's heap snapshot and prints `{path}`.                                                                                                                                                             |

### Maintenance

| Command                     | For                                                                                                                                                                                                                                                                                                                   | Who           |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest status`             | This vibest, whether vibestd is running, this machine's load when it is, and the terminal runtimes it has. Does not start vibestd.                                                                                                                                                                                    | User or agent |
| `vibest onboard`            | Choose where agents run (offering to install herdr-core when no runtime is found) and which harness starts, and save them as `defaultRuntime` and `defaultHarness` in `vibest.json`; offers `vibest harness setup` for an installed harness that needs it. Works outside a git repository.                            | User          |
| `vibest doctor`             | Whether vibest can work here. Each problem says how to fix it. Starts vibestd when it is not running.                                                                                                                                                                                                                 | User or agent |
| `vibest completion <shell>` | The completion script for `bash`, `zsh` or `fish`, generated natively by `bin/vibest` from the command tree. Hidden commands are left out.                                                                                                                                                                            | User          |
| `vibest server start`       | Start vibestd in the background. Exits 0 when it is already running.                                                                                                                                                                                                                                                  | User          |
| `vibest server stop`        | Stop vibestd. Agents keep running in their terminals. May refuse while work is still finishing. Exits 0 when it is not running.                                                                                                                                                                                       | User          |
| `vibest server status`      | Whether vibestd is running, with its pid, version, socket and log file. Does not start vibestd.                                                                                                                                                                                                                       | User or agent |
| `vibest server restart`     | Replace the running vibestd with this vibest, after a confirmation. May refuse while work is still finishing. Then asks whether to restart agents still on the old version, keeping their conversations.                                                                                                              | User          |
| `vibest update`             | Update vibest the way it was installed, stage and version-check the new one aside, replace the running vibestd, then ask about restarting agents still on the old version. A stable install takes the newest stable release; a beta install takes the newest of either channel. `--yes` answers the restart question. | User          |

Install completions once per shell:

```sh
mkdir -p ~/.zfunc && vibest completion zsh > ~/.zfunc/_vibest   # with fpath=(~/.zfunc $fpath) before compinit in ~/.zshrc
mkdir -p ~/.local/share/bash-completion/completions && vibest completion bash > ~/.local/share/bash-completion/completions/vibest
mkdir -p ~/.config/fish/completions && vibest completion fish > ~/.config/fish/completions/vibest.fish
```

### Skills

| Command                   | For                                                                                       | Who           |
| ------------------------- | ----------------------------------------------------------------------------------------- | ------------- |
| `vibest skill list`       | The built-in skills with their descriptions, as JSON. Needs no vibestd and no repository. | User or agent |
| `vibest skill get <name>` | A skill's `SKILL.md` as Markdown.                                                         | User or agent |

`skills/` is the one source. `core` is the overview that routes to `delegate`, `pipeline` and `mcp`; like them it
is also copied into each harness plugin, where only its description is in context until an agent reads it.
