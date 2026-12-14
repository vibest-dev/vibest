# Replay

`pnpm replay [id …]` runs multi-agent team runs that were recorded once against a real model, with only the model
replayed. It is a Turborepo task of its own package, `replay/` (`turbo run replay`), cached on its own inputs: the
package, the E2E world code it reuses (`e2e/src`), the pinned harness versions and the built binary.

- **Checks.** `replay/src/teams.ts`: S1-team (dispatch), S1-fanout (two children racing to report), S42-team
  (reviewer), S22-team (failure notice) and S62-pipeline (a Claude Code planner, an OpenCode builder and a Pi reviewer).
  Each runs in an E2E World: the built binary, herdr-core, the real harnesses, and a fake model server.
- **Recordings.** `replay/recordings/<id>.json`. A replay tests vibest's machinery (dispatch, delivery, executions,
  their order, the team coming to rest), not prompt wording. A request matches a recorded one on the conversation only:
  the messages and the request's other fields (model, tools offered, parameters), with machine-specific values replaced
  by placeholders. Left out of the match and of the file: the system prompt (the top-level `system` field and messages
  with the role `system`) and tool output (a `tool_result`'s content and `is_error`), so neither holds anything from
  the machine that recorded it. A request the recording does not hold fails the check.
- **What needs a new recording.** A change to the text vibest delivers into a conversation (a task, a message, a
  result or a notice), to the tools a harness offers the model (a harness version or its configuration), or to the flow
  itself (who is started, who reports to whom, in which order). A change to vibest's system prompts or skills does not.
- **Local envelope migration.** The five single-environment recordings from 2026-12-09 retain their original metadata,
  responses and order. In expected user text only, each local agent envelope gained the line
  `<environment-id><environment></environment-id>` immediately after `</session-id>`, before any attachment.
  This includes repeated history and the two S62 title requests. Removing just that line and its trailing newline
  from all 91 copies reproduces the original files byte for byte. No task, report or notice text changed.
  The first request binds `<environment>` to the world’s database UUID, which exists only after startup. A missing
  or different UUID cannot match. The generic `<uuid:1>` would accept any first UUID in each request.
- **Terminal snapshots.** S22 matches the exact exit notice delivered by vibest to the root about the killed child.
  Only the screen varies. A short screen or the verified tail of a saved screen maps to the same recorded
  `<terminal:1>`. For a saved screen, replay checks the child's terminal file in the world's project scratchpad,
  its line count and the displayed tail (last ten lines, each cut to 200 characters). A missing spill fails the check.
- **Schedule.** Every model response is held, and one is released only when the team is at rest (every live session
  with an open execution has a request held, every idle session has an empty inbox). The recorded order is the
  schedule, and replay enforces it; a replay that cannot come to rest for 120 s fails, naming the busy sessions.
- **Recording.** A separate, explicit command, never run in CI: `pnpm replay:record <id …>` on a developer machine
  with `VIBEST_E2E_GLM_URL` and `FX_TCPA_KEY` set and the harness versions `.github/actions/e2e-tools` pins
  (`VIBEST_E2E_HARNESS_PATH` puts a folder of them first on the team's PATH). It runs the named checks against the real
  model and writes `replay/recordings/<id>.json`, replacing what was there. Scan the new file for hosts, users, keys and
  addresses before committing it. `pnpm replay` never records: a missing recording fails.
- **CI.** The `replay` job, started with ci.yml by hand (workflow_dispatch, never on a pull request or a push), runs each check on its own Linux runner on e2e-build's binary; S1-fanout replays 20 times.
  S62-pipeline was recorded on macOS (Claude Code's prompt names the platform) and runs only locally while macOS
  runners are not assigned.
- **Evidence.** `replay/evidence/<run>/`, as E2E's.
