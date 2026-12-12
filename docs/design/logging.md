# Logging

What `vibestd.log` is for, what goes in it and how the file stays bounded. The model follows OpenCode
(`packages/util/src/observability/logging.ts`); the departures are listed at the end.

## What a line is for

The log is read afterwards, by a person or an agent, to work out why vibestd did or did not do something. A line
earns its place only when it answers a question that reader will ask and that the event log, the read model or a
command (`vibest ls`, `vibest result`, `vibest events`, `vibest doctor`) cannot answer. So the log keeps:

- the start and stop of vibestd: `vibestd <version> listening on <socket>` with its pid, `shutdown started` with
  the cause, and the `vibestd metrics` summary at the end; every line carries the run id of the process that wrote it;
- decisions with their reason that leave no fact: a hook result vibestd ignored (`execution end <id> (<harness>,
  <status> ignored)`), a plugin hook that refused or crashed, a plugin disabled, a reconcile and how many sessions
  it found, a machine link changing state;
- two different lines for an HTTP answer, not one:
  the response logger (`errorResponseLogger` in `packages/server/src/server.ts`, Effect's `HttpMiddleware.logger`)
  logs a response of 400 or more as `Sent HTTP response` with `http.method`, `http.url` and `http.status`. It is
  disabled only below 400. That line is not the failure cause;
  a separate `request failed` line (`packages/server/src/gates.ts`) is written only for a status of 500 or more,
  as a warning for 503 and an error otherwise, and it carries the endpoint and the cause. A 4xx has no such line.
  The same response logger is the one on the TCP listener. A defect, a plugin or runtime error, and a harness hook
  that did not reach vibestd are logged apart from both.

It does not keep what is already a fact or a success path: no line for a response below 400, no line per conversation or
integration noted for a session (both are events), no line per plugin hook that changed nothing, no MCP
request started or succeeded.

## Levels

- `ERROR`: vibestd failed at something it should have done (a defect, a response it could not encode, a
  runtime's events ending, the shutdown deadline passing).
- `WARN`: something outside vibestd failed or was refused, and vibestd went on (a plugin, an MCP server, a machine
  link, a hook that did not arrive).
- `INFO`: the lifecycle and decision lines above. This is the default threshold.
- `DEBUG`: detail for a person chasing one problem; below the threshold, so not written.

## What never goes in

The log never holds message text, prompt text, terminal content, model output, tokens or secret values. A line that
needs to point at content carries ids and sizes; `vibest read <id>` reads a terminal and `vibest result <id>` a
reply. Request payloads and schema decoding reasons are not logged (the caller receives the reason), and the stderr
of an MCP server is kept in memory for its connection error only. The existing redaction of secrets in harness and
MCP output stays.

## Request counts

Requests are counted, not logged: vibestd keeps one in-memory counter per method, route template from the API
definition (one `(unmatched)` bucket for any other path) and status since it started (`packages/server/src/requests.ts`). `GET /api/experimental/server/requests` returns them
and `vibest doctor` shows the most frequent ones.

## The file

One file, `vibestd.log` in the vibest home, shared by every process that writes to it and only appended to: vibestd's
file logger (`packages/client/src/logging.ts`), the standard output and error of a vibestd started in the background
(the starter opens the file in append mode, so a crash or import error lands there too), and `vibest harness hook`
when a report does not reach vibestd. Every line is logfmt: `timestamp`, `level`, `run`, `message`, then the
structured fields, spans and annotations; the hook writes `run=hook`. vibestd's file logger hands each line to one writer fiber that
appends it as soon as it can (lines logged together go out in one write), with no timer while nothing is logged; a
reader may still see a event a moment before the line about it.

The file is bounded by compacting it in place, never by renaming: each process that opens the file logger trims at
once and then every hour. A trim takes the lock directory `vibestd.log.trim` (`mkdir` is atomic), skips when another
process holds it, removes a lock older than five minutes for the next round, and, when the file is over 10 MiB,
copies the tail from the first line boundary of the last 5 MiB to the start and truncates. Writers keep their
append descriptors on the same inode; a batch another process appends between the last read and the truncate can
be lost.

The threshold is `INFO` and has no setting.

## Departures from OpenCode

- The size is 10 MiB trimmed to 5 MiB, not 50 MiB to 25 MiB: only vibestd writes lines at volume and, without request
  lines, an idle hour writes a few kilobytes.
- One file per vibest home, `vibestd.log`, not one per channel under a log directory: the vibest home is already the
  unit of isolation (E2E gives each run its own).
- The module lives in `@vibest/client`, not a util package, because the vibestd entry point may import only the
  client, schema, protocol and server packages.
- The run id is eight hex digits from Effect's `Random` instead of a sliced UUID, so tests can seed it.
- `vibest harness hook` is Go and appends its own logfmt line instead of using the Effect logger.
