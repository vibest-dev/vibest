# Sessions

A session keeps its identity across harness runs. By default a child starts in a new pane and worktree.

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
repository, detached, at the commit the project's checkout is on, or at the one `--base` names (S94). A project's setup command
runs in it before the agent starts ([CFG4](config.md#cfg4-a-setup-command-for-new-worktrees)). Its options work: `--title` names it, `--provider` and `--model` choose what it runs on, `--env` reaches the harness but is
never stored (so a run with `--env` that would have to wait for a slot is refused: `no free slot; --env cannot be kept
for a later start`); `--env` applies to the session's first harness run only, and a later run (a resume, a
restart after `vibest upgrade`) starts with what vibest resolves itself (the provider and model the session records,
keys from the vault by reference) plus the runtime's own environment, and `--runtime-session` picks the herdr session it opens in. `--worktree` and `--split` place the directory and the pane separately (S76–S79). `--file <path>` attaches a file (S57). `vibest ls` shows the title, harness, provider, model and where it runs. The started session records the session that ran
it as its creator. `vibest run` in a terminal that is not a session is refused and says to open a session with bare
`vibest`: no worktree or pane is made. The worktree is made when the run is accepted, before its harness starts, so a
session that waits for a slot already has it; a launch that fails keeps the worktree, and the session's next input
starts it there.

## S94. Where a new worktree starts

`vibest run --base <branch>` starts the new worktree at that branch, tag or commit instead of the commit the project's
checkout is on. A branch of a remote is written with the remote (`origin/main`, `origin/feat/login`); vibest fetches that one branch first,
so the session starts at what the remote has now, and git shows the same in the checkout. Any other name is read in the
checkout as it is, and nothing is fetched. The checkout's own branch and files do not change, and the worktree is
detached as always.

With `--environment` the name is read, and fetched, where the command runs; the other environment starts at that
commit and refuses the run when its checkout lacks it ([M11](environments.md#m11-a-project-of-several-repositories-in-another-environment)).

An unknown name refuses the run and says how a remote's branch is written; a fetch that fails refuses it with git's message.
`--base` is refused with `--worktree`, whose directory is already on a commit, and in a project of several
repositories. A refused run leaves no worktree and no session.

## S76. A new worktree and a new pane

Neither `--worktree` nor `--split`: the session gets its own worktree, and its pane opens the usual way (a new terminal on hc, a new window on Rex).
In the herdr-app Changes picker, a detached worktree is identified by its session title (including stopped and archived
sessions) or, when it has no session, its folder. The short commit remains visible.

## S77. `--split` alone

`vibest run --split <id>` gives the new session its own worktree and opens its pane as a split of that session's pane, when that runtime can split. On Rex the split is in the same window. hc has no split, so the run is refused: it says hc has no split and to leave `--split` out or use `--worktree`. Leaving `--runtime` out uses that session's runtime. Another `--runtime`, `--runtime-session`, or placement in another environment is refused, and so is a session on another runtime.

## S78. `--worktree` alone

`vibest run --worktree <id>` uses that session's directory and opens the pane as usual. Vibest keeps the directory
while another live session uses it. After the last one leaves, S6 and S27 govern cleanup. `--runtime` and
`--runtime-session` still place the pane. A remote placement, an archived session, a session in another project or a
missing directory is refused.

## S79. Both flags

`--worktree <id> --split <id>` is the old combined start: that session's directory, and a pane split from its pane. The refusals of each flag still apply.

## S5. Reading sessions

`vibest result` prints `{ session, reply }`. Before the first execution ends, `reply` is null. After that it holds the
latest ended execution’s status and full reply text. Both `vibest result` and `vibest ls` cut the task at 500 characters.
An execution Vibest ended as lost or on exit has no reply text. A late reply to a lost execution belongs to that
execution, never a later one.

A prompt the user types in a subagent’s terminal starts one execution of that subagent. It ends once and `vibest result`
shows its reply. By default, the session that started the subagent hears about a completed execution only when the
subagent sends a message ([S3](inbox.md#s3-an-execution-end-sends-nothing)).

`vibest status` identifies the running server. `vibest ls` shows the agent, the current or latest execution with a
first-line reply summary, and `state`: `queued` (waiting for a slot), `running` (an execution is open), `open`, `stopped`
(by `vibest stop` until the next message) or `archived`. `vibest issue get <n>` lists an issue’s sessions. The agent's observed
status and the worktree's git state are read apart, with `session.status` (`vibest api session.status`, a map from session id to status,
and the `session.status` event on the event stream): when one session's worktree cannot be read, its `git` is
`{ type: "unknown", error }` (`git cannot read it` when the folder is gone), every session is still listed, and the others keep their git state.
On the event stream a change's stored facts, its `session.updated` row and its `session.status` row go out at once: the agent's
status with the git state vibestd read last (`{ type: "unknown", error: "git has not answered yet" }` before the first answer). vibestd
then asks git, and sends `session.status` again only when the answer differs, so a slow repository holds back only its own git state.
After `vibest archive`, `vibest ls` omits the session unless `--stopped` is set, then lists it as `archived`.

## S92. What a session needs from you

`SessionInfo` carries `needs`, which `vibest ls`, `session.get` and the `session.updated` event show, so every client says the same:

| `needs`  | Meaning                                                                                                  | Shown as    |
| -------- | -------------------------------------------------------------------------------------------------------- | ----------- |
| `answer` | It waits for you: a permission prompt, or an open attention item ([P11](project.md#p11-attention-queue)) | `Needs you` |
| `look`   | It finished and you have not looked at it yet                                                            | `Done`      |
| `null`   | Nothing: it works, or it finished and you have seen it                                                   | its status  |

vibestd stores on each session whether it finished unseen, so the web UI, the phone app and herdr-app agree. What makes a session need a look:

- an execution that completed, failed or never started and left a reply or an error. One that ends without a word, is
  interrupted or is lost leaves `needs` as it was;
- in a root session, and in a subagent whose starter is archived. While its starter lives, a subagent's result is the
  starter's to read, so it needs a look only after an execution that you alone wrote to.

It is seen, on every client at once, when:

- a client shows it: the web UI and the phone app while its page is open, herdr-app with vibest's layout while its
  terminal is in front. They call `session.markSeen`, which only the user may call
  (`vibest api session.markSeen --session-id <id>`);
- you look at its pane in herdr after it finished: herdr then says `idle` instead of `done`;
- you write to it: a prompt in its terminal, `vibest send` from your own shell, or a message from a client.

Reading an agent in a terminal that tells vibest nothing does not count until you write. Sessions that finished before
the upgrade that added this count as seen. An environment on an older vibest sends no `needs`, and clients then show
its sessions by their observed status.

## S6. Archiving

`vibest archive` closes the pane and ends the harness. It removes a clean Vibest-managed worktree once no other live
session uses it and the process checks in S27 allow removal. After the pane closes, the recorded harness, its children
and the shell that started it have up to 10 seconds to exit. Uncommitted changes, commits on no branch or
`--keep-worktree` keep the worktree. A branch preserves its commits even if they have not been pushed. Archive names
each reason for keeping a worktree and still finishes; the session does not come back.
`vibest archive` of a session with queued messages it has not taken (pending messages, or a task it was given and has
not started) is refused with `SessionArchiveRefused`, which lists each one's sender and first line and says to pass
`--yes`; nothing is archived. `vibest archive --yes` archives it and ends those messages `dropped` without a notice to
anyone. `vibest project archive --force` and the sweep of projects whose directory is gone archive their sessions as
`--yes` does. Check `S9-archived` covers both.

## S9. A limit on running harnesses

`"concurrency": [{ "max": N }]` in `~/.vibest/vibest.json` limits child starts across projects on this environment.
Root sessions always open but count toward the limit. Without the key there is no limit. Edits apply without a restart.

When all slots are taken, `vibest run` records the task and returns at once. `vibest ls` and `vibest result` show
`queued`. A send that would resume an exited harness waits the same way. Starts proceed in order as harnesses exit,
stop or are archived, or the limit rises or is removed. `vibest archive` refuses a queued session unless given `--yes`
(S6), which cancels the start and drops its task without a notice, even across a restart. `vibest stop` leaves it queued
(S66). Sessions still waiting when vibestd restarts start after it is back, in the order they were
accepted and with the harness, provider and model they were accepted with. A run with `--env` is refused when it
would have to wait (S1). A running session takes messages as usual whatever the limit. `vibest doctor` shows the limit. A rule with `harness` or `agent`, an unknown field, or a `max` that is not a
positive integer is a problem and is not applied. A `concurrency` value that is not a list is a problem too, and the
last valid rules stay in force.

## S20. Ids and read

`vibest run` returns the owning `environmentId` and a bare `sessionId` (`ses_` and 26 characters, newest first
when sorted). herdr names the agent `s-` followed by that ID. The session's system prompt reaches its harness as launch text, not as a file the harness reads.
`vibest result` and `vibest read` take a full ID or unique prefix in the selected environment
(`--environment <environment>`, local by default). `vibest read` prints at most N terminal lines with `--lines N`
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
`planner` (returns a plan for someone else to implement) and `reviewer` (reports problems in a change). The last three
are told to change nothing. `--agent` names the agent. Otherwise `agent.hook("experimental.choose.before")` hooks
choose it once. A child defaults to `general`. A new root starts with `defaultVibestAgent` if set; see
[S69](entry.md#s69-the-first-run-asks-only-what-it-needs) for the interactive choice and non-interactive default.
A remote run sends the chosen id for lookup in the destination environment. An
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
worktree, branch and messages stay. `vibest ls --stopped` lists the session as `stopped`. The next `vibest send` resumes
the same conversation in a new terminal; a message that arrived before the stop does not wake it. For a queued start,
stop does nothing and says to archive with `--yes` to cancel it. For an exited session, it says a message resumes it.
If the terminal does not close, the stop fails and the session keeps running with its execution as it was. The event log
records the process's end as `stopped` and who stopped it. A session cannot stop a root; the user can. An archived
session is refused. `vibest stop <id> --environment <environment>` reaches a session in another environment; the stop fails while that peer is disconnected. A plugin stops a session with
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

## S95. Messages that wait, and files with a message

`experimental.session.queue` (the user only) lists the messages that wait for a session, in the order it gets them: the
text, the names of the files sent with it, whether it waits for the end of the turn or steers, and the sender when it is
not the person. The `session.inbox` events say when to read it again. `experimental.session.takeBack` takes back a
message the person sent: the agent never sees it, and the answer has its text and files, to change and send again. The
views show waiting messages under the conversation with "Edit", which puts the message back into the field, and "Send
now", which takes it back and sends it as a steer (S74). A message that is being handed to the agent or was handed to
it, or that another agent sent, answers `MessageNotQueued`.

`session.send` takes `files` from the person: vibestd writes them to a folder of their own for each message,
`<project folder>/sessions/<session id>/files/<message id>/`, and names each path on a line of its own after the text,
`<attachment><absolute path></attachment>`, which the agent reads. The transcript and the queue show the files by name
instead of those lines; a text that quotes such a line of another message shows it as text. Taking a message back deletes
its folder. An agent names a path in its text; `files` from a session is refused.

## S96. Answering what the agent asks

A harness that asks the person something in its terminal also asks it in the clients: Claude its permission dialogs, its
questions and its plans, OpenCode its questions. The terminal and a client show the same request, and the first answer
counts. `experimental.session.requests` (the user only) lists what a session asks now, `session.request.changed` on the
event stream says when to read it again, and `experimental.session.answer` answers one:

- a permission: the tool, what would run (the command, the patch of an edit, the content of a file to write, else the
  tool's input), what a yes allows beyond that ("Runs outside the sandbox", "Replaces every match in the file",
  "Replaces the whole file if it exists") and the harness's own choices. A call with an option vibest does not know shows
  its whole input. Claude's choices are "Yes", "No" and, when Claude suggests a rule, a yes that says which rule it adds
  and where.
- a question: its choices, one or several, and the person's own words instead of or beside them.
- a plan: its text, each permission it asks for along with it, "Yes" and "No".

A "No" takes the person's words with it, and the agent goes on with them; without words the agent stops, as in its
terminal. An answer that the request does not offer, or for a request that is closed, answers `RequestNotOpen`. vibest
stores no request and answers none itself: a request is open only while the harness waits (an OpenCode question also
closes here when the person goes on in another conversation of that terminal), and what may run without asking stays the
harness's own setting.

These stay in the terminal: what Claude's own subagents ask, and whatever Pi, Grok and agy ask. OpenCode runs with its
permissions granted, so it asks for none.

## S97. Text while it is written

`experimental.session.live` (the user only) follows one session: a stream of the text and reasoning its agent
is writing and the transcript does not have yet. An item holds all of it and takes the place of the last one, about five
times a second; a client that opens the session midway gets what is there. An item without parts says that the transcript
has the text now: the client reads on and drops what it showed. A harness may write its record a moment after it says it
is done, so vibestd reads the transcript first and sends that item once the text is there, after two seconds at the
latest. The views show the text under the conversation, reasoning as "Thinking…".

Claude, Pi and OpenCode send it. Grok and agy record a step when it is whole, and their steps show then. vibestd keeps
only the newest text of a turn that runs, in memory. While no client follows a session, its agent sends every two seconds
instead. What a subagent inside the harness writes is not part of it.

## S98. What an agent runs with, and changing it

`experimental.session.chat` (the user only) says what the harness of a running session reports: its model, its effort and
the efforts it can be set to (empty when they are not known), how full its context is, and its commands.
`session.chat.changed` on the event stream says when to read it again. A change made in the terminal shows too.

`experimental.session.control` changes the model or the effort, or runs one of the commands, and answers its id.
`controls` of `experimental.session.chat` says under that id what became of it: `waiting`, `done` or `failed`, with what
the harness answered or why it failed. The model must be in the harness's own list (`harness.models`); what is not
offered, and a session that does not run, answers `ControlNotOffered`. A model or effort is changed at once, a command
runs once the turn has ended. What the harness does not take within 10 seconds has failed, and so has what still waits
when the process it was asked of ends. Vibest never asks a second time by itself.

`changes` says what a new model or effort reaches: `session` (Pi, OpenCode) or `default` (Claude, which also keeps it as
the person's default for new sessions, as its own `/model` and `/effort` do); `null` means it cannot be changed here. The
views say it in the menu. Claude asks in its terminal before it leaves a model whose cache is still warm; a model picked
in the chat answers that with yes for the switch to that model only, unless a hook or a rule of the person decides
otherwise.

`commands` are the ones that can be finished in the chat: the person's and the plugins' commands and skills, and
compacting. `terminalCommands` names the others: they open a dialog, sign in or out, or begin or leave a conversation.
In the field of the web and the phone:

- A message that starts with one of the commands (`/compact keep the plan`) runs it. Choosing one puts its name in front
  of what is written.
- A command of the terminal is not sent; the field says that it works there. Nor is a command with files attached.
- Any other text with a slash in front (`/usr/bin/env is missing`) is a message.
- While a change waits the view says so. When it fails the view gives the reason and puts the text back into the field.

Claude, Pi and OpenCode report. Claude's effort is known once a turn ran or it was changed; its efforts come from the
list of models. OpenCode uses a model picked in its terminal from the next prompt on, and the view shows it then; a
`/compact` that still runs when another conversation is opened there fails as not confirmed. For
Grok and agy the view shows the model the session started on, and the rest stays in the terminal. vibestd keeps the facts
in memory.

## S89. A session's transcript

`experimental.session.transcript` (the user only, as `fs.*`) reads a session's conversation as its harness recorded it,
typed prompts and delivered messages alike, as AI SDK `UIMessage`s (`VibestUIMessage`). vibestd reads the harness's record
on the machine that runs the session; a call for a session on another environment is forwarded there. Claude, Pi, Grok,
OpenCode and agy are read; another harness answers one `unsupported` notice.

A message has these parts, the same for every harness:

- text, and collapsed reasoning.
- a step for each tool call, paired with its result: its `kind` (`command`, `edit`, `read`, `search`, `web`, `agent` or
  `other`), a title (a command's first line, a file's path from the session's worktree), when it started and ended, and a
  command's exit code. A command that ended with another code than 0 is a failed step. An edit's output is its patch.
- after a step, by its `toolCallId`: the path and line counts of each file it edited (`removedUnknown` when the
  harness overwrote a file and did not record what was in it), the task list as it stands after it, and the session it started.
- a picture or a PDF, of the person's message or a step's result.
- a notice, for a compaction, a background task that ended, or a record vibest does not know.

A command the person ran themselves (`!git status`) is their message, with the command and its output as a step.

A message names its turn (`executionId`), and `turns` gives each turn on the page: when it began and ended, how, why it
failed, the files its steps edited with their lines, and how many commands ran and failed. A message sent while the agent
worked belongs to the turn it was read in. A message vibest delivered has its `messageId` and, when it is not the
person's, its `sender`; its text comes without the lines vibest puts around it (a handoff without the session
instructions), and messages delivered together show as one each, in the order they were delivered. Files the person sent
with it are parts of the message (S95).

The first page is the last 50 messages; `before` reads older ones, `after` reads what was written since a page, its last
turn always again included, since a tool's result lands in the message that called it and a turn's facts change until it
ends. More than a page of new messages, or a last turn no longer on the active branch (a rewind), answers the latest page
with `replaced: true`, and the view starts over from it. A partial last line is left out until it ends. A new harness
session id (Claude's `/clear`) starts a new transcript: `after` then answers its latest page with `replaced: true`. Pages
carry no reasoning text, tool input beyond its path, tool output, error text or picture (a failed step says only
`failed`); `part=<ref>` answers one part's full content. Each accepted hook report (a prompt, a tool call, a turn end)
emits `session.transcript.changed` on the event stream once vibestd has taken it in, and so does a new harness session id.
The first page and `before` decode the whole conversation; `after` and `part` read from their place on, with Claude's
task calls before it.

Claude's transcript is `~/.claude/projects/<worktree path, each character other than a letter or digit as ->/<harness session id>.jsonl`,
read along its active branch (a rewound branch is left out; a compaction continues from the record before it), with every
call of a parallel batch and with a message that was sent while Claude worked, at the place where Claude read it. agy's is
`~/.gemini/antigravity-cli/brain/<conversation id>/.system_generated/logs/transcript.jsonl`; its tool calls carry no id,
so each pairs with the next tool step after it, in order. Pi's is the file ending in `_<harness session id>.jsonl` in
`~/.pi/agent/sessions/--<worktree path without its first slash, / as ->--/` (`PI_CODING_AGENT_DIR` moves `~/.pi/agent`),
read along its active branch. OpenCode's is its database, `~/.local/share/opencode/opencode.db` (`XDG_DATA_HOME` moves
`~/.local/share`). Grok's is the session's own database, `~/.grok/agent-host/sessions/<harness session id>/session.sqlite`
(`GROK_HOME` moves `~/.grok`); its layout is not documented, so a session file of a version vibest does not know answers one
`unsupported` notice. vibestd opens both databases read-only and only for the read. A harness definition's `transcript`
reads the messages from a place on; core only pages them.

## S93. What one turn changed, and going back before it

A turn is one execution of a session, named by the session id and its `executionId`. vibestd saves the files of the
session's folder when a turn starts and when it ends, for every harness. All three operations are the user's only.

- `vibest turn ls <session>` lists the turns, newest first, with the summary and how many files and lines each one
  changed. `changes` is null while a turn runs and when no files were saved for it; `failure` says why a turn failed.
- `vibest turn diff <session> <turn>` prints one patch per file, new files included. While the turn runs it is what
  changed until now.
- `vibest turn restore <session> <turn>` puts the files back to what they were before the turn; later turns are undone
  too. Commits, the branch and the index stay as they are, and the agent is not told. Going back to before a later turn
  puts its files back again.
- `vibest turn restore <session>` returns the files to what they were before going back, with everything a person had
  changed then. The answer of going back names this command in `undo`.

Both name the folder, list every file they would write or remove, mark those that were changed outside the session's
turns, and ask `[Y/n]`. `--yes` goes on without asking; outside a terminal the command prints the list as JSON and exits 1 without it.
The operation (`experimental.session.turnRestore`) is the same in two calls: without `yes` it changes nothing and answers
the list, with `yes` it goes back.

Going back is refused, and no file is changed, while the session is in a turn (`SessionBusy`), and when another session
worked in the same folder since the turn began (`TurnRestoreRefused`), since its work would be undone too.

Going back writes only files that differ from the state saved just before it, and removes only files that were made since
the turn began and are in that state. So these stay as they are: a file Git ignores, also one that only a `.gitignore`
line of the undone turns ignored (it is then an ordinary new file); a file whose changes Git was told not to look at
(`git update-index --assume-unchanged` or `--skip-worktree`); and a folder with ignored files, or a repository of its own,
that stands where the turn began with something else, which is then not put back and is named in the list (`left`). A file
made since the turn began also stays when the `.gitignore` that going back brings back ignores it: the question lists it,
the answer does not. One kind of ignored file is written over: a file that was not ignored when the turn began. It is
saved, and listed, as any other.

Going back a second time replaces the state to return to only when a file was changed in between. The earlier state is
then kept too, but `vibest turn restore` no longer returns to it; the question names the files that only it holds and the
Git ref that keeps them (`older`), and `git show <ref>:<file>` prints one.

The files are saved as Git objects of the repository itself: a tree with every file Git does not ignore, written through
an index of vibest's own (`turns.index` in the session's folder of the project), and kept by
`refs/vibest/turns/<session id>/<turn>/before` and `after`, and, after going back, `back` (the files as going back left
them), `undone` (the files before it) and `undone-<tree>` (the files before an earlier one). No commit is made, and the
repository's index, branch and hooks are not touched. Unchanged files take no space. Archiving the session deletes its
refs, and Git's own `git gc` then removes the objects.

The first tool call of a turn waits up to 1.5 seconds for the files to be saved; when it takes longer the turn runs
without them and has no diff (`TurnUnavailable`). The same holds for every turn in a folder that is not the top of a Git repository.
Sessions that share a folder keep their list and diffs, and a diff then holds what every one of them, and the person,
changed during the turn. The contents of submodules are not saved.

The web app shows the last 20 turns of a session that changed files under its conversation, each opening to its files and
their lines. It has no button for going back.
