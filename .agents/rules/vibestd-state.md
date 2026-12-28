# vibestd State

Aim for vibestd RSS below 100 MB. Investigate growth; do not cap memory or fail a build on this target.
[D15](../../docs/features/server.md#d15-memory-does-not-grow-with-use) checks for growth, not an RSS limit.

1. State that must survive a restart, or grows with sessions or rows, lives in sqlite and is read when needed: integration versions, harness pids, launch records, pending rows.
2. Keep in-memory state small and bounded: per-project locks, one-shot timers, connections and process-local state. `SessionLive` owns status, the last Git observation, tracking flags and handoffs. Discard session state when the session ends, except Git state until archive. `Typed` tracks a typed execution only until it ends.
3. Per-project locks are in process, not in sqlite: the locked work waits on the runtime, and a lock row would outlive a crash.
4. No caches of sessions, results or message text. No per-request history.
5. No map that grows with sessions or rows, unless its entries go when the session ends. An event stream keeps a digest of the last `session.updated` and `session.status` it sent for a session, until the session is archived or the stream ends.

Status: in force. The models list cache in `packages/core/src/harness.ts` (per harness and provider, TTL) holds no sessions, results or text and is bounded.
