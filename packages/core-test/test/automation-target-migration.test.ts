import { assert, describe, it } from "@effect/vitest"
import { equalToReplay } from "@vibest/core/bus"
import { open } from "@vibest/core/database/migration"
import { AUTOMATION_TARGET_MIGRATION_ID, inspectSchema } from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { AUTOMATION_SCHEMA_BEFORE_TARGET } from "./automation-old-schema.ts"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const PROJECT = "prj_000000000001AAAAAAAAAAAAAA"
const CREATOR = "ses_fffffffffff0BBBBBBBBBBBBBB"
const TARGET = "ses_ffffffffffe0CCCCCCCCCCCCCC"

const oldRows = [
  {
    id: "aut_000000000001AAAAAAAAAAAAAA",
    sessionId: CREATOR,
    trigger: { type: "cron", cron: "0 9 * * *", tz: "Europe/Berlin" },
    tz: "Europe/Berlin",
    action: { type: "prompt", prompt: "check in", to: { sessionId: TARGET } },
    eventPosition: null,
  },
  {
    id: "aut_000000000002AAAAAAAAAAAAAA",
    sessionId: CREATOR,
    trigger: { type: "event", server: "ci", event: "deploy.failed" },
    tz: "UTC",
    action: { type: "code", code: "return null", args: { team: "a" }, to: { agent: "general" } },
    eventPosition: { cursor: "cur_2", id: "ev_1" },
  },
  {
    id: "aut_000000000003AAAAAAAAAAAAAA",
    sessionId: null,
    trigger: { type: "every", every: "5 minutes" },
    tz: "UTC",
    action: { type: "code", code: "return null" },
    eventPosition: null,
  },
] as const

const seedBeforeAutomationTarget = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* open()
  yield* sql`DELETE FROM migration WHERE id = ${AUTOMATION_TARGET_MIGRATION_ID}`
  yield* sql`DROP TABLE automation`

  for (const statement of AUTOMATION_SCHEMA_BEFORE_TARGET) yield* sql.unsafe(statement)

  for (const row of oldRows)
    yield* sql`INSERT INTO automation (id, project_id, session_id, name, trigger, tz, action, event_position,
        time_created, time_updated)
      VALUES (${row.id}, ${PROJECT}, ${row.sessionId}, 'n', ${JSON.stringify(row.trigger)}, ${row.tz},
        ${JSON.stringify(row.action)}, ${row.eventPosition === null ? null : JSON.stringify(row.eventPosition)}, 1, 1)`
})

describe("20261210000002_automation_target", () => {
  it.effect("rows of the previous shape get the actor, the time zone, the target beside the action and eventId", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seedBeforeAutomationTarget
      yield* open()

      assert.strictEqual(yield* inspectSchema(), "ready")

      const rows = yield* sql<{
        actorType: string
        actorSessionId: string | null
        timeZone: string
        trigger: string
        action: string
        target: string | null
        eventPosition: string | null
      }>`SELECT actor_type, actor_session_id, time_zone, trigger, action, target, event_position FROM automation ORDER BY id`

      assert.deepStrictEqual(
        rows.map((row) => ({
          ...row,
          trigger: JSON.parse(row.trigger),
          action: JSON.parse(row.action),
          target: row.target === null ? null : JSON.parse(row.target),
          eventPosition: row.eventPosition === null ? null : JSON.parse(row.eventPosition),
        })),
        [
          {
            actorType: "session",
            actorSessionId: CREATOR,
            timeZone: "Europe/Berlin",
            trigger: { type: "cron", cron: "0 9 * * *", timeZone: "Europe/Berlin" },
            action: { type: "prompt", prompt: "check in" },
            target: { type: "send", sessionId: TARGET },
            eventPosition: null,
          },
          {
            actorType: "session",
            actorSessionId: CREATOR,
            timeZone: "UTC",
            trigger: { type: "event", server: "ci", event: "deploy.failed" },
            action: { type: "code", code: "return null", codeArgs: { team: "a" } },
            target: { type: "run", agent: "general" },
            eventPosition: { cursor: "cur_2", eventId: "ev_1" },
          },
          {
            actorType: "user",
            actorSessionId: null,
            timeZone: "UTC",
            trigger: { type: "every", every: "5 minutes" },
            action: { type: "code", code: "return null" },
            target: null,
            eventPosition: null,
          },
        ],
      )
      assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
    }).pipe(Effect.provide(replaying())),
  )
})
