# Projects

Each repository (or directory of repositories) is a Project, with a `prj_` id and its own folder of knowledge (`~/.vibest/projects/<project-id>`, named in every session's Session section; vibestd moves a folder named by an older project id there once when it upgrades the database):
`preferences.md`, `notes.md` (the single living status brief of the Project), `memory/`, and `artifacts/` (reserved strictly for human-facing deliverables: agreed
`pipeline` plans, UI mockups, diagrams, acceptance reports, explicit user-requested reports). Each Project also gets a
shared temporary scratchpad (under `<os.tmpdir()>/vibest-<uid>/<project-id>/scratchpad`, also named in the Session section,
left in OS temp after `vibest archive` so parent agents and users can still inspect it) for temporary agent-to-agent
handoffs, `--file` briefs, review notes, repro scripts, and scratch files. Each capability below says what it is and
when it counts as working.

## P7. A moved checkout

`vibest project move <old-directory>`, run inside the repository at its new place, moves the Project recorded at the
old directory there: the same Project, with its new path, its memory, its sessions and the worktrees vibest made
still working. vibest never detects a move itself: `vibest` at an unknown place is a new Project. The command is
refused, changing nothing, when no Project is recorded at the old directory, when a Project is already recorded here,
or when the old directory still exists.

## P8. Agents use the Project folder and receive the curated memory index

A Pi root session, a Pi subagent and a Claude subagent each write and read the Project's artifacts with their own file
tools, without a permission prompt. Every Claude session also has all of Bash pre-approved (a rule the user sets to ask
for Bash still asks). Custom path boundaries (such as refusing writes outside the project folder) can be enforced by a user `tool.hook("experimental.execute.before")` plugin (G21). Every session's system prompt carries
`preferences.md` and the curated memory index `memory/MEMORY.md` (capped at 100 lines and 8,000 bytes on a line
boundary, with a warning when truncated to compact under 70 lines; bootstrapped once newest-first up to 70 lines and
5,600 bytes when `MEMORY.md` is missing and `memory/` holds `.md` files), while topic file bodies in
`memory/<name>.md` and unindexed topic files stay out of the prompt and are read and searched on demand with file
tools. Saving or updating a memory maintains both `memory/<name>.md` and
its one-line entry in `memory/MEMORY.md`, updating or removing stale entries instead of only appending.

In the herdr-app layout, Library shows recent files and a Name, Size and Modified table for this Project folder.
Files browses the workspace. A click previews a file, a double-click on its tab keeps it, and the viewer offers
sibling menus and Markdown preview or source. Switching Projects restores the open tabs, selection, issue view and
folds. Panel and file tabs have the same width and scroll sideways to keep the selection visible. Long names end
in an ellipsis. Hovering shows the full tab name or file path. In full screen, the first tab shows the chat without leaving full screen.

## P9. Creating a Project

`vibest project create` makes a Project through vibestd, from relative paths too: both folders exist afterwards. A
directory that is not empty is kept as it was.

## P10. Issues

`vibest issue create` numbers a Project's issues I-1, I-2, … with a status (`todo` unless told), the sessions working on
them and their artifacts; `vibest issue update` changes them, from the user or from an agent, and `vibest issue ls`
shows them by number. Each `--session` on create or `--add-session` / `--remove-session` on update takes one JSON
object with both full IDs ([S67](sessions.md#s67-session-links)). Repeat the flag for another session:

```sh
vibest issue update I-1 --add-session '{"environmentId":"00000000-0000-4000-8000-000000000002","sessionId":"ses_0123456789abABCDEFGHIJKLMN"}'
```

`issue.sessions` contains these references, not display names. `vibest run --issue <n>` puts the new session on the issue on the caller’s side; without it the new
session is on no issue. `vibest issue get <n>` prints `{ issue, sessions }`: the issue and its sessions,
including stopped and archived ones, each with its state. An artifact is `artifacts/<path>` or an http(s) URL: an absolute path or one that leaves
`artifacts/` is refused.
The local interface, which acts for the user and has no repository of its own, names the Project by its id
(`vibest-project-id`) to list its issues, get one or read its info (`project.current`); without an id `issue.list` lists
every Project's issues and `issue.get` takes only an issue id (P15). None of these records a Project: from a
repository that is no Project the CLI answers `ProjectNotFound` (P14).

In herdr-app, Issues is open by default on a fresh layout. Search matches titles and chips; filter by status or switch
between list and board. In review and Blocked come first. Done and Canceled start folded. Click a status icon to change
it, or right-click a row to change status or rename the issue as the user. A row opens its first artifact file, otherwise
its GitHub pull request, otherwise a linked live session. Each chip opens its own target. A stopped session's chip
explains how to resume it without starting it. Artifact chips and search pick up changed headings when Issues regains
focus or the issue changes. Reopening an artifact reloads its preview and shows the project name in the breadcrumb.
A session's activity does not change the issue status.

## P16. Project pull requests in herdr-app

A project whose repository is on GitHub has a **PRs** tab under **+**; other projects never show it. The list groups
pull requests into Open, Draft, Merged and Closed, skipping empty groups, each folded until opened, with its count
beside it. Per repository, GitHub returns the newest 100 open pull requests (Open and Draft share that page), 100 merged
and 100 closed. A cut-off Merged or Closed group shows a count such as "100 of 640", a cut-off Open or Draft group
shows "n+", and a search or filter says only the newest were searched. A row shows the pull request icon in its state colour, the title (struck through once merged or closed), the
number, `+added -deleted` and its age. Search matches the title or number; **Filter** narrows by status, blockers
(failing checks, merge conflicts, changes requested) and agent (the session whose worktree has the head branch).

Click a row to open the pull request in a preview panel tab; double-click the tab to keep it. The tab shows the
state, number, Copy link, Open on GitHub and Refresh; the title; the author and head → base branches, each copyable; and
Description, Changes (hover for the changed files with per-file counts), Commits, Checks and Reviews.

The tab runs read-only GitHub CLI commands on the project's machine, refreshing on open, on demand and every minute
while visible. A missing CLI, missing login and being offline each have their own message. There are no GitHub write
actions.

## P11. Attention queue

An agent asks the user with `vibest attention open <summary>`, optionally with a ui it wrote as A2UI Express
(`--ui <file>`, the `a2ui` skill says how to write it); every open is its own
item, so an agent may have several open, and one that wants to replace an item resolves it and opens a new one. A ui that does not compile is refused with the compiler's message and nothing is
recorded; `experimental.attention.ui` compiles an open item's ui into the A2UI messages a client draws, and a client that cannot draw
them shows the summary. `vibest attention resolve <id> '<message>'`, or a button of the item's ui, answers: it sends the message to the agent as the
caller's (the user's, or a session's), under the first line `Re: <item id> "<summary>"`, and resolves only that item, whose ui is then gone; the agent's other items stay open. Without a message an agent withdraws its own item, and
anyone else dismisses it; `--all` dismisses every open item. All open items of an agent resolve when the user sends it a plain message or types into its terminal (the wake line that vibestd types after an Esc, S86, is not the user's). An item also resolves when its issue
becomes done or canceled, and when its agent is archived; `vibest attention ls --all` shows resolved items with
when they were resolved. When an item of an agent ends without an answer because the user dismissed it or its issue
closed, vibest tells that agent with a notice naming the item (its id and summary) and the reason; an item the agent
withdrew itself, or one its archive resolved, is not told.
The local interface lists a Project's items, reads their ui, resolves them and replies (`attention.list`, `experimental.attention.ui`,
`attention.resolve` with a message) by naming the Project's id; without an id `attention.list` lists every Project's items. From a repository that is no Project every attention command answers
`ProjectNotFound` and records nothing (P14).
The event stream sends an `attention.updated` row with the whole item each time one opens, changes or is resolved (a
resolved item carries `resolvedAt`), so a client reads `attention.list` once after `server.connected` and applies the rows.
In herdr-app, the Attention page lists every project's open items on the left and shows the chosen one on the right: the session that asked, its task and latest reply, and the item's ui, whose buttons answer it with `attention.resolve` and a message; each listed item can also be resolved without an answer. An item of a disconnected environment stays, grey and without an answer (M26). Overview shows attention items; an Agents card shows only its agent's own status. The Issues tab lists only issues and its badge counts open issues.

## S14. Several repositories

Each repository is its own Project, and the same one wherever you stand in it: a subdirectory or a linked worktree of a
repository is that repository's Project, while a nested repository and another clone of the same origin are other
Projects. Agents started in two repositories at once each work in a worktree of their own repository (a nested
repository is not copied into it), each result belongs to its own run, and neither run is listed in the other
repository.

## S37. Listing outside a project

`vibest ls` outside any repository lists the sessions of every project (the global view, P15). `vibest ls --all`
lists that same global view from inside a project. In a git repository
that is no Project it answers `ProjectNotFound` and records nothing, and the CLI runs no git to find that out (P14).

## P13. Any characters in a path

vibest works in a repository whose path has non-ASCII characters (Chinese, accented letters, emoji): `vibest project
add` records that exact path, and commands run there find the same Project. A path travels only to find or open a
Project (`project.locate`, `project.add`); every other call names the Project by its id. vibestd reads each header
value as UTF-8, whichever client sent it.

## P14. Only opening registers a Project

A folder becomes a Project only when the user opens it: bare `vibest` there (`session.attach` and `session.claim`),
`vibest project add` (`project.add`) or the local interface's Add project; `vibest project create` and `vibest
project clone` make a new one. Every other call finds a recorded Project or answers `ProjectNotFound`, whose message
tells the person to run `vibest` in that folder, and records nothing. From a git repository that is no Project this
holds for `vibest issue create|update|ls|get`, `vibest attention open|resolve|ls`,
`vibest session link|unlink`, `vibest automation create`, and `project.locate`. It counts as
working when each of them, run there, fails with `ProjectNotFound`, the project table is unchanged, and after `vibest
project add` the same `vibest issue ls` answers.

## P15. Every call names its Project by id

A call names its Project only by the `vibest-project-id` header; no endpoint takes a directory to find one. The CLI
finds the Project of the folder it runs in (`project.locate`, which never records one) and sends its id; a session's
call carries its own Project. A read without a Project id answers across every Project, the global view: `vibest ls`,
`vibest issue ls`, `vibest attention ls` and `vibest automation ls` outside any repository, and `issue.get` by issue
id. A call that acts on a Project (creating an issue, opening an attention item, launching a session, creating an
automation, …) is refused without one. Every list (sessions, issues, attention items, projects, automations) answers a
page at a time, `{data, cursor}`, with `--limit` (default 50, at most 500) and `--cursor` set to the previous page's
`cursor.next`, so a global read never loads everything. It counts as working when `vibest issue ls` in each of two
Projects lists only its own issues, outside any repository two pages of `--limit 1` list both without repeating one,
and `vibest issue create` outside any repository is refused.

## P12. Archiving a Project

`vibest project archive` hides a Project: `vibest project ls` no longer shows it (`--all` does, with `archivedAt`),
its active automations are paused, exited unarchived sessions are archived (keeping any worktree that has changes), and
its repository and Project folder stay byte-identical. It names each worktree vibest made that is still there, once, with
the reason it was kept and the `vibest archive <id>` that removes it once the reason is gone (`keptWorktrees`); it never
names the Project's own directory. It is refused while the Project has a live session, and that refusal names those sessions; a session whose archive fails is the same refusal naming that session, and a refusal that names no reason still means nothing was archived. `--force`
archives live sessions too. `vibest` in the Project's directory, `vibest run`, `vibest project add` and `vibest project move`, creating an issue, or opening an attention item brings back the same Project with its memory, issues and history. A read does not: `vibest issue ls`, `vibest issue get`, `vibest attention ls`, `vibest api project.current` and `vibest api project.search` leave it archived and still return its data. When vibestd starts,
a Project whose directory is gone (its parent still there) and that has no live session is archived the same way. An
agent session archives, moves and lists only its own Project.
