# No Background Polling

vibestd learns what changed from events, not by looking again on a clock.

1. No background loop scans state on an interval (`vibest/no-background-loop` reports the shapes). A change reaches vibestd as an event (a commit on the Bus, a runtime's `events`, a hook); what no event reported while vibestd was down or a runtime was away is found once, by the reconcile at start and each time a runtime comes online.
2. Allowed: a bounded wait inside one operation, a retry after a failure, a client's reconnect loop, a blocking take from a queue, and one-shot timers (`reactor.arm`) re-armed by the event they wait for.
3. Core never polls `process` to find an exit.
4. Exceptions: the [hourly update check](../../docs/design/distribution.md) and the [plugin rescan](../../docs/design/plugin-loading.md#loading-and-watching).
5. Exception: each process that writes `vibestd.log` trims it at start and then every hour (`packages/client/src/logging.ts`, as OpenCode does), so the file stays bounded while vibestd runs; the trim reads only the log file.

Status: in force.
