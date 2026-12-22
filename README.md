# vibest

vibest lets one coding agent start others and work with them. You talk to one agent in your terminal; it hands out parts of the work, the others report back to it, and it tells you the result.

For example, you type one request:

> Use `vibest run` to start two agents that only read this repository: one finds out how the code is organised, the other how to build and test it. When both have reported back, give me a short summary.

```text
You
 └─ the agent you talk to                         → gives you the summary
     ├─ agent 1: how the code is organised        → reports back
     └─ agent 2: how to build and test it         → reports back
```

## What it does

- **One agent starts others.** You ask in plain words; the agent runs the commands.
- **Each agent works apart.** It gets its own terminal, which you can type in, and its own Git worktree: a separate checkout of your repository.
- **Agents message each other.** A message to a busy agent waits until that agent is idle.
- **Different coding agents work together.** Claude Code, Pi, Antigravity (`agy`), Grok Build and OpenCode, each with your own sign-in.
- **Sessions survive a restart.** `vibest --continue` reopens your last session with its conversation.
- **Agents can run on other machines**, over SSH.
- **Issues, automations, MCP servers and plugins** are there when you need them.

## What you need

- macOS or Linux, on arm64 or x64, and Git.
- One of the coding agents above, installed and signed in.
- A terminal runtime, the program that runs the agents' terminals: herdr-core, herdr or Rex. The first run of `vibest` offers to install herdr-core when there is none.

Agents run shell commands without asking you first, and there is no sandbox. Use vibest where you would let an agent work alone.

## Get started

Paste this into the coding agent you already use:

```text
Read https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md and follow it to install vibest on this machine. Then tell me how to start using it.
```

Or do it yourself:

1. Install vibest, with the install script or with npm. If the script says to add `~/.local/bin` to your PATH, do that and open a new terminal.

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

   The first run asks which coding agent to use when you have several. If it offers to install herdr-core, the program that runs the agents' terminals, answer `y`. If it asks which agent to run, press Enter. Then your coding agent opens in this terminal.

Then type the request from the example above. The [getting started guide](docs/getting-started.md) says what you will see and what to do next.

## Documents

| Document                                        | What is in it                                    |
| ----------------------------------------------- | ------------------------------------------------ |
| [Getting started](docs/getting-started.md)      | From nothing to a first result                   |
| [Opening sessions](docs/features/entry.md)      | `vibest`, `--continue` and `--resume`            |
| [Sessions](docs/features/sessions.md)           | Starting, reading, stopping and archiving agents |
| [Messages](docs/features/inbox.md)              | How agents message each other                    |
| [Coding agents](docs/features/harnesses.md)     | The supported coding agents and their models     |
| [Other machines](docs/features/environments.md) | Running agents over SSH                          |
| [Automations](docs/features/automation.md)      | Work on a schedule or an event                   |
| [MCP](docs/features/mcp.md)                     | MCP servers and their tools                      |
| [Plugins](docs/features/plugins.md)             | Changing how vibest works                        |
| [Architecture](docs/design/architecture.md)     | How vibest is built                              |

## Status

vibest is a public beta. Until 1.0, the commands, the HTTP API and the plugin API may still change incompatibly; the [release notes](https://github.com/vibest-dev/vibest/releases) list every breaking change.

- **Update:** `vibest upgrade`.
- **Change your defaults:** `vibest config` prints them; `vibest config set harness <name>` changes the coding agent.
- **Remove:** see [Uninstall](docs/design/distribution.md#uninstall).
- **Report a problem:** open an [issue](https://github.com/vibest-dev/vibest/issues) with what you did, what happened and the output of `vibest doctor`.
- **Contribute:** start with [AGENTS.md](AGENTS.md).
- **License:** [Apache-2.0](LICENSE).
