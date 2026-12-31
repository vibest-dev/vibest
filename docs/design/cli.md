# CLI

The rules of the command surface. `vibest --help` lists the top-level commands and `vibest <command> --help` describes one. Three callers:

- **User.** A terminal that is not a session. Bare `vibest` starts a root session of the project there.
- **Agent.** A session. Its environment is the table in [sessions](../features/sessions.md). `vibest run` is how it starts another session.
- **Harness integration.** The plugin or hook vibest installed in a harness. It reports prompts, execution ends and tool calls. An agent does not run these commands.

A session interrupts, reads and archives the sessions whose nearest unarchived creator it is (the sessions it started, and theirs once those are archived), and sends only to the sessions it is linked to (`vibest run` links a new session and the session that started it both ways).

An id is the session id (`ses_…`), or a unique prefix of it that starts with `ses_`. A text argument is literal, or `-` to read stdin. Put `--` before text that starts with `-`.

## Naming

A verb names what happens to the user's thing, as `docker stop` and `docker rm`, and Paseo `stop`. One name per operation. The only aliases are `rm` for `vibest environment remove`, `vibest device remove`, `vibest mcp remove`, `vibest automation remove`, `vibest auth remove` and `vibest secret remove`. Nothing is deleted from the event log: ending a session, forgetting an environment, or any later removal keeps the record.

Every listing command is `ls` (`vibest ls` and `vibest <group> ls`), with no `list` alias, and prints a page `{ data, cursor }`. Removing is `remove` (alias `rm`).

`vibest environment remove <environment>` forgets a connection, not the sessions there.

## Questions

A yes or no question ends in `[Y/n]` and Enter means yes, unless yes can overwrite or remove a saved secret, which cannot be recovered: `vibest secret set` on a saved name, `vibest secret remove` and `vibest secret import` ask `[y/N]`. No answer within 2 minutes means no; without a terminal nothing is asked and that also means no, except for the secret commands, which then go ahead.

## Help

`vibest --help` is the map, not the manual; `vibest <command> --help` is the manual. `go/cli/cobra.go` turns the
command tree into [cobra](https://github.com/spf13/cobra) commands with [pflag](https://github.com/spf13/pflag) flags:
help, usage errors, command suggestions and the bash, zsh and fish completion scripts are cobra's own, with its
layout and wording, except that the output's types are printed last, after the usage and flags. A switch is turned on by its name and off with `--<switch>=false`; a repeated flag that takes one
value keeps the last; a positional that starts with `-` goes after `--`. A usage error exits 2 with cobra's error and
the command's usage on stderr; a local `vibest mcp` or `vibest automation` check that rejects the command before calling vibestd exits 2 as well, and a failure from vibestd still exits 1. Control characters in a usage error are escaped, so a crafted argument cannot write an escape
sequence to the terminal. `-h`/`--help` works on every command and `help <command>` prints the same page;
`-v`/`--version` is on the root only. `go/cli/help_facts_test.go` checks that every command, flag, alias and
description is on its page, not the layout. The root page has PATHS and FOR AI AGENTS before the command list. The list is in cobra's command groups, in this
order: Session (run, send, ls, result, read, interrupt, stop, handoff, archive, session), Project (project, issue,
attention, automation, workflow), Tools (mcp, skill) and Others (every other command). `commandGroups` in `go/cli/root.go`
holds them, and a Go test fails for a visible root command in no group. Cobra's `help` command is left out of the list;
`vibest help <command>` still works. Cobra's usage template lists a command named `help` even when it is not
available, so the root's template is cobra's own with that one condition dropped, and the help command joins the last
group so no empty "Additional Commands" heading is left. A command that is one vibestd call is generated: `packages/protocol/script/gen-go.ts` reads
`packages/protocol/openapi.json` and writes `go/cli/endpoints.gen.go`, which turns each operation's `x-cli` extension (written as `described(…, { cli })` next
to the endpoint in `packages/protocol/src/groups/*.ts`) into a subcommand whose arguments and flags are the request's
path, query and body fields; `about` is its page and `brief` its line in a listing when the two differ. Query values
are encoded like `encodeURIComponent`. A `page` or `object` reply is printed without checking its JSON
shape and an empty one is refused with exit 1; `output: "none"` discards the reply's body on success. The other
commands are declared by hand in `go/cli` and joined in `go/cli/root.go`.
`vibest connect` is hidden from the root help page. A peer runs it over SSH to reach the local vibestd.

