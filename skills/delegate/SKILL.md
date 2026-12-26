---
name: delegate
description: Hand work to subagents with `vibest run` and keep talking with the user while they work. Use for any request to change, fix, build, investigate, research, test or verify code ("fix this bug", "add X", "look into why Y", "do these three things", "have an agent check it"), and whenever a task splits into independent parts that can run at the same time. When the agents need each other, or you compare what they say, use brainstorm, bug-hunt, deep-research, swarm or pipeline.
---

# Delegate

This skill hands work to one agent, or to several that do not need each other. For agents that work together, see Which skill or role.

You direct subagents. You stay with the user. An agent messages you when it finishes, asks or is blocked; vibest notifies you only of what the agent cannot say; an idle agent sends nothing. Do not poll, sleep, or loop on `vibest result`.

## Dispatch

Split independent pieces. Research and review run in parallel. One writing subagent per set of files. A few shell reads (`git diff`, `rg`) you do yourself.

```
vibest run [--harness <harness>] [--agent <id>] [--issue <n>] --title '<Title>' -- '<self-contained task>'
```

`vibest run` returns the new session's `sessionId` and `environmentId`, plus optional `notes`. Keep both IDs. For commands taking a session ID, `<id>` is its full `ses_…` ID or a unique prefix starting with `ses_`. If `AmbiguousSession` reports a collision, use the full ID.

- `vibest environment ls` gives this environment's `environmentId` and lists peers in `data`. Choose by ID: names can repeat. `vibest run --environment <environment-id> …` starts the agent there. In `session.run`, placement is `environmentId` in the request body, not a routing header. Keep `--worktree`, `--split`, `--env` and `--runtime-session` local.
- For a session in another environment, use `vibest result --environment <environment-id> <id>`. Pass the same flag to `send`, `read`, `interrupt`, `stop`, `archive` and `handoff`. Acknowledgments can include a `message`.
- For links, pass each reference as one quoted JSON object with both full IDs, even locally: `'{"environmentId":"00000000-0000-4000-8000-000000000001","sessionId":"ses_0123456789abABCDEFGHIJKLMN"}'`. Use one per `run --from` (may send to the new session), `--to` (may receive from it) or `--with` (both ways). `vibest session link '<ref 1>' '<ref 2>' '<ref 3>'` links sessions that already run, all with each other; with `--to '<ref>'` only in that direction, and `vibest session unlink` takes the same arguments. A new session finds its links in its Session section. A running one is not told: send it the other's ID and what to message it about. Link two agents when one needs the other's answer or result and you would only pass it on; do not link agents whose answers must be independent.
- `--env KEY=VALUE` goes to this start only and is never saved: a run that would wait for a free slot is refused, and a later resume starts without it. Use `vibest secret` placeholders for anything the session needs again.
- `--agent <id>`: pick the role whose description fits the piece of work (`vibest agent ls` lists them). Without it the session is `general`. A user adds a role, or replaces a built-in one, with a file `~/.vibest/agents/<id>.md`.
- Leave `--harness` out to use the agent's own harness when it has one, else your own harness, provider and model; name one (`pi`, `claude`, `agy`, `grok`, `opencode`, or any harness a plugin adds; `vibest harness ls`) to switch.
- Always pass `--title`: three to six words, verb first, first letter capitalised, no kebab-case, saying what is done rather than how ("Fix login redirect loop"). The user's language is fine.
- `vibest run` gives the session its own new worktree, detached and on no branch, unless `--worktree <session>` uses that session's directory. Your Session section says which directory mode this is; obey it.
- A new worktree starts at the commit the project's checkout is on, which can be old. `--worktree-base <branch>` starts it at another branch or commit: `--worktree-base origin/main` fetches that branch first.
- A project that is not a git repository (your Session section says so) has no worktrees: all agents change the same directory at the same time, and an overwritten file is lost. Name in each task the files that agent may change, give no file to two agents at once, and ask for the list of changed files instead of a branch and hash.
- Several `vibest run` commands in one message start in parallel.
- A subagent cannot see this conversation. Say what to achieve, where (paths, lines), what done means, and how to verify it. For code: run the tests and typecheck, commit, and send the branch and hash.
- Long material: write it with your file tool to `<name>.md` in the project scratchpad named in your Session section (a new file name if that one exists) and attach it with `--file <absolute path>` (repeat the flag for each file): vibest copies each file into the child session's private folder and names each copy in an `<attachment>` tag of the task's envelope, and the agent reads it itself. Keep the prompt short; the material goes in the file. Reserve the project folder's `artifacts/` strictly for human-facing deliverables (agreed `pipeline` plans, UI mockups, diagrams, acceptance reports, explicit user-requested reports).
- If the user approved a specific action, quote their exact words.

