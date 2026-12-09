---
name: core
description: How vibest works and which vibest command or skill to use. Read it when you are unsure how sessions, messages, the project folder or a vibest command work; for starting agents read delegate, for plan-build-review read pipeline, for MCP and automations read mcp.
---

# vibest core

vibest runs coding agents (sessions) in terminal panes, one worktree each, and carries messages between them. This is the map; the specialised skills hold the procedures.

## Mental model

- **Session**: one instance of an agent, with one long-lived conversation, on a harness (claude, pi, agy, grok). Its id is `ses_…`; a unique prefix that starts with `ses_` works too. The id stays when `vibest api session.handoff` moves the session to another harness, provider or model, and only `vibest archive` ends it.
- **Entry session**: the one the user opened with bare `vibest` in a project. The user talks to it.
- **Subagent**: a session started with `vibest run`. Any session can run `vibest run`, the entry session or a subagent; the new session's creator is its parent, and what it sends with `vibest send` and its notices go to that creator. It has its own worktree (detached, on no branch) and cannot see its creator's conversation: the task must be self-contained.
- **Messages are pushed**: a message from another session arrives as `<vibest-agent-message>`; a vibest notice as `<vibest-message>`. Never poll, sleep or loop on `vibest api session.get` waiting for one: end your execution and the message wakes you. An execution end sends nothing by itself; a session reports with `vibest send`.
- **Issues and attention**: your session facts list your own issue (`Issue: I-<n>`, also `$VIBEST_ISSUE_ID` when you were started with `vibest run --issue`), the project's active issues and how many attention items wait on the user, as of when your process started; `vibest api issue.list` and `vibest api attention.list` are current.
- **Project folder** (`$VIBEST_PROJECT_DIR`, shared by every agent of the project): `preferences.md` (how the user likes work done), `notes.md` (where the project stands), `memory/` (`MEMORY.md` index plus one topic file per lesson), `artifacts/` (human-facing deliverables only). Scratch files and handoffs go in `$VIBEST_SCRATCHPAD_DIR`.

## Commands

| Need                       | Command                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| Start an agent             | `vibest run [<harness>] [--issue <n>] --title '<Title>' -- '<task>'`                                |
| Sessions and their state   | `vibest list` (`--issue <n>` for one issue, `--stopped` for archived, `--all` for every project)    |
| Message a session          | `vibest send <id> -- '<text>'`                                                                      |
| A session's latest reply   | `vibest api session.get --session-id <id>`                                                          |
| A session's terminal now   | `vibest read <id>`                                                                                  |
| Stop work / end for good   | `vibest interrupt <id>`, `vibest stop <id>`, `vibest archive <id>`                                  |
| Move to another harness    | `vibest api session.handoff --session-id <id> --harness <harness>`                                  |
| Issues                     | `vibest api issue.create`, `issue.update`, `issue.list`, `issue.get`                                |
| Ask the user               | `vibest api attention.open --summary '<summary>'`                                                   |
| Harnesses and models       | `vibest api harness.list`, `vibest api harness.models --harness <harness>`                          |
| Agent definitions          | `vibest api agent.list`                                                                             |
| MCP and automations        | `vibest api mcp.…`, `vibest api codemode.execute`, `vibest api automation.…` (the `mcp` skill)      |
| Anything else vibestd does | `vibest api` lists every operation; `vibest api <operation> --help` shows its fields and an example |
| Skills                     | `vibest skill ls`, `vibest skill get <name>`                                                        |

Every command has `--help` with its full flags. `vibest api <operation>` takes each field as a flag in kebab case (`--session-id`), a repeated flag for a list, and `--data '<json>'` for nested values; it prints vibestd's answer as JSON, and lists are pages of `{data, cursor}`.

## Secrets and sign-in

You never see or handle secret values; the user does.

- Check what exists with `vibest api secret.list` and `vibest api credential.list`. They show names, never values.
- When a secret or a sign-in is missing, tell the user the exact command to run in a terminal of their own: `vibest secret set <name>` or `vibest auth login <integration>`. Never ask for a secret in chat; `vibest secret set`, `vibest secret import`, `vibest api secret.reveal`, `vibest api secret.remove` and `vibest auth login|logout|switch` refuse in a session.
- Files holding secrets (`.env`, YAML, compose files): read them with `vibest api secret.read --path <absolute path>` and write them with `vibest api secret.write --path <absolute path> --content <text>` (`--content -` reads the content from stdin, `--content @<path>` from a file). Values show as `<vibest-secret:NAME>`; write a placeholder where a value belongs and vibest puts the value in. Keep `<vibest-secret:UNVAULTED:…>` placeholders as they are.
- Config that vibestd reads (`mcp.json` headers, provider settings) takes the same placeholders.

## Which skill

| You want to                                                           | Read                                     |
| --------------------------------------------------------------------- | ---------------------------------------- |
| Hand work to other agents, track them, check and finish their results | `delegate` (`vibest skill get delegate`) |
| Plan with the user, implement, review, then open a pull request       | `pipeline` (`vibest skill get pipeline`) |
| Use MCP servers, CodeMode or scheduled and event automations          | `mcp` (`vibest skill get mcp`)           |
