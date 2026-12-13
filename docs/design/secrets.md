# Secrets and integrations

What the user can do is in [docs/features/secrets.md](../features/secrets.md) and [auth.md](../features/auth.md). This
file holds the design: the goal and threat model, the store, where values are replaced, and where vibest departs from
OpenCode.

## Goal and threat model

The vault keeps stored values out of an agent's context: no command output, endpoint result, MCP or CodeMode result,
message or log line an agent reads carries one. Agents use secrets by name, through placeholders; the user types values
and signs in from a terminal of their own.

A stored value never comes back out of vibestd: there is no reveal command or endpoint, and a value is used only
through placeholders. Agents run as the same OS user as vibestd, so one that deliberately reads `~/.vibest/secrets.key` is not stopped; vibest only makes sure the routine paths an agent uses never hand it a value.

## Store

One file, one key, one service (`packages/core/src/secret/store.ts`):

```
~/.vibest/secrets.enc   0600  SealedFile envelope (aes-256-gcm), AAD "vibest.secrets.v1"
~/.vibest/secrets.key   0600  base64 32 bytes, or VIBEST_SECRETS_KEY
```

The plaintext document holds `credentials` (one saved login per integration: `key` or `oauth`, owned by
`Credential`) and `secrets` (user secrets: name, description, value, updatedAt, owned by `Secret`). The whole
document is encrypted under one key and written under one semaphore; vibestd keeps the decrypted document in memory
and refreshes it on every write. vibestd opens the store when it starts; when it cannot, it logs why and keeps running, and every read or write of the
store fails with an error naming the file and the way back, so a lost key never stops vibestd or an update but nothing
uses the store as if it were empty. While the store is locked, only values vibestd already holds are redacted (none
after a restart); every secret command tells the user, and what the user sends is the user's own choice. MCP OAuth tokens are ordinary `oauth` credentials of the server's integration. Logins
and secrets record no event.

`VIBEST_SECRETS_KEY` is read once when the store opens and then removed from vibestd's environment, so MCP stdio
servers and `!command` values never inherit it; every harness launch (entry, start, resume) starts with it set empty, which also overrides a
value the runtime's own server (herdr) passes on.

## Who may do what

An agent session runs every `secret` and `auth` command the user does, within its project like every other call.
No output or interaction carries a value: `secret ls|has|get|read` show names and placeholders, and `secret write`
puts values into a file without returning them.

## Placeholders

`<vibest-secret:NAME>`, where NAME is a user secret or `auth/<integrationID>` (the active key credential). OAuth
tokens, client secrets and inactive keys read as UNVAULTED placeholders in files, so writing back keeps the file's own value rather than switching it to the active key. `vibest secret read` also replaces
unstored secret-like values (known formats, high-entropy values in assignments) with
`<vibest-secret:UNVAULTED:sha256:HASH>`, and `vibest secret write` puts the file's own value back for each, so a
read-modify-write round-trips. Placeholders are restored in files the agent writes through `vibest secret write` and
in vibestd's own config (`mcp.json` headers, `bearerToken`, `environment`, `oauth.clientSecret`; provider
`settings` and `headers` in `vibest.json`), where the value never leaves vibestd.

## Redaction points

`Secret.redact` replaces known values only: user secrets, key credentials, OAuth access and refresh tokens and client
secrets, 8 characters or longer, longest first, exact match. The UNVAULTED detector runs only in `secret.readFile`; on API
responses it would mangle ids and SHAs.

| Where                                              | How                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Responses to agent sessions and other environments | a global router middleware (`packages/server/src/middleware/redact-response.ts`) redacts every response, errors included, whose request names the `session` or `remote` caller; streams are redacted per line (one JSON event each). JSON bodies and JSON lines are parsed and only their strings are redacted (raw and once-escaped, which covers JSON text inside a string such as MCP text content), so numbers and syntax are never touched |
| MCP and CodeMode results for agents                | `ToolOutput` redacts the text before it cuts the preview and writes the spill file, so both show the same placeholders; the user's own calls keep their values                                                                                                                                                                                                                                                                                  |
| System prompts and automation prompts              | the system prompt is redacted before it is written for the harness (it carries issue titles and board facts); `automation.create` redacts a prompt action before it is stored                                                                                                                                                                                                                                                                   |
| `vibestd.log`                                      | the logfmt logger reads the `LogRedaction` reference, which vibestd sets to `Secret.redact`                                                                                                                                                                                                                                                                                                                                                     |
| Messages                                           | the `session.send` and `session.run` handlers redact the text before naming a session or choosing a local or remote route; `Sends` and `Dispatch` redact again for plugin and automation sends and prompts                                                                                                                                                                                                                                      |

The user's own CLI and the herdr-app UI are not redacted: they are the user.

## Departures from OpenCode

- No `auth export` or `auth import`.
- `credential.list` and `integration.list` return no values: OpenCode's server answers only its user, vibestd also
  answers agents.
- Credentials live in `secrets.enc`, not a database table, and record no bus event.
- Only `key`, `oauth` and `env` methods; no `command`, `external` or form methods yet.
- No integration plugin API yet; the registry is internal.

## Later

Session environment from an agent definition's `secrets:`, placeholders in MCP and CodeMode call arguments, and an
HTTP credential proxy: each would hand a value to something the agent drives, so each waits for a need.
