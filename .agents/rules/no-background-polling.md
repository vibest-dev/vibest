# No Background Polling

vibestd learns what changed from events, not by looking again on a clock.

1. No background loop may scan state on an interval: no `Effect.forever` or `Effect.repeat(Schedule.…)` over sessions, rows or runtimes, no `setInterval`. A change reaches vibestd as an event (a commit on the Bus, a runtime's `events`, a hook); what no event reported while vibestd was down or a runtime was away is found once, by the reconcile at start and on a runtime's reset.
2. Allowed: a bounded wait inside one operation (`awaitEvent`, or `Effect.repeat({ until, schedule })` under a timeout), a retry after a failure, a client's reconnect loop, a blocking take from a queue, and one-shot timers (`reactor.arm`) that fire once and are re-armed by the event they wait for.
3. A runtime must push `events`; core never polls `process` to find an exit.
4. Exception approved by the owner: vibestd looks up the latest vibest at start and then every hour (`packages/cli/src/update-check.ts`), keeping the answer in memory only.
5. Exception approved by the owner: vibestd reads the plugin sources again every second besides watching them (`packages/core/src/plugin/supervisor.ts`), because macOS FSEvents drops change events under file-writing load and Bun's `fs.watch` does not report the drop; an unchanged read imports and sets up nothing.
6. Exception: each process that writes `vibestd.log` trims it at start and then every hour (`packages/client/src/logging.ts`, as OpenCode does), so the file stays bounded while vibestd runs; the trim reads only the log file.

Status: in force. The oxlint rule `vibest/no-background-loop` (`tools/oxlint/ledger-access.mjs`) reports these shapes in `packages/core/src` and `packages/server/src`; the approved plugin-source loop is exempt by file; the hourly update check lives in the CLI package, which is not scanned. The client, CLI, integration and runtime packages are not scanned: their reconnect loops are allowed.
