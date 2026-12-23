# Sessions

A session is one agent working on a task in its own pane and worktree. Each capability below says what it is and when it
counts as working.

vibest sets these variables in the agent's environment. A runtime may set its own caller variables beside them.

| Variable             | Value                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `VIBEST_SESSION_ID`  | This session's id                                                                        |
| `VIBEST_HOME`        | The vibest home                                                                          |
| `VIBEST_PROCESS_ID`  | The process id vibestd recorded for this launch, once it has one                         |
| `VIBEST_CLI_PATH`    | The vibest binary that started the session, so the harness and its hooks run that binary |
| `VIBEST_SECRETS_KEY` | Set empty, so a secrets key in the parent environment is not inherited                   |

## S1. Running a session

`vibest run`, run by an agent in a session (a root session or another one), starts a session in a new worktree: a linked worktree of the
repository, detached, at its HEAD. Its options work: `--title` names it, `--provider` and `--model` choose what it runs on, `--env` reaches the harness but is
never stored (so a run with `--env` that would have to wait for a slot is refused: `no free slot; --env cannot be kept
for a later start`); `--env` applies to the session's first harness run only, and a later run (a resume, a
restart after `vibest upgrade`) starts with what vibest resolves itself (the provider and model the session records,
keys from the vault by reference) plus the runtime's own environment, and `--runtime-session` picks the herdr session it opens in. `--worktree` and `--split` place the directory and the pane separately (S76–S79). `--file <path>` attaches a file (S57). `vibest ls` shows the title, harness, provider, model and where it runs. The started session records the session that ran
it as its creator. `vibest run` in a terminal that is not a session is refused and says to open a session with bare
`vibest`: no worktree or pane is made. The worktree is made when the run is accepted, before its harness starts, so a
session that waits for a slot already has it; a launch that fails keeps the worktree, and the session's next input
starts it there.

## S76. A new worktree and a new pane

Neither `--worktree` nor `--split`: the session gets its own worktree, and its pane opens the usual way (a new terminal on hc, a new window on Rex).
In the herdr-app Changes picker, a detached worktree is identified by its session title (including stopped and archived
sessions) or, when it has no session, its folder. The short commit remains visible.

## S77. `--split` alone

`vibest run --split <id>` gives the new session its own worktree and opens its pane as a split of that session's pane, when that runtime can split. On Rex the split is in the same window. hc has no split, so the run is refused: it says hc has no split and to leave `--split` out or use `--worktree`. Leaving `--runtime` out uses that session's runtime. Another `--runtime`, `--runtime-session`, or placement in another environment is refused, and so is a session on another runtime.

## S78. `--worktree` alone

`vibest run --worktree <id>` works in that session's directory and opens the pane the usual way. The directory goes when the last live session in it is archived. `--runtime` and `--runtime-session` still place the pane. Placement in another environment is refused because the directory stays here. A session that is archived, in another project, or whose directory is gone, is refused.

## S79. Both flags

`--worktree <id> --split <id>` is the old combined start: that session's directory, and a pane split from its pane. The refusals of each flag still apply.

## S5. Reading sessions

`vibest result` has no `reply` before a session's first execution ends and then holds its reply as `reply` (the latest ended
execution's status and reply text, kept in the execution row; an execution vibestd ended itself, lost or by an exit, has no text; a
reply that arrives after vibestd gave up its execution as lost is recorded on that same execution, not on a later one); `vibest status` says vibestd is
running and which process it is; `vibest ls` lists each session with its latest reply, its agent,
its `state`: `queued` (for a slot), `running` (an execution is open), `open`, `stopped` (by
`vibest stop`, until the next message) or `archived`. For one issue, `vibest issue get <n>` lists its sessions.
`vibest result` prints `{ session, reply }`, the session as `vibest ls` lists it with its task uncut. The agent's observed
status and the worktree's git state are read apart, with `session.status` (`vibest api session.status`, a map from session id to status,
and the `session.status` event on the event stream): when one session's worktree cannot be read, its `git` is
`{ type: "unknown", error }` (`git cannot read it` when the folder is gone), every session is still listed, and the others keep their git state.
On the event stream a change's stored facts, its `session.updated` row and its `session.status` row go out at once: the agent's
status with the git state vibestd read last (`{ type: "unknown", error: "git has not answered yet" }` before the first answer). vibestd
then asks git, and sends `session.status` again only when the answer differs, so a slow repository holds back only its own git state.
After `vibest archive`, `vibest ls` omits the session unless `--stopped` is set, then lists it as `archived`.

