# CLI

The command surface: what each command is for, and who calls it. Help text (`vibest --help`) is the short form of this. Three callers:

- **User.** A terminal that is not a session. Bare `vibest` starts a root session of the project there.
- **Agent.** A session. Its environment is the table in [sessions](../features/sessions.md). `vibest run` is how it starts another session.
- **Harness integration.** The plugin or hook vibest installed in a harness. It reports prompts, execution ends and tool calls. An agent does not run these commands.

A session interrupts, reads and archives the sessions whose nearest unarchived creator it is (the sessions it started, and theirs once those are archived), and sends only to the sessions it is linked to (`vibest run` links a new session and the session that started it both ways).

An id is the session id (`ses_…`), or a unique prefix of it that starts with `ses_`. A text argument is literal, or `-` to read stdin. Put `--` before text that starts with `-`.

## Naming

A verb names what happens to the user's thing, as `docker stop` and `docker rm`, and Paseo `stop`. One name per operation. The only aliases are `rm` for `vibest environment remove`, `vibest mcp remove`, `vibest automation remove`, `vibest auth remove` and `vibest secret remove`. Nothing is deleted from the event log: ending a session, forgetting an environment, or any later removal keeps the record.

`vibest rm` is not a command. It used to be another name for `archive`, and `rm` says delete. An old `vibest rm` is an unknown command.

Every listing command is `ls` (`vibest ls` and `vibest <group> ls`), with no `list` alias, and prints a page `{ data, cursor }`. Removing is `remove` (alias `rm`).

`vibest environment remove <uuid>` forgets a connection, not the sessions there.

## Help

`vibest --help` is the map, not the manual; `vibest <command> --help` is the manual. `go/cli/cobra.go` turns the
command tree into [cobra](https://github.com/spf13/cobra) commands with [pflag](https://github.com/spf13/pflag) flags:
help, usage errors, command suggestions and the bash, zsh and fish completion scripts are cobra's own, with its
layout and wording. A switch is turned on by its name and off with `--<switch>=false`; a repeated flag that takes one
value keeps the last; a positional that starts with `-` goes after `--`. A usage error exits 2 with cobra's error and
the command's usage on stderr; a local `vibest mcp` or `vibest automation` check that rejects the command before calling vibestd exits 2 as well, and a failure from vibestd still exits 1. Control characters in a usage error are escaped, so a crafted argument cannot write an escape
sequence to the terminal. `-h`/`--help` works on every command and `help <command>` prints the same page;
`-v`/`--version` is on the root only. `go/cli/help_facts_test.go` checks that every command, flag, alias and
description is on its page, not the layout. The root page has PATHS and FOR AI AGENTS before the command list. A command that is one vibestd call is generated: `packages/protocol/script/gen-go.ts` reads
`packages/protocol/openapi.json` and writes `go/cli/endpoints.gen.go`, which turns each operation's `x-cli` extension (written as `described(…, { cli })` next
to the endpoint in `packages/protocol/src/groups/*.ts`) into a subcommand whose arguments and flags are the request's
path, query and body fields; `about` is its page and `brief` its line in a listing when the two differ. Query values
are encoded like `encodeURIComponent`. `output: "array"` or `"object"` refuses a reply of another JSON shape and an
empty reply is refused, both with exit 1; a removal does not read the reply. The other
commands are declared in the command tree in `go/cli/tree.go`, each with its handler in its own file of `go/cli`.
`vibest connect` is hidden from the root help page. A peer runs it over SSH to reach the local vibestd.

## vibest api

