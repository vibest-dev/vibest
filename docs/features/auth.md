# Integrations and sign-in

An integration is anything vibest signs in to, as in OpenCode: every model provider (the models.dev catalog overlaid by
`providers` in `vibest.json`) and every remote MCP server that signs in with OAuth. Each declares its login methods
(`key`, `oauth`, `env`); a credential is one saved login, and
a connection is a credential or a set environment variable the integration can use. An MCP sign-in connects that server.
A provider key is used by `experimental.generate.decisions` ([PRV3](providers.md)) and by `auth/<integration>`
placeholders ([SEC3](secrets.md)); agents do not use it, they sign in through their own harness. Every credential lives in the
`credentials` section of `~/.vibest/secrets.enc`. Each capability below says what it is and when it counts as working.

## AUTH1. Every integration

`vibest auth ls` and `GET /api/integration` show every integration, its methods and its connections
(credential label and whether it is active, or the environment variable name), never a value. An integration with no
connection is listed as `not connected` with the id to pass to `vibest auth login`. Agents may run it. Working means a
catalog and a configured provider are both listed before and after a login, with methods, and no listing carries a key.

## AUTH2. Key login

`vibest auth login [integration] [--method]`, `remove [integration] [credential]` and `activate [integration]
[credential]` take OpenCode's arguments and messages. A key is
read with echo off and saved encrypted (AES-256-GCM, mode 0600, key in `~/.vibest/secrets.key` or
`VIBEST_SECRETS_KEY`), never in the database or event log. No command or endpoint shows a saved key: `auth ls` and
`GET /api/credential` give labels only, and there is no export. `auth login` run from an agent's shell is refused with the command
the user should run. Working means a key typed into
`auth login` is not echoed, is absent from `secrets.enc` as plain text, reaches the provider, no listing carries it, an
agent's `auth login` is refused, and `activate` and `remove` report as OpenCode does.

## AUTH3. OAuth login for an MCP server

`vibest auth login <server>` signs in to a remote MCP server: it prints the authorization URL (and opens the browser in
a terminal), then finishes through the loopback callback or through the redirect URL the user pastes. The server
connects with the saved token, which vibestd refreshes; a refresh the authorization server rejects removes the login,
and calls name `vibest auth login <server>` for the user. There is no `mcp auth` subcommand any more. Working means both the
loopback and the pasted sign-in connect the server, a revoked grant leaves it signed out, and no token is in plain text
on disk.
