# Sessions

A session is one agent working on a task in its own pane and worktree. Each capability below says what it is and when it
counts as working.

## S1. Running a session

`vibest run`, run by an agent in a session (the entry session or another one), starts a session in a new worktree: a linked worktree of the
repository, detached, at its HEAD. Its options work: `--title` names it, `--provider` and `--model` choose what it runs on, `--env` reaches the harness but is
never stored, `--session` picks the herdr session it opens in, and `--share` runs a second session in the same worktree
in another pane. `--file <path>` attaches a file (S57). `vibest ls` shows the title, harness, provider, model and where it runs. The started session records the session that ran
it as its creator. `vibest run` in a terminal that is not a session is refused and says to open a session with bare
`vibest`: no worktree or pane is made.

## S5. Reading sessions

`vibest result` has no `reply` before a session's first execution ends and then holds its reply as `reply` (the latest ended
execution's status and reply text, kept in the execution row; an execution vibestd ended itself, lost or by an exit, has no text; a
reply that arrives after vibestd gave up its execution as lost is recorded on that same execution, not on a later one); `vibest status` says vibestd is
running and which process it is; `vibest ls` lists the entry session and each session with its latest reply. When one session's worktree cannot be read,
the list still has every session: that row's `git.unknown` is the error (`git cannot read it` when the folder is gone)
and the other rows keep their git state. After
`vibest archive`, only `vibest ls --all` lists the session, as exited.

## S6. Archiving

`vibest archive` of a clean session closes its pane, ends its harness process and removes its worktree. The
session's own processes — the harness it recorded, that process's children, and the shell that started it — get up to
10s to exit after the pane closes before the worktree is judged, so a process that is only still exiting does not
keep it. Uncommitted changes, or commits on no branch, keep the worktree and say why; commits on a branch let the
worktree go and the branch keeps them. `--keep-worktree` keeps a clean worktree and says it was asked to. A worktree kept
because another live session shares it (`--share`), or because some other process works in it, is named in the
reasons, and the archive is still finished: the session counts as ended, and nothing about it comes back later.

## S9. A limit on running harnesses

`"concurrency": [{ "max": N }]` in `~/.vibest/vibest.json` lets at most N harness processes run at once on this
machine, across all projects and the entry sessions included; without the key there is no limit, and a change to it
applies without a restart. When the limit is reached, `vibest run` still records the session and its task and returns
at once, but its harness starts only when a running harness on this machine ends (it exits, is stopped or archived) or
the limit is raised or removed, first come first served; meanwhile `vibest ls` and `vibest result` show it with
`"waitingToStart": true`. A send to a session whose harness has exited waits the same way. Entry sessions always open,
and their harnesses count toward the limit. Interrupting or archiving a session that waits takes it out of the line at
once; a run still waiting when vibestd restarts does not start: it ends `not_started` and its creator gets a notice to
run it again. A running session takes messages as usual whatever the limit. `vibest doctor` shows the limit; a rule with
`harness` or `agent` is reported as not supported yet and is not applied, and a rule with an unknown field or a
`max` that is not a positive integer is reported as a problem and is not applied.

## S20. Ids and peek

`vibest run` answers the session that ran it a session id (`ses_` and 26 characters, newest first when sorted); herdr names the agent `s-` and
that id; `vibest result` takes the full id and `vibest peek` a unique prefix of it; the session's system prompt is a file of its own. `vibest peek` prints the terminal, at
most N lines with `--lines N`, and refuses an id it does not know.

## S27. Archiving with a process in the worktree

Archiving a session while a process still works in its worktree keeps the worktree and names that process as the
reason.

## S40. A hint for an inherited agent identity

A program started from inside an agent session (a GUI app, a terminal server) inherits that agent's `VIBEST_*`
environment, and terminals it opens later pass it on, so `vibest` there counts as that agent. A user-only command
refused there names the agent session the shell carries and the way out for a human: run it as
`env -u VIBEST_SESSION_ID vibest <command>`, or open a terminal that was not started from an agent;
that form then works. An agent that changes or clears that variable before running `vibest` is still refused.

