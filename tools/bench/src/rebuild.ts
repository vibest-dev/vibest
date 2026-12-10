import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { SqliteClient } from "@effect/sql-sqlite-bun"
import { Bus } from "@vibest/core/bus"
import { SQL_NAMES } from "@vibest/core/database/database"
import { open } from "@vibest/core/database/migration"
import { EVENT_INDEX_MIGRATION_ID } from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { ProcessEvent } from "@vibest/schema/process-event"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const target = Number(process.argv[2] ?? 200_000)
const projects = 20
const executionsPerSession = 8
const user = { type: "user" } as const

const seed = Effect.gen(function* () {
  const bus = yield* Bus.Service
  yield* open()
  let events = 0
  let at = 1_000_000

  for (let p = 0; p < projects; p++)
    yield* bus.transaction(
      bus.publish(
        ProjectEvent.Created,
        { projectId: `prj_${p}`, directory: `/w/${p}`, repositories: [] },
        { at: at++ },
      ),
    )

  for (let s = 0; events < target; s++) {
    const sessionId = `ses_${s.toString().padStart(8, "0")}`
    const parent = s % 10 === 0 ? undefined : `ses_${(s - (s % 10)).toString().padStart(8, "0")}`
    yield* bus.transaction(
      Effect.gen(function* () {
        const publish: typeof bus.publish = (definition, data) => {
          events++

          return bus.publish(definition, data, { at: at++ })
        }

        yield* publish(SessionEvent.Created, {
          sessionId,
          projectId: `prj_${s % projects}`,
          agent: "general",
          title: `task ${s}`,
          directory: `/w/${s % projects}`,
          harness: "pi",
          runtime: "herdr",
          ...(parent !== undefined && { parentSessionId: parent }),
        })

        if (parent !== undefined)
          yield* publish(SessionEvent.Linked, {
            sessionId: parent,
            toSessionId: sessionId,
          })
        yield* publish(ProcessEvent.Started, {
          sessionId,
          processId: 1,
          harness: "pi",
          runtime: "herdr",
        })
        yield* publish(ProcessEvent.Updated, {
          sessionId,
          processId: 1,
          terminal: { id: `t${s}` },
          pid: 100 + s,
        })
        yield* publish(ProcessEvent.Ready, {
          sessionId,
          processId: 1,
          integration: { version: "1", protocol: 1 },
        })

        for (let e = 1; e <= executionsPerSession; e++) {
          yield* publish(SessionEvent.InboxEnqueued, {
            sessionId,
            messageId: e,
            sender: user,
            text: `do step ${e} of the task with enough words to look like a real prompt`,
            delivery: "queue",
          })
          yield* publish(SessionEvent.ExecutionAllocated, {
            sessionId,
            executionId: e,
            processId: 1,
          })
          yield* publish(SessionEvent.InboxDeliveryStarted, {
            sessionId,
            messageId: e,
            executionId: e,
          })
          yield* publish(SessionEvent.ExecutionInputTyped, {
            sessionId,
            executionId: e,
            typed: `step ${e}`,
          })
          yield* publish(SessionEvent.ExecutionStarted, {
            sessionId,
            executionId: e,
            processId: 1,
          })
          yield* publish(SessionEvent.InboxDelivered, {
            sessionId,
            messageId: e,
            recipientExecutionId: e,
          })
          yield* publish(SessionEvent.ExecutionSucceeded, {
            sessionId,
            executionId: e,
            reply: `done with step ${e}; changed three files and the tests pass`,
          })
        }

        yield* publish(ProcessEvent.Ended, {
          sessionId,
          processId: 1,
          reason: "exited",
        })
        yield* publish(SessionEvent.Archived, { sessionId, actor: user })
      }),
    )
  }

  return events
})

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vibest-rebuild-"))
const file = path.join(dir, "vibest.db")

const sqlite = SqliteClient.layer({ filename: file, ...SQL_NAMES })
const replay = () => Layer.fresh(Projectors.replay).pipe(Layer.provideMerge(sqlite))

try {
  const events = await Effect.runPromise(seed.pipe(Effect.provide(replay())))
  const size = (await fs.stat(file)).size

  const ms = await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const [count] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM event`

      yield* sql`DELETE FROM migration WHERE id = ${EVENT_INDEX_MIGRATION_ID}`

      const started = performance.now()

      yield* open()

      return { count: count!.n, ms: performance.now() - started }
    }).pipe(Effect.provide(sqlite)),
  )

  console.log(
    `events=${ms.count} (seeded ${events}) file_mb=${(size / 1e6).toFixed(1)} open_with_rebuild_ms=${ms.ms.toFixed(0)}`,
  )
} finally {
  await fs.rm(dir, { recursive: true, force: true })
}
