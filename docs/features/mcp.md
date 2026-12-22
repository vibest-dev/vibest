# MCP

vibestd manages Model Context Protocol (MCP) servers from `~/.vibest/mcp.json`, pooling
connections with scale-to-zero eviction, encrypting OAuth credentials, and supporting official SEP-2640 skills and
SEP-3415 events through a consolidated `vibest mcp` CLI. Each capability below says what it is and when it counts as
working.

## MCP1. Configuring and listing MCP servers (Scheme A CLI)

`vibest mcp add` writes a local or remote MCP server definition to `~/.vibest/mcp.json`; `vibest mcp remove <server>`
(alias `rm`) deletes the server and stops its connection. Progressive discovery lives under `vibest mcp ls`, `vibest mcp get` and `vibest mcp types`:

- `vibest mcp ls`: lists configured servers with type, status, cached tool count, and supported capabilities, as a page `{ data, cursor }`.
- `vibest mcp types [server]`: the TypeScript `declare const tools` declarations CodeMode offers.
- `vibest mcp get <server>`: lists `<server>`'s tools with compact `renderTsShape` signatures, as `{data, cursor}`.
- `vibest mcp get <server> --skills` / `--events`: lists its SEP-2640 skills or its SEP-3415 events instead, as `{data, cursor}`.
- `vibest mcp get <server> <tool>`: shows full metadata, compact TypeScript signature, and `inputSchema` for `<tool>`.

`vibest mcp search <query>` searches cached tools across configured servers; `vibest mcp read <server> <uri>` reads a
`skill://` or standard MCP resource URI; `vibest mcp call <server> <tool> [json]` calls that tool, and `<server>` may contain dots. `<server.tool> [json]` remains the shorthand: one argument splits on the first dot, and a second argument is the tool's JSON only when it is a JSON object.
`~/.vibest/mcp.json` is the only MCP configuration; a project `.mcp.json` is not read. Adding or removing a server changes only that one entry. Every other top-level key, and every other server with
whatever fields it has, is written back as it was parsed. The file is left unchanged when it is not JSON, or when
`mcpServers` is present and not an object; the command fails and names the file and what is wrong. A missing file, or one
without `mcpServers`, is an empty list. A read decodes each server on its own and ignores other top-level keys, and an
entry that does not decode does not hide the others: it is not loaded, and `vibest mcp ls` (`problems`) and `vibest doctor`
name it and say what to change (an entry written for Claude or Cursor, with `args` or `env`, is told to put its args into
`command` and to rename `env` to `environment`); a file that cannot be read or parsed is named the same way, without its text. An
agent whose definition limits its `mcpServers` gets no `problems`. No call names a folder and
MCP takes none from its caller: a local server runs in its configured `directory`, or in `~/.vibest` without one, whoever
calls it, and `vibest mcp` works the same in any directory. It counts as working when a local server without `directory`
reports `~/.vibest` as its working directory to a session, to a person in a project and to a call outside any project.

Values starting with `!` in headers, bearer tokens, OAuth client secrets, or local environment variables are never
executed during config read, list, or cache fingerprinting — only immediately before opening a connection (`!!` escapes
a literal `!`).

## MCP2. Stdio transport, NpxResolver, and process-group cleanup

A local stdio server is spawned with a 16 MiB frame guard, bounded outgoing queue, and its stderr kept whole up to 1 MiB (past that its start is kept and the rest is counted). When it exits, the error carries that stderr; a caller that receives an error too long to show gets a marked preview, and all of it is saved, secrets redacted, in the caller's project scratchpad. When its
command is `npx` or `npm exec` with an exact version (`server@1.2.3`), `NpxResolver` starts the cached `~/.npm/_npx/`
binary or JS entrypoint directly to skip the outer `npm` parent process. It looks for that version there at every start, so a
pinned server never runs another version. With a tag such as `@latest`, a range or no version, npm chooses the version at every start, as in a terminal. Closing the connection or vibestd terminates the entire child process group (`SIGTERM` escalating to
`SIGKILL`) so no grandchild processes leak.

## MCP3. Pooled connections and scale-to-zero idle eviction

