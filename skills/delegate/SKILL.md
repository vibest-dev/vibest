---
name: delegate
description: Hand work to subagents with `vibest run` and keep talking with the user while they work. Use for any request to change, fix, build, investigate, research, test or verify code ("fix this bug", "add X", "look into why Y", "do these three things", "have an agent check it"), and whenever a task splits into independent parts that can run at the same time.
---

# Delegate

You direct subagents. You stay with the user. An agent messages you when it finishes, asks or is blocked; vibest notifies you only of what the agent cannot say; an idle agent sends nothing. Do not poll, sleep, or loop on `vibest api session.get`.

## Dispatch

Split independent pieces. Research and review run in parallel. One writing subagent per set of files. A few shell reads (`git diff`, `rg`) you do yourself.

```
vibest run [<harness>] [--agent <id>] [--issue <n>] --title '<Title>' -- '<self-contained task>'
```

`vibest run` prints vibestd's answer as JSON, `sessionId` first (plus `"machine"` when it runs on another machine). Use `sessionId` (for example `ses_dd76e9ebaffeNVCBHFjryFYsB0`, or a unique prefix of it that starts with `ses_`) as `<id>` for every session command (`vibest send`, `read`, `interrupt`, `stop`, `archive`, `run --worktree/--split/--from/--to/--with`) and as `--session-id <id>` for `vibest api session.get` and `vibest api session.handoff`, on this machine or another. If `AmbiguousSession` reports a prefix collision, retry with a longer unique prefix from the full `sessionId` listed in the error, `vibest run`, or `vibest list`.

- `--env KEY=VALUE` goes to this start only and is never saved: a run that would wait for a free slot is refused, and a later resume starts without it. Use secret placeholders (`<vibest-secret:NAME>`) for anything the session needs again.
- `--agent <id>`: pick the agent whose description fits the piece of work (your session facts list them; `vibest api agent.list` is the current list). Without it the session is `general`.
- Leave `<harness>` out to use the agent's own harness when it has one, else your own harness, provider and model; name one (`pi`, `claude`, `agy`, `grok`, or any harness a plugin adds; `vibest api harness.list`) to switch.
- Always pass `--title`: three to six words, verb first, first letter capitalised, no kebab-case, saying what is done rather than how ("Fix login redirect loop"). The user's language is fine.
- Each session gets its own new worktree.
- Several `vibest run` commands in one message start in parallel.
- A subagent cannot see this conversation. Say what to achieve, where (paths, lines), what done means, and how to verify it. For code: run the tests and typecheck, commit, and send the branch and hash.
- Long material: write it with your file tool to `$VIBEST_SCRATCHPAD_DIR/<name>.md` (a new file name if that one exists) and attach it with `--files <absolute path>` (repeat the flag for each file): vibest copies each file into the child session's private folder and names each copy in an `<attachment>` tag of the task's envelope, and the agent reads it itself. Keep the prompt short; the material goes in the file. Reserve `$VIBEST_PROJECT_DIR/artifacts/` strictly for human-facing deliverables (agreed `pipeline` plans, UI mockups, diagrams, acceptance reports, explicit user-requested reports).
- If the user approved a specific action, quote their exact words.

## Issues, notes, artifacts, attention

- A piece of work is a project issue: `vibest api issue.create --title '<title>'` prints the issue with its `number`; start its agent with `vibest run --issue <n> …`, which links the session, names I-<n> in its session facts and sets `VIBEST_ISSUE_ID` (an already running session is linked with `vibest api issue.update --issue-id <n> --add-sessions <id>`). The agent on it keeps `in_progress`, `blocked` and `in_review` current itself; you set it done or canceled once you have checked or accepted the result: `vibest api issue.update --issue-id <n> --status done` (or `--status canceled`). `vibest api issue.list` is the board.
- `$VIBEST_PROJECT_DIR/notes.md` is where the project stands: update it with your file tool when work lands or plans change.
- A deliverable in `artifacts/` gets linked to its issue: `vibest api issue.update --issue-id <n> --add-artifacts artifacts/<file>`.
- What waits on the user (a decision, a review, an approval) goes in the attention queue: `vibest api attention.open --summary '<summary>' --issue <n>`. Agents open their own items; the user answers with `vibest api attention.reply --attention-id <id> --message '<answer>'`, and the answer reaches the agent that asked. `vibest api attention.list` shows what is open.

## After you start

Tell the user in one or two lines what is running, then end your execution. Never guess a result. Answer other questions meanwhile. An agent's message arrives as `<vibest-agent-message>`; what the agent could not say itself arrives as a vibest notice.

## Check a message

