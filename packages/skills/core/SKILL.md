---
name: core
description: How vibest works and which vibest command or skill to use. Read it when you are unsure how sessions, messages, the project folder or a vibest command work; for starting agents read delegate, for plan-build-review read pipeline, for MCP and automations read mcp.
---

# vibest core

vibest runs coding agents (sessions) in terminal panes, one worktree each, and carries messages between them. This is the map; the specialised skills hold the procedures.

## Mental model

- **Session**: one long-lived agent conversation on a harness (claude, pi, cursor, agy). Its id is `ses_…`; a unique prefix that starts with `ses_` works too.
- **Entry session**: the one the user opened with bare `vibest` in a project. The user talks to it.
- **Subagent**: a session started with `vibest run`. Any session can run `vibest run`, the entry session or a subagent; the new session's creator is its parent, and what it sends with `vibest send` and its notices go to that creator. It has its own worktree (detached, on no branch) and cannot see its creator's conversation: the task must be self-contained.
- **Messages are pushed**: a message from another session arrives as `<vibest-agent-message>`; a vibest notice as `<vibest-message>`. Never poll, sleep or loop on `vibest result` waiting for one: end your execution and the message wakes you. An execution end sends nothing by itself; a session reports with `vibest send`.
- **Tasks and attention**: your session facts list your own task (`Task: T-<n>`, also `$VIBEST_TASK_ID` when you were started with `vibest run --task`), the project's active tasks and how many attention items wait on the user, as of when your process started; `vibest task list` and `vibest attention list` are current.
- **Project folder** (`$VIBEST_PROJECT_DIR`, shared by every agent of the project): `preferences.md` (how the user likes work done), `notes.md` (where the project stands), `memories/` (`MEMORY.md` index plus one topic file per lesson), `artifacts/` (human-facing deliverables only). Scratch files and handoffs go in `$VIBEST_SCRATCHPAD_DIR`.

## Commands

| Need                     | Command                                                                |
| ------------------------ | ---------------------------------------------------------------------- |
| Start an agent           | `vibest run [<harness>] [--task <n>] --title '<Title>' -- '<task>'`    |
| Sessions and their state | `vibest ls` (`--all` for exited)                                       |
| Message a session        | `vibest send <id> -- '<text>'`                                         |
| A session's latest reply | `vibest result <id>`                                                   |
| A session's terminal now | `vibest peek <id>`                                                     |
| Stop work / end for good | `vibest interrupt <id>`, `vibest stop <id>`, `vibest archive <id>`     |
| Project folder paths     | `vibest project get`, `vibest project search <query>`                  |
| Tasks                    | `vibest task create`, `update`, `list`, `get`                          |
| Ask the user             | `vibest attention open '<summary>'`                                    |
| Harnesses and models     | `vibest harness list`, `vibest harness models`, `vibest harness usage` |
| Agent definitions        | `vibest agent list`, `vibest agent get <id>`                           |
| Plugins and events       | `vibest plugin list`, `vibest event list`                              |
| MCP and automations      | `vibest mcp …`, `vibest automation …`                                  |
| Skills                   | `vibest skill list`, `vibest skill get <name>`                         |

Every command has `--help` with its full flags.

## Which skill

| You want to                                                           | Read                                     |
| --------------------------------------------------------------------- | ---------------------------------------- |
| Hand work to other agents, track them, check and finish their results | `delegate` (`vibest skill get delegate`) |
| Plan with the user, implement, review, then open a pull request       | `pipeline` (`vibest skill get pipeline`) |
| Use MCP servers, CodeMode or scheduled and event automations          | `mcp` (`vibest skill get mcp`)           |
