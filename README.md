English | [简体中文](README.zh-CN.md)

# <img src="apps/vibest-web/public/icon-192.png" width="36" align="top" alt="" /> Vibest

**The open source alternative to Claude and Cursor Projects.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/v-dark.svg" />
  <img src="docs/images/v-light.svg" width="380" align="right" alt="The V of Vibest, made of 18 blocks. Five of them carry the marks of Claude Code, Grok Build, Pi, Antigravity and OpenCode." />
</picture>

Local first. Works with the coding agents you already have.

Talk to one agent. It plans the work and starts others: Claude Code, Grok Build, Pi, Antigravity or OpenCode. They write to each other until the job is done. The project stays on your own computers, with no Vibest account and no Vibest cloud.<br clear="right" />

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/desktop-narrow-dark.png" />
  <source media="(max-width: 600px)" srcset="docs/images/desktop-narrow-light.png" />
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desktop-dark.png" />
  <img src="docs/images/desktop-light.png" alt="Three projects of a plant shop. In the open conversation, Claude Code has started six agents: one is done, four are working, and one asks you where the delivery day should show" />
</picture>

<sub>The desktop client. You cannot download it yet.</sub>

## Get started

On macOS or Linux, with one of these coding agents installed and signed in (Pi 0.84.3 or newer):

```sh
curl -fsSL https://vibest.dev/install.sh | sh
```

Then, in the folder you want to work in:

```sh
vibest
```

<details>
<summary>If your terminal does not find <code>vibest</code> afterwards, paste the line for your shell and open a new terminal</summary>

| Shell         | Line                                                             |
| ------------- | ---------------------------------------------------------------- |
| zsh           | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc`        |
| bash on Linux | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc`       |
| bash on macOS | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bash_profile` |
| fish          | `fish_add_path "$HOME/.local/bin"`                               |

</details>

<details>
<summary>Or install it with npm or Bun instead</summary>

```sh
npm i -g @vibest/cli
```

```sh
bun add -g @vibest/cli
```

</details>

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

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/layout-narrow-dark.png" />
  <source media="(max-width: 600px)" srcset="docs/images/layout-narrow-light.png" />
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/layout-dark.png" />
  <img src="docs/images/layout-light.png" alt="The same conversation and the same six agents in the Herdr app" />
</picture>

<sub>The same project in the Herdr app.</sub>

Your own layout stays as it is. To go back to it, open Settings, the gear at the bottom of the sidebar, and click it under **Look**.

## How it works

Agents direct each other with the same `vibest` command you use:

```sh
vibest run --harness grok --title 'Fix flaky login' -- 'Find out why the login test is flaky and fix it'
vibest send ses_7f3a -- 'It only fails on Linux'
vibest result ses_7f3a
vibest handoff ses_7f3a --harness claude   # same session, same folder, another coding agent
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/talk-dark.svg" />
  <img src="docs/images/talk-light.svg" width="380" align="left" alt="Cart, run by Claude Code, writes: “The cart sends the stock now. Don’t ask again.” Checkout page, run by OpenCode, answers: “Taken out. One request less.”" />
</picture>

**They write to each other.** A message to a busy agent waits until its current turn ends.

<br clear="left" />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/handoff-dark.svg" />
  <img src="docs/images/handoff-light.svg" width="380" align="left" alt="Payment, run by Claude Code, reaches its usage limit and goes dark. After “vibest handoff ses_7f3a --harness pi”, Pi is in its place and writes: “I have the messages and the changes. I’ll write the tests.”" />
</picture>

**One hits its limit. Another takes over.** The task keeps its messages and its working folder.

<br clear="left" />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/notes-dark.svg" />
  <img src="docs/images/notes-light.svg" width="380" align="left" alt="All agents have left. The rule “Ask me before you add a package.” is still in the project. A new agent comes and writes: “I’ll ask you before I add a package.”" />
</picture>

**The next agent already knows.** The project keeps your rules, notes and issues.

<br clear="left" />

- **Parallel work.** In a Git repository, agents started by another agent work in separate worktrees by default. In a plain folder, give each writer different files.
- **Terminals.** Agents run in [herdr-core](https://github.com/herdrdev/herdr-core), so they keep working when you close the window.
- **Other machines.** In a Git project, agents can also run on your other machines.
- **Durable sessions.** A local server, `vibestd`, keeps sessions, messages and replies in SQLite. Restart it and the queued messages are still there.

## Status

Vibest is in public beta.

- **Update:** `vibest upgrade`. The [release notes](https://github.com/vibest-dev/vibest/releases) say what changed.
- **Change your defaults:** `vibest config` prints them; `vibest config set defaultVibestHarness <harness>` changes the coding agent; `vibest config set defaultVibestAgent coordinator` stops the question about which agent to start.
- **Remove:** see [Uninstall](docs/getting-started.md#uninstall).
- **Report a problem:** open an [issue](https://github.com/vibest-dev/vibest/issues) with what you did, what happened and the output of `vibest doctor`.
- **License:** [Apache-2.0](LICENSE).
