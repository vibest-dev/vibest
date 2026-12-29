# Projects

Each repository, directory of repositories or plain folder ([P17](#p17-a-folder-that-is-not-a-git-repository)) is a Project, with a `prj_` id and its own folder of knowledge (`~/.vibest/projects/<project-id>`, named in every session's Session section; vibestd moves a folder named by an older project id there once when it upgrades the database):
`preferences.md`, `notes.md` (the single living status brief of the Project), `memory/`, and `artifacts/` (reserved strictly for human-facing deliverables: agreed
`pipeline` plans, UI mockups, diagrams, acceptance reports, explicit user-requested reports). Each Project also gets a
shared temporary scratchpad (under `<os.tmpdir()>/vibest-<uid>/<project-id>/scratchpad`, also named in the Session section,
left in OS temp after `vibest archive` so parent agents and users can still inspect it) for temporary agent-to-agent
handoffs, `--file` briefs, review notes, repro scripts, and scratch files. Each capability below says what it is and
when it counts as working.

## P7. A moved checkout

`vibest project move <old-directory>`, run in the Project's directory at its new place, moves the Project recorded at the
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
tools. When saving a memory, update both `memory/<name>.md` and its one-line entry in `memory/MEMORY.md`.
Remove stale entries; Vibest only builds the index when it is missing.

In the herdr-app layout, Library shows recent files and a Name, Size and Modified table for this Project folder.
Files browses the workspace. A click previews a file, a double-click on its tab keeps it, and the viewer offers
sibling menus and Markdown preview or source. Switching Projects restores the open tabs, selection, issue view and
folds. A panel or file tab is as wide as its name, up to a limit where the name ends in an ellipsis, and the tabs scroll
sideways to keep the selection visible. A preview's name is in italics. Hovering shows the full tab name or file path. In full screen, the first tab shows the chat without leaving full screen.

## P9. Creating a Project

`vibest project create` makes a Project through vibestd, from relative paths too: both folders exist afterwards. A
directory that is not empty is kept as it was.

## P10. Issues

`vibest issue create` numbers a Project's issues I-1, I-2, … with a status (`todo` unless told), the sessions working on
them and their artifacts; `vibest issue update` changes them, from the user or from an agent, and `vibest issue ls`
shows them by number. Each `--session` on create or `--add-session` / `--remove-session` on update takes one
full session ID, here or in a connected environment ([S67](sessions.md#s67-session-links)). Repeat the flag for another session:

```sh
vibest issue update I-1 --add-session ses_0123456789abABCDEFGHIJKLMN
```

`issue.sessions` contains `{ environmentId, sessionId }` references, not display names. `vibest run --issue <n>` puts the new session on the issue on the caller’s side; without it the new
session is on no issue. `vibest issue get <n>` prints `{ issue, sessions }`: the issue and its sessions,
including stopped and archived ones, each with its state. An artifact is `artifacts/<path>` or an http(s) URL: an absolute path or one that leaves
`artifacts/` is refused.
The local interface, which acts for the user and has no repository of its own, names the Project by its id
(`vibest-project-id`) to list its issues, get one or read its info (`project.current`); without an id or a folder `issue.list` lists
every Project's issues and `issue.get` takes only an issue id (P15). None of these records a Project: from a
repository that is no Project the CLI answers `ProjectNotFound` (P14).

In herdr-app, Issues is open by default on a fresh layout. **New issue** creates an issue from its title and reveals the
new card. If creation fails, the title stays in the dialog for another try. Links in Attention, Overview and Agents
reveal the matching card, clearing search and status filters and opening its group. A GitHub pull request opens in the
panel for a GitHub project and in the browser otherwise. Search matches titles and chips; filter by status or switch
between list and board. In review and Blocked come first. Done and Canceled start folded. Click a status icon to change
it, or right-click a row to change status or rename the issue as the user. A row opens its first artifact file, otherwise
its GitHub pull request, otherwise a linked live session. Each chip opens its own target. A stopped session's chip
explains how to resume it without starting it. Artifact chips and search pick up changed headings when Issues regains
focus or the issue changes. Reopening an artifact reloads its preview and shows the project name in the breadcrumb.
A session's activity does not change the issue status.

## P16. Project pull requests in herdr-app

A project whose repository is on GitHub has a **PRs** tab under **+**; other projects never show it. The list groups
pull requests into Open, Draft, Merged and Closed, skipping empty groups, each with its count
beside it. Open starts expanded, the others folded. Per repository, GitHub returns the newest 100 open pull requests
(Open and Draft share that page), 100 merged and 100 closed. A cut-off Merged or Closed group shows a count such as "100 of 640", a cut-off Open or Draft group
shows "n+", and a search or filter says only the newest were searched. A row shows the pull request icon in its state colour, the title (struck through once merged or closed), the
number, `+added -deleted` and its age. Search matches the title or number; **Filter** narrows by status, blockers
(failing checks, merge conflicts, changes requested) and agent (the session whose worktree has the head branch).

Click a row to open the pull request in a preview panel tab; double-click the tab to keep it. The tab shows the
state, number, Copy link, Open on GitHub and Refresh; the title; the author and head → base branches, each copyable; and
Description, Changes (hover for the changed files with per-file counts), Commits, Checks and Reviews.

The tab reads with GitHub CLI commands on the project's machine, refreshing on open, on demand and every minute
while visible. A missing CLI, missing login, being offline and GitHub not answering
("GitHub did not answer") each have their own message. It writes to GitHub in two cases only, each when you press it:
"Ready for review" ends a draft that has no conflicts and no failing checks, and "Merge" asks once, and merges as the
repository allows.

## P11. Attention queue

An agent asks the user with `vibest attention open <summary>`, optionally with a ui it wrote as A2UI Express
(`--ui <file>`, the `a2ui` skill says how to write it); every open is its own
item, so an agent may have several open, and one that wants to replace an item resolves it and opens a new one. A ui that does not compile is refused with the compiler's message and nothing is
recorded; `experimental.attention.ui` compiles an open item's ui into the A2UI messages a client draws, and a client that cannot draw
them shows the summary. `vibest attention resolve <id> '<message>'`, or a button of the item's ui, answers: it sends the message to the agent as the
caller's (the user's, or a session's), under the first line `Re: <item id> "<summary>"`, and resolves only that item, whose ui is then gone; the agent's other items stay open. Without a message an agent withdraws its own item, and
anyone else dismisses it; `--all` dismisses every open item. An agent's open items also resolve when it is archived,
because nobody receives an answer any more. Nothing else resolves an item, with or without a ui: it stays open when the
user sends its agent a plain message or types into its terminal, and when its issue becomes done or canceled.
`vibest attention ls --all` shows resolved items with when they were resolved. When someone else dismisses an agent's
item, vibest tells that agent with a notice naming the item (its id and summary); an item the agent withdrew itself, or
one its archive resolved, is not told.
The local interface lists a Project's items, reads their ui, resolves them and replies (`attention.list`, `experimental.attention.ui`,
`attention.resolve` with a message) by naming the Project's id; without an id `attention.list` lists every Project's items. From a repository that is no Project every attention command answers
`ProjectNotFound` and records nothing (P14).
The event stream sends an `attention.updated` row with the whole item each time one opens, changes or is resolved (a
resolved item carries `resolvedAt`), so a client reads `attention.list` once after `server.connected` and applies the rows.

In herdr-app, Attention lists open items and agents waiting in their terminals, newest first within each project.
Each question, plan or permission request counts separately from an agent's own open items. A failed agent that another agent started stays out of the list unless it asks for an answer.
Select a request to see who asked, what would run and what else approval allows. Send a question with **Answer**. For a plan, press the button that names your decision. No approval is preselected.
For a permission, **Yes** allows this call. **No** tells the agent what to do instead. Without words Claude stops its turn, but a Claude subagent goes on.
An option to allow more appears only when the program offers it. Only a person can approve. The first answer counts;
if the request closes elsewhere, the unsent draft stays visible until you leave. **Open session** goes to the terminal and
is the only action when the program or server cannot show the request. An item in Overview unfolds in place, with the
same forms and answers as the page Attention.
An Agents card shows only its agent's own status. It names as many of the agent's issues as fit, the open ones first and the
newest first, with a "+3" for the rest, and always its computer when that is another.

In herdr-app, Overview's icon shows how much waits in the open project, on all its machines. Overview shows the project's
facts at the top and puts Attention below them under **N waiting for you**, with the same forms and answers as the page
Attention; when nothing waits, the page ends after the facts. Click a card to unfold it in place and click its head again
to fold it; one item is open at a time, and answering leaves the rest folded. Opening a notice, clicking Overview's waiting
count, or opening an item from elsewhere scrolls Attention or that item to the top of the visible part. An unsent draft is
there in both Overview and Attention. When its item closes elsewhere, Overview lists it as **Closed elsewhere** with your
words until you have opened it and left.

Select an item on the left to see who asked and answer its form on the right. The final answer field and buttons stay in view. A blocked
button explains what is missing, and **Try again** reloads a form that failed to load. An answer resumes a stopped
session. If someone else closes the item, the unsent draft stays until the user sees **Closed elsewhere** and leaves
or selects another item. Only an item without a form, or whose form cannot be drawn, also shows the session's task.
An item can also be resolved without an answer. A disconnected environment's items stay grey and cannot be answered
(M26). The Issues tab lists only issues and its badge counts open issues.

## S14. Several repositories

Each repository is its own Project, and the same one wherever you stand in it: a subdirectory or a linked worktree of a
repository is that repository's Project, while a nested repository and another clone of the same origin are other
Projects. A new root session started with bare `vibest` in a linked worktree made by hand works in that worktree, at its top folder, and Vibest
never removes it; in a worktree Vibest made, the session works in the project's directory. Folders outside Git are in [P17](#p17-a-folder-that-is-not-a-git-repository). Agents started in two repositories at once each work in a worktree of their own repository (a nested
repository is not copied into it), each result belongs to its own run, and neither run is listed in the other
repository.

## S37. Listing outside a project

`vibest ls` outside any repository and any Project lists the sessions of every project (the global view, P15). `vibest ls --all`
lists that same global view from inside a project. In a git repository
that is no Project it answers `ProjectNotFound` and records nothing, and the CLI runs no git to find that out (P14).

## P17. A folder that is not a Git repository

`vibest`, `vibest project add` or Add project in such a folder makes that folder a Project like any other: an id, memory,
issues and sessions. Its `repositories` is `[]`. A subfolder belongs to the nearest Project above it, so `vibest`
there opens that Project; an archived Project counts only in its own directory. A Git repository inside the folder
stays its own Project. A folder whose direct children are Git repositories is one Project of several repositories
(S14). Only a folder with no `.git` in it, above it or in a direct child counts as outside Git: where there is
one and git fails, for example after an Xcode update, vibest refuses with `NotInRepository` and what git said, as in any repository; a `.git` that is no repository is named. The home folder and `/` are refused with `ProjectFolderRefused` and nothing is recorded, also when Git repositories lie directly in them, because every other
folder would belong to that Project. A home folder that is itself a Git repository opens like any other repository.

All its sessions work in the folder itself, and each session's system prompt says so: change only the files your task
names, run no `git init`, and list the changed files in the report instead of a branch. `vibest run` makes no worktree, copies nothing and runs no
`worktree.setup` command, and refuses `--worktree-base`. Two agents that write the same file overwrite each other, and
vibest does not prevent it. `session.status` answers `git: null`. `vibest archive` answers `worktree: "kept"` and
leaves the folder as it is. Another environment has no copy of the folder, so `vibest run --environment` is refused.

After `git init` the Project keeps its id, memory and sessions; from the first commit on, each `vibest run` gets its
own worktree again. The next session that starts in the Project, however it starts, records the repository, and open
clients then show it as one.

It counts as working when `vibest project add` in a plain folder and in its subfolder answers the same Project, an
agent started there with `vibest run` works in the folder, archiving it leaves the folder, `vibest project add /` is
refused, and after `git init` and a commit the same Project's next agent works in its own worktree and its start
records the repository.

## P13. Any characters in a path

vibest works in a repository whose path has non-ASCII characters (Chinese, accented letters, emoji): `vibest project
add` records that exact path and commands run there find the same Project. Vibestd reads header values as UTF-8
regardless of the client.

## P14. Only opening registers a Project

Bare `vibest` registers the folder with `project.add` before attaching a session. `vibest project add` and Add project
in the local interface also register it. `vibest project create` and `vibest project clone` make a new Project.

In an unregistered repository, `project.locate`, `vibest issue create|update|ls|get`, `vibest attention open|resolve|ls`,
`vibest session link|unlink` and `vibest automation create` return `ProjectNotFound`. They tell the user to run `vibest`
there and record nothing. After `vibest project add`, the same `vibest issue ls` succeeds.

## P15. Every call is about one Project or about none

The CLI sends the folder it runs in, and vibestd finds that folder’s Project without registering it. An id in
`vibest-project-id` wins over the folder, and a session always carries its own Project. A call sent to another environment
takes no Project from the folder, which is on this machine. Some operations identify the Project directly, such as
`project.archive` by id in the path and `project.move` by location. A read about no Project answers across every Project, the global view: `vibest ls`,
`vibest issue ls`, `vibest attention ls` and `vibest automation ls` outside any repository and any Project, and `issue.get` by issue
id. An id of an attention item names its Project too: without a Project the user answers and dismisses the item by that id, also with
`--environment`; an agent does so only in its own Project, and a Project that the call names must be the item's. Any other call that acts on a Project (creating an issue, opening an attention item, launching a session, creating an
automation, …) is refused without one. Every list (sessions, issues, attention items, projects, automations) answers a
page at a time, `{data, cursor}`, with `--limit` (default 50, at most 500) and `--cursor` set to the previous page's
`cursor.next`, so a global read never loads everything. It counts as working when `vibest issue ls` in each of two
Projects lists only its own issues, outside any repository two pages of `--limit 1` list both without repeating one,
and `vibest issue create` outside any repository is refused.

## P12. Archiving a Project

`vibest project archive` hides a Project: `vibest project ls` no longer shows it (`--all` does, with `archivedAt`),
its active automations are paused and exited unarchived sessions are archived (saving changes as in [S6](sessions.md#s6-archiving)).
Archiving keeps the Project's own directory and its knowledge but removes each archived session’s folder, including
[attachments](sessions.md#s57-attaching-files-to-a-run). The command names each remaining Vibest worktree once, with
the reason it was kept and the `vibest archive <id>` that removes it once the reason is gone (`keptWorktrees`); it never
names the Project's own directory. It is refused while the Project has a live session, and that refusal names those sessions; a session whose archive fails is the same refusal naming that session, and a refusal that names no reason still means nothing was archived. `--force`
archives live sessions too. `vibest` in the Project's directory, `vibest run`, `vibest project add` and `vibest project move`, creating an issue, or opening an attention item brings back the same Project with its memory, issues and history. A read does not: `vibest issue ls`, `vibest issue get`, `vibest attention ls`, `vibest api project.current` and `vibest api project.search` leave it archived and still return its data. When vibestd starts,
a Project whose directory is gone (its parent still there) and that has no live session is archived the same way. An
agent session archives, moves and lists only its own Project.
