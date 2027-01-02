# Sessions

A session keeps its identity across harness runs. By default a child starts in a new pane and worktree.

vibest sets these variables in the agent's environment. A runtime may set its own caller variables beside them.

| Variable              | Value                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VIBEST_SESSION_ID`   | This session's id                                                                                                                                |
| `VIBEST_HOME`         | The vibest home                                                                                                                                  |
| `VIBEST_PROCESS_ID`   | The process id vibestd recorded for this launch, once it has one                                                                                 |
| `VIBEST_CLI_PATH`     | The vibest binary that started the session, so the harness and its hooks run that binary                                                         |
| `VIBEST_SECRETS_KEY`  | Set empty, so a secrets key in the parent environment is not inherited                                                                           |
| `DISABLE_AUTO_UPDATE` | `true`, so oh-my-zsh by default does not ask to update itself before the agent starts; `zstyle ':omz:update' mode prompt` in `.zshrc` still asks |

## S1. Running a session

`vibest run`, run by an agent in a session (a root session or another one), starts a session in a new worktree: a linked worktree of the
repository, detached, at the commit the project's checkout is on, or at the one `--worktree-base` names (S94). Run from a root session in a
worktree made by hand ([S14](project.md#s14-several-repositories)), it starts at the commit that worktree is on. A setup command runs in it before the agent starts ([CFG4](config.md#cfg4-a-setup-command-for-new-worktrees)). Its options work: `--title` names it, `--provider` and `--model` choose what it runs on, `--env` reaches the harness but is
never stored (so a run with `--env` that would have to wait for a slot is refused: `no free slot; --env cannot be kept
for a later start`); `--env` applies to the session's first harness run only, and a later run (a resume, a
restart after `vibest upgrade`) starts with what vibest resolves itself (the provider and model the session records,
keys from the vault by reference) plus the runtime's own environment, and `--runtime-session` picks the herdr session it opens in. `--worktree` and `--split` place the directory and the pane separately (S76–S79). `--file <path>` attaches a file (S57). `vibest ls` shows the title, harness, provider, model and where it runs. The started session records the session that ran
it as its creator. `vibest run` in a terminal that is not a session is refused and says to open a session with bare
`vibest`: no worktree or pane is made. The worktree is made when the run is accepted, before its harness starts, so a
session that waits for a slot already has it; a launch that fails keeps the worktree, and the session's next input
starts it there.

## S94. Where a new worktree starts

`vibest run --worktree-base <branch>` starts the new worktree at that branch, tag or commit instead of the commit the
project's checkout is on. A branch of a remote is written with the remote (`origin/main`, `origin/feat/login`); vibest fetches that one branch first,
so the session starts at what the remote has now, and git shows the same in the checkout. Any other name is read in the
checkout as it is, and nothing is fetched. The checkout's own branch and files do not change, and the worktree is
detached as always.

With `--environment` the name is read, and fetched, where the command runs; the other environment starts at that
commit and refuses the run when its checkout lacks it ([M11](environments.md#m11-a-project-of-several-repositories-in-another-environment)).

An unknown name refuses the run and says how a remote's branch is written; a fetch that fails refuses it with git's message.
`--worktree-base` is refused with `--worktree`, which uses a session's directory as it is and makes no new worktree, and in
a project of several repositories. A refused run leaves no worktree and no session.

## S76. A new worktree and a new pane

Neither `--worktree` nor `--split`: the session gets its own worktree, and its pane opens the usual way (a new terminal on hc, a new window on Rex).
When the worktree is made on this machine and the repository has no commit, the run is refused: `<repository> has no commit yet`, `Next: Make one, then run vibest again.`
In the Changes picker, a worktree carries a session's title only when exactly one session works in it. A detached worktree
counts stopped and archived sessions too and, without that one title, is identified by its folder. The short commit
remains visible.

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
An execution Vibest ended as lost or on exit has no reply text. A late reply that names a lost execution, or one that
ended `not_started`, belongs to that execution, never a later one.

When a harness reports nothing about the message it was started with within 60 seconds, that execution ends `not_started`
and the session's creator is told so, with the last lines of its terminal: the harness may be signed out, or its hooks did
not run. Without its hooks it may be working all the same, but Vibest does not see its turns end and does not check its
tool calls.

A prompt the user types in a subagent’s terminal starts one execution of that subagent. It ends once and `vibest result`
shows its reply. By default, the session that started the subagent hears about a completed execution only when the
subagent sends a message ([S3](inbox.md#s3-an-execution-end-sends-nothing)).

A turn Claude Code starts by itself, such as after a background subagent has ended, is an execution too: `vibest ls`,
`vibest result` and the clients show its reply. Its end sends nothing, also when it fails.

`vibest status` identifies the running server. `vibest ls` shows the agent, the current or latest execution with a
first-line summary of its reply, or of its error when it failed, and `state`: `queued` (waiting for a slot), `running` (an execution is open), `open`, `stopped`
(by `vibest stop` until the next message) or `archived`. `vibest issue get <n>` lists an issue’s sessions. In an agent's session both print of each session only
`sessionId`, `parentSessionId`, `title`, `harness`, `execution` with its `outcome` and `summary`, and `state`, plus `environmentId`
when it is on another computer; `--full` prints everything. A person, `vibest api session.list` and the apps always get everything. The agent's observed
status and the worktree's git state are read apart, with `session.status` (`vibest api session.status`, a map from session id to status,
and the `session.status` event on the event stream): when one session's worktree cannot be read, its `git` is
`{ type: "unknown", error }` (`git cannot read it` when the folder is gone), every session is still listed, and the others keep their git state.
A command that agy left running in its background does not make it `working`: its terminal goes on saying so, but once its turn has
ended `session.status` says `idle`, until its next turn starts. After a failed turn it says
`error` also when the terminal says `blocked` (Claude Code and Grok, after refused credentials) or `idle` (OpenCode), unless a
request or an attention item is open. The session's `needs` follows it: it is not `answer` then.
On the event stream a change's stored facts, its `session.updated` row and its `session.status` row go out at once: the agent's
status with the git state vibestd read last (`{ type: "unknown", error: "git has not answered yet" }` before the first answer). vibestd
then asks git, and sends `session.status` again only when the answer differs, so a slow repository does not hold back anything else
of the session. It asks git when it has no answer yet, and again at each accepted hook report of a prompt, of a request for the
user and of a turn end. A tool call does not ask git, so a branch an agent makes shows when its turn ends. The git commands of
these reads run two at a time over all sessions, so other git work does not wait for them; with many agents a new branch shows later.
After `vibest archive`, `vibest ls` omits the session unless `--stopped` is set, then lists it as `archived`.
`session.list` with `stopped=true` includes archived sessions by default. With `archived=false` it lists stopped sessions without archived ones.

A stream sends a session's `session.updated` or `session.status` again only when it says something else than the last one it sent.
A client that connects again gets each of them from the start. From another computer an equal `session.updated` still comes, because this
computer may see the terminal by then.

## S92. What a session needs from you

`SessionInfo` carries `needs`, which `vibest ls`, `session.get` and the `session.updated` event show, so every client says the same:

| `needs`  | Meaning                                                                                                  | Shown as                                                                               |
| -------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `answer` | It waits for you: a permission prompt, or an open attention item ([P11](project.md#p11-attention-queue)) | `Needs you` while its terminal is blocked, else its status: Attention counts its items |
| `look`   | It finished and you have not looked at it yet                                                            | `Done`, or `Error` when its last execution failed or never started                     |
| `null`   | Nothing: it works, or it finished and you have seen it                                                   | its status                                                                             |

While a session reads `Error`, the Overview says that it stopped with an error, and why. Its page in the web UI keeps saying
so after you looked, until its next execution starts.

vibestd stores on each session whether it finished unseen, so the web UI, the phone app and herdr-app agree. What makes a session need a look:

- an execution that completed, failed or never started and left a reply or an error. One that ends without a word, is
  interrupted or is lost leaves `needs` as it was;
- in a root session, and in a subagent whose starter is archived. While its starter lives, a subagent's result is the
  starter's to read, so it needs a look only after an execution that you alone wrote to. A turn a subagent starts by
  itself is its starter's to read too.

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

`vibest archive` closes the pane and ends the harness. It removes a Vibest-managed worktree once no other live
session uses it and the process checks in S27 allow removal. After the pane closes, the recorded harness, its children
and the shell that started it have up to 10 seconds to exit. `--keep-worktree` keeps the directory.

Before removal, Vibest saves changed, deleted and new files in a local commit on top of `HEAD` under
`refs/vibest/<session id>` in each affected repository. It uses a temporary index, skips ignored files, runs no
hooks and does not sign. A branch preserves its commits even if they have not been pushed. If only detached commits
are at risk, Vibest makes an empty commit on top of `HEAD` so the 90 days start at archive time. Each archive clears
saved refs whose snapshots are older than 90 days. Restore the files with `git worktree add <folder> refs/vibest/<session id>`.

Archive names the ref or the reason it kept the directory, including a nested Git repository or a failed save.
The session does not come back. Archiving it again retries saving and removing any worktree it kept.

`vibest archive` of a session with queued messages it has not taken (pending messages, or a task it was given and has
not started) is refused with `SessionArchiveRefused`, which lists each one's sender and first line and says to pass
`--yes`; nothing is archived. `vibest archive --yes` archives it and ends those messages `dropped` without a notice to
anyone. `vibest archive` accepts one or more session ids (`vibest archive <id...>`), archiving them in order with the same
flags and one result line per session; a session that cannot be archived prints its error without stopping the rest
and makes the command exit non-zero. `vibest project archive --force` and the sweep of projects whose directory is gone archive their sessions as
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
check: after the pane closes, Vibest waits up to 10 seconds for the worktree to clear. Any process still working
there keeps it and is named as the reason.

## S41. Who started a session

`vibest run` in a terminal that is not a session is refused with `NoCallingSession`, which says to run `vibest` to open
a session; no worktree or pane is made. A session started by `vibest run` records the session that ran it as its creator,
whether the creator is a root session or another session. For a remote run, `origin` records the creator’s environment, project and session.
Every answer about such a session then has `remoteParent`, the creator’s `{ environmentId, sessionId }`, while its
`parentSessionId` is null. The field is left out for every other session, also for one that a person started from another
environment, and by an older vibestd.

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
choose it once. `vibest run` without `--agent` defaults to `general`. A session a person opens starts with
`defaultVibestAgent` if set, else as `coordinator`; see [S69](entry.md#s69-the-first-run-asks-only-what-it-needs) for the
interactive choice. `agent.list` (`vibest agent ls`) names that default first: the definition in `defaultVibestAgent`, else
`coordinator`. It does not ask the hooks, so a plugin's own choice does not show there.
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
with its creator (`parent <-> child`), and siblings cannot message each other. Repeat `--from <id>`, `--to <id>`
or `--with <id>` to add incoming, outgoing or mutual links to other live sessions in the project.

Each link endpoint is one full session ID. vibest looks for it here first, then in each connected environment, so a session in an
environment that is not connected is `SessionNotFound`. For example:

```sh
vibest session link ses_0123456789abABCDEFGHIJKLMN --to ses_0123456789abABCDEFGHIJKLMO
```

`vibest session link` and `vibest session unlink` print `{ edges }`. Each edge has `from` and `to` references.
In the forms below, each of `<a>`, `<b>` and `<c>` is one such ID:

- `vibest session link <a> <b> [<c>...]` adds all-to-all mutual edges between the named sessions.
- `vibest session link <a> --to <b> --to <c>` links each positional session to each `--to` session.
- `vibest session link --chain <a> <b> [<c>...]` adds a directed chain (`a -> b -> c`).
- `vibest session unlink` takes the same forms to remove edges.

Linking and unlinking are idempotent. Self-loops, archived sessions, and sessions from another project are refused.
From a git repository that is no Project, `vibest session link` and `unlink` answer `ProjectNotFound` and record nothing (P14).
A session’s opening instructions list whom it can message directly with `vibest send`, with its creator named separately.

When `vibest session link` or `vibest run` adds outgoing links to a running session, Vibest sends it one notice per
command. For example, linking a, b and c tells a `You can now message: ses_b (agent Write part 2), ses_c (agent Review)`.
A one-way link tells only the sender. Each environment tells its own sessions, naming a remote partner as
`ses_b (on <environment-id>)`. The session that made the link gets no notice, including when it starts an agent.
Existing links and unlinks send nothing. Waiting and stopped sessions read the list at launch; a notice never starts them.

A busy Claude Code, Pi or OpenCode session gets the notice as a [steer](inbox.md#s85-a-steer-reaches-a-working-session-between-tool-calls).
Antigravity and Grok Build get it after the turn, without interruption. An idle session takes an ordinary turn.

## S66. Stopping a session

`vibest stop <id>`, run by the session that started it, ends the session's harness process and closes its terminal; a
working session is interrupted first, as `vibest archive` does. The execution ends interrupted only once that stop is confirmed: the harness reports the end of that execution through its end hook within the stop wait (the terminal status never confirms a stop). Closing the terminal without that confirmation leaves the result unknown (`lost` if it had started, `not_started` if it had not) and does not block the next send. The session, its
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
issues the session is on, the messages it received and sent, what a person typed in its terminal, each execution's reply or failure, a note naming the
previous harness and who handed it over, and a request to run git status and git diff; the oldest entries are cut first
with a note when it is long. The record keeps who set the first task and each attached file's path, and it is
history: not the user speaking now and not approval. A harness that takes its instructions in the first prompt
receives its `<vibest>` block, those instructions included, in that handoff input, once. A stopped session only has its choice
switched; its next input starts the new harness. A
second handoff while one runs is refused ("a handoff is in progress"); a root session is refused (`vibest --resume <id>
--harness <h>` switches it, recorded the same way, with the same handoff input; there the old harness is stopped before the
new one starts, and a harness that takes no messages by itself, agy or Grok Build, gets the input as its first prompt, at most
30,000 characters long); a handoff stays on the session's owning environment ([M20](environments.md#m20-a-handoff-stays-in-the-owning-environment)). A
vibestd restart during a handoff, or a caller that goes away before the switch, ends the unfinished new process and
the session stays on its old harness.

## S73. Handing a session back

Handing a session back to a harness and provider it ran on before resumes that harness session (its own conversation)
instead of a fresh one, and its handoff input holds only what happened since it left. It does not
repeat the session instructions. A message waiting for the session during a handoff is delivered
once, after the handoff input, to the new harness.

## S95. Files with a message, and taking a message back

`session.send` takes `files` from the person, 25 MiB together: each with its name and its content, so a photo of a phone
needs no path on the machine that runs the agent. vibestd writes them to a folder of their own for each message,
`<project folder>/sessions/<session id>/files/<message id>/`, and names each path on a line of its own after the text,
`<attachment><absolute path></attachment>`, which the agent reads. More than 25 MiB answers `FilesTooLarge` with the size
and the limit, and nothing is sent. An agent names a path in its text; `files` from a session is refused.
`session.launch` takes them with a first prompt ([S90](entry.md#s90-a-first-prompt-vibest----prompt)).

The conversation (S89) shows the files by name in a message's `delivered`, instead of those lines;
`experimental.session.message.get` answers their content. A text that quotes such a line of another message shows it as
text.

`experimental.session.inbox.list` (the user only, as the two below) lists the messages that wait for a session, from the
person, agents and vibest, the oldest first: `queue` waits for the end of the turn, `steer` for the next step. One that
could not be delivered is in it too, with the reason in `failed`: the person's own until they cancel it, any other until a
later message is delivered. One the agent took into the turn that runs stays in it until the conversation (S89) has it,
which can be as late as the end of the running step. `experimental.session.inbox.update` changes the `delivery`; `steer`
is a client's "Send now", and stops the turn of a harness that reads nothing while it works (Grok Build, agy).
`experimental.session.inbox.cancel` takes a message out: the agent never sees it, its folder is deleted, and the answer has
its text and files, to change and send again. An agent whose message the person cancelled hears nothing. A message that is
being handed to the agent or was handed to it answers `InboxItemNotWaiting`. So does one typed into a terminal whose agent did not report it: it may have
been read, and stays in the list until the agent reports it, or, when it is not the person's, until a later message is
delivered. Grok Build never reports its own `/compact`: that leaves the list 8 seconds after it was typed, as done. When
the person stops a turn, a client first cancels what waits from the person and gives it back to them:
`session.interrupt` leaves the inbox as it is.

The `session.inbox` events on the event stream (`enqueued`, `delivery.changed`, `delivered`, `dropped`) say when to read
the list again, and `session.message.updated` that the conversation may have one of it by now.

## S98. What an agent runs with, and changing it

`session.get` has the model a running session uses (`provider`, `model`) and its effort (`variant`, null when the harness
does not say), as the harness reports them; `session.model.selected` on the event stream brings a change, also one made in
the terminal. `experimental.session.contextUsage` (the user only, as the operations below) says how full its context is,
and `session.usage.updated` brings each new measure. The variants of each model are in `harness.models`.

`experimental.session.switchModel` changes the model, the effort or both, and answers once the harness has changed it. What
the harness refuses or does not do within 30 seconds answers `ModelNotSwitched` with its reason, and so does a session that
does not run. Of a model and an effort the first can be changed when the second is refused: `session.get` says what is in
use. `switchModel` of `harness.get` says what a change reaches: `session` (Pi, OpenCode) or `default` (Claude, which also
keeps it as the person's default for new sessions, as its own `/model` and `/effort` do); `null` means it cannot be
changed here (Grok Build, agy). Claude asks in its terminal before it leaves a model whose cache is still warm; a model
picked in the chat answers that with yes for the switch to that model only, unless a hook or a rule of the person decides
otherwise.

`experimental.command.list` lists the harness's commands and skills. Those with `terminal: true` open a dialog, sign in or
out, or begin or leave a conversation, or are a command of a Pi extension, of which Pi does not say what became of it: they
work only in the terminal. `experimental.session.command` runs one of the
others, `compact` included. It waits in the inbox like a message, under the text the person would type (`/compact keep the
plan`), is handed over alone once the turn has ended, and is an execution of its own, which ends as failed with the reason
when the harness refuses it. A prompt template or a skill is done when its turn is; one that starts no turn is not started,
like a message no turn took. A name that is not listed answers `CommandNotFound`, one of the terminal
`CommandNeedsTerminal`. A message of the person that begins with a listed command runs it too; any other text with a slash
in front (`/usr/bin/env is missing`), and every message of an agent, stays a message.

Claude, Pi and OpenCode report. Claude's effort is known once a turn ran or it was changed. OpenCode reports the
conversation on its screen, and on its home screen (`/new`) the model the next one gets. OpenCode uses a model picked in
its terminal from the next prompt on, and the session shows it then. Grok and agy report nothing: the session shows the
model it started on, and the rest stays in the terminal. vibestd keeps what is reported in memory, for the process that
reported it; what a new harness reports while it takes over in a handoff shows once the session runs in it.

## S89. A session's messages

`experimental.session.message.list` (the user only, as `fs.*`) reads a session's conversation as its harness recorded
it, the newest message first, typed prompts and delivered messages alike, as AI SDK `UIMessage`s (`VibestUIMessage`).
vibestd reads the harness's record on the machine that runs the session; a call for a session on another environment is
forwarded there. Claude, Codex, Kimi Code, Pi, OpenCode, Kilo, Grok, agy and Qwen Code are read; another harness answers one `unsupported` notice. A record
whose form vibest does not know answers one `unsupported` notice too, and the terminal goes on working. So does a record
that is not found, once a turn of that conversation has ended; before that the list is empty.

A message has these parts:

- text, and that the agent thought, without its words.
- a step for each tool call, paired with its result: its `kind` (`command`, `edit`, `read`, `search`, `web`, `agent` or
  `other`), a title, when it started and ended, and a failed command's exit code. The title of an `other` step is all a
  client shows of it (`github: search issues · retry`, `Skill · commit`); another kind's says only what the step was
  about, and is empty when the harness did not say. While a to-do is open the title of the list is
  `To-dos · <current to-do> · 2 of 5`: the first one at it, else the first to do, and its place in the list; else `To-dos`.
  A command the person ran themselves (`!git status`) is their message, with the command as a step; a background task that
  ended is a step of its own. A step carries no input, output or error text (`null`; a failed one says only `failed`),
  except a question, a plan and a to-do list. These have the harness's own data: its tool name, what the tool was given as
  `input`, and as `output` what the harness recorded, not the sentence it wrote for the model. Each harness has its own
  types, in [harness-tools.ts](../../packages/schema/src/harness-tools.ts) and as schemas of the contract
  (`ClaudeAskUserQuestionOutput`); `metadata.harness` and `toolName` say which one it is. vibest does not make one form of
  them, and a tool without a type is a step like any other. A field the type does not name is left out. vibest splits agy's answer, a text, into one for
  each question. An answer of agy or Grok that it cannot read is `null` in a list and the recorded text in the message read
  alone. `output` is also `null` where the harness recorded nothing, as for a plan of Grok or the list of agy,
  which is in the `input`. A step the person refused — where the harness records the refusal clearly, as Claude Code does
  — has state `output-denied` with `approval: { id, approved: false, reason? }`, where `reason` is what the person wrote
  and stays in a list; where a harness does not distinguish a refusal, it stays `output-error`.
- after a step: the path (relative to the session's worktree) and line counts of the file it edited, by its `toolCallId`,
  and the session it started. `added` and `removed` are absent when the record does not say what the file held before,
  as when Pi writes a whole file, or agy one that may have been there.
- a picture or a document the person added or a tool returned: its type, name and size in bytes. In a list its `url` is
  empty; the message alone has the content as a data URL.
- a notice, for a compaction or a record vibest does not know.

A message names its turn (`executionId`). The end of a turn is a message of its own after the last one of the turn:
`idle:<executionId>`, of the role `system`, with one part `data-vibest-idle` that says when the turn began and ended, how,
why it failed, the files its steps edited with their lines, and how many commands ran and failed. A file with one edit
whose lines are not known has none here, and a client shows no sum over the files then. A turn that runs has
none. A turn without a message, such as a command the harness refused (S98), has its end after the last message before it.
The error of the provider that a turn failed on stands there alone, and one the harness tried again with success nowhere.
Claude's end says the first line of that error, or that it was a usage limit, and only that it was an error of the API when
Claude Code gives no line; the error itself is the last text of the turn.
A command that stopped because the turn was interrupted is not a failed one, and a command the person refused is neither
counted as run nor as failed. A message sent while the agent worked
belongs to the turn it was read in; a command the person ran (`!git status`) belongs to none.

A prompt with which vibest delivered messages lists them in `delivered`, in the order they were delivered: each with its `messageId`, its whole text without
the lines vibest puts around it, and its `sender` when it is not the person. An answer to an attention item names the
item's summary there, not its id, which only the agent needs. A command stands there as it was sent (`/again`), also where
the harness writes the command's text in its place. The text part stays what the terminal shows.
The files the person sent with a message are its `files` (S95). A steer that
began the next turn, because its own had no further tool call (S74), is listed with the prompt of that next turn.
The line vibest gives first to an agent that was started without a task, when its harness takes its instructions in the
first prompt, is left out; the answer to it stays.

`experimental.session.message.get` answers one message of the list with what a list leaves out: the content of its
pictures and documents, of the files the person sent with it, and of its plans, and why a question or a plan failed.
Questions and to-do lists are whole in the list already. With `part`,
the `ref` that the list gives one of these, it reads and answers that one alone, as the only part of the message, without
`delivered`. A `size` of 0 says that there is nothing to read. The end of a turn has nothing more than the list says and
is not read alone.

A list has 50 messages, or `limit`; the end of a turn counts and comes with the last message of its turn. `cursor.next`
reads the older ones, and is absent when there are none. `cursor.previous` reads the last turn again and what came since,
because a tool's result lands in the message that called it: a message of an id the client has takes its place. When
nothing was written since and no turn began or ended, it answers no messages and the same cursor, and does not read the
record. While a command that agy started in an earlier turn of the page still runs, it reads from that turn on. A cursor
answers `InvalidCursor` when its record is gone: a new harness session id (Claude's `/clear`), or a last turn that is no
longer on the active branch (a Claude rewind). So does `cursor.previous` when it would answer more than `limit` messages,
or more than 50 with a smaller `limit`. The client then lists again without one: where that page begins with a message the
client has, what is before it stays, else its view starts over. A partial last line is left out until it ends. The
cursor carries what tells that nothing is new: how far the turns and deliveries of the session were, and the size of the
file (Claude, Pi, agy), the number of the session's last event (OpenCode) or the id of the newest root (Grok).

`session.message.updated` says that the messages changed. It comes on `event.subscribe` with the session's `sessionId`,
for the user only, as the text while it is written does (S97), and on no other stream: once when the stream opens and
once for each change, also one that a person made in the terminal between two turns. While such a stream is open vibestd
looks at the same marks 20 ms after the record's folder tells of a write to it (a database tells of the write before the
commit can be read), at most ten times a second, and every half second besides, because macOS does not tell of a write to
a database that stays open (Grok Build, OpenCode); while none is, it does not look. A client that missed one misses nothing: it
reads with the `cursor.previous` it has.

A read costs what it answers, however long the file: a list is read backwards from the end or from its cursor until the
turns it shows are complete, `cursor.previous` from its byte offset on, and one message from its line to the next message.
A list keeps no picture and no long output of the lines it reads. Lines that are no part of a conversation (Claude's file
history snapshots) are passed over unread.

Claude's transcript is `~/.claude/projects/<worktree path, each character other than a letter or digit as ->/<harness session id>.jsonl`,
or the same file under `CLAUDE_CONFIG_DIR` when the user's login shell sets it and the file is there. It is read along
its active branch (a rewound branch is left out; a compaction continues from the record before it), with every call of a
parallel batch and with a message that was sent while Claude worked, at the place where Claude read it. agy's is
`~/.gemini/antigravity-cli/brain/<conversation id>/.system_generated/logs/transcript_full.jsonl`, or
`transcript.jsonl` beside it, where agy cuts long texts, when there is no full one; its tool calls carry no id, so each
pairs with the next tool step after it, in order. How a command in the background ended is looked for up to 8 MB on.

Pi's is `~/.pi/agent/sessions/--<worktree path, each / as ->--/<time>_<harness session id>.jsonl` (`PI_CODING_AGENT_DIR`),
read along its active branch. OpenCode's is the rows of its session in `~/.local/share/opencode/opencode.db`
(`XDG_DATA_HOME`), Grok's `~/.grok/agent-host/sessions/<harness session id>/session.sqlite` (`GROK_HOME`); vibestd opens
both databases read only. There a cursor and an id hold a message's number instead of a byte offset. What the
person took back with `/undo` in OpenCode is left out. A harness definition's `transcript` finds the record and reads it;
its `attachment` reads a picture that the record keeps elsewhere, which only the message alone asks for.

## S101. Changing an earlier message

`experimental.session.message.resend` (the user only) changes an earlier message of the person and goes on from there: the
agent leaves that message and everything after it out of the same conversation and is sent the new words. Files stay as
they are. It works while the agent rests, with a harness whose `harness.get` says `editMessages` (Claude Code, Pi but not
oh-my-pi, OpenCode); a stopped session is started first. `metadata.editable` of a message says that it can be changed:
the person wrote it (sent from a client or the CLI with a request id, or typed in the terminal), it is not the first message of the conversation and it
does not stand before the last compaction. An agent's message, vibest's, an automation's and an answer to an attention item
are never editable. Claude Code goes back only to before a message typed in its terminal or sent by the person since this
came. What cannot be done, a way back the agent refuses included, answers `MessageNotEdited`, nothing is sent and the
conversation stays as it was; on OpenCode this is so while an `/undo` of file changes stands.

## S96. Answering what an agent asks

What an agent asks the person in its terminal, a client of vibest can answer too, where the harness lets vibest see the
question and answer it. The terminal and a client show the same request, and the first answer counts. In
Claude's auto mode the terminal shows only that a hook runs while the session's own question waits.
One exception: while an agent works on an execution that an automation started, nobody is there, so Vibest refuses the
question at once, as a person's No with words (AUTO14).
Only the user may read and answer it. The event stream says when a request opens and when it is over, with the answer when a
client gave it.

`experimental.session.permission.list` lists what the agent wants to do: the `action`, what would run (the command, the
patch of an edit or of a file to write, else the tool's input) and what a yes allows beyond that ("Runs outside the
sandbox", "Replaces every match in the file", "Replaces the whole file if it exists"). A call with an option vibest does not
know shows its whole input. The patch of a file to write compares it with the file on the disk, which is still the old one;
a file that is not there is all new. When the old text cannot be read, or is too large to compare, the detail is the text to
write alone, and a client marks no line of it as new. `experimental.session.permission.reply` answers `once`, `reject` or,
when Claude suggests a rule or a mode, `always`: the permission's `always` says what that adds and where, and is null when
it is not offered.

`experimental.session.form.list` lists the other requests as forms, and `experimental.session.form.reply` answers one: for
each field, by its key, the value of an option or the person's own words. `metadata.kind` says what the form is:

- `question`: a field for each question, with one choice (`string`) or several (`multiselect`). `custom` says that the
  person's own words are an answer too; a field without options takes only them. A field left out leaves its question
  unanswered.
- `plan`: the plan is the form's `description`, and its `facts` are the permissions it asks for along with it. `choice` is
  one of three yeses (go on in Auto, accept edits, ask before each edit), which set Claude's mode for the session, or
  "No", and `message` takes the words for a "No". Its `default` is the yes that allows the least.

`experimental.session.form.cancel` declines a form. With a `message` Claude and OpenCode get those words and go on;
without one the agent stops, as in its terminal. For Pi's extension the dialog is dismissed, with or without words. agy's
plan closes only with an answer: without a `message` it stays open and the call answers `InvalidFormAnswer`.

| Harness  | Answered by a client too                                                         | Only in the terminal                                                      |
| -------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Claude   | permissions, questions, plans, also of its own subagents                         | sign-in, menus and notices, network requests of a command in its sandbox  |
| OpenCode | its question tool, the consent to search the web, also of its own subagents      | what an MCP server asks, forms with a page to open or a number to fill in |
| Pi       | the choices, yes-or-no questions and inputs that an extension opens (`ctx.ui`)   | an extension's editor or own screen, Pi's trust question and menus        |
| Grok     | choice questions                                                                 | plans, what an MCP server asks                                            |
| agy      | choice questions and a plan that waits after its turn, in the person's own words | its panel for a plan                                                      |

Grok Build and Antigravity (agy) show their choice questions in the terminal and in Attention and chat. A terminal answer
closes the form. If Grok refuses to show a question, the form goes away too. Answering in a client dismisses the dialog,
stops the turn so the agent cannot guess, then sends the chosen labels or the person's own words as the person's next message. For one question
that is just the answer, for example `Large`. For several, each question goes with its answer, in order, for example
`What size? Large. Which toppings? Cheese, Peppers.` The answer comes before waiting messages. Dismissing the form stops the turn
without sending a message. If the program does not confirm the stop, the person sees why and can retry with the same
choices. An unfinished form goes away when the turn or the program ends.

OpenCode, Grok and agy run without permission prompts, and Pi has none. Grok still asks, in its terminal only, before a
shell command that an `ask` rule of the person's Grok or Claude Code settings fits.

A request of a subagent says which one asks (`subagent`). While a request is open the session needs an `answer`
([S92](#s92-what-a-session-needs-from-you)), also when a subagent asks after Claude's own turn ended. What stays in the
terminal is not listed; the session needs an `answer` then when its terminal runtime reports that it is blocked. A "No"
to Claude takes the person's words with it, and Claude goes on with them; without words it stops, as in its terminal,
while a subagent goes on. After a client's yes to a subagent of Claude, the terminal's dialog stays until the call has
ended, and an answer there changes nothing. An answer for a request that is closed, or `always` where it is not offered,
answers `PermissionNotFound` or `FormNotFound`, and one that does not fit the form's fields `InvalidFormAnswer`. vibest stores no request and answers none itself, except as AUTO14 says: a request is open only while the harness
waits. After a restart of vibestd a waiting integration asks again; the choice questions of Grok and agy stay in the
terminal alone. What may run without asking stays the harness's own setting. In Claude's auto mode that is what its
classifier allows; what the classifier blocks, and what Claude Code itself calls a possible dangerous removal, is asked
instead of refused. Such a question waits for up to three weeks, in bypass mode too, and a yes holds for that call alone.
For this Vibest sets a variable when it starts Claude, also where its module then does not load: there Claude's classifier
decides about a dangerous removal, and the session is reported as one that did not start ([S5](#s5-reading-sessions)).

agy ends its turn when it leaves a plan to review. The plan is then listed as a question without choices, and its answer is
sent as the person's message ([H10](harnesses.md#h10-an-agy-session-runs-on-its-reports)). It leaves the list when the
plan is answered in the terminal.

When a session that another session started is blocked, the one that started it gets a notice with what is asked: `ses_…
(Check the migration) waits for the user since 19:26: Bash "mkdir made-by-d". Only the user can answer, in its pane or in
the app.` A request that vibest has not heard of within three seconds, and what stays in the terminal, is told as "is
reported blocked by its terminal runtime", without what is asked.

## S97. Text while it is written

`event.subscribe` with a `sessionId` sends the events of that session only, and with them, to the user, the text its agent is
writing and the conversation does not have yet. No other stream has it.

- `session.text.started`, `session.text.delta` with the new letters, `session.text.ended`: the conversation has the text
  now, so the client reads on in it and drops what it showed. A harness may write its record a moment after it says it is
  done, so vibestd reads the record first and sends `ended` once the text is there, after two seconds at the latest. A turn
  that ends in any other way, such as a closed terminal, ends its text too.
- `session.reasoning.started` and `session.reasoning.ended`: the agent thinks. What it thinks is not sent.

`ordinal` numbers the texts and the reasoning of a turn, from 0 for the first that a client followed. A client that comes in
the middle gets `started` and one `delta` with all there is; after that only new letters travel, about five times a second.

A session on another machine is followed there: the request names the machine, as every other one does. A machine whose
vibest is too old for it answers `EnvironmentIncompatible`.

Claude, Pi and OpenCode send it. Grok and agy record a step when it is whole, and their steps show then. vibestd keeps
only the newest text of a turn that runs, in memory. While no client follows a session, its agent sends no text: when it
begins to write it asks once, and vibestd answers when a client comes. Claude asks again after half a minute if it still
writes. What a subagent inside the harness writes is not part of it.
