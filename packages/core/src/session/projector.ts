import { ProcessEvent } from "@vibest/schema/process-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { canonicalTarget } from "@vibest/schema/terminal"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { Bus, type Definition, type Projector } from "../bus.ts"
import { historicalEdge, historicalInbox, historicalSource } from "../database/migration/environment-history.ts"
import { actorColumns, pinnedOwner } from "../database/rows.ts"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sql = yield* SqlClient.SqlClient

    const active =
      <D extends Definition>(projector: Projector<D>): Projector<D> =>
      (event) =>
        Effect.andThen(
          projector(event),
          sql`UPDATE session SET active_at = max(coalesce(active_at, 0), ${event.created})
            WHERE id = ${event.durable.aggregateId}`,
        )

    for (const definition of [SessionEvent.Created, SessionEvent.HistoricalCreated])
      yield* bus.project(definition, (event) =>
        Effect.gen(function* () {
          const { data } = event
          const origin = data.origin

          yield* sql`INSERT INTO session (id, project_id, parent_session_id, agent, title, directory, origin_environment_id,
          origin_project_id, origin_session_id, created_at, active_at, message_id, harness, provider, model, runtime)
        VALUES (${data.sessionId}, ${data.projectId}, ${data.parentSessionId ?? null}, ${data.agent}, ${data.title},
          ${data.directory}, ${origin === undefined ? null : "machineId" in origin ? origin.machineId : origin.environmentId}, ${origin?.projectId ?? null}, ${origin?.sessionId ?? null},
          ${event.created}, ${origin === undefined ? null : event.created}, ${data.messageId ?? null}, ${data.harness},
          ${data.provider ?? null}, ${data.model ?? null}, ${data.runtime})`

          if (data.messageId !== undefined && event.durable.version < SessionEvent.Created.durable.version)
            yield* historicalInbox(sql, yield* pinnedOwner(sql), data.sessionId)
        }),
      )

    for (const definition of [SessionEvent.HandedOff, SessionEvent.HistoricalHandedOff])
      yield* bus.project(definition, (event) => {
        const { data } = event

        return sql`UPDATE session SET harness = ${data.harness}, provider = ${data.provider ?? null},
          model = ${data.model ?? null}, runtime = ${data.runtime},
          process_id = coalesce(${data.processId ?? null}, process_id)
        WHERE id = ${data.sessionId}`
      })
    yield* bus.project(
      SessionEvent.Renamed,
      (event) => sql`UPDATE session SET title = ${event.data.title} WHERE id = ${event.data.sessionId}`,
    )
    yield* bus.project(
      SessionEvent.Seen,
      (event) => sql`UPDATE session SET needs_look = 0 WHERE id = ${event.data.sessionId}`,
    )
    yield* bus.project(
      SessionEvent.DirectoryChanged,
      (event) => sql`UPDATE session SET directory = ${event.data.directory} WHERE id = ${event.data.sessionId}`,
    )

    for (const definition of [SessionEvent.Archived, SessionEvent.HistoricalArchived])
      yield* bus.project(definition, (event) =>
        Effect.andThen(
          sql`UPDATE session SET ended_at = coalesce(ended_at, ${event.created}) WHERE id = ${event.data.sessionId}`,
          sql`UPDATE outbox SET environment_id = '' WHERE session_id = ${event.data.sessionId}
            AND type = 'send' AND acked_at IS NULL`,
        ),
      )
    yield* bus.project(
      SessionEvent.Linked,
      ({ data: { from, to } }) => sql`INSERT INTO session_edge
      (from_environment_id,from_session_id,to_environment_id,to_session_id)
      VALUES (${from.environmentId},${from.sessionId},${to.environmentId},${to.sessionId}) ON CONFLICT DO NOTHING`,
    )
    yield* bus.project(
      SessionEvent.Unlinked,
      ({ data: { from, to } }) => sql`DELETE FROM session_edge
      WHERE from_environment_id=${from.environmentId} AND from_session_id=${from.sessionId}
        AND to_environment_id=${to.environmentId} AND to_session_id=${to.sessionId}`,
    )

    for (const definition of [SessionEvent.HistoricalLinked, SessionEvent.HistoricalUnlinked])
      yield* bus.project(definition, ({ data, id, type }) =>
        Effect.gen(function* () {
          const local = yield* pinnedOwner(sql)
          const { sessionId: from, toMachineId: peer = "", toSessionId: to } = data
          const destination = peer || local
          const unresolved = sql`from_session_id=${from} AND to_machine_id=${peer} AND to_session_id=${to}`
          const resolved = sql`from_environment_id=${local} AND from_session_id=${from} AND to_environment_id=${destination} AND to_session_id=${to}`

          if (type === "session.unlinked") {
            yield* sql`DELETE FROM unresolved_edge WHERE ${unresolved}`

            if (peer !== local) yield* sql`DELETE FROM session_edge WHERE ${resolved}`

            return
          }

          if (peer !== local && (yield* sql`SELECT 1 FROM session_edge WHERE ${resolved}`).length > 0) return

          if (yield* historicalEdge(sql, local, { fromSessionId: from, toMachineId: peer, toSessionId: to }, id)) {
            yield* sql`DELETE FROM unresolved_edge WHERE ${unresolved}`
            yield* sql`INSERT INTO session_edge VALUES (${local},${from},${destination},${to})`
          } else yield* sql`INSERT INTO unresolved_edge VALUES (${from},${peer},${to}) ON CONFLICT DO NOTHING`
        }),
      )

    yield* bus.project(ProcessEvent.Started, (event) => {
      const { data } = event

      const live = sql<{ n: number }>`SELECT count(*) AS n FROM process
          WHERE session_id = ${data.sessionId} AND ended_at IS NULL`.pipe(
        Effect.flatMap(([row]) =>
          (row?.n ?? 0) > (data.candidate === true ? 1 : 0)
            ? Effect.die(new Error(`${data.sessionId} already has a live process`))
            : Effect.void,
        ),
      )

      const touch =
        data.candidate === true
          ? Effect.void
          : data.terminal === undefined
            ? Effect.asVoid(sql`UPDATE session SET process_id = ${data.processId} WHERE id = ${data.sessionId}`)
            : Effect.asVoid(sql`UPDATE session SET process_id = ${data.processId},
                active_at = max(coalesce(active_at, 0), ${event.created})
              WHERE id = ${data.sessionId}`)

      return Effect.andThen(
        live,
        Effect.andThen(
          sql`INSERT INTO process (id, session_id, harness, provider, model, routing, harness_session_id, runtime, terminal,
              pid, started_at, placed_at)
            VALUES (${data.processId}, ${data.sessionId}, ${data.harness}, ${data.provider ?? null}, ${data.model ?? null},
              ${data.routing === undefined ? null : JSON.stringify(data.routing)}, ${data.harnessSessionId ?? null}, ${data.runtime},
              ${data.terminal === undefined ? null : canonicalTarget(data.terminal)}, ${data.pid ?? null}, ${event.created}, ${data.terminal === undefined ? null : event.created})`,
          touch,
        ),
      )
    })
    yield* bus.project(ProcessEvent.Updated, (event) => {
      const { data } = event

      return sql`UPDATE process SET terminal = ${data.terminal === undefined ? sql`terminal` : canonicalTarget(data.terminal)},
            placed_at = ${data.terminal === undefined ? sql`placed_at` : sql`coalesce(placed_at, ${event.created})`},
            pid = coalesce(${data.pid ?? null}, pid),
            harness_session_id = coalesce(${data.harnessSessionId ?? null}, harness_session_id),
            integration_version = coalesce(${data.integration?.version ?? null}, integration_version),
            integration_protocol = coalesce(${data.integration?.protocol ?? null}, integration_protocol)
          WHERE session_id = ${data.sessionId} AND id = ${data.processId}`
    })
    yield* bus.project(ProcessEvent.Ready, (event) => {
      const { integration } = event.data

      return sql`UPDATE process SET ready_at = ${event.created}, pid = coalesce(${event.data.pid ?? null}, pid),
            integration_version = ${integration === undefined ? sql`integration_version` : integration.version},
            integration_protocol = ${integration === undefined ? sql`integration_protocol` : integration.protocol}
          WHERE session_id = ${event.data.sessionId} AND id = ${event.data.processId}`
    })

    for (const definition of [ProcessEvent.Ended, ProcessEvent.HistoricalEnded])
      yield* bus.project(definition, (event) =>
        Effect.gen(function* () {
          const { processId, reason, sessionId } = event.data
          yield* sql`UPDATE process SET ended_at = ${event.created}, end_reason = ${reason}
            WHERE session_id = ${sessionId} AND id = ${processId} AND ended_at IS NULL`

          if (reason !== "launch_failed") return
          yield* sql`UPDATE session SET process_id = coalesce((SELECT max(id) FROM process WHERE session_id = ${sessionId}
              AND NOT (terminal IS NULL AND end_reason = 'launch_failed')), process_id)
            WHERE id = ${sessionId}
              AND EXISTS (SELECT 1 FROM process WHERE session_id = ${sessionId} AND id = ${processId} AND terminal IS NULL)`
        }),
      )

    const openEnded = (session: string, execution: number) =>
      sql`session_id = ${session} AND id = ${execution} AND (outcome IS NULL OR outcome IN ('lost', 'not_started'))`

    yield* bus.project(
      SessionEvent.ExecutionAllocated,
      active((event) =>
        Effect.gen(function* () {
          const session = event.data.sessionId
          yield* sql`INSERT INTO execution (session_id, id, process_id, typed, allocated_at, owner)
              VALUES (${session}, ${event.data.executionId}, ${event.data.processId ?? null},
                ${event.data.typed ?? null}, ${event.created}, 0)`
          yield* sql`UPDATE execution SET owner = 1 WHERE session_id = ${session} AND id = ${event.data.executionId}
              AND NOT EXISTS (SELECT 1 FROM execution WHERE session_id = ${session} AND owner = 1)`
        }),
      ),
    )
    yield* bus.project(
      SessionEvent.ExecutionStarted,
      active((event) =>
        Effect.gen(function* () {
          const session = event.data.sessionId
          const id = event.data.executionId
          yield* sql`UPDATE execution SET owner = 0 WHERE session_id = ${session} AND id != ${id}
              AND EXISTS (SELECT 1 FROM execution WHERE session_id = ${session} AND id = ${id} AND started_at IS NULL
                AND (outcome IS NULL OR outcome = 'not_started'))`
          yield* sql`UPDATE execution SET started_at = coalesce(started_at, ${event.created}), owner = 1,
                outcome = null, failure = null, failure_kind = null, ended_at = null,
                process_id = coalesce(${event.data.processId ?? null}, process_id)
              WHERE session_id = ${session} AND id = ${id} AND started_at IS NULL
                AND (outcome IS NULL OR outcome = 'not_started')`
        }),
      ),
    )

    const needsLookAfter = ({
      sessionId,
      executionId,
    }: {
      readonly sessionId: string
      readonly executionId: number
    }) => {
      const leftSomethingToRead = sql`e.outcome IN ('completed', 'failed', 'not_started')
        AND coalesce(nullif(trim(e.reply), ''), e.failure) IS NOT NULL`

      const noSessionReadsIt = sql`session.origin_session_id IS NULL AND NOT EXISTS (SELECT 1 FROM session p
        WHERE p.id = session.parent_session_id AND p.ended_at IS NULL)`

      const onlyTheUserWroteToIt = sql`e.outcome != 'not_started' AND NOT EXISTS (SELECT 1 FROM inbox m
        WHERE m.recipient_session_id = e.session_id AND m.recipient_execution_id = e.id AND m.sender_type != 'user')`

      return sql`UPDATE session SET needs_look = 1 WHERE id = ${sessionId} AND EXISTS (SELECT 1 FROM execution e
        WHERE e.session_id = ${sessionId} AND e.id = ${executionId} AND ${leftSomethingToRead}
          AND ((${noSessionReadsIt}) OR (${onlyTheUserWroteToIt})))`
    }

    yield* bus.project(
      SessionEvent.ExecutionCompleted,
      active((event) =>
        Effect.andThen(
          sql`UPDATE execution SET outcome = 'completed', reply = ${event.data.reply ?? null}, ended_at = ${event.created}, owner = 0,
              failure = null, failure_kind = null
            WHERE ${openEnded(event.data.sessionId, event.data.executionId)}`,
          needsLookAfter(event.data),
        ),
      ),
    )
    yield* bus.project(
      SessionEvent.ExecutionFailed,
      active((event) =>
        Effect.andThen(
          sql`UPDATE execution SET outcome = 'failed', reply = ${event.data.reply ?? null},
              failure = ${event.data.failure.message}, failure_kind = ${event.data.failure.kind ?? null},
              ended_at = ${event.created}, owner = 0
            WHERE ${openEnded(event.data.sessionId, event.data.executionId)}`,
          needsLookAfter(event.data),
        ),
      ),
    )

    for (const definition of [SessionEvent.ExecutionInterrupted, SessionEvent.HistoricalExecutionInterrupted])
      yield* bus.project(
        definition,
        active(
          (event) =>
            sql`UPDATE execution SET outcome = 'interrupted', reply = ${event.data.reply ?? null}, ended_at = ${event.created},
              owner = 0, failure = null, failure_kind = null
            WHERE ${openEnded(event.data.sessionId, event.data.executionId)}`,
        ),
      )
    yield* bus.project(
      SessionEvent.ExecutionUnresolved,
      active((event) =>
        Effect.andThen(
          sql`UPDATE execution SET outcome = ${event.data.observation}, owner = 0,
              reply = ${event.data.reply ?? null},
              failure = ${event.data.failure?.message ?? null}, failure_kind = ${event.data.failure?.kind ?? null}
            WHERE session_id = ${event.data.sessionId} AND id = ${event.data.executionId} AND outcome IS NULL`,
          needsLookAfter(event.data),
        ),
      ),
    )

    const inboxRow = (
      session: string,
      id: number,
      row: {
        readonly sender: Parameters<typeof actorColumns>[0]
        readonly sourceEnvironmentId: string | null
        readonly runProjectId?: string
        readonly text: string
        readonly status: string
        readonly senderExecutionId?: number | undefined
        readonly requestId?: string | undefined
        readonly transferId?: string | undefined
        readonly aboutSessionId?: string | undefined
        readonly delivery?: "steer" | "queue" | undefined
      },
      at: number,
    ) => {
      const sender = actorColumns(row.sender)

      return sql`INSERT INTO inbox (recipient_session_id, id, sender_type, sender_session_id, sender_agent, sender_title,
          sender_environment_name, sender_plugin, source_environment_id, run_project_id, about_session_id, text, request_id, transfer_id, status,
          sender_execution_id, delivery, enqueued_at)
        VALUES (${session}, ${id}, ${sender.type}, ${sender.session}, ${sender.agent}, ${sender.title},
          ${sender.environmentName}, ${sender.plugin}, ${row.sourceEnvironmentId}, ${row.runProjectId ?? null}, ${row.aboutSessionId ?? null}, ${row.text},
          ${row.requestId ?? null}, ${row.transferId ?? null}, ${row.status}, ${row.senderExecutionId ?? null},
          ${row.delivery ?? "queue"}, ${at})`
    }

    yield* bus.project(
      SessionEvent.ExecutionInputTyped,
      active(
        (event) =>
          sql`UPDATE execution SET typed = CASE WHEN typed IS NULL THEN ${event.data.typed}
              ELSE typed || char(10) || ${event.data.typed} END
            WHERE session_id = ${event.data.sessionId} AND id = ${event.data.executionId}`,
      ),
    )
    yield* bus.project(
      SessionEvent.InboxEnqueued,
      active((event) => {
        const { sender, sourceEnvironmentId } = event.data

        if (sender.type === "session" && sender.environmentId !== sourceEnvironmentId)
          return Effect.die(new Error("An inbox sender must belong to the source environment"))

        return inboxRow(event.data.sessionId, event.data.messageId, { ...event.data, status: "pending" }, event.created)
      }),
    )
    yield* bus.project(
      SessionEvent.HistoricalInboxEnqueued,
      active((event) =>
        Effect.gen(function* () {
          const sourceEnvironmentId = yield* historicalSource(
            sql,
            yield* pinnedOwner(sql),
            event.data.sender,
            event.data.transferId,
          )

          yield* inboxRow(
            event.data.sessionId,
            event.data.messageId,
            { ...event.data, sourceEnvironmentId, status: "pending" },
            event.created,
          )
        }),
      ),
    )
    yield* bus.project(
      SessionEvent.InboxDeliveryStarted,
      active(
        (event) =>
          sql`UPDATE inbox SET status = 'delivering',
              recipient_execution_id = coalesce(${event.data.executionId ?? null}, recipient_execution_id)
            WHERE recipient_session_id = ${event.data.sessionId} AND id = ${event.data.messageId}`,
      ),
    )
    yield* bus.project(
      SessionEvent.InboxDeliveryReturned,
      active(
        (event) =>
          sql`UPDATE inbox SET status = 'pending', recipient_execution_id = NULL
            WHERE recipient_session_id = ${event.data.sessionId} AND id = ${event.data.messageId}`,
      ),
    )
    yield* bus.project(
      SessionEvent.InboxDeliveryChanged,
      active(
        (event) =>
          sql`UPDATE inbox SET delivery = ${event.data.delivery}
            WHERE recipient_session_id = ${event.data.sessionId} AND id = ${event.data.messageId}`,
      ),
    )
    yield* bus.project(
      SessionEvent.InboxDelivered,
      active(
        (event) =>
          sql`UPDATE inbox SET status = 'delivered', recipient_execution_id = ${event.data.recipientExecutionId}
            WHERE recipient_session_id = ${event.data.sessionId} AND id = ${event.data.messageId}`,
      ),
    )
    yield* bus.project(
      SessionEvent.InboxFailed,
      active(
        (event) =>
          sql`UPDATE inbox SET status = 'failed'
            WHERE recipient_session_id = ${event.data.sessionId} AND id = ${event.data.messageId}`,
      ),
    )
    yield* bus.project(
      SessionEvent.InboxDropped,
      active(
        (event) =>
          sql`UPDATE inbox SET status = 'dropped'
            WHERE recipient_session_id = ${event.data.sessionId} AND id = ${event.data.messageId}`,
      ),
    )
  }),
)
