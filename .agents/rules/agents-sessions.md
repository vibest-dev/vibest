# Agents and Sessions

1. **Unified session model (PR #645)**: core has no `coordinator`, `main`, or `entry_session_id` special-casing. Every session—whether opened directly by the user (`vibest`) or started by another session (`vibest run`)—uses the same lifecycle, execution recording, and delivery primitives. How an agent coordinates or delegates lives solely in its `AgentDefinition` prompt (`packages/plugin-builtins/src/agent.ts`).
2. **Notice discipline**: a notice reaches a parent or user session only when it has something to act on (exited, failed to start, ended with error, permission wait, undeliverable message), because each notice costs an execution.
3. **Session titles**: agents must always pass `--title` to `vibest run`. Use 3 to 6 words in any language, verb first, first letter capitalised, no kebab-case. Describe what is done rather than how. If a caller omits the flag, the CLI defaults to the start of the task.
4. **Session IDs**: show the full bare `sessionId` (`ses_…`). A command targeting one session takes its ID or a unique prefix in the selected environment (local by default). Use `--environment-id <uuid>` to reach its owner; `run` uses that flag for placement. A `Session.Ref` always contains both full IDs, `{ environmentId, sessionId }`, including link endpoints and issue membership. Never route by label or concatenate an address.
5. **What "session" names**: "session" means only the vibest session (`ses_…`). The harness's own conversation is always the harness session ("carrier" in prose), never a bare session, in code, docs, CLI help, skills and prompts; its column is `harness_session_id`. Starting a vibest session is "run" or "start", never "spawn"; "spawn" is kept for OS processes.

Status: in force on `main`.
