# User File Mutation Safety

Any operation, command, or integration that writes to or modifies user files outside `~/.vibest` (or `$VIBEST_HOME`) — for example `~/.pi/agent/settings.json`, `~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.gemini/config/plugins.json`, or shell configuration files — must:

1. Display the absolute path of the target file.
2. Display a unified before/after diff showing exactly which lines are added, modified, or removed.
3. Require explicit interactive confirmation (`[Y/n]`) after the path and diff are shown, proceeding only when the user answers yes or presses Enter.
4. On decline, timeout, EOF, or a non-interactive terminal (non-TTY), abort and leave the target file byte-identical.
5. Write atomically, with a backup or verified rollback on failure.

Files inside `~/.vibest` (or `$VIBEST_HOME`) are internal runtime state owned by vibest and are exempt from this confirmation.

A program's own command that vibest runs because the person chose it (Claude Code's `/model` and `/effort`) is not a change by vibest; the client says beforehand when it also sets the default (`switchModel: "default"` of `harness.get`).

Status: applies from the start. Claude, Pi and Grok Build load vibest's plugin at launch and are never installed. agy has no launch flag that loads a plugin's hooks, so its harness definition declares a `setup` (`HarnessDefinition.setup`): `vibest harness setup`, and bare `vibest` when agy is chosen on the first run, show the file (`~/.gemini/config/plugins.json`) and the diff, ask `[Y/n]`, and vibestd writes it atomically only when the file still holds what the user reviewed (the verified rollback is the untouched original). Until then the harness reports unavailable, naming `vibest harness setup <harness>`; vibestd never writes the file on its own.
