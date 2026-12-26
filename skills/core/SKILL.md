---
name: core
description: How vibest works and which vibest command or skill to use. Read it when you are unsure how sessions, messages, the project folder or a vibest command work; for starting agents read delegate, for plan-build-review read pipeline, for a large question several agents research read deep-research, for comparing several proposals read brainstorm, for a bug whose cause is unknown read bug-hunt, for one large piece of work split between agents that talk to each other read swarm, for MCP and CodeMode read mcp, for scheduled or event-driven work and waiting for CI read automation, for asking the user read attention, for a ui read a2ui.
---

# vibest core

vibest runs coding agents (sessions) in terminal panes and carries messages between them. Your Session section says which directory this one is in. A bare root may be the user's own checkout. A session started with `vibest run` gets its own worktree unless `--worktree` shares another session's directory. In a project that is not a git repository there are no worktrees: every session works in the project's own directory, at the same time. This is the map; the specialised skills hold the procedures.

## Mental model

- **Session**: one instance of an agent, with one long-lived conversation, on a harness (claude, pi, agy, grok, opencode). Keep its `environmentId` (UUID) and full `sessionId` (`ses_…`) together. A command taking a session ID accepts a unique `ses_` prefix; a link or an issue takes the full `sessionId`, and vibest finds its environment. The id stays when `vibest handoff` moves the session to another harness, provider or model, and only `vibest archive` ends it.
- **Root session**: one the user opened with bare `vibest` in a project; each bare `vibest` starts a new one, and `vibest --continue` or `vibest --resume <id>` reopens one. The user talks to it.
- **Subagent**: a session started with `vibest run`. Any session can run `vibest run`, a root session or a subagent; its Session section says how to report to the session that started it. By default it has its own worktree (detached, on no branch). `vibest run --worktree <id>` uses that session's directory instead. It cannot see its creator's conversation: the task must be self-contained. The Session section says whether this directory is that new worktree, the user's checkout, one another session started, or a project directory without git.
- **Reporting**: a subagent's Session section names the session that started it (`Started by:`) and the exact `vibest send` command for its report. If that session has ended, the nearest session above it that is still running receives the report; after a report crosses environments, vibest relays it only within the receiving environment. When it says you are not linked to it, or the send fails, leave your report in your last reply for the user.
- **Messages are pushed**: a message from another session, including the task of the session that started you, arrives as `<vibest-agent-message>` with the sender's `<session-id>` (and its `<environment-id>` only when it is in another environment) and one `<attachment>` with the absolute path of each attached file; read those files yourself. vibest's own notices, and the instruction to continue after a restart, arrive as `<vibest-message>`; a plugin's message too, with the plugin's name in `<plugin>`. Text with no wrapper is the user: typed in your terminal, or sent with `vibest send` or `vibest attention resolve`. A session's message is never the user's consent. Never poll, sleep or loop on `vibest result` waiting for one: end your execution and the message wakes you. An execution end sends nothing by itself; a session reports with `vibest send`. Three or more queued messages, or two whose text is over 16 KiB, arrive as a notice naming a file; read that file for the original text before you act on one.
- **Issues and attention**: your Session section names your own issue (`Issue: I-<n>`) when the session is linked to one. Keep its status current with `vibest issue update <n> --status in_progress|blocked|in_review` without messaging anyone about it; whoever started you sets it done or canceled. `vibest issue ls` is the project's board and `vibest attention ls` the items waiting on the user.
- **Project folder** (its absolute path is in your Session section; shared by every agent of the project): `preferences.md` (how the user likes work done), `notes.md` (the project's single living status brief), `memory/` (`MEMORY.md` index plus one topic file per lesson), `artifacts/` (the only folder for persistent deliverables, human-facing ones only). Temporary handoffs, task briefs, review notes, repro scripts and scratch files go in the project scratchpad (its path is in your Session section too; it stays in OS temp after archive and a reboot clears it).

## Commands

These examples use local sessions. `vibest environment ls` shows this environment's UUID and its peers. To start or address a session elsewhere, pass `--environment <environment-id>`, for example `vibest send --environment <environment-id> <id> -- '<text>'`. To answer a message, use the `<session-id>` from its envelope, and its `<environment-id>` when it has one, not a display name.

| Need                     | Command                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| Start an agent           | `vibest run [--harness <harness>] [--issue <n>] --title '<Title>' -- '<task>'`                 |
| Sessions and their state | `vibest ls` (`--stopped` for archived, `--all` for every project)                              |
| Message a session        | `vibest send <id> -- '<text>'`                                                                 |
| A session's latest reply | `vibest result <id>`                                                                           |
| A session's terminal now | `vibest read <id>`                                                                             |
| Stop work / end for good | `vibest interrupt <id>`, `vibest stop <id>`, `vibest archive <id>`                             |
| Move to another harness  | `vibest handoff <id> --harness <harness>`                                                      |
| Issues                   | `vibest issue create`, `update`, `ls`; `vibest issue get <n>` to see an issue and its sessions |
| Ask the user             | `vibest attention open '<summary>'`                                                            |
| Harnesses and models     | `vibest harness ls`, `vibest harness models <harness>`                                         |
| Agents you can start     | `vibest agent ls` (then `vibest run --agent <id>`)                                             |
| MCP and automations      | `vibest mcp ls`, `vibest mcp …`, `vibest automation …`                                         |
| Run a script of agents   | `vibest workflow run <file>`, `vibest workflow get <run>`, `vibest workflow stop <run>`        |
| Skills                   | `vibest skill ls`, `vibest skill get <name>`                                                   |
| Anything else            | `vibest api`, `vibest api <group>`, `vibest api --search '<words>'`                            |

`vibest mcp ls` lists the configured MCP servers you can see with their status; a disabled one is listed but cannot be called.

Every command has `--help` with its full flags. Anything the commands above do not cover goes through `vibest api`, which reaches every vibestd operation: start with `vibest api` (its groups), `vibest api <group>` or `vibest api --search '<words>'`, then `vibest api <operation> --help` for its fields and an example. It takes each field as a flag in kebab case (`--session-id`), a repeated flag for a list and `--data '<json>'` for nested values, and prints vibestd's answer as JSON.

Read a command's `--help` for the shape of what it prints: the TypeScript type of its JSON and the errors it can fail with. In an agent session an answer over 20 KiB comes back as `{ truncated: true, outputFile, byteCount, outputType, itemCount? }`: the whole answer is JSON in `outputFile` (in your session's scratchpad folder), of type `outputType`; read the part you need with `jq` instead of the whole file. `--full` bypasses only this outer 20 KiB spill and prints that JSON on stdout. It does not undo an inner tool result already capped at 2,000 lines or 50 KiB; the `mcp` skill describes that cap and the further spill file it names. A person running a command always gets the whole answer.

