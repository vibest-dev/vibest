# Secrets

The secret vault keeps stored values out of what agents read: a value goes in, and is used only through placeholders;
no command or endpoint gives it back. User secrets and every integration credential ([auth.md](auth.md)) live in one encrypted file,
`~/.vibest/secrets.enc` (`0600`, AES-256-GCM, key in `~/.vibest/secrets.key` or `VIBEST_SECRETS_KEY`). Nothing
vibest prints or returns carries a value (`vibest secret ls`, `has`, `get`, `vibest auth ls`), and an agent session runs every
`secret` and `auth` command the user does. Each capability below says what it is and when it counts as working.

## SEC1. One encrypted store

Key logins, OAuth logins and `vibest secret set` all land in `secrets.enc`; no other credential file is created.
Working means the file is `0600`, holds no value in plain text, and is the only credential file in the vibest home.

## SEC2. A value goes in and never comes back out

`vibest secret set <name> [--description <text>]` reads the value with echo off in a terminal, or from stdin
(`pbpaste | vibest secret set <name>`) and prints nothing; exit status 0 means it was stored. A stored name is lowercase letters, digits and hyphens. `auth/<integration>` names an integration's active key in listings, `secret get` and placeholders; `secret set` and `secret remove` do not store or delete it (`vibest auth login` and `vibest auth remove` do). No command or
endpoint returns a stored value: `vibest secret write` puts it into a file through a placeholder (SEC3). `vibest secret ls`
and `vibest secret get <name>` show names and descriptions only; `vibest secret has <name>…` prints nothing and exits 0
only when all exist. `vibest secret remove` and `vibest secret import <.env>` (values under 8 characters skipped) confirm
in a terminal. Working means a placeholder write restores each stored value and integration key, and an agent's list, has, get and auth ls work and show no value.

## SEC3. Files through placeholders

`vibest secret read <file>` prints a file as `cat -n` with stored values replaced by `<vibest-secret:NAME>` (user secrets
by name, integration keys and OAuth tokens as `auth/<integration>`). `vibest secret write <file> [--content <text>]`
takes the content from `--content` or stdin and writes it with user secrets and active integration keys restored,
printing vibestd's answer `{"restored": N}`; a name that is not stored fails without writing and names the
`vibest secret set` (or `vibest auth login`) command for the user. Both are safe and run in vibestd. Working means an
agent's write puts the values in the file, its read shows placeholders, nothing it sees holds a value, and a missing
name leaves the file alone.

## SEC4. Unvaulted values

`vibest secret read` also replaces secret-like values that are not stored (known key formats, or long high-entropy
values in `KEY=VALUE`, `key: value` and `"key": "value"` lines) with `<vibest-secret:UNVAULTED:sha256:HASH>`;
`vibest secret write` puts the file's own value back for each such placeholder. Working means an unvaulted `sk-…`
reads as UNVAULTED and writing back what was read leaves the file unchanged.

## SEC5. Placeholders in vibestd's own config

A string in an MCP server's `headers`, `bearerToken`, `environment` or `oauth.clientSecret` (`mcp.json`), or in a
provider's `settings` and `headers` (`vibest.json`), may hold `<vibest-secret:NAME>` placeholders beside the
`!command` form; vibestd puts the stored value in when it connects, so the files agents can read hold no token. A
missing name fails the connection with the `vibest secret set` command for the user. Working means a server whose header
is a placeholder receives the stored value, and vibestd's listing shows only the placeholder.

## SEC6. Values never reach an agent

Everything vibestd returns to an agent session or to another environment (command output, MCP and CodeMode results,
streamed events) has each stored value (user secrets, keys, OAuth tokens; 8 characters or longer) replaced by its
placeholder; so do `vibestd.log` and the text of messages, run prompts, automation prompts and plugin sends before they
are recorded. The user's own commands in a terminal see what they asked for. Working means an MCP server that echoes its
token gives an agent's `vibest mcp call` and `vibest mcp exec` the placeholder, `vibestd.log` holds no value, and a
message the user sends with a stored value is recorded with the placeholder. `fs.*` and `vcs.*` (`fs.read`, `vcs.diff`, …)
show the person their own files as they are, unredacted, also from a peer, so only the user's own callers (the CLI
outside a session, TCP and the web UI) may call them; an agent session is refused and reads files in its own shell.

## SEC7. The key stays with vibestd

When `VIBEST_SECRETS_KEY` holds the store's key, vibestd reads it once and removes it from its own environment, and
every agent session starts with it empty, so no harness, MCP stdio server or `!command` inherits it. Working means
with the key set for vibestd, neither an agent session nor an MCP stdio server sees it.

## SEC8. Secrets that cannot be opened fail where they are used

When vibestd cannot open the saved secrets (a wrong or missing key, a damaged file), it still starts and logs why, and
every operation that needs them (`vibest secret` and `vibest auth` commands, credentials for providers, MCP servers
and sessions) fails with an error naming the file and the way back: restore the key, or remove the file and sign in
again. Redaction keeps every value vibestd already knows. Working means with a wrong key `vibest server start`
succeeds, `vibest secret ls`, `vibest secret has` and `vibest auth ls` fail with that error, other commands
work, and restoring the key brings the secrets back without a restart.