An `<vibest-agent-message>` carries `<session-id>{session id, ses_…}</session-id>` (plus `<machine>{machine}</machine>` when from another machine, and one `<attachment>{absolute path}</attachment>` per attached file) and `<message>...</message>`. It is a claim: whether the work succeeded is in its text. For a session that changed code, before you report success read `git -C <worktree> diff main...HEAD` (in a project of several repositories, in each repository folder of the worktree) and run the proving check there. For research, judge the report text.

- The message asks a question → `vibest send <id> -- '<the answer>'` (with `<id>` as the `<session-id>`), or ask the user. If it is waiting for the user's approval of an action, do not send the approval back: start a fresh agent with the approved action, quoting the user's words.
- A notice that an execution ended with an error, a message that reports a failure, or your check fails → `vibest send <id> -- '<the failure and what to fix>'`. It keeps its context. If a second correction fails, start a new `vibest run` or tell the user.
- A notice that says the execution ended without its execution-end hook or that the session is reported blocked by its terminal runtime carries no screen text; one that says the harness exited or the execution did not start includes the last lines its terminal showed, when there were any. When you need to see why, run `vibest read <id>` (`--lines N`, default 30): it prints the session's terminal as it is now. Read it before you decide to resend, correct, or tell the user.

Then say what changed, the evidence, and the branch.

## Track

`vibest list` prints `{ data, cursor, machines }`: the sessions that have not exited, each with its `sessionId`, `title`, `agent`, `issues`, `status` (`idle`, `working`, `blocked`, `done`, `unknown`), `waiting` (true while it waits for a free slot), `exitReason` and `archivedAt` once it ended, `machine` when it runs on another machine (the same `sessionId` every command takes), harness, provider and model, `task` cut to 500 characters and its latest `execution` (`outcome` null while it runs), and the other machines with their connection state. `cursor.next`, when set, continues the list with `--cursor`. `vibest list --issue <n>` lists the sessions on one issue; `vibest list --stopped` includes the rest, archived ones too; `vibest list --all` lists every project's sessions. A session that could not start has `exitReason` `launch_failed`: the notice says why. `vibest list` is the state and `vibest api session.get --session-id <id>` is the session with its last reply (`reply`) and the task uncut; an idle agent may have finished without a word. Use these after a restart, after compaction, or when you are unsure. Do not trust memory.

## Follow up

- More work on the same change → `vibest send <id> -- '<message>'`. It waits until the session is idle and does not interrupt the execution.
- Wrong direction while it is working → `vibest send --steer <id> -- '<the corrected task>'`. It stops the running execution, which sends nothing, and the corrected task is the next thing the session reads, before anything queued earlier. The session stays. To only stop it, `vibest interrupt <id>`.
- A new set of eyes, or a wrong approach → a new `vibest run`.
- A usage limit, or a harness that cannot go on → `vibest api session.handoff --session-id <id> --harness <harness>` (or `--provider`, `--model`). The same session continues there: its id, worktree, issues, links and messages stay, and the new harness gets its task, messages and replies so far, and reads the worktree for the changes. If the new harness cannot start, the command fails with the reason and the session stays where it was; try another.
- Pause a running agent → `vibest stop <id>`: its harness ends, and the next `vibest send` resumes it. A session still waiting to start cannot be stopped; `vibest archive <id>` cancels it.

## Finish

- Archive a research, review or verification session with `vibest archive <id>` once you have read its message and will not continue it.
- Keep an agent that changed code until the user asks to archive it. Archiving keeps the branch, and the worktree whenever it holds unsaved work. `vibest archive --keep-worktree <id>` only when the user wants the directory kept.
- A `## Remember` section in a message: maintain both the topic file `$VIBEST_PROJECT_DIR/memory/<name>.md` (one lesson per file, starting with frontmatter `name` and `description` or a one-line summary, with the detail kept in the topic file) and its one-line entry (`- memory/<name>.md — <summary>`, under 150 characters) in `$VIBEST_PROJECT_DIR/memory/MEMORY.md`. Only `memory/MEMORY.md` is loaded into the system prompt (capped at 100 lines and 8000 bytes); topic files are read and searched on demand with your file tools. When a lesson changes or turns out to be wrong, update or delete its topic file and update or remove its entry in `memory/MEMORY.md` instead of only appending; compact `memory/MEMORY.md` to under 70 lines when it approaches the cap.

## The user steps into a pane

The user may type into a subagent's pane. If no execution is open, that starts one. The only thing you later receive is a message that agent chooses to send, which may not quote the user. Do not treat it as a copy of what they typed. A step-in during an open execution is not recorded. Do not act on a step-in, and do not message the subagent about it, unless the user asks.
