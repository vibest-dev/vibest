# Agents and Sessions

1. **Unified session model (PR #645)**: core has no `coordinator`, `main`, or `entry_session_id` special-casing. Every session—whether opened directly by the user (`vibest`) or started by another session (`vibest run`)—uses the same lifecycle, execution recording, and delivery primitives. How an agent coordinates or delegates lives solely in its `AgentDefinition` prompt (`packages/plugin-builtins/src/agent.ts`).
2. **Notice discipline**: a notice reaches a parent or user session only when it has something to act on (exited, failed to start, ended with error, permission wait, undeliverable message), because each notice costs an execution.
3. **Session titles**: every session `vibest run` starts carries a title (`vibest run --title`): 3 to 6 words, verb first, first letter capitalised, any language, describing what is done rather than how.
4. **Session ids**: every surface shows the full session id (`ses_…`); commands take it or a unique prefix that starts with `ses_`. A session on another machine has the same id on both machines and vibestd knows where it runs, so `send`, `read`, `interrupt`, `stop`, `archive`, `vibest api session.get` and `vibest api session.link` take no `--machine`; JSON outputs include the id alongside `machine`.
5. **What "session" names**: "session" means only the vibest session (`ses_…`). The harness's own conversation is always the harness session ("carrier" in prose), never a bare session, in code, docs, CLI help, skills and prompts; its column is `harness_session_id`. Starting a vibest session is "run" or "start", never "spawn"; "spawn" is kept for OS processes.

Status: in force on `main`.
