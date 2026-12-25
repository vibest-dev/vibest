# Integrations and the guard

Vibest loads a plugin for each harness it starts. Before a tool runs, the plugin asks Vibest to apply the
[guard rules](plugins.md#g21-tool-calls-are-guarded-with-toolhookexperimentalexecutebefore).

## I1. The plugins ship with vibest

The plugins ship with Vibest. Only agy needs a one-time registration in its own configuration (H13). Hooks reach
vibestd over its Unix socket; agy and Grok Build use the CLI’s hook bridge.

## I2. The binary finds its embedded plugins

The install pairs the `vibest` CLI with `vibestd`. At startup the server unpacks its embedded harness plugins and skills
into `<VIBEST_HOME>/cache/assets/<version>-<hash>/`. Copying both executables is enough for `vibest doctor`; no sibling
`harnesses/` folder is needed.

## I3. Pi runs vibest's extension

A real Pi session started by vibest runs vibest's extension (reporting, guard and inbox): a command refused by `vibest.guard` (such as `curl --unix-socket "$VIBEST_HOME/vibest.sock" ...`) does not run and returns the guard's reason, and the agent's reply is the execution's reply.
`vibest interrupt` presses no key in Pi: the extension aborts the running turn when its inbox stream carries the interrupt,
and the interrupted execution ends as Pi reports it.
An execution that ends while vibestd is being replaced reaches the next vibestd: the extension sends the end again, for up
to a minute.
Pi asks nothing about trusting a folder inside vibest's worktrees (`~/.vibest/worktrees` or the `worktree.directory` parent in vibest.json), even when the repository has project resources (such as
`.agents/skills`) that make Pi ask: the extension answers Pi's `project_trust` for that run only, so nothing is written to
Pi's `trust.json`. Any other folder is left to Pi.

## I4. Claude runs vibest's plugin beside the user's plugins

A real Claude session started by vibest runs vibest's plugin beside plugins installed in its configuration: an
installed plugin's session-start hook runs too, and the reply is the execution's reply.
Every Claude start, resume and restart sets `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1`, so a `cd` in one command does not
carry over to the next.

## I6. The user's harness configuration is untouched

Running a session must leave the user's harness configuration untouched and no test herdr session behind.
The one-time agy setup is separate (H13). Grok writes its own trust and session state (I16).

## I7. Every Claude execution end reaches vibest

Claude reports a completed execution when it answers. Pressing Esc or running `vibest interrupt` ends the execution
as interrupted exactly once, without a notice, even while a background shell keeps the terminal busy.

`vibest interrupt` sends no keystrokes. The plugin receives the interrupt through its inbox wait, aborts the turn and
submits the next message as usual. Esc instead leaves Claude waiting for terminal input ([S86](inbox.md#s86-a-send-after-an-esc)).
Both keep the interrupted prompt in the conversation. Only Esc adds Claude's "[Request interrupted by user]" message.

## I9. Claude's guard without settings

Claude starts without a settings file. Its plugin stops a refused call and returns the guard’s reason. Ordinary commands
such as `hc --version` and reads in the Project folder are allowed.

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

Grok loads hooks from `--plugin-dir` for this process only. `--no-leader` keeps its background service from dropping
them. Grok 2.0 does not load skills from that directory; an agent reads them with `vibest skill get <name>`. Vibest
registers nothing in `~/.grok`: `config.toml`, `hooks` and `installed-plugins` stay unchanged. Grok itself records
worktree trust in `trusted_folders.toml` and saves session state. Its guard denies the call if vibestd is unreachable.

## R6. Pi's guard

Pi applies the same guard rules inside vibest's extension.

## R7. Claude's hooks reach vibest

In a running Claude, the plugin's tool-call guard and its execution-end report both reach vibest.

## R8. Pi and Grok Build ask vibestd

Pi and Grok Build ask vibestd to judge each tool call, and get its deny or allow answer.
