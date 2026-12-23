# Secrets

Vibest stores user secrets and [integration credentials](auth.md) in one encrypted vault. Agent sessions have access
to the same `secret` and `auth` operations, but use names and placeholders instead of stored values.

## SEC1. One encrypted store

Key logins, OAuth logins and `vibest secret set` use `~/.vibest/secrets.enc` (mode `0600`, AES-256-GCM). The key comes
from `~/.vibest/secrets.key` or `VIBEST_SECRETS_KEY`. No other credential file is created and no value is stored in plaintext.

## SEC2. A value goes in and never comes back out

`vibest secret set <name> [--description <text>]` reads the value with echo off in a terminal, or from stdin
(`pbpaste | vibest secret set <name>`). It prints nothing and exits 0 on success. Names use lowercase letters, digits
and hyphens. `auth/<integration>` names an integration's active key. Manage it with `vibest auth login` and
`vibest auth remove`, not `secret set` or `secret remove`.

`vibest secret ls` and `vibest secret get <name>` return metadata, not values. User secrets include `updatedAt`.
`vibest secret has <name>…` prints nothing on success and exits 0 only when all exist. It names missing secrets on
stderr. `vibest secret remove` and `vibest secret import <.env>` ask for confirmation in a terminal. Import skips
values shorter than eight characters.

## SEC3. Files through placeholders

`vibest secret read <file>` prints numbered lines. It replaces known values at least eight UTF-16 code units long
with placeholders. **Shorter values can appear in the output.** User secrets become `<vibest-secret:NAME>` and active
integration keys become `<vibest-secret:auth/<integration>>`. OAuth tokens and inactive keys use `UNVAULTED` placeholders
(SEC4).

`vibest secret write <file> [--content <text>]` takes content from `--content` or stdin. Vibestd restores user secrets
and active integration keys, writes the file and returns `{"restored": N}`. A missing name leaves the file untouched
and the error names the `vibest secret set` or `vibest auth login` command to use.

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
streamed events) has each stored value (user secrets, keys, OAuth tokens; at least eight UTF-16 code units long) replaced by its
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