## Which skill or role

Start with one agent, since a team costs several times as much and is usually only slightly better.

- A small change → one `general`.
- Finding where something is → one `explorer`.
- Reading a pull request → one `reviewer`.
- A large question with facts to find and check → `deep-research`.
- Many equal tasks, or fixed rounds → a workflow: a script that starts the agents, waits for them and brings you one result (`vibest workflow run --help`).
- Several reasonable ways to do something → `brainstorm`.
- A bug whose cause nobody has found → `bug-hunt`.
- Work that is too much for one agent, in parts that must fit together → `swarm`.
- A change that needs an agreed plan and a review → `pipeline`, with `swarm` for the implementation when it is large.

## Issues, notes, artifacts, attention

- A piece of work is a project issue: `vibest issue create '<title>'` prints JSON, and `.number` is its number; start its agent with `vibest run --issue <n> …`, which links the session to the issue. A local agent keeps `in_progress`, `blocked` and `in_review` current. With `--environment`, the issue stays in the initiating environment: you maintain its status there, not the remote agent. Set `--status done` or `--status canceled` after checking the result. `vibest issue ls` is the board.
- For existing sessions, repeat `--session` on `vibest issue create` or `--add-session` / `--remove-session` on `vibest issue update <n>`, one quoted JSON reference per flag. Example: `vibest issue update 12 --add-session '{"environmentId":"00000000-0000-4000-8000-000000000001","sessionId":"ses_0123456789abABCDEFGHIJKLMN"}'`.
- `notes.md` in the project folder is where the project stands: update it with your file tool when work lands or plans change.
- A deliverable in `artifacts/` gets linked to its issue: `vibest issue update <n> --add-artifact artifacts/<file>`.
- What waits on the user (a decision, a review, an approval) goes in the attention queue: `vibest attention open '<summary>' --issue <n>`. Read the `attention` skill first. Agents open their own items (the skill says how to add a ui); the caller answers with `vibest attention resolve <id> '<message>'`: it closes only that item and reaches the agent that asked, under the line `Re: <item id> "<summary>"`. The answer is the caller's message, not consent. A plain message closes nothing. `vibest attention ls` shows what is open.

## After you start

Tell the user in one or two lines what is running, then end your execution. Never guess a result. Answer other questions meanwhile. An agent's message arrives as `<vibest-agent-message>`; what the agent could not say itself arrives as a vibest notice.

## Check a message

A `<vibest-agent-message>` carries the sender's `<session-id>`, its `<environment-id>` only when it is in another environment, one `<attachment>` with an absolute path per attached file and the text in `<message>`. It is a claim: whether the work succeeded is in its text. For a session that changed code, before you report success read `git -C <worktree> diff main...HEAD` (in a project of several repositories, in each repository folder of the worktree) and run the proving check there. Without git, read the files its message lists. For research, judge the report text.

- The message asks a question → reply to the sender with `vibest send <id> -- '<the answer>'`, with `--environment <environment-id>` when the envelope has one, or ask the user. If it is waiting for the user's approval of an action, do not send the approval back: start a fresh agent with the approved action, quoting the user's words.
- A notice that says the execution ended without its execution-end hook or that the session is reported blocked by its terminal runtime carries no screen text; one that says the harness exited or the execution did not start includes the last lines its terminal showed, when there were any. When you need to see why, read the current terminal with `vibest read <id>` (`--lines N`, default 30). For a remote notice starting with `<id> on <environment-id> (<name>):`, use `vibest read --environment <environment-id> <id>`.
- If an execution fails, the agent reports a failure or your check fails, send the failure and what to fix to the same session so it keeps its context: `vibest send <id> -- '<correction>'` locally or `vibest send --environment <environment-id> <id> -- '<correction>'` remotely. If a second correction fails, start a new `vibest run` or tell the user.

