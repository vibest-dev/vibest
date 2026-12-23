# Vibest

**The multi-agent harness for your terminal.**

Run Claude Code, Grok Build, Pi, Antigravity and OpenCode as one system. Any agent can start others, message them and get their answers back. Open any agent's terminal and talk to it directly. Agents can run on other machines, and sessions survive a restart. Built on [herdr-core](https://github.com/herdrdev/herdr-core), which keeps every agent's terminal running in the background.

```sh
# What your agents run
vibest run --harness grok --title 'Fix flaky login' -- 'Find out why the login test is flaky and fix it'
vibest send ses_7f3a -- 'It only fails on Linux'
vibest result ses_7f3a
vibest handoff ses_7f3a --harness claude   # same session, same worktree, another coding agent
```

## How it works

- **Inbox.** A message to a busy agent waits until its current turn ends.
- **Durable sessions.** A local server, `vibestd`, keeps sessions, messages and replies in SQLite. Restart it and the queued messages are still there.
- **Isolated work.** Each agent that another agent starts gets its own worktree, so parallel agents do not edit the same checkout.
- **Terminals.** Agents run in herdr-core, so they keep working when you close the window.
- **Handoff.** Move a running task to another coding agent. Its session, messages, replies and worktree stay.
- **One CLI.** You open a session with `vibest`; agents drive each other with the same command.

## What you need

- macOS or Linux, on arm64 or x64, and Git.
- One of the coding agents above, installed and signed in.
- herdr-core. The first run of `vibest` offers to install it.

Agents run shell commands without asking you first, and there is no sandbox. Use Vibest where you would let an agent work alone.

## Get started

Paste this into the coding agent you already use:

```text
Read https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md and follow it to install Vibest on this machine. Then tell me how to start using it.
```

Or do it yourself:

1. Install Vibest, with the install script or with npm. If the script says to add `~/.local/bin` to your PATH, do that and open a new terminal.

   ```sh
   curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh
   ```

   ```sh
   npm i -g @vibest/cli
   ```

2. Run `vibest` in a Git repository to start.

   ```sh
   vibest
   ```

   If the first run offers to install herdr-core, the program that runs the agents' terminals, press Enter. Vibest then asks which agent to start: press Enter for `coordinator`, the one that hands work to other agents. When you have several coding agents, the first run also asks which one to open. Then your coding agent opens in this terminal.

Then type this to the agent:

```text
Use Vibest to start two agents that only read this repository: one finds out how the code is organised, the other how to build and test it. When both have reported back, give me a short summary.
```

The [getting started guide](docs/getting-started.md) says what you will see and what to do next.

## Documents

| Document                                        | What is in it                                    |
| ----------------------------------------------- | ------------------------------------------------ |
| [Getting started](docs/getting-started.md)      | From nothing to a first result                   |
| [Opening sessions](docs/features/entry.md)      | `vibest`, `--continue` and `--resume`            |
| [Sessions](docs/features/sessions.md)           | Starting, reading, stopping and archiving agents |
| [Messages](docs/features/inbox.md)              | How agents message each other                    |
| [Coding agents](docs/features/harnesses.md)     | The supported coding agents and their models     |
| [Other machines](docs/features/environments.md) | Running agents on your other machines            |
| [Issues](docs/features/project.md#p10-issues)   | Tracking work across agents                      |
| [Automations](docs/features/automation.md)      | Work on a schedule or an event                   |
| [MCP](docs/features/mcp.md)                     | MCP servers and their tools                      |
| [Plugins](docs/features/plugins.md)             | Changing how Vibest works                        |
| [Architecture](docs/design/architecture.md)     | How Vibest is built                              |

## Status

Vibest is a public beta. Until 1.0, the commands, the HTTP API and the plugin API may still change incompatibly; the [release notes](https://github.com/vibest-dev/vibest/releases) list every breaking change.

- **Update:** `vibest upgrade`.
- **Change your defaults:** `vibest config` prints them; `vibest config set defaultVibestHarness <harness>` changes the coding agent; `vibest config set defaultVibestAgent coordinator` stops the question about which agent to start.
- **Remove:** see [Uninstall](docs/design/distribution.md#uninstall).
- **Report a problem:** open an [issue](https://github.com/vibest-dev/vibest/issues) with what you did, what happened and the output of `vibest doctor`.
- **Contribute:** start with [AGENTS.md](AGENTS.md).
- **License:** [Apache-2.0](LICENSE).
