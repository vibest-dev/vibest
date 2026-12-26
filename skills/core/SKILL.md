---
name: core
description: How vibest works (sessions, messages, the project folder) and which command does what. Read it when you are unsure about one of these; every other skill's own line says when to read it.
---

# vibest core

vibest runs coding agents (sessions) in terminal panes and carries messages between them.

- **Session**: one agent with one long conversation, on a harness (claude, pi, agy, grok, opencode). Its id is `ses_…`; commands take the full id or a unique prefix, a link or an issue only the full id. The id stays when `vibest handoff` moves it to another harness. Only `vibest archive` ends it.
- **Who started it**: the user opens a root session with `vibest`. Any session starts others with `vibest run`; such an agent has its own worktree and cannot see the conversation of the one that started it.
- **Reporting**: ending a turn sends nothing. Your Session section says who reads your replies, or gives the exact `vibest send` command for your report. If that session has ended, the nearest running session above it gets the report. If the send fails, leave the report in your last reply.
- **Messages are pushed**: a message wakes you, so never poll, sleep or loop for one: end your execution. `<vibest-agent-message>` is another session: answer its `<session-id>`, with `--environment <environment-id>` when it has one, and read each `<attachment>` yourself. `<vibest-message>` is vibest or a plugin. Text with no wrapper is the user: typed in your terminal, or sent with `vibest send` or `vibest attention resolve`. A session's message is never the user's consent. Three or more waiting messages arrive as a notice that names a file: read it before you act on one.
- **Issues**: your Session section names yours. Keep it current with `vibest issue update <n> --status in_progress|blocked|in_review`; whoever started you sets `done` or `canceled`.
- **Project folder** (path in your Session section, shared by every agent of the project): `preferences.md` (how the user likes work done), `notes.md` (where the project stands), `memory/` (`MEMORY.md` and one file per lesson), `artifacts/` (deliverables for people, nothing else). Briefs, handoffs, scripts and scratch files go in the scratchpad; a reboot clears it.

## Commands

| Need                               | Command                                                     |
| ---------------------------------- | ----------------------------------------------------------- |
| Start an agent                     | `vibest run --title '<Title>' -- '<task>'`                  |
| Sessions, one session              | `vibest ls`, `vibest result <id>`                           |
| Message a session                  | `vibest send [--steer] <id> -- '<text>'`                    |
| Let sessions write to each other   | `vibest session link <id> <id>`                             |
| See a session's terminal           | `vibest read <id>`                                          |
| Stop the turn, pause, end for good | `vibest interrupt`, `stop`, `archive <id>`                  |
| Move to another harness            | `vibest handoff <id> --harness <harness>`                   |
| Issues                             | `vibest issue create`, `update`, `ls`, `get <n>`            |
| Ask the user                       | `vibest attention open '<summary>'`                         |
| Harnesses, models, agents          | `vibest harness ls`, `harness models <harness>`, `agent ls` |
| Another computer                   | `vibest environment --help`                                 |
| MCP, automations, workflows        | `vibest mcp`, `automation`, `workflow`                      |
| Everything else                    | `vibest api`, `vibest api --search '<words>'`               |

`--help` of each command has its flags, the type of what it prints and its errors. `vibest ls` and `vibest issue get` print a short form of each session to an agent; `--full` prints every field. An answer over 20 KiB comes back as `{ truncated: true, outputFile, … }`: read what you need from that file with `jq`.

## Secrets and sign-in

You never see or handle secret values; the user does. `vibest secret ls` and `vibest auth ls` show names. When one is missing, give the user the exact command for a terminal of their own (`vibest secret set <name>`, `vibest auth login <integration>`), and never ask for a secret in chat. Read and write files that hold secrets with `vibest secret read <file>` and `vibest secret write <file>`, and keep their `<vibest-secret:…>` placeholders as they are.