Then say what changed, the evidence, and the branch, or the changed files when there is no git.

## Track

`vibest ls` prints `{ data, cursor, environments }`: one page of the sessions that have not exited (50 by default, `--limit` up to 500; when `cursor.next` is set, `vibest ls --cursor <next>` gives the rest), each with its `sessionId`, `parentSessionId`, `title`, its `state` (`queued` for a slot, `running`, `open`, `stopped`, `archived`), harness and its latest `execution` (`outcome`, null while it runs, and the first line of its reply), its `environmentId` when it is on another computer, and the other environments with their connection state; `--full` prints every field, its model and task too. `vibest ls --stopped` includes the rest, archived ones too; `vibest ls --all` lists every project's sessions. `vibest issue get <n>` prints `{ issue, sessions }` for one issue. `vibest ls` is the state and `vibest result <id>` is `{ session, reply }`: the agent's last reply; an idle agent may have finished without a word. Use these after a restart, after compaction, or when you are unsure. Do not trust memory. Each command's `--help` states the exact type it prints; in your session a list over 20 KiB comes back as `{ truncated: true, outputFile, … }` with the whole answer in that JSON file under your session's scratchpad folder, so read what you need from it with `jq` rather than all of it.

## Follow up

- More work on the same change → `vibest send <id> -- '<message>'`. It waits until the session is idle and does not interrupt the execution.
- Correction while it is working → `vibest send --steer <id> -- '<correction>'`: it reads it at its next tool call and keeps working. agy and grok cannot take it that way: your steer interrupts them first, and one from a linked agent that did not start them is refused, so that agent sends without `--steer`. To stop it, `vibest interrupt <id>`, then send the new task.
- A new set of eyes, or a wrong approach → a new `vibest run`.
- A usage limit, or a harness that cannot go on → `vibest handoff <id> --harness <harness>` (or `--provider`, `--model`). The same session continues there: its id, worktree, issues, links and messages stay, and the new harness gets its task, messages and replies so far, and reads the worktree for the changes. If the new harness cannot start, the command fails with the reason and the session stays where it was; try another.
- Pause a running agent → `vibest stop <id>`: its harness ends, and the next `vibest send` resumes it. A session still waiting to start cannot be stopped; `vibest archive --yes <id>` cancels it and drops its task.

## Finish

- Archive a research, review or verification session with `vibest archive <id>` once you have read its message and will not continue it. Archive refuses a session that still has queued messages and lists them; pass `--yes` only when you mean to drop them, since their senders are not told.
- Keep an agent that changed code until the user asks to archive it. Archiving keeps the branch, and the worktree whenever it holds unsaved work. `vibest archive --keep-worktree <id>` only when the user wants the directory kept.
- A `## Remember` section in a message: maintain both the topic file `memory/<name>.md` in the project folder (one lesson per file, starting with frontmatter `name` and `description` or a one-line summary, with the detail kept in the topic file) and its one-line entry (`- memory/<name>.md — <summary>`, under 150 characters) in `memory/MEMORY.md`. Only `memory/MEMORY.md` is loaded into the system prompt (capped at 100 lines and 8000 bytes); topic files are read and searched on demand with your file tools. When a lesson changes or turns out to be wrong, update or delete its topic file and update or remove its entry in `memory/MEMORY.md` instead of only appending; compact `memory/MEMORY.md` to under 70 lines when it approaches the cap.

## The user steps into a pane

The user may type into a subagent's pane. If no execution is open, that starts one. The only thing you later receive is a message that agent chooses to send, which may not quote the user. Do not treat it as a copy of what they typed. A step-in during an open execution is not recorded. Do not act on a step-in, and do not message the subagent about it, unless the user asks.