## S41. Who started a session

`vibest run` in a terminal that is not a session is refused with `NoCallingSession`, which says to run `vibest` to open
a session; no worktree or pane is made. A session started by `vibest run` records the session that ran it as its creator,
whether the creator is the entry session or another session, and on another machine it records the session there.

## S42. Agent definitions

Every session runs as an agent definition: an id, a description and a system prompt, optionally with a guard that adds
rules to the ones every agent has. Bare `vibest` opens the entry session as `coordinator`; `vibest run` starts a
`general` session unless `--agent` names another registered id, and on another machine the same id is looked up there. An
id that is not registered is refused with the registered ids listed (or, for an invalid file, its error), before any
worktree or pane is made. A session may
manage (send to, interrupt, peek at, archive) only the sessions it started.

## S60. Agents from files

A user defines an agent with one Markdown file, `~/.vibest/agents/<id>.md`: the file name is the id (lowercase letters,
digits and `-`, starting with a letter, at most 32 characters), the frontmatter holds `description` (required) and
optionally `name` (equal to the file name), `harness`, `provider`, `model` and `mcpServers`, and the text after it is the prompt.
Each file is a whole definition: it does not take another agent's prompt or guard.

```markdown
---
description: reviews a change for real bugs, each with a reproduction; changes no code
harness: pi
provider: cpamp
model: gpt-6.2-astra
---

You are a reviewer. Read the diff of the branch you are given against main …
```

A saved file is listed by `vibest agent list` within a few seconds, without restarting vibestd, and removing it
removes the agent. `vibest run --agent <id>` starts a session with that file's prompt, and the session facts of every
new session list the agents it can start (`<id> (<description>)`, the first 20). `vibest agent show <id>` prints one
definition with its whole prompt. A session takes an edited file at its next process start, never mid-conversation.

## S61. An invalid agent file

A file that breaks a rule (a bad file name, an unknown or repeated key, no or a blank description, an empty prompt,
`provider` or `model` without `harness`, `name` unlike the file name) registers nothing and is reported, never dropped:
under `invalid` in `vibest agent list` with its path and error, in `vibest doctor` with the fix, and by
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

A file whose id is a builtin's (`general.md`, `coordinator.md`) replaces it for every new start. The file is the whole
definition: it does not keep the builtin's prompt or its extra guard. The rules every agent has still apply. Removing
the file restores the builtin.

## S64. The entry session as another agent

`vibest --agent <id>` opens a project's entry session as that agent when it starts a new conversation (none yet, or
`--new`), on the agent's harness when no flag names one. A conversation keeps the agent it started with: bare `vibest`
reopens it as that agent, and naming another agent without `--new` is refused and changes nothing.

## S65. Agents from a plugin

