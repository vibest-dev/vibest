# Install Vibest with an agent

You are a coding agent, and a person asked you to install Vibest on this machine. Follow the steps in order and talk to the person in their own language.

## Rules

- Never use `sudo`.
- Never read or ask for passwords, keys or tokens. The person signs in to things themselves.
- Ask before you change anything outside the Vibest install: `~/.local/share/vibest`, `~/.local/bin/vibest` and `~/.vibest`. Put what you have to ask into one question, in step 2.
- When a step fails, stop and show the person the command and its full error. Do not try another way.
- Never run `vibest` without a command: it takes over the terminal it is started in. The person runs it.

## 1. Check the machine

```sh
uname -sm
echo "$PATH"
for c in git curl claude pi agy grok opencode vibest herdr-app; do PATH="$PATH:$HOME/.local/bin" command -v "$c" || echo "$c: not found"; done
pwd -P
```

Stop and tell the person what is missing unless all of these are true:

- The system is `Darwin` or `Linux`, on `arm64`, `aarch64` or `x86_64`.
- `git` and `curl` are there.
- At least one supported coding agent is there: Claude Code (`claude`), Pi (`pi`, 0.84.3 or newer), Antigravity (`agy`), Grok Build (`grok`) or OpenCode (`opencode`).

If `vibest` is already there, do not install it again: in step 2, offer `vibest upgrade`, which updates it, in place of the install command.

If `herdr-app` is there, the person has the Herdr app: step 5 is for them.

## 2. Install

Ask the person one question that covers all of this, without what does not apply. Go on only after they say yes to it; being asked to install Vibest is not that yes. Do only the parts they agree to.

**Vibest**, with this command:

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh
```

It downloads the newest stable release from GitHub, checks its checksum, and writes only to `~/.local/share/vibest` and `~/.local/bin/vibest`. The agents Vibest starts run shell commands without asking first, and without a sandbox.

**PATH**, if `~/.local/bin` is not in it: the line you would add and the shell startup file it goes in.

**The Vibest layout for the Herdr app**, if they have that app. You add the files from <https://github.com/vibest-dev/vibest-herdr-app-layout> and their shortcuts to `~/.config/herdr-app`, replace nothing, and switch to the new layout. Their own layout stays as it is. Say what its mods reach:

- Vibest's server on this machine, and GitHub: pull requests through `gh` while the PRs tab is open, and a newer layout when they click **Update layout**.
- The programs `git`, `hc`, `gh` and `sh`.
- The files of their projects and of `~/.vibest`, to show them.

**This folder as their first project**, if they have the Herdr app and this is neither their home folder nor `/`. Name the folder from step 1. In a Git repository, each started agent gets its own worktree by default. Outside Git, the agents edit the person's files directly.

## 3. Check the install

```sh
PATH="$PATH:$HOME/.local/bin" vibest doctor
```

The command starts Vibest's background server, `vibestd`, and prints a fix next to each problem. It can exit with status 1 here, and that alone is not a failure. Do not run the fixes yourself:

- No line under `Runtimes` says `online`: expected on a new machine. The first run of `vibest` offers to install herdr-core.
- A coding agent is not installed: ignore it, as long as another one is ready.
- A coding agent is not signed in, is too old or needs setup: tell the person, with the fix it prints. They run it themselves, in a terminal. Claude Code says `ready` even when it is not signed in: tell the person that it may ask them to sign in when it opens.

Stop if the command does not run, if `vibestd` is not running, or if no coding agent is ready.

## 4. Set the coding agent

Skip this step if you do step 5: the layout has a button for it. If more than one coding agent is ready, ask the person which one Vibest should open. When they name one, set it, with `claude`, `pi`, `agy`, `grok` or `opencode` as the value:

```sh
PATH="$PATH:$HOME/.local/bin" vibest config set defaultVibestHarness <harness>
```

If they have no preference, skip this: the first run of `vibest` asks.

## 5. Add the layout to the Herdr app

Only if the person has the Herdr app and said yes to the layout. This gets the files that belong to the installed Vibest and copies them, unless a Vibest layout is already there:

```sh
export PATH="$PATH:$HOME/.local/bin"
to="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
new="$(mktemp -d)"
git clone -q --depth 1 --branch "$(vibest --version | sed 's/^vibest //')" https://github.com/vibest-dev/vibest-herdr-app-layout "$new"
if find "$to/layouts" "$to/mods" "$to/themes" -maxdepth 1 -name 'vibest*' 2>/dev/null | grep .; then
  echo "ALREADY THERE: nothing copied"
elif cp -R "$new/layouts" "$new/mods" "$new/themes" "$to/"; then
  for mod in "$to"/mods/vibest-*; do herdr-app check "$mod" || echo "FAILED: $mod"; done
  echo "MERGE: the keys in $new/keys.json into $to/keys.json"
fi
```

- `MERGE`: add the `layout:vibest` section of the first file to the second one. Leave every other section as it is.
- `ALREADY THERE`: leave the files alone. If the layout is older than Vibest, it shows an **Update layout** button.

Then add the project, if the person said yes to that, and switch. Run this in the project's folder:

```sh
export PATH="$PATH:$HOME/.local/bin"
vibest project add
herdr-app do layout.switch --name vibest
```

If the last command finds no Herdr window, ask the person to open the Herdr app, and run it again.

## 6. Tell the person what to do next

Tell the person what fits, in their language and in a few lines. In a Git repository, they need a first commit before an agent can start others. In a plain folder, remind them that all agents share their files.

In the Herdr app:

1. The window **Welcome to Vibest** asks for a folder and a coding agent. Change what is filled in if you want, and click **Start**. If the window does not open, click the project in the sidebar, or **+** beside Projects to add one.
2. Type this first in the conversation that opens, translated, and press Enter.

   > Use Vibest to start two agents that only read this project: one finds out how it is organised, the other how to get started with it. When both have reported back, give me a short summary.

3. Settings, the gear at the bottom of the sidebar, lists every layout under **Look**. One click there brings their own back, and Vibest again.
4. If the middle says **Vibest isn't running**, for example after a restart of the computer, click **Start Vibest**. If a terminal is open there, the sidebar says `Not connected to vibest` instead: run `vibest server start` in a terminal.

In a terminal:

1. Open a new terminal, go to the folder you want to work in and run `vibest`. If it offers to install herdr-core, the program that runs the agents' terminals, press Enter. When it shows `Agent for this session:`, press Enter.
2. Type the same first task.
3. To come back later, run `vibest --continue` in the same project, and press Enter if it asks to move the session to this terminal. The guide is at <https://github.com/vibest-dev/vibest/blob/main/docs/getting-started.md>.