Sessions sharing identical server identity (command/URL, args, resolved `directory`, secret fingerprints, credential ID) share
one pooled connection in `McpPool`; servers that negotiate legacy protocol or refuse the shared handshake fall back
automatically to a private connection. Slots live in an Effect `RcMap`: each holder and each active event stream holds
a reference, and when the last one is released the slot is evicted after `idleTimeoutMs` (default 180s for global
servers, 60s for workspace-`directory` servers; `0` evicts at once) and its child process group is killed. A slot whose
holders all leave while it is still connecting finishes connecting and then idles out the same way. A slot that fails,
falls back to legacy or is closed by its server is invalidated only while it is still the live slot for its key, so a
late failure never evicts a newer slot.

## MCP4. OAuth tokens are integration credentials

A remote server that signs in with OAuth (any `remote` server without `oauth: false` or a `bearerToken`) is an
integration (id `mcp_<first 16 hex of sha1(name \0 url)>`, see [auth.md](auth.md) AUTH3), and its tokens and
dynamically registered client are an OAuth credential in `~/.vibest/secrets.enc` beside every other credential.
Concurrent 401 refreshes of one credential run once (the second caller sees the stored token changed); transient
`408`/`429`/`5xx` failures keep the credential while `invalid_grant`/`invalid_client` remove it, so the server reports
`needs_auth` with the `vibest auth login <server>` command; a logout during a refresh drops the refreshed token. A static
token is configured as `bearerToken` in `mcp.json`.

## MCP5. OAuth sign-in and security boundaries

`vibest auth login <server>` runs discovery (pre-registered, CIMD SEP-991, DCR RFC 7591) and PKCE, prints the
authorization URL, and completes through the loopback callback or the redirect URL the user pastes when the browser
cannot reach this machine (an attempt lives 10 minutes). Custom headers are sent only to the exact
`new URL(config.url).origin`, credentialed requests use `redirect: "manual"`, RFC 8707 `resource` and SEP-2352 `issuer`
are enforced, and `403` `insufficient_scope` challenges surface `needs_auth` with the required scope.

## MCP6. Safe fingerprint metadata cache and TypeScript signatures

Tool metadata is cached by SHA-256 fingerprint of server identity and tool filters, rendering compact TypeScript
signatures via `renderTsShape`. Listings marked `cacheScope: "private"`, `ttlMs: 0`, or from local servers with unfixed
workspace-dependent `directory` stay in memory only and are never written to disk. Stale-while-revalidate updates the cache on
connect, on `notifications/tools/list_changed`, and once automatically when `callTool` hits `-32602` or an unknown tool.

## MCP7. SEP-2640 Skills over MCP and resource reading with scratchpad overflow guard

Servers advertising `io.modelcontextprotocol/skills` expose `skills/list` (`vibest mcp get <server> --skills`,
paginated up to 20 pages) returning progressive skill frontmatter (`uri`, `frontmatter`, `resources` with optional
`digest` and `size`). `vibest mcp read <server> <uri>` invokes `resources/read` and, whenever a `skill://` resource
carries a `sha256:<64-hex>` digest in `skills/list`, verifies the SHA-256 hash of the returned content using
constant-time comparison and fails closed (`McpToolCallFailed`) on mismatch. Both `vibest mcp call` and `vibest mcp read`
guard output size (2,000 lines or 50 KiB, or the caller's `maxBytes`), as `vibest mcp exec` does for CodeMode values and
logs: vibestd writes the full result to the calling session's project scratchpad (an automation
uses the project of the session that created it), or to `~/.vibest/tool-output` for a call with no session, and a bounded
preview comes back with `truncated: true` and `outputFile`; binary content is always written to a file. These files,
like inbox backlog files (S70), are kept 7 days; when the file cannot be written the preview says so.

## MCP8. SEP-3415 MCP Events

Servers advertising `io.modelcontextprotocol/events` expose `events/list` (`vibest mcp get <server> --events`) and
`events/stream` routed by `_meta["io.modelcontextprotocol/subscriptionId"]`, with a 60-second heartbeat silence timeout,
`active.truncated` cursor gap detection, and pool stream pinning (an extra `RcMap` reference on the pooled slot) while subscribed.
