# vibestd State

Aim for vibestd RSS below 100 MB. Investigate growth; do not cap memory or fail a build on this target.
[D15](../../docs/features/server.md#d15-memory-does-not-grow-with-use) checks for growth, not an RSS limit.

1. State that must survive a restart, or grows with sessions or rows, lives in sqlite and is read when needed: integration versions, harness pids, launch records, pending rows.
2. Memory holds only small bounded things: per-project locks, one-shot timers (a session's execution-end checks), open connections, and state that must not outlive the vibestd that made it. Per-session memory (status, the git state read last, the in-memory flags of `Tracked`, a handoff in progress) lives in one service, `SessionLive` (`packages/core/src/session/live.ts`); `Db` reads it when it builds a row, and its entries go when the session ends (the git state when it is archived, because a stopped session still shows its branch).
3. Per-project locks are in process, not in sqlite: the locked work waits on the runtime, and a lock row would outlive a crash.
4. No caches of sessions, results or message text. No per-request history.
5. No map that grows with sessions or rows, unless its entries go when the session ends.

Status: in force. The models list cache in `packages/core/src/harness.ts` (per harness and provider, TTL) holds no sessions, results or text and is bounded.