`vibest api <operationId>` calls a public vibestd operation and prints its answer unchanged, as JSON (a stream as one
JSON line per event). It is generated from `packages/protocol/openapi.json` into `Groups` and `Operations` in
`go/cli/endpoints.gen.go`: path and scalar fields are flags in kebab case, an array is a repeated flag, nested values go
in `--data '<json object>'`, which the flags override; flags take their value literally, and only `--data` takes `@path` (a file)
or `-` (stdin). `hook.*`, `inbox.*`, `session.attach` and `session.claim` stay on the HTTP API for the built-in
integrations and are omitted from discovery, search and invocation; their output metadata stays for commands that print
those answers. The generated operation's `Environment` flag enables `--environment-id <uuid>` for routing when
it declares the header, has no `environmentId` field and does not require a local project. A routed path stays as
given; a local path is resolved from the caller's directory. An HTTP client can route `session.launch` with the
destination project ID. `session.run` uses body `environmentId` for placement instead. The call carries the
same caller headers as every vibest command. Discovery has four levels, all from the contract: `vibest api` lists the
groups with their operation count and description, `vibest api <group>` lists its operations one line each,
`vibest api <operationId> --help` shows the description, the fields and one example, and `vibest api --search '<words>'`
lists the operations whose id or description holds every word. Exit codes: 0 success, 1 the call failed, 2 the command
line is wrong. The hand-written commands below stay as they are.

## Lifecycle

Three levels, three verbs. Each leaves more of the session in place than the one below it.

### interrupt

Execution level. `vibest interrupt <id>` stops the running execution. The session stays, and its terminal stays. That execution sends no reply. The next `vibest send` continues the same session.

`vibest send --steer <id> <text>` (`session.send` with `delivery: "steer"`; without it the delivery is `queue`) is delivered at the session's next step without stopping it; a harness that cannot take it mid-turn (its definition does not pull its inbox: agy, grok) is interrupted first, after the insert commits, with the access rules of an interrupt too. vibestd queues the message marked `steer` on its `session.inbox.enqueued` fact. A harness that takes its inbox (Claude Code, Pi, OpenCode) takes the pending steered rows while a turn runs, at its next tool call, into the open execution (`inbox.take` with `turn: true`); plain sends still wait for the execution to end. At idle a steered row is batched like any other, first, in the order they were sent, so a typed harness and a session that made no further tool call get it first after the execution ends. On a session with no live process it is pending input that Dispatch starts or resumes the session with, and a session waiting for a free slot keeps its place. To stop a session, `vibest interrupt`. A direct forward can steer on the owner. A queued return to the sender’s origin cannot.

The user, or a session for a session it started.

### stop

Process level. `vibest stop <id>` ends the session's process with reason `stopped`. The session and its worktree stay. Input that arrived before the stop is held back, and nothing starts the session again until the next `vibest send`, which resumes it. A session with no live process (still waiting for a slot, or already ended) is not stopped: one waiting for a slot answers "not running; archive it to cancel the queued start".

The user, or a session for a session it started.

### archive

Session level. `vibest archive <id>` ends the session for good. It closes the terminal and removes a clean worktree. It keeps the record, the messages, the replies and the branch. A worktree with unsaved work stays, and the command says why. `--keep-worktree` keeps it anyway. Nothing about an archived session comes back; start a new one. `vibest ls --stopped` still lists it, as exited.

The user, or a session for a session it started.

`vibest run --archive-on-idle` is not a flag. It used to archive that session the first time it was idle after a completed execution. An old `--archive-on-idle` is an unknown flag. A session is archived only with `vibest archive <id>`.

## Handoff

`vibest handoff <id> [--harness <h>] [--provider <p>] [--model <m>]` hands this session over to another harness, provider or model; the session id and conversation continue. Leaving `--harness` out keeps the current harness, and then `--provider` and `--model` change only what is passed.

Make before break. The current process keeps running, untouched, while vibestd checks the new choice (`session.start.before`, preflight) and starts a new process in the same worktree, without taking another admission slot. When the new process fails to start or is not ready in time, it is ended with the reason, the command exits non-zero with that reason, and the session, its current process, inbox and edges are unchanged. When it is ready, vibestd writes `session.handoff.done` in one transaction with the switch, an open execution is recorded `interrupted` (reason handoff), and the old process ends with reason `handoff`. The new harness gets a handoff input built from vibestd's own records: the task, the issues the session is on, the messages it received and sent, each execution's reply or failure, and a note naming the previous harness and model that asks it to read `git status` and `git diff`. Handing back to a harness and provider the session ran on before resumes that harness session. A session with no live process takes the new choice at once; its next input starts it. A second handoff while one is in progress is refused. A handoff stays in the owning environment ([multi-environment.md](multi-environment.md)).