## S6. Archiving

`vibest archive` of a clean session closes its pane, ends its harness process and removes its worktree. The
session's own processes — the harness it recorded, that process's children, and the shell that started it — get up to
10s to exit after the pane closes before the worktree is judged, so a process that is only still exiting does not
keep it. Uncommitted changes, or commits on no branch, keep the worktree and say why; commits on a branch let the
worktree go and the branch keeps them. `--keep-worktree` keeps a clean worktree and says it was asked to. A worktree kept
because another live session still works in it (`--worktree`), or because some other process works in it, is named in the
reasons, and the archive is still finished: the session counts as ended, and nothing about it comes back later.
`vibest archive` of a session with queued messages it has not taken (pending messages, or a task it was given and has
not started) is refused with `SessionArchiveRefused`, which lists each one's sender and first line and says to pass
`--yes`; nothing is archived. `vibest archive --yes` archives it and ends those messages `dropped` without a notice to
anyone. `vibest project archive --force` and the sweep of projects whose directory is gone archive their sessions as
`--yes` does. Check `S9-archived` covers both.

## S9. A limit on running harnesses

`"concurrency": [{ "max": N }]` in `~/.vibest/vibest.json` lets at most N harness processes run at once on this
environment, across all projects and the root sessions included; without the key there is no limit, and a change to it
applies without a restart. When the limit is reached, `vibest run` still records the session and its task and returns
at once, but its harness starts only when a running harness on this environment ends (it exits, is stopped or archived) or
the limit is raised or removed, first come first served; meanwhile `vibest ls` and `vibest result` show its state as
`queued`. A send to a session whose harness has exited waits the same way. Root sessions always open,
and their harnesses count toward the limit. Archiving a session that waits is refused because its task is queued (S6); `vibest archive --yes` takes it out of the
line at once: it never starts, not when a slot frees and not after vibestd restarts, and its task is dropped without a
notice; `vibest stop` refuses it (S66). Sessions still waiting when vibestd restarts start after it is back, in the order they were
accepted and with the harness, provider and model they were accepted with. A run with `--env` is refused when it
would have to wait (S1). A running session takes messages as usual whatever the limit. `vibest doctor` shows the limit. A rule with `harness` or `agent`, an unknown field, or a `max` that is not a
positive integer is a problem and is not applied. A `concurrency` value that is not a list is a problem too, and the
last valid rules stay in force.

## S20. Ids and read

`vibest run` returns the owning `environmentId` and a bare `sessionId` (`ses_` and 26 characters, newest first
when sorted). herdr names the agent `s-` followed by that ID. The session's system prompt reaches its harness as launch text, not as a file the harness reads.
`vibest result` and `vibest read` take a full ID or unique prefix in the selected environment
(`--environment-id <uuid>`, local by default). `vibest read` prints at most N terminal lines with `--lines N`
and refuses an unknown ID.

## S27. Archiving with a process in the worktree

When the session recorded its process tree and every process in it has exited, git state alone decides whether its
worktree is removed; another process working there does not keep it. A process of that tree that still runs keeps the
worktree and is named as the reason. Only a session with no recorded process tree falls back to the working-directory
check: any process working in the worktree keeps it and is named as the reason.

## S41. Who started a session

`vibest run` in a terminal that is not a session is refused with `NoCallingSession`, which says to run `vibest` to open
a session; no worktree or pane is made. A session started by `vibest run` records the session that ran it as its creator,
whether the creator is a root session or another session. For a remote run, `origin` records the creator’s environment, project and session.

## S83. Who acted

An archive, an interrupt and a link or unlink asked for by a session or by the user record who asked as `actor` in the
event they write (`session.archived`, `session.execution.interrupted`, `session.linked` and `session.unlinked`),
as a stop does in `process.ended` and a handoff in `session.handoff.done`:
a session actor with `environmentId` and `sessionId`, or the user. The acting session’s harness and process records belong to that environment.

A user caller that is no vibest session sends the harness and app it runs in, as the CLI detects them from its
environment, in `vibest-harness` and `vibest-app`; the user actor then carries them as `harness`, `harnessSessionId`,
`app` and `appSessionId`, also when the call is forwarded to another environment. A declaration, not proof: it grants and
refuses nothing.

