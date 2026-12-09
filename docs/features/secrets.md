# Secrets

The secret vault keeps stored values out of what agents read: agents use secrets by name, the user types values and
may look at any of them. User secrets and every integration credential ([auth.md](auth.md)) live in one encrypted file,
`~/.vibest/secrets.enc` (`0600`, AES-256-GCM, key in `~/.vibest/secrets.key` or `VIBEST_SECRETS_KEY`). A command is
safe when nothing it prints or asks can carry a value (`vibest api secret.list`, `vibest api integration.list`,
`vibest api credential.list`); anything that takes a value in, signs in, shows a value or removes one is sensitive and refused in
an agent session. Each capability below says what it is and when it counts as working.

## SEC1. One encrypted store

Key logins, OAuth logins and `vibest secret set` all land in `secrets.enc`; no other credential file is created.
Working means the file is `0600`, holds no value in plain text, and is the only credential file in the vibest home.

## SEC2. The user stores and may look, the agent asks

`vibest secret set <name> [--description <text>]` reads the value with echo off in a terminal, or from stdin
(`pbpaste | vibest secret set <name>`); `vibest api secret.reveal --secret <name>` prints it, also when piped, and
`auth/<integration>` names an integration's active key. `vibest api secret.list` shows names and descriptions only.
`vibest api secret.remove --secret <name>` removes one. `vibest secret import <.env>` (values under 8 characters
skipped) confirms in a terminal. In an agent session (`VIBEST_SESSION_ID` set) every sensitive
`secret` and `auth` command is refused with the command for the user to run, and vibestd refuses the matching
endpoints to session callers. Working means the user's reveal prints the values, the agent's sensitive commands are
refused with that text, and its `secret.list`, `integration.list` and `credential.list` work and show no value.

## SEC3. Files through placeholders

`vibest api secret.read --path <file>` answers `{content}`, the file with stored values replaced by
`<vibest-secret:NAME>` (user secrets by name, integration keys and OAuth tokens as `auth/<integration>`). `vibest api
secret.write --path <file> --content <text>` (`--content -` reads stdin) writes the content with user secrets and active
integration keys restored and answers `{restored}`, the number of secrets restored; a name that is not stored fails without writing and names the
`vibest secret set` (or `vibest auth login`) command for the user. Both are safe and run in vibestd. Working means an
agent's write puts the values in the file, its read shows placeholders, nothing it sees holds a value, and a missing
name leaves the file alone.

## SEC4. Unvaulted values

`secret.read` also replaces secret-like values that are not stored (known key formats, or long high-entropy
values in `KEY=VALUE`, `key: value` and `"key": "value"` lines) with `<vibest-secret:UNVAULTED:sha256:HASH>`;
`secret.write` puts the file's own value back for each such placeholder. Working means an unvaulted `sk-…`
reads as UNVAULTED and writing back what was read leaves the file unchanged.

## SEC5. Placeholders in vibestd's own config

A string in an MCP server's `headers`, `bearerToken`, `environment` or `oauth.clientSecret` (`mcp.json`), or in a
provider's `settings` and `headers` (`vibest.json`), may hold `<vibest-secret:NAME>` placeholders beside the
`!command` form; vibestd puts the stored value in when it connects, so the files agents can read hold no token. A
missing name fails the connection with the `vibest secret set` command for the user. Working means a server whose header
is a placeholder receives the stored value, and vibestd's listing shows only the placeholder.

## SEC6. Values never reach an agent

Everything vibestd returns to an agent session or to another machine (command output, MCP and CodeMode results,
streamed events) has each stored value (user secrets, keys, OAuth tokens; 8 characters or longer) replaced by its
placeholder; so do `vibestd.log` and the text of messages, run prompts, automation prompts and plugin sends before they
are recorded. The user's own commands in a terminal see what they asked for. Working means an MCP server that echoes its
token gives an agent's `vibest api mcp.call` and `vibest api codemode.execute` the placeholder, `vibestd.log` holds no value, and a
message the user sends with a stored value is recorded with the placeholder.

## SEC7. The key stays with vibestd

When `VIBEST_SECRETS_KEY` holds the store's key, vibestd reads it once and removes it from its own environment, and
every agent session starts with it empty, so no harness, MCP stdio server or `!command` inherits it. Working means
with the key set for vibestd, neither an agent session nor an MCP stdio server sees it.

## SEC8. Secrets that cannot be opened fail where they are used

When vibestd cannot open the saved secrets (a wrong or missing key, a damaged file), it still starts and logs why, and
every operation that needs them (the `secret.*`, `integration.*` and `credential.*` operations and the `vibest secret`
and `vibest auth` commands, credentials for providers, MCP servers
and sessions) fails with an error naming the file and the way back: restore the key, or remove the file and sign in
again. Redaction keeps every value vibestd already knows. Working means with a wrong key `vibest server start`
succeeds, `vibest api secret.list` and `vibest api credential.list` fail with that error, other commands
work, and restoring the key brings the secrets back without a restart.