## vibest api

`vibest api <operationId>` calls a public vibestd operation and prints its answer unchanged, as JSON (a stream as one
JSON line per event). It is generated from `packages/protocol/openapi.json` into `Groups` and `Operations` in
`go/cli/endpoints.gen.go`: path and scalar fields are flags in kebab case, an array is a repeated flag, nested values go
in `--data '<json object>'`, which the flags override; flags take their value literally, and only `--data` takes `@path` (a file)
or `-` (stdin). `hook.*`, `inbox.*`, `session.attach` and `session.claim` stay on the HTTP API for the built-in
integrations and are omitted from discovery, search and invocation; their output metadata stays for commands that print
those answers. `session.launch` and `session.claim` take an optional `prompt`, the new root session's first
prompt (seen by `session.start.before`, given to the harness at launch) or a user message queued to a reopened one;
`vibest api session.launch --prompt <text>` starts a root session that works on it at once. `session.launch` also takes
an optional `title` and `files` ([S90](../features/entry.md)).

The command mirrors the contract and does nothing else: a field is a flag or a key in `--data`, a declared header that
selects something is a flag (`--project-id`, `--environment-id`), and each value goes out as given. The CLI fills in no
field and changes no value; the ordinary commands do that. So a path must be absolute: vibestd refuses any other local
path in the API (`LocalPath` in `packages/schema/src/local-path.ts`). A field named `environmentId` takes
`--environment-id` for itself, as in `session.run`, where it places the session.