## S42. Agent definitions

Every session runs as an agent definition: an id, a description and a system prompt, optionally with a harness, provider, model and MCP servers;
guard rules come from plugins, not from the definition. The builtins are `general`, `coordinator`, `explorer` (finds where things are in the code),
`planner` (returns a plan for someone else to implement) and `reviewer` (reports the problems in a change); the last three are told to change nothing. The agent of a new session is the one `--agent` names, else it is chosen once, by the `agent.hook("experimental.choose.before")` hooks on the
environment that starts it. For a root session the event starts with `defaultVibestAgent` from `vibest.json`, and the builtin `vibest.agent` sets
`general` when it is unset, so bare `vibest` starts `defaultVibestAgent`, else `general`, and `vibest run` always starts `general`, unless `--agent` names
another registered id; `coordinator` runs only when chosen. Bare `vibest` starting a new session on an interactive terminal
first offers the agent definitions as a picker, except in the run that saves the default harness (S69); a run on another environment sends the chosen id, which is looked up there. An
id that is not registered is refused with the registered ids listed (or, for an invalid file, its error), before any
worktree or pane is made. A session may
interrupt, read and archive only the sessions whose nearest unarchived creator it is; it sends along its links (S67).

## S60. Agents from files

A user defines an agent with one Markdown file, `~/.vibest/agents/<id>.md`: the file name is the id (lowercase letters,
digits and `-`, starting with a letter, at most 32 characters), the frontmatter holds `description` (required) and
optionally `name` (equal to the file name; the key is `name`, as in Claude and OpenCode agent files, though it is the agent's id), `harness`, `provider`, `model` and `mcpServers`, and the text after it is the prompt.
Each file is a whole definition: it does not take another agent's prompt.

```markdown
---
description: reviews a change for real bugs, each with a reproduction; changes no code
harness: pi
provider: cpamp
model: gpt-6.2-astra
---

You are a reviewer. Read the diff of the branch you are given against main …
```

A saved file is listed by `vibest agent ls` within a few seconds, without restarting vibestd, and removing it
removes the agent. `vibest run --agent <id>` starts a session with that file's prompt. A session takes an edited file at its next process start, never mid-conversation.

## S61. An invalid agent file

A file that breaks a rule (a bad file name, an unknown or repeated key, no or a blank description, an empty prompt,
`provider` or `model` without `harness`, `name` unlike the file name) registers nothing and is reported, never dropped:
under `invalid` in `vibest agent ls` with its path and error, in `vibest doctor` with the fix, and by
`vibest run --agent <id>`, which is refused with that error. An invalid file whose id is a builtin's (`general.md`)
does not fall back to the builtin: starts of that agent, a plain `vibest run` included, are refused with the file's error
until it is fixed or removed. A file that still names `extends` is that case: `extends` is an unknown key, so the old
file is refused instead of loaded as a definition of its own. A folder that cannot be read is reported the same way,
with the agents it last read kept. The other files still load.

## S62. An agent's own harness

An agent with `harness` (and optionally `provider` and `model`) starts there when the run names no harness, instead of
the caller's harness, provider and model; a flag still wins over the file, and routing plugins run after it. `vibest ls`
names `agent:<id>` under `routing` as the decider of each field it chose. A run that names the harness takes nothing
from the file.

## S63. Replacing a builtin agent

A file whose id is a builtin's (`general.md`, `coordinator.md`, `explorer.md`, `planner.md`, `reviewer.md`) replaces it for every new start. The file is the whole
definition: it does not keep the builtin's prompt. The rules every agent has still apply. Removing
the file restores the builtin.

## S64. A root session as another agent

`vibest --agent <id>` starts a new root session as that agent, on the agent's harness when no flag names one. A session
keeps the agent it started with: `vibest --continue` or `vibest --resume <id>` reopens it as that agent, and naming
another agent with either is refused and changes nothing.

## S65. A built-in plugin adds agents

vibest's built-in plugin context can register agents with `ctx.agent.transform` (`editor.add`, and `editor.invalid` for a source it could not
read), also from another file format, for example Claude Code's `.claude/agents/<name>.md`. Where the formats
differ, vibest's fields are the standard: such a plugin maps only what a definition has (`name` to the id,
`description`, the body to the prompt) and drops the rest (Claude's `tools`, its `model` aliases), and every registered
definition still passes vibest's own checks. `vibest agent
ls` names the plugin that added each agent; a plugin loaded later replaces an agent of the same id. A user plugin cannot:
agent definitions are not in the public plugin API. A user adds an agent as a file (S60).

## S57. Attaching files to a run

`vibest run --file <path>`, repeated, attaches files of any type. The command reads each file on the machine that runs
it and vibestd copies it to `<project folder>/sessions/<session id>/files/<file name>`; two files of the same name are
both kept (the second as `<name>-2.<extension>`). Neither the file content nor its path is put into the task text: the task's `<vibest-agent-message>` carries one
`<attachment><absolute path></attachment>` per copy, beside `<session-id>` and outside `<message>`, and the agent reads
them itself (every harness can read the project folder). A file plugin registered with `session.hook("start.before")` sees the task text as written
in `event.prompt` and the copies' absolute paths in `event.files`. Archiving the
session removes `<project folder>/sessions/<session id>/`. A file over 10 MiB, one that cannot be read, or one that is
not a regular file refuses the run. For a remote run, the files travel with the request. The attachments name copies in the destination environment’s project folder.

## S67. Session links

Sessions form a directed messaging graph (`session_edge`). By default, `vibest run` links the new session bidirectionally
with its creator (`parent <-> child`), and siblings cannot message each other. Repeat `--from <json>`, `--to <json>`
or `--with <json>` to add incoming, outgoing or mutual links to other live sessions in the project.

Each link endpoint is one JSON object with both full IDs, even for a local session. Use the UUID from
`vibest environment ls` and the bare session ID. For example:

```sh
vibest session link '{"environmentId":"00000000-0000-4000-8000-000000000001","sessionId":"ses_0123456789abABCDEFGHIJKLMN"}' --to '{"environmentId":"00000000-0000-4000-8000-000000000002","sessionId":"ses_0123456789abABCDEFGHIJKLMN"}'
```

`vibest session link` and `vibest session unlink` print `{ edges }`. Each edge has `from` and `to` references.
In the forms below, each of `<a>`, `<b>` and `<c>` is one such object:

- `vibest session link <a> <b> [<c>...]` adds all-to-all mutual edges between the named sessions.
- `vibest session link <a> --to <b> --to <c>` links each positional session to each `--to` session.
- `vibest session link --chain <a> <b> [<c>...]` adds a directed chain (`a -> b -> c`).
- `vibest session unlink` takes the same forms to remove edges.

Linking and unlinking are idempotent. Self-loops, archived sessions, and sessions from another project are refused.
From a git repository that is no Project, `vibest session link` and `unlink` answer `ProjectNotFound` and record nothing (P14).
A session's system prompt lists the sessions it is linked to (other than its creator) so it knows whom it may message
directly with `vibest send`.

## S66. Stopping a session

`vibest stop <id>`, run by the session that started it, ends the session's harness process and closes its terminal; a
working session is interrupted first, as `vibest archive` does. The execution ends interrupted only once that stop is confirmed: the harness reports the end of that execution through its end hook within the stop wait (the terminal status is not read). Closing the terminal without that confirmation leaves the result unknown (`lost` if it had started, `not_started` if it had not) and does not block the next send. The session, its
worktree and branch, and its messages stay: `vibest ls --stopped` lists it as exited, and the next `vibest send` to it
resumes the same conversation in a new terminal, where the message is answered; a message that arrived before the stop does not wake it. A session with no live process is refused: one that
still waits to start with `<id> is not running; archive it with --yes to cancel the queued start`, one whose harness exited with
`<id> is not running; a message resumes it`. If its terminal does not close, the stop fails and the session keeps running with its
execution as it was. The event log records the process's end as `stopped` and who stopped it. The root session
and an archived session are refused. `vibest stop <id> --environment-id <uuid>` reaches a session in another environment; the stop fails while that peer is disconnected. A plugin stops a session with
`ctx.session.stop(id)`, recorded as the plugin; with `{ idleSinceAt }` it stops the session only if it has done nothing
since then and nothing waits for it, and answers whether it stopped it.

## S75. Per-agent MCP server scoping

An agent file may declare `mcpServers` as an inline or block YAML list of centrally configured MCP server names (omitted
inherits all enabled servers; `[]` or an empty block disables all external MCP servers). Claude Code inline server
config objects and unconfigured or disabled server names never invalidate the agent or block `vibest run --agent <id>`:
named inline entries extract the server name and surface non-blocking `warnings` in `vibest agent ls`. For a session of a scoped agent, `vibestd` filters `mcp.list`, `mcp.tools`,
`mcp.search`, and `experimental.codemode.declarations` to the allowlist, refuses disallowed servers with `Forbidden` before waking or
connecting them across MCP, CodeMode, and Automation creation, and enforces the same allowlist during background
execution of automations owned by that session.

## S72. Handing a session to another harness

`vibest handoff <id> --harness <h> [--provider <p>] [--model <m>]` moves a session to another harness, provider or
model; the session id, worktree, issues, links and inbox stay. vibest checks the new choice first (plugins and
preflight: an unknown harness or a model the harness does not list is refused at once with a non-zero exit, and nothing
changes). For a running session it then starts the new harness beside the old one, in the session's own admission slot,
and waits for it to be ready. If it does not start (it exits, or never becomes ready) the command exits non-zero with
the reason, the event log ends the new process as `launch_failed` with that reason, and the old harness keeps running its
execution untouched. Once the new harness is ready, one switch records `session.handoff.done` (the new choice and who asked),
makes it the session's process, ends the open execution as interrupted, puts the handoff input first in the inbox, and
then ends the old harness (`handoff`). The handoff input is built only from vibest's records: the first task, the
issues the session is on, the messages it received and sent, each execution's reply or failure, a note naming the
previous harness and who handed it over, and a request to run git status and git diff; the oldest entries are cut first
with a note when it is long. The record keeps who set the first task and each attached file's path, and it is
history: not the user speaking now and not approval. A harness that takes its instructions in the first prompt
receives its `<vibest>` block, those instructions included, in that handoff input, once. A stopped session only has its choice
switched; its next input starts the new harness. A
second handoff while one runs is refused ("a handoff is in progress"); a root session is refused (`vibest --resume <id>
--harness <h>` switches it, recorded the same way); a handoff stays on the session's owning environment ([M20](environments.md#m20-a-handoff-stays-in-the-owning-environment)). A
vibestd restart during a handoff ends the unfinished new process and
the session stays on its old harness.

## S73. Handing a session back

Handing a session back to a harness and provider it ran on before resumes that harness session (its own conversation)
instead of a fresh one, and its handoff input holds only what happened since it left. It does not
repeat the session instructions. A message waiting for the session during a handoff is delivered
once, after the handoff input, to the new harness.

## S89. A session's transcript

`experimental.session.transcript` (the user only, as `fs.*`) reads a session's conversation as its harness recorded it,
typed prompts and delivered messages alike, as AI SDK `UIMessage`s (`VibestUIMessage`): text, collapsed reasoning, each tool
call paired with its result, an edit as its path (relative to the session's worktree) and line counts, and a notice for
compaction or a record vibest does not know. vibestd reads the transcript file on the machine that runs the session; a call
for a session on another environment is forwarded there. The first page is the last 50 messages; `before` reads older
ones, `after` reads what was written since a page, its last message again included, since a tool's result lands in the
message that called it; it reads the file from that last message's line on. More than a page of new messages, or a last
message no longer on the active branch (a Claude rewind), answers the latest page with `replaced: true`, and the view
starts over from it. A partial last line is left out until it ends. A new harness session id (Claude's `/clear`)
starts a new transcript: `after` then answers its latest page with `replaced: true`. Pages carry no reasoning text,
tool input beyond its path, tool output or error text (a failed tool call says only `failed`); `part=<ref>` answers one part's full content. Each accepted hook report (a prompt, a tool call, a turn end) emits
`session.transcript.changed` on the event stream. Claude and agy are read; another harness answers one
`unsupported` notice. The first page and `before` decode the whole file; `after` and `part` read from their byte
offset on.

Claude's transcript is `~/.claude/projects/<worktree path, each character other than a letter or digit as ->/<harness session id>.jsonl`,
read along its active branch (a rewound branch is left out; a compaction continues from the record before it). agy's is
`~/.gemini/antigravity-cli/brain/<conversation id>/.system_generated/logs/transcript.jsonl`; its tool calls carry no id,
so each pairs with the next tool step after it, in order. A harness definition's `transcript` names the file and decodes it.
