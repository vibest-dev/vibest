# Integrations and the guard

vibest's plugin for each harness ships with vibest and is loaded into every session vibest starts; nothing is
installed into the harness's own configuration. Its pre-tool guard runs `tool.hook("experimental.execute.before")` plugin hooks, with
`vibest.guard` enforcing minimal protocol invariants. Each capability below
says what it is and when it counts as working.

## I1. The plugins ship with vibest

Each harness's plugin is part of the vibest install, and there is nothing to install; hooks talk directly to vibestd over its Unix sockets.

## I2. The binary finds its embedded plugins

The compiled vibest binary embeds all harness plugins and built-in skills inside itself and materializes them to `<VIBEST_HOME>/cache/assets/<version>-<hash>/` on vibestd startup, so a standalone copied binary runs `vibest doctor` cleanly without a sibling `harnesses/` folder.

## I3. Pi runs vibest's extension

A real Pi session started by vibest runs vibest's extension (reporting, guard and inbox): a command refused by `vibest.guard` (such as `curl --unix-socket "$VIBEST_HOME/vibest.sock" ...`) does not run and returns the guard's reason, and the agent's reply is the execution's reply.
`vibest interrupt` presses no key in Pi: the extension aborts the running turn when its inbox stream carries the interrupt,
and the interrupted execution ends as Pi reports it.
Pi asks nothing about trusting a folder inside vibest's worktrees (`~/.vibest/worktrees` or the `worktree.directory` parent in vibest.json), even when the repository has project resources (such as
`.agents/skills`) that make Pi ask: the extension answers Pi's `project_trust` for that run only, so nothing is written to
Pi's `trust.json`. Any other folder is left to Pi.

## I4. Claude runs vibest's plugin beside the user's plugins

A real Claude session started by vibest runs vibest's plugin beside plugins installed in its configuration: an
installed plugin's session-start hook runs too, and the reply is the execution's reply.
Every Claude start, resume and restart sets `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1` unless the person's environment, the
session's `--env` or Claude's own settings set it, so a `cd` in one command does not move the session.

## I6. The user's harness configuration is untouched

Running agents through vibest never changes the user's own harness configuration files, and leaves no herdr session
behind.

## I7. Every Claude execution end reaches vibest

Every end of a Claude main-loop execution reaches vibest: an answer is a completed execution; the person pressing Esc in the
pane gives exactly one interrupted execution and no notice, and so does `vibest interrupt`, also while a background shell keeps
the terminal busy. `vibest interrupt` presses no key: the plugin's held inbox wait answers interrupt and the plugin ends the
running turn itself. The next message after it is submitted by the plugin as usual (after an Esc, Claude refuses a plugin's submit until real
terminal input; vibestd then returns the message to the queue and types only `vibest: you have new messages [<id>]`, and the turn
that line starts takes the message by that id as context (S86)). Either way the interrupted prompt stays in
the conversation. An Esc also adds Claude's "[Request interrupted by user]" marker as a further user message; the plugin's
abort writes no interruption marker, so the model is not told that the previous prompt was interrupted.

## I9. Claude's guard without settings

Claude starts without a settings file; vibest's plugin guards each tool call instead. Commands refused by `vibest.guard` (`VIBEST_SESSION_ID=other vibest ls`, `curl --unix-socket "$VIBEST_HOME/vibest.sock" ...`) are refused with the guard's reason and do not run, while ordinary commands (`hc --version`) and reading in its own Project folder are allowed.

## I11. Another vibest first on PATH

When another `vibest` comes first on PATH, even when the pane's login shell puts it first again (as fnm does), the
integrations still reach the vibest that started them: a Pi root session reports ready, Pi and Claude subagents deliver
their messages, a root session restarts, and the other vibest never runs. A plain `vibest` an agent types reaches the
same vibest: every session starts with `VIBEST_CLI_PATH` set to it and its directory first on PATH.

## I15. Built-in skills over the CLI

`vibest skill ls` prints the built-in skills (`a2ui`, `attention`, `automation`, `brainstorm`, `bug-hunt`, `core`, `deep-research`, `delegate`, `mcp`, `pipeline`, `swarm`) as JSON, `vibest skill get <name>`
prints one as Markdown. They are the skills of this vibest's version: the binary embeds them at compile time from
`skills/`. It counts as working when
the built binary, run from a directory outside any repository with a fresh `VIBEST_HOME` and no vibestd, lists the
skills and prints `core`, and an unknown name or a path such as `../core` fails with the names that exist.
`vibest --help` ends with a section for AI agents that points at these commands.

## I16. Grok Build runs vibest's plugin for the process only

A grok session vibest starts loads vibest's hooks from `--plugin-dir`, with `--no-leader` so grok's background
service does not drop them; grok 2.0 loads only the folder's hooks, so vibest's skills are not in the session (an agent
reads them with `vibest skill get <name>`). vibest registers nothing in `~/.grok`: its `config.toml`, `hooks` and `installed-plugins` stay as they were; what
changes there is grok's own (the worktree's trust in `trusted_folders.toml`, made by `--trust`, and its session state). Its guard hook is fail-closed and answers deny itself
when vibestd cannot be reached; asked to run a direct `curl --unix-socket` request to `vibest.sock`, it does not run.

## R6. Pi's guard

Pi applies the same guard rules inside vibest's extension.

## R7. Claude's hooks reach vibest

In a running Claude, the plugin's tool-call guard and its execution-end report both reach vibest.

## R8. Pi and Grok Build ask vibestd

Pi and Grok Build ask vibestd to judge each tool call, and get its deny or allow answer.
