import { assert, describe, it } from "@effect/vitest"
import { automationSql } from "@vibest/core/automation/sql"
import { databaseWithBusAndSql, session, testIdentity } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { SessionStore } from "@vibest/core/session/store"
import { Automation } from "@vibest/schema/automation"
import { SessionId } from "@vibest/schema/id"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

const CREATOR = SessionId.make("ses_aaaaaaaaaaaa0000000000000C")
const PREV = SessionId.make("ses_aaaaaaaaaaaa0000000000000P")
const OTHER = SessionId.make("ses_aaaaaaaaaaaa0000000000000O")
const AUT = Automation.ID.make("aut_000000000001ArchivePrev001")
const RUN = `aut:${AUT}:1`

const finishedRun = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const store = yield* SessionStore.Service
  const inbox = yield* InboxStore.Service
  const project = yield* projectOf("life")
  const automations = automationSql(sql)

  yield* store.insertSession(session(CREATOR), project)
  yield* store.insertSession(session(OTHER), project)
  yield* store.insertSession(session(PREV), project, { parentSessionId: CREATOR, task: "round 1", request: RUN })

  const first = (yield* store.startExecution(PREV, 10)).execution
  yield* inbox.linkTask(PREV)
  yield* store.closeExecution(PREV, first, "completed")

  return { sql, store, inbox, project, automations, first }
})

describe("archiving the previous session of a new automation run (SQL retention checks)", () => {
  it.effect("finds the previous run session and allows archiving a clean run (including an AUTO14 plan refusal)", () =>
    Effect.gen(function* () {
      const { sql, inbox, project, automations } = yield* finishedRun

      assert.strictEqual(yield* automations.previousRunSession(project, RUN), PREV)
      assert.strictEqual(yield* automations.ownRunMessageCount(project, PREV, RUN), 1)
      assert.isFalse(yield* automations.isPreviousRunRetained(project, PREV, RUN))

      yield* inbox.sendOnce(PREV, "Nobody is here to answer", { type: "vibest" }, `plan:1:${RUN}`)
      yield* sql`UPDATE inbox SET status = 'delivered', recipient_execution_id = 1 WHERE recipient_session_id = ${PREV} AND request_id = ${`plan:1:${RUN}`}`
      assert.strictEqual(yield* automations.ownRunMessageCount(project, PREV, RUN), 2)
      assert.isFalse(yield* automations.isPreviousRunRetained(project, PREV, RUN))

      yield* sql`UPDATE execution SET typed = 'system prompt\n\nround 1' WHERE session_id = ${PREV} AND id = 1`
      assert.isFalse(yield* automations.isPreviousRunRetained(project, PREV, RUN))
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("retains when working, queued, or with an unread message", () =>
    Effect.gen(function* () {
      const { sql, store, project, automations } = yield* finishedRun

      const second = (yield* store.startExecution(PREV, 20)).execution
      assert.isTrue(yield* automations.isPreviousRunRetained(project, PREV, RUN))
      yield* store.closeExecution(PREV, second, "completed")
      assert.isFalse(yield* automations.isPreviousRunRetained(project, PREV, RUN))

      yield* sql`UPDATE inbox SET status = 'pending' WHERE recipient_session_id = ${PREV} AND request_id = ${RUN}`
      assert.isTrue(yield* automations.isPreviousRunRetained(project, PREV, RUN))

      yield* sql`UPDATE inbox SET status = 'delivering' WHERE recipient_session_id = ${PREV} AND request_id = ${RUN}`
      assert.isTrue(yield* automations.isPreviousRunRetained(project, PREV, RUN))
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("retains with an open Attention item, open issue, or running workflow step, but not once closed", () =>
    Effect.gen(function* () {
      const { sql, project, automations } = yield* finishedRun

      yield* sql`INSERT INTO attention (id, project_id, session_id, summary, created_at, updated_at, resolved_at)
        VALUES ('att_000000000001Open000000001', ${project}, ${PREV}, 'need review', 1, 1, NULL)`
      assert.isTrue(yield* automations.isPreviousRunRetained(project, PREV, RUN))
      yield* sql`UPDATE attention SET resolved_at = 2 WHERE id = 'att_000000000001Open000000001'`
      assert.isFalse(yield* automations.isPreviousRunRetained(project, PREV, RUN))

      const members = JSON.stringify([{ environmentId: testIdentity.id, sessionId: PREV }])

      yield* sql`INSERT INTO issue (id, project_id, number, title, status, sessions, artifacts, created_at, updated_at)
        VALUES ('iss_000000000001Open000000001', ${project}, 1, 'Open bug', 'in_progress', ${members}, '[]', 1, 1)`
      assert.isTrue(yield* automations.isPreviousRunRetained(project, PREV, RUN))
      yield* sql`UPDATE issue SET status = 'done' WHERE id = 'iss_000000000001Open000000001'`
      assert.isFalse(yield* automations.isPreviousRunRetained(project, PREV, RUN))

      yield* sql`INSERT INTO workflow_run (id, creator_session_id, code, status, time_created, time_updated)
        VALUES ('wfr_000000000001Run0000000001', ${CREATOR}, '', 'running', 1, 1)`
      yield* sql`INSERT INTO workflow_step (id, workflow_run_id, key, session_id, status, time_created, time_updated)
        VALUES ('wfs_000000000001Step000000001', 'wfr_000000000001Run0000000001', 'a', ${PREV}, 'running', 1, 1)`
      assert.isTrue(yield* automations.isPreviousRunRetained(project, PREV, RUN))
      yield* sql`UPDATE workflow_step SET status = 'completed' WHERE id = 'wfs_000000000001Step000000001'`
      assert.isFalse(yield* automations.isPreviousRunRetained(project, PREV, RUN))
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("retains when another session or user sent a message (with or without request id)", () =>
    Effect.gen(function* () {
      const { sql, inbox, project, automations } = yield* finishedRun

      yield* inbox.sendOnce(
        PREV,
        "follow up",
        { type: "session", environmentId: testIdentity.id, sessionId: OTHER },
        undefined,
      )
      yield* sql`UPDATE inbox SET status = 'delivered', recipient_execution_id = 1 WHERE recipient_session_id = ${PREV} AND sender_session_id = ${OTHER}`
      assert.isTrue(yield* automations.isPreviousRunRetained(project, PREV, RUN))
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("retains when a person typed in the terminal (explicit typed text or silent-prompt observed turn)", () =>
    Effect.gen(function* () {
      const { sql, project, automations } = yield* finishedRun

      yield* sql`INSERT INTO execution (session_id, id, typed, allocated_at, started_at, outcome, ended_at, owner)
        VALUES (${PREV}, 2, 'please check one more file', 20, 21, 'completed', 25, 0)`
      assert.isTrue(yield* automations.isPreviousRunRetained(project, PREV, RUN))

      yield* sql`UPDATE execution SET typed = NULL WHERE session_id = ${PREV} AND id = 2`
      assert.isTrue(yield* automations.isPreviousRunRetained(project, PREV, RUN))
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )
})