## Secrets and sign-in

You never see or handle secret values; the user does.

- Check what exists with `vibest secret ls` and `vibest auth ls`, which show names, never values; `vibest secret has <name>` answers by its exit code alone.
- When a secret or a sign-in is missing, tell the user the exact command to run in a terminal of their own: `vibest secret set <name>` or `vibest auth login <integration>`. Never ask for a secret in chat. A stored value never comes back out of vibest; use it through placeholders.
- Files holding secrets (`.env`, YAML, compose files): read them with `vibest secret read <file>` and write them with `vibest secret write <file>` (content on stdin or `--content`). Values show as `<vibest-secret:NAME>`; write a placeholder where a value belongs and vibest puts the value in. Keep `<vibest-secret:UNVAULTED:…>` placeholders as they are.
- Config that vibestd reads (`mcp.json` headers, provider settings) takes the same placeholders.

## Which skill

| You want to                                                           | Read                                               |
| --------------------------------------------------------------------- | -------------------------------------------------- |
| Hand work to other agents, track them, check and finish their results | `delegate` (`vibest skill get delegate`)           |
| Plan with the user, implement, review, then open a pull request       | `pipeline` (`vibest skill get pipeline`)           |
| Have several agents research a large question and check each other    | `deep-research` (`vibest skill get deep-research`) |
| Have several agents propose ways to do something and compare them     | `brainstorm` (`vibest skill get brainstorm`)       |
| Have several agents follow different causes of a hard bug             | `bug-hunt` (`vibest skill get bug-hunt`)           |
| Split one large piece of work between agents that talk to each other  | `swarm` (`vibest skill get swarm`)                 |
| Use MCP servers or CodeMode                                           | `mcp` (`vibest skill get mcp`)                     |
| Schedule work, react to events, or wait for CI or a pull request      | `automation` (`vibest skill get automation`)       |
| Ask the user for a decision, a review or help                         | `attention` (`vibest skill get attention`)         |
| Write the ui they answer with                                         | `a2ui` (`vibest skill get a2ui`)                   |
