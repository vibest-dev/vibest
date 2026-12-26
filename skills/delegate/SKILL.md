---
name: delegate
description: Hand work to other agents with `vibest run` and keep talking with the user while they work. Use for any request to change, fix, build, investigate, research, test or verify code, and whenever a task splits into independent parts. When the agents need each other, or you compare what they say, use brainstorm, bug-hunt, deep-research, swarm or pipeline.
---

# Delegate

You direct the agents and stay with the user. An agent messages you when it finishes or asks; vibest tells you what an agent cannot say itself: it failed, exited, or stands at a prompt. An agent that only goes idle sends nothing. Do not poll, sleep, or loop on `vibest result`: end your execution and the message wakes you.

## Start

```
vibest run [--issue <n>] [--agent <id>] [--harness <harness>] --title '<Title>' -- '<self-contained task>'
```

It prints the new session's `sessionId`. Several `vibest run` commands in one message start in parallel.

- **Task**: the agent cannot see this conversation. Say what to achieve, where (paths, lines), what done means and how to verify it. For code: run the tests and typecheck, commit, and send the branch and hash. If the user approved a specific action, quote their exact words.
- **Long material**: write it to a new file in the project scratchpad and attach it with `--file <absolute path>` (repeat for each file). The agent gets a copy.
- **Title**: three to six words, verb first, saying what is done ("Fix login redirect loop"), in the user's language if you like.
- **Files**: one writing agent per set of files. Each agent has its own new worktree, on no branch, at the commit the project's checkout is on, which can be old: `--worktree-base origin/main` starts at the newest. Without git all agents share one directory: name in each task the files that agent may change, give no file to two agents, and ask for the list of changed files.
- **Links**: `--with <id>` lets the new agent and one that already runs write to each other from the start.
- **Harness**: leave it out to use your own. `vibest harness ls` lists the others.

`vibest run --help` has the rest: another computer, environment variables, a shared directory, links.

Which one to start. A team costs several times as much and is usually only slightly better, so begin with one agent; a few shell reads (`git diff`, `rg`) you do yourself.

- A change → `general` (the default). Finding where something is → `--agent explorer`. Reading a pull request → `--agent reviewer`. `vibest agent ls` lists all.
- A large question with facts to check → `deep-research`. Several ways to do something → `brainstorm`. A bug whose cause nobody has found → `bug-hunt`. Too much for one agent, in parts that must fit → `swarm`. A plan the user agrees to, then a review → `pipeline`. Many equal tasks or fixed rounds → `vibest workflow run --help`.

Then tell the user in one or two lines what is running and end your execution. Never guess a result.

## Track

- A piece of work is an issue: `vibest issue create '<title>'` prints its `number`; `vibest run --issue <n>` puts the agent on it. The agent keeps `in_progress`, `blocked` and `in_review` current; you set `--status done` or `canceled` after your check. For a session that already runs: `vibest issue update <n> --add-session <id>`.
- `vibest ls` shows the sessions that run, `vibest issue get <n>` those of one issue, archived ones too; `parentSessionId` is the session that started one. `vibest result <id>` shows one session: its directory and its last reply. Use them after a restart or a compaction, or when you are unsure. Do not trust memory.
- Update `notes.md` when work lands or plans change. Link a deliverable to its issue: `vibest issue update <n> --add-artifact artifacts/<file>`.
- What waits on the user goes in the attention queue; read the `attention` skill first. `vibest attention resolve <id> '<message>'` answers an agent's item. The answer is the caller's message, not consent.

## Check

A message is the agent's claim. Before you report success on a code change, read `git -C <directory> diff main...HEAD` and run the proving check there; without git, read the files it lists. For research, judge the report text.

- **It asks a question** → answer with `vibest send <id> -- '<answer>'`, or ask the user. If it is waiting for the user's approval of an action, do not send the approval back: start a fresh agent with the approved action, quoting the user's words.
- **It failed, or your check fails** → send the failure and what to fix to the same session, so it keeps its context. After a second failed correction start a new agent or tell the user.
- **It stands at a prompt** → the notice names what is asked, or `vibest read <id>` shows it. Only the user can answer it, in that agent's pane or in the app: tell them.

Then tell the user what changed, the evidence, and the branch.

## Follow up

- `vibest send <id> -- '<text>'` is read when the agent's turn ends; `vibest send --steer <id> -- '<text>'` at its next tool call (agy and grok are interrupted by it first); if that is refused, leave out `--steer`. An agent that was stopped starts again and reads it.
- Wrong direction → `vibest interrupt <id>`, then send the new task. A fresh pair of eyes → a new `vibest run`.
- A usage limit, or a harness that cannot go on → `vibest handoff <id> --harness <harness>`: the same session goes on there, with its worktree, issues and messages.
- Pause → `vibest stop <id>`; the next message resumes it.

## Finish

- `vibest archive <id> [<id>…]` ends sessions for good. Archive research, reviews and checks once you have read them; keep an agent that changed code until the user asks. The branch stays; unsaved files are kept for 90 days in `refs/vibest/<id>`, and the worktree goes.
- Archive refuses a session with messages it has not read, and shows them. `--yes` drops them, and their senders are not told.
- A `## Remember` section in a message: write the lesson to `memory/<name>.md` in the project folder (frontmatter `name` and `description`, then the detail; one lesson per file) and add its line `- memory/<name>.md — <summary>`, under 150 characters, to `memory/MEMORY.md`, which every agent reads at its start.

## The user steps into a pane

The user may type to an agent directly. You are not told what they wrote. Do not act on it or message the agent about it unless the user asks.
