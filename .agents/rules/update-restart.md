# Update and Restart

1. Serialize upgrades with `update.lock`. A waiting caller runs the installed version with its original arguments. Verify a staged archive before linking it, or check the package manager installed the requested version before handing over. Never delete a version directory still in use.
2. [serverPlan](../../go/cli/upgrade.go) leaves an absent server alone and keeps a running one only if protocol, version and command match. Otherwise the CLI stops the old server, waits for it to stop answering, then starts the replacement. Never have the old server launch its successor. Preserve the [cross-version contracts](protocol-versioning.md).
3. Report replacement failure immediately and exit nonzero. For an archive install, restore the old link and restart the old server if the new one exited before coming up. Do not roll back a server that is still starting. Do not retry.
4. After replacement, use the same [agent restart decision](../../go/cli/server.go) for upgrade and server restart. Respect confirmation, the caller's project scope and [restart eligibility](../../packages/core/src/session/update.ts), including for the calling agent. Report blocked agents. Wait for the requesting command to exit before stopping eligible agents.
5. Signal only the harness pid, never its group. Close an open execution as `interrupted`, end the process with reason `restart` and queue a continuation only if an execution was open. Idle sessions resume on their next message. Keep both session identities and use the [normal terminal lifecycle](runtime-boundary.md) for roots and children alike. A usage limit ends the execution as failed, not the process.
6. Moving a root signals its old harness pid, starts it in the new terminal and closes the old terminal through core.

See [upgrade and restart behavior](../../docs/features/update.md) for commands, prompts and outcomes.
