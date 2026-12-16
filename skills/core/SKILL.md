---
name: core
description: How vibest works and which vibest command or skill to use. Read it when you are unsure how sessions, messages, the project folder or a vibest command work; for starting agents read delegate, for plan-build-review read pipeline, for MCP and automations read mcp, for asking the user read attention, for a ui read a2ui.
---

# vibest core

vibest runs coding agents (sessions) in terminal panes and carries messages between them. Session facts say which directory this one is in. A bare root may be the user's own checkout. A session started with `vibest run` gets its own worktree unless `--worktree` shares another session's directory. This is the map; the specialised skills hold the procedures.

## Mental model

- **Session**: one instance of an agent, with one long-lived conversation, on a harness (claude, pi, agy, grok, opencode). Keep its `environmentId` (UUID) and full `sessionId` (`ses_…`) together. A command taking a session ID accepts a unique `ses_` prefix; a JSON session reference requires both full IDs. The id stays when `vibest handoff` moves the session to another harness, provider or model, and only `vibest archive` ends it.
- **Root session**: one the user opened with bare `vibest` in a project; each bare `vibest` starts a new one, and `vibest --continue` or `vibest --resume <id>` reopens one. The user talks to it.
- **Subagent**: a session started with `vibest run`. Any session can run `vibest run`, a root session or a subagent; its session facts say how to report to the session that started it. By default it has its own worktree (detached, on no branch). `vibest run --worktree <id>` uses that session's directory instead. It cannot see its creator's conversation: the task must be self-contained. Session facts say whether this directory is that new worktree, the user's checkout, or one another session started.
- **Messages are pushed**: a message from another session arrives as `<vibest-agent-message>`; a vibest notice as `<vibest-message>`. Never poll, sleep or loop on `vibest result` waiting for one: end your execution and the message wakes you. An execution end sends nothing by itself; a session reports with `vibest send`. Three or more queued messages, or two whose text is over 16 KiB, arrive as a notice naming a file; read that file for the original text before you act on one.
- **Issues and attention**: session facts list your own issue (`Issue: I-<n>`), the project's active issues and how many attention items wait on the user, as of when your process started, only when that launch included the board. A fresh root omits the board. `vibest issue ls` and `vibest attention ls` are current.
- **Project folder** (its absolute path is in your session facts; shared by every agent of the project): `preferences.md` (how the user likes work done), `notes.md` (where the project stands), `memory/` (`MEMORY.md` index plus one topic file per lesson), `artifacts/` (human-facing deliverables only). Scratch files and handoffs go in the project scratchpad (its path is in your session facts too).

## Commands

These examples use local sessions. `vibest environment ls` shows this environment's UUID and its peers. To start or address a session elsewhere, pass `--environment-id <uuid>`, for example `vibest send --environment-id <uuid> <id> -- '<text>'`. Use the sender's `<environment-id>` and `<session-id>` from the message envelope, not a display name.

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
| Agent definitions        | `vibest agent ls`                                                                              |
| MCP and automations      | `vibest mcp …`, `vibest automation …`                                                          |
| Skills                   | `vibest skill ls`, `vibest skill get <name>`                                                   |
| Anything else            | `vibest api`, `vibest api <group>`, `vibest api --search '<words>'`                            |

Every command has `--help` with its full flags. Anything the commands above do not cover goes through `vibest api`, which reaches every vibestd operation: start with `vibest api` (its groups), `vibest api <group>` or `vibest api --search '<words>'`, then `vibest api <operation> --help` for its fields and an example. It takes each field as a flag in kebab case (`--session-id`), a repeated flag for a list and `--data '<json>'` for nested values, and prints vibestd's answer as JSON.

Read a command's `--help` for the shape of what it prints: the TypeScript type of its JSON and the errors it can fail with. In an agent session an answer over 20 KiB comes back as `{ truncated: true, outputFile, byteCount, outputType, itemCount? }`: the whole answer is JSON in `outputFile` (in your session's scratchpad folder), of type `outputType`; read the part you need with `jq` instead of the whole file. `--full` bypasses only this outer 20 KiB spill and prints that JSON on stdout. It does not undo an inner tool result already capped at 2,000 lines or 50 KiB; the `mcp` skill describes that cap and the further spill file it names. A person running a command always gets the whole answer.

## Secrets and sign-in

You never see or handle secret values; the user does.

- Check what exists with `vibest secret ls` and `vibest auth ls`, which show names, never values; `vibest secret has <name>` answers by its exit code alone.
- When a secret or a sign-in is missing, tell the user the exact command to run in a terminal of their own: `vibest secret set <name>` or `vibest auth login <integration>`. Never ask for a secret in chat. A stored value never comes back out of vibest; use it through placeholders.
- Files holding secrets (`.env`, YAML, compose files): read them with `vibest secret read <file>` and write them with `vibest secret write <file>` (content on stdin or `--content`). Values show as `<vibest-secret:NAME>`; write a placeholder where a value belongs and vibest puts the value in. Keep `<vibest-secret:UNVAULTED:…>` placeholders as they are.
- Config that vibestd reads (`mcp.json` headers, provider settings) takes the same placeholders.

## Which skill

| You want to                                                           | Read                                       |
| --------------------------------------------------------------------- | ------------------------------------------ |
| Hand work to other agents, track them, check and finish their results | `delegate` (`vibest skill get delegate`)   |
| Plan with the user, implement, review, then open a pull request       | `pipeline` (`vibest skill get pipeline`)   |
| Use MCP servers, CodeMode or scheduled and event automations          | `mcp` (`vibest skill get mcp`)             |
| Ask the user for a decision, a review or help                         | `attention` (`vibest skill get attention`) |
| Write the ui they answer with                                         | `a2ui` (`vibest skill get a2ui`)           |
