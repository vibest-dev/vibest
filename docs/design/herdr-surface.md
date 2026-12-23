# herdr surface for vibest (herdr 0.9.5)

## How runtime-herdr drives herdr

- **Terminal ids.** A terminal is `<herdr session>/<pane id>`; one recorded by an older vibest may also carry an agent
  name. A named terminal is only that agent while it still sits in that pane; an unnamed one is the agent herdr detected
  holding the pane, never a named one. When another agent holds the pane, `close` refuses and `agentStatus`
  answers `not_found`, which core reads as absent; `read` does not check who holds it. The runtime’s `open` target is the caller's herdr location as JSON, read
  only by runtime-herdr.
- **open.** An agent another environment started (`remote`, from `remote.run`) opens in herdr's default session `default`
  (`REMOTE_SESSION`, also what `herdr machine add` uses without `--remote-session`), never beside a pane, so the
  environment that started it can save that session as a herdr machine. Otherwise the session is `near`'s, else the
  caller's location, else `HERDR_SOCKET_PATH`, else `vibest`. A missing session is started with `herdr server
  --session <s>` spawned detached, so the server is its own session leader, as herdr saved machines require. `near`
  places the terminal only while its pane exists; a stale one (closed while vibestd was down, or herdr restarted)
  falls back to the Project's workspace: the checkout's worktree group, else a workspace with a pane at that path
  (symlinks resolved), else a new one. `tab.create` and `pane.split` are the only places env can be set. Every
  command, a harness included, is typed into the shell after it drew (up to 30 s): vibest never uses `agent.start`,
  whose arguments cannot carry a line break, so a first message in the argv could not reach it. A harness line
  `exec`s the harness, so herdr finds it by process name; any other command is not exec'd, so the terminal stays at
  its shell and `run` can start another there. Anything that fails after the pane exists closes it again: core only
  closes what `open` returned, and a harness that dies at start (its usage limit, a bad flag) must not leave an
  empty shell.
- **send.** herdr refuses `agent.prompt` (`agent_not_ready`) until it marks the agent ready, and it marks it only
  when something reads it (`agent.get`), never on `agent.prompt`; a harness that reports its own state (herdr's Pi
  hook) sends no further event once idle. A prompt sent before the mark works, but herdr then drops the name when
  `agent.start`'s timeout passes unmarked, and the terminal reads as exited while its harness works. So each try
  reads the agent and then prompts, for about 30 s; an agent never marked gets the text as one bracketed paste and
  Enter (`pane.send_input`), as `agent.prompt` sends it. `pane.send_text` reaches a TUI as keystrokes in chunks,
  and a long multi-line text loses its first chunks.
- **run.** A command is typed only once
  every foreground process of the pane is a shell: its own, or one a wrapper left (`sh -c '"$@"; exec $SHELL'`).
  `process` counts as running anything in the foreground besides the pane's shell, and a named agent whose launch is
  still pending: the shell may still be starting, so no agent process exists yet, and a reconcile must not read that
  pane as exited. A pane `process_info` cannot find is `not_found`, so a closed pane is still seen at once. Commands
  are typed as POSIX shell words (`shellQuote`); fish reads backslashes inside single quotes as escapes, so such an
  argument is misread there.
- **close.** herdr closes a workspace with its last pane, and a main checkout's workspace takes its linked
  worktrees' workspaces with it. So the last pane of a workspace that is not listed, or whose worktree is a main
  checkout, is moved alone into a workspace of its own first; a workspace without a worktree closes at most itself.
  The pane is read again right before the close, so a sibling closing in the gap cannot turn it into a group close.
- **agentStatus and events.** One subscription per pane: `pane.agent_status_changed` gives `status`, and
  `pane.agent_detected` with no agent gives `exited` (the program ended, the pane stays at its shell).
  `pane.agent_detected` has no pane filter, so its frames are picked by `pane_id`; a subscription frame names its
  kind in `event`, a workspace event in its data's `type`. `pane_closed` and `pane_exited` on the session's broadcast
  are `exited` too. A herdr restart ends every pane subscription and is published as offline, then online; core then reads each
  terminal's `agentStatus` once, which subscribes again. A row from before this vibestd teaches the name its events carry
  once its agent is found in the pane. `agentStatus` is herdr's `agent_status` as it is for a detected agent, and for a
  named one only once it is `interactive_ready`.
- **present.** Pane tokens for the session, workspace tokens for the Project; other keys are left alone. herdr takes at most 16 tokens per
  report and 32 per pane, and cuts a value to 80 characters. `seq` is
  `max(now, last + 1)`: herdr keeps a source's seq until it restarts and drops a report that is not newer.
- **The pool.** One vibestd talks to every herdr session on the machine. Rows store the session name; `herdr
  session list --json` maps it to a socket. Each session gets one broadcast subscription, handshaken on every
  connect (a live handoff can swap the server under a running vibestd), reconnected one second after a clean close and
  with backoff (1 s doubling to 30 s) after failures. Every connect after the first is a restart: herdr restored the
  panes with new shells, without their `env` or metadata. A named session that is not running is started headless (`herdr server
  --session <name>`, detached, so it outlives vibestd).
- **The caller.** Inside herdr its location is its own socket (`HERDR_SOCKET_PATH`), else a session name (`vibest`);
  `--runtime-session` wins. Its terminal is `<session>/<HERDR_PANE_ID>`, the session found by its socket in `herdr session
  list`. A harness may hand its shell less environment than it got, so `HERDR_PANE_ID` and `HERDR_SOCKET_PATH` are
  passed on explicitly (`CALLER_ENV`).
- **The plugin.** `vibest.runtime-herdr` builds its own platform (socket dialing, file system, child processes), so it
  loads in any host that runs the plugin API; its pool lives in the plugin's scope and closes with it.

## @vibest/herdr-sdk

- **Wire** (protocol 22): newline-delimited JSON, `{id, method, params}` → `{id, result}` or `{id, error}`; the
  server closes after one response, so every call is its own connection. A response with `id: ""` means the server
  could not parse the request; it is still ours. `events.subscribe` answers first and then streams `{event, data}`
  frames on the same connection, so no ack state is needed.
- **Trust.** Results and frames are not decoded at runtime: the generated types, and the casts that hand them out,
  hold only for the protocol they were generated from. Every consumer runs `Herdr.verifyProtocol` once per server.
- **Sockets.** The reader is acquired before the writer: acquiring the reader dials, and the writer waits on it. A
  close surfaces as a `SocketError`; a clean close ends the stream. `src/bun.ts` is the only file that names a
  runtime; the rest asks for a `SocketConnector`.
- **Socket path.** `HERDR_SOCKET_PATH`, else the deprecated `HERDR_SOCKET`, else `<configdir>/herdr.sock`
  (`<configdir>/sessions/<name>/herdr.sock` for a named session). The config dir mirrors herdr's `config_dir()`:
  `XDG_CONFIG_HOME`; on Windows `%APPDATA%`, then `%USERPROFILE%\AppData\Roaming`; then `$HOME/.config`; then the
  temp dir (`TMPDIR` or `/tmp`; on Windows `TMP`, `TEMP`, else `C:\Windows\Temp`, without GetTempPath's Windows
  directory fallback). A `herdr-dev` debug build is never guessed: pass `dev`. Windows is recognised by `path.sep`, so
  `BunPath.layerWin32` reproduces its rules on any host. On Windows herdr writes only a marker file at the path and
  listens on the named pipe `\\.\pipe\<path>`; a path with a drive or a backslash is dialed there.
- **Generation.** `bun run generate` writes `src/generated` from the schema pinned in `schema/herdr-version.json`;
  `--check` fails when it differs. Each schema namespace is its own module: several type names (`PaneInfo`,
  `TabInfo`, `WorkspaceInfo`, …) differ between the event and response namespaces. `AgentStatus` and `PaneScrollInfo`
  are defined identically in the session and subscription event namespaces, so the events module emits them once. The schema has no method →
  result map (`ResponseResult` is one flat union), so `script/gen/method-result-map.ts` was found empirically
  against herdr 0.8.2; a method missing there is typed as the loose union, a typing gap and never a runtime bug.
