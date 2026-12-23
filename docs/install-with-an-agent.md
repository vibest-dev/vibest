# Install Vibest with an agent

You are a coding agent, and a person asked you to install Vibest on this machine. Follow the steps in order and talk to the person in their own language.

## Rules

- Never use `sudo`.
- Never read or ask for passwords, keys or tokens. The person signs in to things themselves.
- Ask before you change anything outside the Vibest install: `~/.local/share/vibest`, `~/.local/bin/vibest` and `~/.vibest`.
- When a step fails, stop and show the person the command and its full error. Do not try another way.
- Never run `vibest` without a command: it takes over the terminal it is started in. The person runs it.

## 1. Check the machine

```sh
uname -sm
for c in git curl claude pi agy grok opencode vibest; do command -v "$c" || echo "$c: not found"; done
```

Stop and tell the person what is missing unless all of these are true:

- The system is `Darwin` or `Linux`, on `arm64`, `aarch64` or `x86_64`.
- `git` and `curl` are there.
- At least one supported coding agent is there: Claude Code (`claude`), Pi (`pi`), Antigravity (`agy`), Grok Build (`grok`) or OpenCode (`opencode`).

If `vibest` is already there, do not install it again. Tell the person that `vibest upgrade --beta` updates it to the newest release. They run it themselves, or you run it after they say yes. Go to step 3 only when it is done.

## 2. Install

Show the person this command:

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh -s -- --beta
```

Tell them that it downloads the newest release from GitHub, betas included, checks its checksum, and writes only to `~/.local/share/vibest` and `~/.local/bin/vibest`. Tell them too that the agents Vibest starts run shell commands without asking first, and without a sandbox. Run the command only after they say yes to it; being asked to install Vibest is not that yes.

If the output says to add `~/.local/bin` to PATH, show the person the line you would add and the shell startup file it goes in, and add it only if they agree.

## 3. Check the install

```sh
~/.local/bin/vibest doctor
```

If Vibest was already installed, use `vibest` in place of `~/.local/bin/vibest` here and in step 4. The command starts Vibest's background server, `vibestd`, and prints a fix next to each problem. It can exit with status 1 here, and that alone is not a failure. Do not run the fixes yourself:

- No line under `Runtimes` says `online`: expected on a new machine. The first run of `vibest` offers to install herdr-core.
- A coding agent is not installed: ignore it, as long as another one is ready.
- A coding agent is not signed in, is too old or needs setup: tell the person, with the fix it prints. They run it themselves, in a terminal.

Stop if the command does not run, if `vibestd` is not running, or if no coding agent is ready.

## 4. Set the coding agent

If more than one coding agent is ready, ask the person which one Vibest should open. When they name one, set it, with `claude`, `pi`, `agy`, `grok` or `opencode` as the value:

```sh
~/.local/bin/vibest config set defaultVibestHarness <harness>
```

If they have no preference, skip this: the first run of `vibest` asks.

## 5. Tell the person what to do next

Tell the person these things, in their language and in a few lines:

1. Open a new terminal, go to a project that is a Git repository with at least one commit, and run `vibest`. If it offers to install herdr-core, the program that runs the agents' terminals, press Enter. Only if you set the coding agent in step 4 or Vibest was already installed, add: when Vibest shows `Agent for this session:`, press Enter.
2. Type this first, translated:

   > Use Vibest to start two agents that only read this repository: one finds out how the code is organised, the other how to build and test it. When both have reported back, give me a short summary.

3. To come back later, run `vibest --continue` in the same project, and press Enter if it asks to move the session to this terminal. The guide is at <https://github.com/vibest-dev/vibest/blob/main/docs/getting-started.md>.
