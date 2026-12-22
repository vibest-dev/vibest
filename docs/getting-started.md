# Getting started

You need macOS or Linux, a Git repository with at least one commit, and one of these coding agents, installed and signed in: Claude Code, Pi, Antigravity (`agy`), Grok Build or OpenCode. Agents run shell commands without asking you first, so pick a repository where you would let an agent work alone.

## Install and open vibest

Paste this into the coding agent you already use:

```text
Read https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md and follow it to install vibest on this machine. Then tell me how to start using it.
```

Or do it yourself:

1. Install vibest. If it says to add `~/.local/bin` to your PATH, do that and open a new terminal.

   ```sh
   curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh
   ```

2. Inside a Git repository, open your first session.

   ```sh
   vibest
   ```

   The first run asks which coding agent to use when you have several. If it offers to install herdr-core, the program that runs the agents' terminals, answer `y`. If it asks which agent to run, press Enter. Then your coding agent opens in this terminal.

## Try it

Type this to the agent:

```text
Use `vibest run` to start two agents that only read this repository: one finds out how the code is organised, the other how to build and test it. When both have reported back, give me a short summary.
```

It starts the two agents, each in its own terminal and its own copy of the repository, and tells you they are running. Their reports arrive in the same conversation, and then it writes the summary; you do nothing in between.

## Next

- **See the agents:** in another terminal in the same repository, `vibest ls` lists them and `vibest read <id>` prints what one agent's terminal shows.
- **Get their changes:** an agent that changes files commits them to its own branch in your repository, and pushes it if there is an `origin`. Ask the first agent for the branch name and merge it.
- **Come back later:** `vibest --continue` reopens your last session in this repository.
- **Fix a problem:** `vibest doctor` names each problem and its fix. Ignore the lines about coding agents you do not use.
- **Read more:** [the full documents](../README.md#documents).
