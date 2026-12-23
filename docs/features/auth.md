# Integrations and sign-in

An integration is a [model provider](providers.md) or a [remote MCP server](mcp.md) that uses OAuth. Login methods are
`key`, `oauth` and `env`. A connection is a saved credential or an environment variable the integration can use.
Credentials live in the [secret vault](secrets.md). Provider keys are for `experimental.generate.decisions` and
`auth/<integration>` placeholders. Coding agents sign in through their own harness.

## AUTH1. Every integration

`vibest auth ls` and `GET /api/integration` list each integration, its methods and its connections as JSON, never a value.
Agents can list them. Both catalog and configured providers appear before and after login. An unconnected integration
has an empty `connections` array. Use its id with `vibest auth login`.

The list must show each credential's label and whether it is active. Currently it puts the active one first but
provides no active flag. An environment connection names the variable.

## AUTH2. Key login

`vibest auth login [integration] [--method <method>]` reads a key without echo in an interactive terminal and saves
it encrypted, never in the database or event log. Vibest must refuse an agent’s login and show the command for the user.
Currently, key input requires an interactive terminal regardless of the caller.

`vibest auth remove [integration] [credential]` and `vibest auth activate [integration] [credential]` remove or select a
saved login. The commands take OpenCode's arguments and messages. `auth ls` and `GET /api/credential` return metadata,
not values. There is no key export. A login works when the key reaches the provider without appearing in plaintext in
`secrets.enc` or a listing.

## AUTH3. OAuth login for an MCP server

`vibest auth login <server>` signs in to a remote MCP server: it prints the authorization URL (and opens the browser in
a terminal), then finishes through the loopback callback or through the redirect URL the user pastes. The server
connects with the saved token, which vibestd refreshes; a refresh the authorization server rejects removes the login,
and calls name `vibest auth login <server>` for the user. There is no `mcp auth` subcommand any more. Working means both the
loopback and the pasted sign-in connect the server, a revoked grant leaves it signed out, and no token is in plain text
on disk.