The caller's context is not a value of the call, and the CLI sends it as in every other command: the session, or the
folder, whose project vibestd finds ([server.md](server.md#session-requests)). `--project-id` wins over that folder.

Discovery has four levels, all from the contract: `vibest api` lists the
groups with their operation count and description, `vibest api <group>` lists its operations one line each,
`vibest api <operationId> --help` shows the description, the fields and one example, and `vibest api --search '<words>'`
lists the operations whose id or description holds every word. Exit codes: 0 success, 1 the call failed, 2 the command
line is wrong.

## Lifecycle

Three levels, three verbs. Each leaves more of the session in place than the one below it.

### interrupt

Execution level. `vibest interrupt <id>` stops the running execution. The session stays, and its terminal stays. That execution sends no reply. The next `vibest send` continues the same session.

`vibest send --steer <id> <text>` (`session.send` with `delivery: "steer"`; without it the delivery is `queue`) is delivered at the session's next step without stopping it; a harness that cannot take it mid-turn (its definition does not pull its inbox: agy, grok) is interrupted first, after the insert commits, with the access rules of an interrupt too. vibestd queues the message marked `steer` on its `session.inbox.enqueued` fact. A harness that takes its inbox (Claude Code, Pi, OpenCode) takes the pending steered rows while a turn runs, at its next tool call, into the open execution (`inbox.take` with `turn: true`); plain sends still wait for the execution to end. At idle a steered row is batched like any other, first, in the order they were sent, so a typed harness and a session that made no further tool call get it first after the execution ends. On a session with no live process it is pending input that Dispatch starts or resumes the session with, and a session waiting for a free slot keeps its place. To stop a session, `vibest interrupt`. A direct forward can steer on the owner. A queued return to the sender’s origin cannot.

### stop

Process level. `vibest stop <id>` ends the session's process with reason `stopped`. The session and its worktree stay. Input that arrived before the stop is held back, and nothing starts the session again until the next `vibest send`, which resumes it. A session with no live process (still waiting for a slot, or already ended) is not stopped: one waiting for a slot answers "not running; archive it with --yes to cancel the queued start".

### archive

Session level. `vibest archive <id>` ends the session for good. While the session has messages it has not taken, the archive is refused and lists them; `--yes` archives it and drops them. It closes the terminal and removes the worktree after saving unsaved work in `refs/vibest/<session id>` for 90 days. It keeps the record, the messages, the replies and the branch. If saving fails, the worktree stays and the command says why. `--keep-worktree` keeps it anyway. Nothing about an archived session comes back; start a new one. `vibest ls --stopped` still lists it, as exited.

## Handoff

`vibest handoff <id> [--harness <h>] [--provider <p>] [--model <m>]` hands this session over to another harness, provider or model; the session id and conversation continue. Leaving `--harness` out keeps the current harness, and `--model` alone keeps its provider; `--provider` alone does not keep the model, which belongs to the old provider.

Make before break. The current process keeps running, untouched, while vibestd checks the new choice (preflight) and starts a new process in the same worktree, without taking another admission slot. When the new process fails to start or is not ready in time, it is ended with the reason, the command exits non-zero with that reason, and the session, its current process, inbox and edges are unchanged. When it is ready, vibestd writes `session.handoff.done` in one transaction with the switch, an open execution is recorded `interrupted` (reason handoff), and the old process ends with reason `handoff`. The new harness gets a handoff input built from vibestd's own records: the task, the issues the session is on, the messages it received and sent, each execution's reply or failure, and a note naming the previous harness and model that asks it to read `git status` and `git diff`. Handing back to a harness and provider the session ran on before resumes that harness session, and its handoff input holds only what happened since it left. A session with no live process takes the new choice at once; its next input starts it. A second handoff while one is in progress is refused. A handoff stays in the owning environment ([multi-environment.md](multi-environment.md)).

vibest never hands a session over on its own, and a root session is switched with `vibest --resume <id> --harness <h>` instead, with the same handoff input.

## Other environments

`vibest run --environment <environment> -- <prompt>` starts work there. To reach a session, pass its environment
separately from the bare session ID, for example `vibest result <id> --environment <environment>`. This also applies
to `send`, `read`, `interrupt`, `stop`, `handoff` and `archive`. Without a target, lookup is local. A project-scoped
`vibest ls` can include rows from multiple owners.

`vibest api` mirrors the API, with `--environment-id` and UUIDs only; every other command takes `--environment` with a
name or a UUID.

`<environment>` is a name or a UUID from `vibest environment ls`: of a saved environment, or of a guest for
`vibest environment revoke`. A value in UUID form is only ever an ID. Any other value must equal a name; the CLI looks it
up with `environment.list` and sends the UUID. When several environments have the name, the command asks which one in a
terminal; otherwise it fails and lists them with their UUIDs. No match is `EnvironmentNotFound`. A printed command shows the name when one saved environment has it, else the UUID.

`<device>` in `vibest device remove` is a name, in any case, or an ID from `vibest device ls`. No match is `DeviceNotFound`;
several of one name fail with `AmbiguousDevice`, which lists their IDs.

`session link`, `session unlink`, the repeatable `run` flags `--from`, `--to` and `--with` and the issue flags
`--session`, `--add-session` and `--remove-session` take one full session ID each. When the CLI knows other
environments, it reads the session here first, then in each connected one, and sends vibestd the ID with the environment it was found in.
A session it finds nowhere is `SessionNotFound`, and nothing is sent. See [S67](../features/sessions.md#s67-session-links) and [P10](../features/project.md#p10-issues).

## Skills

`skills/` is the one source. `core` is the overview that routes to `delegate`, `pipeline`, `deep-research`, `brainstorm`, `bug-hunt`, `swarm`, `mcp`, `automation`, `attention` and `a2ui`; like them it
is also copied into each harness plugin, where only its description is in context until an agent reads it.
