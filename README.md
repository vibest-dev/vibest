# Vibest

**The multi-agent harness.** Run Claude Code, Grok Build, Pi, Antigravity and OpenCode as one system.

Any agent can start others, give them work, message them and get their answers back, whichever coding agent each one runs. Each agent started this way has its own terminal, inbox and Git worktree, so many can work in parallel without editing the same checkout, and you can open any of them and step in. A running task can move to a different coding agent with its messages and its worktree, and agents can run on your other machines.

Close the window and the agents keep working. Restart Vibest and the sessions and waiting messages are still there. Built on [herdr-core](https://github.com/herdrdev/herdr-core).

## Get started

On macOS or Linux, with one of these coding agents installed and signed in:

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh
```

If the script says to add `~/.local/bin` to your PATH, do that and open a new terminal. Or install it with npm or Bun instead:

```sh
npm i -g @vibest/cli
```

```sh
bun add -g @vibest/cli
```

Then, in a Git repository:

```sh
vibest
```

Press Enter at each question; if it asks which coding agent to open, pick yours. When it opens, tell it:

```text
Use Vibest to start two agents that only read this repository: one finds out how the code is organised, the other how to build and test it. When both have reported back, give me a short summary.
```

Agents run shell commands without asking you first, and there is no sandbox: pick a repository where you would let an agent work alone. The [getting started guide](docs/getting-started.md) says what you will see and what to do next.

### Or let your coding agent install it

```text
Read https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md and follow it to install Vibest on this machine. Then tell me how to start using it.
```

## How it works

Agents direct each other with the same `vibest` command you use:

```sh
vibest run --harness grok --title 'Fix flaky login' -- 'Find out why the login test is flaky and fix it'
vibest send ses_7f3a -- 'It only fails on Linux'
vibest result ses_7f3a
vibest handoff ses_7f3a --harness claude   # same session, same worktree, another coding agent
```

- **Inbox.** A message to a busy agent waits until its current turn ends.
- **Isolated work.** Each agent that another agent starts gets its own worktree, so parallel agents do not edit the same checkout.
- **Terminals.** Agents run in herdr-core, so they keep working when you close the window.
- **Durable sessions.** A local server, `vibestd`, keeps sessions, messages and replies in SQLite. Restart it and the queued messages are still there.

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