A plugin registers agents with `ctx.agent.transform` (`editor.add`, and `editor.invalid` for a source it could not
read), so a user can support another file format, for example Claude Code's `.claude/agents/<name>.md`. Where the formats
differ, vibest's fields are the standard: such a plugin maps only what a definition has (`name` to the id,
`description`, the body to the prompt) and drops the rest (Claude's `tools`, its `model` aliases), and every registered
definition still passes vibest's own checks. `vibest agent
list` names the plugin that added each agent; a plugin loaded later replaces an agent of the same id.

## S57. Attaching files to a run

`vibest run --file <path>`, repeated, attaches files of any type. The command reads each file on the machine that runs
it and vibestd copies it to `<project folder>/sessions/<session id>/files/<file name>`; two files of the same name are
both kept (the second as `<name>-2.<extension>`). The file content is not put into the task: the task ends with one line,
`Attached files: <absolute path>, …`, naming the copies, and the agent reads them itself (every harness can read the
project folder). A plugin sees that line in `session.start.before` `prompt` and the copies' paths in `files`. Archiving the
session removes `<project folder>/sessions/<session id>/`. A file over 10 MiB, one that cannot be read, or one that is
not a regular file refuses the run. With `--machine`, the files go with the run and the vibestd there copies them into its own project folder, so
the line names paths on that machine; a vibestd there that cannot take files refuses the run and says to run `vibest
update` there.

## S67. Session links

Sessions form a directed messaging graph (`session_edge`). By default, `vibest run` links the new session bidirectionally
with its creator (`parent <-> child`), and siblings cannot message each other. `vibest run` also accepts repeatable
`--from <id>`, `--to <id>` and `--with <id>` flags to add directed or bidirectional edges to existing unarchived
sessions in the same project when the session starts (`--from`, `--to` and `--with` with `--machine` are refused).

`vibest session link` and `vibest session unlink` manage directed messaging edges between live sessions in the same
project and print JSON `{edges}`:

- `vibest session link <a> <b> [<c>...]` adds all-to-all mutual edges between the named sessions.
- `vibest session link <a...> --to <b...>` adds directed edges from each positional session to each `--to` session.
- `vibest session link --chain <a> <b> [<c>...]` adds a directed chain (`a -> b -> c`).
- `vibest session unlink` takes the same forms to remove edges.

Linking and unlinking are idempotent. Self-loops, archived sessions, and sessions from another project are refused.
A session's system prompt lists the sessions it is linked to (other than its creator) so it knows whom it may message
directly with `vibest send`.

## S58. Listing worktrees

`vibest worktree list` prints JSON, grouped by project, of the worktrees vibest made for this machine's projects:
directories under its worktrees root that belong to the project. Each worktree has its path, and for each repository in
it (one, or one folder per repository in a project of several) that repository's folder, its branch or detached commit,
and its state computed then with git: dirty with the number of changed files, unsaved (commits on no branch, lost if
the worktree is removed), or clean. When git cannot read a repository, its state is unknown. The sessions whose
recorded directory is that worktree are listed with their id, title, and whether they are live or archived. Nothing is
stored and no process list is read. `--project <id|folder>` limits the list to one project; a project with no worktrees
is still printed, empty. `--machine <name>` asks that machine, which answers for its own projects. An agent may run it.
An unknown project or machine fails with its own message and prints no list.

## S66. Stopping a session

`vibest stop <id>`, run by the session that started it, ends the session's harness process and closes its terminal; a
working session is interrupted first, as `vibest archive` does. The execution ends interrupted only once that stop is confirmed (the harness leaves working, or it reports the interrupt). Closing the terminal without that confirmation leaves the result unknown (`lost` if it had started, `not_started` if it had not) and does not block the next send. The session, its
worktree and branch, and its messages stay: `vibest ls --all` lists it as exited, and the next `vibest send` to it
resumes the same conversation in a new terminal, where the message is answered. A message already waiting for it when
it stops resumes it at once. If its terminal does not close, the stop fails and the session keeps running with its
execution as it was. The ledger records the process's end as `stopped` and who stopped it. The entry session
and an archived session are refused. A session on another machine is stopped the same way when that machine's vibest
has `vibest stop`; an older one is refused with a hint to update it. A plugin stops a session with
`ctx.session.stop(id)`, recorded as the plugin; with `{ idleSince }` it stops the session only if it has done nothing
since then and nothing waits for it, and answers whether it stopped it.

## S68. Per-agent MCP server scoping

An agent file may declare `mcpServers` as an inline or block YAML list of centrally configured MCP server names (omitted
inherits all enabled servers; `[]` or an empty block disables all external MCP servers). Claude Code inline server
config objects and unconfigured or disabled server names never invalidate the agent or block `vibest run --agent <id>`:
named inline entries extract the server name and surface non-blocking `warnings` in `vibest agent list` and
`vibest agent show <id>`. For a session of a scoped agent, `vibestd` filters `Session facts`, `mcp.list`, `mcp.tools`,
`mcp.search`, and `codemode.declarations` to the allowlist, refuses disallowed servers with `Forbidden` before waking or
connecting them across MCP, CodeMode, and Automation creation, and enforces the same allowlist during background
execution of automations owned by that session.
