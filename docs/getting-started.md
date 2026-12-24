# Getting started

You need macOS or Linux, a Git repository with at least one commit, and one of these coding agents, installed and signed in: Claude Code, Pi 0.84.3 or newer, Antigravity (`agy`), Grok Build or OpenCode. Agents run shell commands without asking you first, so pick a repository where you would let an agent work alone.

## Install and open Vibest

Paste this into the coding agent you already use:

```text
Read https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md and follow it to install Vibest on this machine. Then tell me how to start using it.
```

Or do it yourself:

1. Install Vibest.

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

2. Run `vibest` in a Git repository to start.

   ```sh
   vibest
   ```

   If the first run offers to install herdr-core, the program that runs the agents' terminals, press Enter. Vibest then asks which agent to start: press Enter for `coordinator`, the one that hands work to other agents. When you have several coding agents, the first run also asks which one to open. Then your coding agent opens in this terminal.

## Try it

Type this to the agent:

```text
Use Vibest to start two agents that only read this repository: one finds out how the code is organised, the other how to build and test it. When both have reported back, give me a short summary.
```

It starts the two agents, each in its own terminal and its own copy of the repository, and tells you they are running. Their reports arrive in the same conversation, and then it writes the summary; you do nothing in between.

## Next

- **See the agents:** in another terminal in the same repository, `vibest ls` lists them and `vibest read <id>` prints what one agent's terminal shows.
- **Get their changes:** an agent that changes files commits them to its own branch in your repository, and pushes it if there is an `origin`. Ask the first agent for the branch name and merge it.
- **Come back later:** `vibest --continue` reopens your last session in this repository. If it is still running, press Enter to move it to this terminal.
- **Fix a problem:** `vibest doctor` names each problem and its fix. Ignore the lines about coding agents you do not use.
- **Find a command:** `vibest --help` lists them all, and you can ask your agent to run them for you.

## Uninstall

```sh
vibest server stop &&
rm -rf ~/.local/share/vibest ~/.local/bin/vibest
```

If you installed with npm or Bun, run `npm rm -g @vibest/cli` or `bun remove -g @vibest/cli` instead of the second line.

If Vibest installed herdr-core for you, it still runs, with the agents you left open in it. This ends them, and everything else you run in herdr-core:

```sh
~/.local/bin/hc server stop
```

`hc` and `herdr-core` stay in `~/.local/bin`, their data in `~/.local/state/herdr-core`, and on macOS the app in `~/.local/share/herdr-core`. Delete them if you do not use herdr-core for anything else.

Your sessions and projects stay in `~/.vibest`. If you delete that folder too, you also delete the agents' worktrees in it, with any changes they have not committed.
