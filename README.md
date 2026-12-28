English | [简体中文](README.zh-CN.md)

<p align="center">
  <img src="apps/vibest-web/public/icon-192.png" width="96" alt="Vibest" />
</p>

# Vibest

**Run projects, not sessions.** Vibest is a multi-agent harness: Claude Code, Grok Build, Pi, Antigravity and OpenCode work on one project together.

Talk to one agent. It can start others and give them work, and they write to each other, whichever coding agent each one runs. The project keeps your rules, notes and issues, so the next agent still knows them. Each agent has its own terminal, and you can open any of them and step in. A running task can move to a different coding agent without losing its messages or changing its working folder. In a Git project, agents can also run on your other machines.

Close the window and the agents keep working. Restart Vibest and the sessions and waiting messages are still there. Built on [herdr-core](https://github.com/herdrdev/herdr-core).

## Get started

On macOS or Linux, with one of these coding agents installed and signed in (Pi 0.84.3 or newer):

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh
```

If your terminal does not find `vibest` afterwards, paste the line for your shell and open a new terminal:

| Shell         | Line                                                             |
| ------------- | ---------------------------------------------------------------- |
| zsh           | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc`        |
| bash on Linux | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc`       |
| bash on macOS | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bash_profile` |
| fish          | `fish_add_path "$HOME/.local/bin"`                               |

Or install it with npm or Bun instead:

```sh
npm i -g @vibest/cli
```

```sh
bun add -g @vibest/cli
```

Then, in the folder you want to work in:

```sh
vibest
```

Press Enter at each question; if it asks which coding agent to open, pick yours. If Claude Code asks "Trust this folder?", choose Yes: Enter alone picks No. When it opens, tell it:

```text
Use Vibest to start two agents that only read this project: one finds out how it is organised, the other how to get started with it. When both have reported back, give me a short summary.
```

Agents run shell commands without asking you first, and there is no sandbox: pick a folder where you would let an agent work alone. In a Git repository, you need at least one commit before an agent can start others. Each gets its own worktree by default. Outside Git, you and the agents share the same files. The [getting started guide](docs/getting-started.md) says what you will see and what to do next.

### Or let your coding agent install it

```text
Read https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md and follow it to install Vibest on this machine. Then tell me how to start using it.
```

### In the Herdr app

If you use the [Herdr app](https://herdr.dev), open a project there and paste the same line into your coding agent:

```text
Read https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md and follow it to install Vibest on this machine. Then tell me how to start using it.
```

It also adds the Vibest layout to the app and shows it: your projects on the left, the conversation with your agent in the middle, and the agents it started and the project's issues on the right.

![Vibest in the Herdr app: on the left are the projects and their conversations; in the middle an agent lists the plan and says what is done; on the right are the eight agents it started, each with its state, its issue and its branch: one needs you, five are working, two are done and idle](docs/images/herdr-app.png)

Your own layout stays as it is. To go back to it, open Settings, the gear at the bottom of the sidebar, and click it under **Look**.

## How it works

Agents direct each other with the same `vibest` command you use:

```sh
vibest run --harness grok --title 'Fix flaky login' -- 'Find out why the login test is flaky and fix it'
vibest send ses_7f3a -- 'It only fails on Linux'
vibest result ses_7f3a
vibest handoff ses_7f3a --harness claude   # same session, same folder, another coding agent
```

- **Inbox.** A message to a busy agent waits until its current turn ends.
- **Parallel work.** In a Git repository, agents started by another agent work in separate worktrees by default. In a plain folder, give each writer different files.
- **Terminals.** Agents run in herdr-core, so they keep working when you close the window.
- **Durable sessions.** A local server, `vibestd`, keeps sessions, messages and replies in SQLite. Restart it and the queued messages are still there.

## Status

Vibest is in public beta.

- **Update:** `vibest upgrade`. The [release notes](https://github.com/vibest-dev/vibest/releases) say what changed.
- **Change your defaults:** `vibest config` prints them; `vibest config set defaultVibestHarness <harness>` changes the coding agent; `vibest config set defaultVibestAgent coordinator` stops the question about which agent to start.
- **Remove:** see [Uninstall](docs/getting-started.md#uninstall).
- **Report a problem:** open an [issue](https://github.com/vibest-dev/vibest/issues) with what you did, what happened and the output of `vibest doctor`.
- **License:** [Apache-2.0](LICENSE).