The user, or a session for a session it started. A plugin calls `ctx.session.handoff`. vibest never hands a session over on its own.

## Commands

### Opening a project

| Command                                                  | For                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Who           |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest`                                                 | In a project directory, start a new root session in this terminal and print its id. `--resume <id>` (an id or unique prefix) reopens that session of this project here, moving it from another terminal on request; `--continue` reopens the root session last opened in a terminal. Leave `--harness` out to keep a reopened session's harness; a new one uses `defaultHarness`, else Claude when Claude can start. `--provider` and `--model` apply only when passed. `--agent` starts the new session as that definition; without it a new session on an interactive terminal offers a picker of `vibest agent ls` with `defaultAgent`, else `general`, preselected, and without a terminal uses `defaultAgent`, else `general`; a reopened session keeps its own. | User or agent |
| `vibest project create <directory> --from <repository>…` | Several repositories worked on together. Copies each into the new directory as its own folder and leaves the originals untouched. One git repository is already a project.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | User or agent |
| `vibest project add [directory]`                         | Record a checkout as a project without opening a session, so another environment can run agents in it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | User or agent |
| `vibest project move <old-directory>`                    | Continue, here, the project recorded at an old directory that is gone. Same id, memory and sessions. Run it inside the repository at its new place.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | User or agent |
| `vibest project archive [<project>] [--force]`           | Archive a project (id, prefix or directory; default here): its automations are paused, exited unarchived sessions are archived (a worktree with changes is kept), and it leaves the project list; repository and project folder are kept. Refused while a live session is running, unless `--force` archives live sessions too.                                                                                                                                                                                                                                                                                                                                                                                                                                       | User or agent |
| `vibest project ls [--all]`                              | The projects as JSON (projectId, directory, archivedAt, repositories); `--all` includes archived ones.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | User or agent |
| `vibest project clone <url>`                             | Clone a repository and record it as a project, here or with `--environment-id <uuid>` in another environment. The folder is `--directory`, or the repository name under that environment's clone directory. A non-empty folder is refused.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | User or agent |

### Sessions

| Command                                     | For                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Who           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest run [--harness <harness>] <prompt>` | Start a session on a task and print its `environmentId` and `sessionId` at once. vibestd makes its own worktree, detached, on no branch, before it accepts the run; in a project of several repositories, one worktree of each, side by side. The session starts now when a slot is free, else it waits for one. An execution end sends nothing: the session messages with `vibest send` when it decides to. `--issue <n>` puts it on the caller’s project issue (for remote work, after the owner answers); without it the session is on no issue, whatever issues the caller is on. | Agent         |
| `vibest send <id> <text>`                   | Queue a message. Delivered when the session is idle; with `--steer`, while the session works, at its next tool call, without stopping it. A session with no live process (stopped, or its harness exited) is resumed with the message, within the admission limit. Prints at once.                                                                                                                                                                                                                                                                                                    | User or agent |
| `vibest result <id>`                        | A session object, as JSON, for an id that exists. `reply` is null until the first result; test `reply`, not the object.                                                                                                                                                                                                                                                                                                                                                                                                                                                               | User or agent |
| `vibest ls`                                 | Sessions that have not exited, as JSON: agent, state (queued, running, open, stopped or archived, computed by vibestd from the records), `environmentId`, harness, provider and model, directory, task (cut to 500 characters), latest result. `--stopped` includes exited ones; `--all` lists every project's sessions.                                                                                                                                                                                                                                                              | User or agent |
| `vibest read <id>`                          | The last lines of the session's terminal, read now, as plain text. Where to look when a result says the execution ended with no reply or did not start.                                                                                                                                                                                                                                                                                                                                                                                                                               | User or agent |
| `vibest interrupt <id>`                     | See [Lifecycle](#interrupt).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | User or agent |
| `vibest stop <id>`                          | See [Lifecycle](#stop).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | User or agent |
| `vibest handoff <id>`                       | Hand this session over to another harness, provider or model; the session id and conversation continue. See [Handoff](#handoff).                                                                                                                                                                                                                                                                                                                                                                                                                                                      | User or agent |
| `vibest archive <id>`                       | See [Lifecycle](#archive).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | User or agent |

`vibest run --help` lists its options.

### Issues and attention

| Command                                   | For                                                                                                                                                                                                                                                                                 | Who           |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest issue create <title>`             | A numbered issue (I-1, I-2, …) in this project, `todo` unless `--status` says otherwise. `--session` and `--artifact` (`artifacts/<path>` or an http(s) URL) link it, each repeatable.                                                                                              | User or agent |
| `vibest issue update <issue>`             | Change its `--title`, `--status`, or `--add-session`/`--remove-session`/`--add-artifact`/`--remove-artifact`. `<issue>` is `1`, `I-1` or an `iss_` id prefix. Closing it (done or canceled) resolves its open attention items.                                                      | User or agent |
| `vibest issue ls` / `get <issue>`         | The project's issues by number (`--status` limits it), or one issue and its sessions as `{ issue, sessions }`.                                                                                                                                                                      | User or agent |
| `vibest attention open <summary>`         | Ask the user for a decision, a review or help with a blocker; `--issue` names the issue, `--ui <file\|->` adds a ui written as A2UI Express (refused with the compiler's message when it does not compile). From a session the item names that session; every open is its own item. | User or agent |
| `vibest attention resolve <id> <message>` | Answer the item: the message goes to its session as the caller's, and the item resolves.                                                                                                                                                                                            | User or agent |
| `vibest attention resolve [<id>] [--all]` | Close an item without an answer: an agent withdraws its own and dismisses any other; `--all` dismisses every open one.                                                                                                                                                              | User or agent |
| `vibest attention ls` / `get <id>`        | Open items, most recently changed first (`--all` adds resolved ones), or one. A user message to the session (sent or typed in its terminal), its issue closing, or its session's archive also resolves an item.                                                                     | User or agent |

### Agent definitions

| Command           | For                                                                                                                                                                                                          | Who           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `vibest agent ls` | Each definition: description, who added it, and the harness, provider and model a run uses when it names none. Invalid files are listed with the reason. `--environment-id <uuid>` asks another environment. | User or agent |

Definitions are the builtin ones, one file `~/.vibest/agents/<id>.md` each, and any a plugin adds.

### Worktrees

| Command | For | Who |
| ------- | --- | --- |

### Harnesses and models

| Command                            | For                                                                                                                                                                                                                                                     | Who           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest harness ls`                | Each harness: binary, whether it can start, default model, and why not when it cannot. `--environment-id <uuid>` asks another environment. vibest does not read a repository's own harness settings.                                                    | User or agent |
| `vibest harness models <harness>`  | The models one harness reports. Start a session on one with `vibest run --harness <harness> --model <modelId>`, adding `--provider <provider>` when the model names one.                                                                                | User or agent |
| `vibest harness setup [<harness>]` | Set up an installed harness that needs a change outside vibest (agy: its `~/.gemini/config/plugins.json`): shows the file and diff, asks `[y/N]`, and writes only on `y`. Without a harness, every installed one that needs it. Refused off a terminal. | User or agent |

### Environments

| Command                                                            | For                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vibest environment add <name> <target>`                           | Save an SSH destination after connecting. The name is for display. A peer with no terminal runtime is offered hc, copied with `hc machine add --install`. `--install` installs without asking: this published version if missing or older, and hc. |
| `vibest environment ls`                                            | Serving UUID and a page of peers, with connection state, runtimes and terminal visibility.                                                                                                                                                         |
| `vibest environment login <uuid>`                                  | Open an interactive SSH login and reconnect.                                                                                                                                                                                                       |
| `vibest environment upgrade <uuid>`                                | Install this published version over SSH, restart the peer's vibestd and reconnect.                                                                                                                                                                 |
| `vibest environment remove <uuid>`                                 | Forget a peer; its agents keep running.                                                                                                                                                                                                            |
| `vibest api experimental.environment.load --environment-id <uuid>` | Ask the peer to measure its own load.                                                                                                                                                                                                              |
| `vibest connect`                                                   | The hidden SSH bridge, not for direct use.                                                                                                                                                                                                         |

`vibest run --environment-id <uuid> -- <prompt>` starts work there. To reach a session, pass the owner's UUID
separately from the bare session ID, for example `vibest result <id> --environment-id <uuid>`. This also applies
to `send`, `read`, `interrupt`, `stop`, `handoff` and `archive`. Without a target, lookup is local. A project-scoped
`vibest ls` can include rows from multiple owners.

`session link`, `session unlink`, the repeatable `run` flags `--from`, `--to` and `--with` and the issue flags
`--session`, `--add-session` and `--remove-session` take one JSON object per endpoint, with both full IDs:
`'{"environmentId":"00000000-0000-4000-8000-000000000001","sessionId":"ses_0123456789abABCDEFGHIJKLMN"}'`.
See [S67](../features/sessions.md#s67-session-links) and [P10](../features/project.md#p10-issues).

### Maintenance

| Command                     | For                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Who           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vibest status`             | This vibest, whether vibestd is running, this machine's load when it is, and the terminal runtimes it has. Does not start vibestd.                                                                                                                                                                                                                                                                                                                                                                                                                                                       | User or agent |
| `vibest onboard`            | Set your defaults in `vibest.json`, in this order: the agent a new session runs as (`defaultAgent`, `general` preselected), the harness, the coding CLI the agent runs in (`defaultHarness`), and the runtime where agent terminals open (`defaultRuntime`, offering to install herdr-core when none is found). Lists only usable harnesses and runtimes; one found is taken without asking. Each choice is saved without a separate confirm, then the saved defaults are printed. Offers `vibest harness setup` for an installed harness that needs it. Works outside a git repository. | User or agent |
| `vibest doctor`             | Whether vibest can work here. Each problem says how to fix it. A check vibestd does not answer is named as not checked, and the report does not end Ready. Exits 0; the verdict is the last line. Starts vibestd when it is not running.                                                                                                                                                                                                                                                                                                                                                 | User or agent |
| `vibest completion <shell>` | The completion script for `bash`, `zsh` or `fish`, generated natively by `bin/vibest` from the command tree. Hidden commands are left out.                                                                                                                                                                                                                                                                                                                                                                                                                                               | User          |
| `vibest server start`       | Start vibestd in the background. Exits 0 when it is already running.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | User or agent |
| `vibest server stop`        | Stop vibestd. Agents keep running in their terminals. May refuse while work is still finishing. Exits 0 when it is not running.                                                                                                                                                                                                                                                                                                                                                                                                                                                          | User or agent |
| `vibest server status`      | Whether vibestd is running, with its pid, version, socket and log file. Does not start vibestd.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | User or agent |
| `vibest server restart`     | Replace the running vibestd with this vibest, after a confirmation. May refuse while work is still finishing. Then asks whether to restart agents still on the old version, keeping their conversations.                                                                                                                                                                                                                                                                                                                                                                                 | User or agent |
| `vibest upgrade`            | Update vibest the way it was installed, stage and version-check the new one aside, replace the running vibestd, then ask about restarting agents still on the old version. A stable install takes the newest stable release; a beta install takes the newest of either channel. `--yes` answers the restart question.                                                                                                                                                                                                                                                                    | User or agent |

Install completions once per shell:

```sh
mkdir -p ~/.zfunc && vibest completion zsh > ~/.zfunc/_vibest   # with fpath=(~/.zfunc $fpath) before compinit in ~/.zshrc
mkdir -p ~/.local/share/bash-completion/completions && vibest completion bash > ~/.local/share/bash-completion/completions/vibest
mkdir -p ~/.config/fish/completions && vibest completion fish > ~/.config/fish/completions/vibest.fish
```

### Skills

| Command                   | For                                                                                       | Who           |
| ------------------------- | ----------------------------------------------------------------------------------------- | ------------- |
| `vibest skill ls`         | The built-in skills with their descriptions, as JSON. Needs no vibestd and no repository. | User or agent |
| `vibest skill get <name>` | A skill's `SKILL.md` as Markdown.                                                         | User or agent |

`skills/` is the one source. `core` is the overview that routes to `delegate`, `pipeline`, `mcp`, `automation`, `attention` and `a2ui`; like them it
is also copied into each harness plugin, where only its description is in context until an agent reads it.
