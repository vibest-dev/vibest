import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { databaseWithBusAndSql, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { SessionStore } from "@vibest/core/session/store"
import { Environment } from "@vibest/schema/environment"
import { EnvironmentEvent } from "@vibest/schema/environment-event"
import { SessionId } from "@vibest/schema/id"
import { SessionEvent } from "@vibest/schema/session-event"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

const S = SessionId.make("ses_aaaaaaaaaaaa0000000000000A")

const withSession = Effect.gen(function* () {
  const db = { session: yield* SessionStore.Service, inbox: yield* InboxStore.Service }
  yield* db.session.insertSession(session(S), yield* projectOf("life"))

  return db
})

const replies = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  sql<{ id: number; reply: string | null }>`SELECT id, reply FROM execution WHERE session_id = ${S} ORDER BY id`.pipe(
    Effect.orDie,
  ),
)

const harnessEnd = (status: "completed" | "failed" | "interrupted", at: number, reply = "", execution?: number) => ({
  harness: "pi" as const,
  at,
  status,
  reply,
  failure: status === "failed" ? "boom" : undefined,
  limited: false,
  conversation: undefined,
  needsReady: false,
  ...(execution !== undefined && { execution }),
})

describe("execution lifecycle", () => {
  it.effect("keeps direct input off the inbox, shares one execution across messages, and does not reuse ids", () =>
    Effect.gen(function* () {
      const db = yield* withSession
      const sql = yield* SqlClient.SqlClient
      yield* db.session.startObserved(S, "typed line", 10)

      const [typed] = yield* sql<{ typed: string | null; started: number | null }>`SELECT typed, started_at AS started
        FROM execution WHERE session_id = ${S}`

      assert.strictEqual(typed?.typed, "typed line")
      assert.isNull(typed?.started)
      assert.strictEqual(
        (yield* sql<{ n: number }>`SELECT count(*) AS n FROM inbox WHERE text = 'typed line'`)[0]?.n,
        0,
      )
      yield* db.session.closeExecution(S, (yield* db.session.openExecution(S))!, "completed")

      const first = (yield* db.session.startExecution(S, 20)).execution
      const one = (yield* db.inbox.sendOnce(S, "one"))?.row
      const two = (yield* db.inbox.sendOnce(S, "two"))?.row
      assert.isDefined(one)
      assert.isDefined(two)
      yield* db.inbox.setInboxStatus(S, [one!.id, two!.id], "delivered", "pending", first)
      assert.deepStrictEqual(
        yield* sql<{ execution: number }>`SELECT recipient_execution_id AS execution FROM inbox m
          WHERE m.recipient_session_id = ${S}
            AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = m.recipient_session_id AND s.message_id = m.id)
          ORDER BY m.id`,
        [{ execution: first }, { execution: first }],
      )
      yield* db.session.closeExecution(S, first, "not_started")
      const second = (yield* db.session.startExecution(S, 30)).execution
      assert.strictEqual(second, first + 1)
      assert.strictEqual(
        (yield* sql<{ outcome: string }>`SELECT outcome FROM execution WHERE session_id = ${S} AND id = ${first}`)[0]
          ?.outcome,
        "not_started",
      )
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("a late end that names an execution given up as not started still brings its reply", () =>
    Effect.gen(function* () {
      const db = yield* withSession
      const first = (yield* db.session.startExecution(S, 10)).execution
      yield* db.session.closeExecution(S, first, "not_started", { failure: { message: "did not start" } })
      yield* db.session.endObserved(S, harnessEnd("completed", 20, "late reply", first))
      const reply = yield* db.session.latestReply(S)
      assert.strictEqual(reply?.outcome, "completed")
      assert.strictEqual(reply?.text, "late reply")
      assert.isNull(reply?.failure)
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("a late textless start after not_started reopens that execution and clears its failure", () =>
    Effect.gen(function* () {
      const db = yield* withSession
      const first = (yield* db.session.startExecution(S, 10)).execution
      yield* db.session.closeExecution(S, first, "not_started", { failure: { message: "did not start" } })
      const missed = (yield* db.session.getSession(S))!
      assert.isNull(missed.openExecution)
      assert.strictEqual(missed.lastExecution?.outcome, "not_started")
      assert.isTrue(missed.needsLook)

      const reopened = yield* db.session.startObserved(S, undefined, 20)
      assert.strictEqual(reopened, first)
      const running = (yield* db.session.getSession(S))!
      assert.strictEqual(running.openExecution?.id, first)
      assert.isNull(running.lastExecution)
      assert.isFalse(running.needsLook)

      yield* db.session.endObserved(S, harnessEnd("completed", 30, "late reply"))
      const reply = yield* db.session.latestReply(S)
      assert.strictEqual(reply?.executionId, first)
      assert.strictEqual(reply?.outcome, "completed")
      assert.strictEqual(reply?.text, "late reply")
      assert.isNull(reply?.failure)
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("a late unkeyed end after not_started settles that execution and clears its failure", () =>
    Effect.gen(function* () {
      const db = yield* withSession
      const first = (yield* db.session.startExecution(S, 10)).execution
      yield* db.session.closeExecution(S, first, "not_started", { failure: { message: "did not start" } })
      assert.strictEqual(
        (yield* db.session.endObserved(S, harnessEnd("completed", 25, "ended reply")))?.status,
        "completed",
      )
      const reply = yield* db.session.latestReply(S)
      assert.strictEqual(reply?.executionId, first)
      assert.strictEqual(reply?.outcome, "completed")
      assert.strictEqual(reply?.text, "ended reply")
      assert.isNull(reply?.failure)
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("a stop that is not confirmed is not an interrupt, and a late report stays on the earlier execution", () =>
    Effect.gen(function* () {
      const db = yield* withSession
      const sql = yield* SqlClient.SqlClient
      const first = (yield* db.session.startExecution(S, 10)).execution
      yield* db.session.acceptExecution(S, first)
      yield* db.session.archive(S)
      assert.strictEqual(
        (yield* sql<{ outcome: string }>`SELECT outcome FROM execution WHERE session_id = ${S} AND id = ${first}`)[0]
          ?.outcome,
        "lost",
      )
      assert.strictEqual(
        (yield* sql<{ n: number }>`SELECT count(*) AS n FROM event WHERE type = 'session.execution.interrupted.2'`)[0]
          ?.n,
        0,
      )
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect(
    "an end with no start leaves started_at empty, and a late report does not attach to the new execution",
    () =>
      Effect.gen(function* () {
        const db = yield* withSession
        const sql = yield* SqlClient.SqlClient
        assert.isUndefined(yield* db.session.endObserved(S, harnessEnd("completed", 20, "solo")))
        assert.strictEqual(
          (yield* sql<{ n: number }>`SELECT count(*) AS n FROM execution WHERE session_id = ${S}`)[0]?.n,
          0,
        )

        const first = (yield* db.session.startExecution(S, 30)).execution
        yield* db.session.acceptExecution(S, first)
        assert.strictEqual(
          (yield* db.session.endObserved(S, harnessEnd("completed", 31, "same", first)))?.status,
          "completed",
        )
        const successor = first + 1
        const bus = yield* Bus.Service
        yield* bus.transaction(
          Effect.gen(function* () {
            yield* bus.publish(SessionEvent.ExecutionAllocated, { sessionId: S, executionId: successor }, { at: 40 })
            yield* bus.publish(SessionEvent.ExecutionStarted, { sessionId: S, executionId: successor }, { at: 41 })
          }),
        )
        assert.isUndefined(yield* db.session.endObserved(S, harnessEnd("completed", 50, "late")))

        const rows = yield* sql<{
          id: number
          outcome: string | null
          reply: string | null
          started: number | null
          owner: number
        }>`SELECT id, outcome, reply, started_at AS started, owner FROM execution
          WHERE session_id = ${S} AND id IN (${first}, ${successor}) ORDER BY id`

        assert.deepStrictEqual(rows, [
          { id: first, outcome: "completed", reply: "same", started: rows[0]?.started ?? null, owner: 0 },
          { id: successor, outcome: null, reply: null, started: rows[1]?.started ?? null, owner: 1 },
        ])
        assert.strictEqual(
          (yield* db.session.endObserved(S, harnessEnd("completed", 60, "same", successor)))?.status,
          "completed",
        )
        assert.strictEqual(
          (yield* sql<{ reply: string }>`SELECT reply FROM execution WHERE session_id = ${S} AND id = ${first}`)[0]
            ?.reply,
          "same",
        )
        assert.strictEqual(
          (yield* sql<{
            n: number
          }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${S} AND type = 'session.execution.completed.1'`)[0]
            ?.n,
          2,
        )
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect(
    "a repeated end is idempotent; a queued remote send counts for its execution, still after it is acknowledged and the session archived, and a notice does not",
    () =>
      Effect.gen(function* () {
        const db = yield* withSession
        const sql = yield* SqlClient.SqlClient
        const execution = (yield* db.session.startExecution(S, 5)).execution
        yield* db.session.acceptExecution(S, execution)
        assert.strictEqual(
          (yield* db.session.endObserved(S, harnessEnd("completed", 6, "once", execution)))?.status,
          "completed",
        )
        assert.strictEqual(
          (yield* db.session.endObserved(S, harnessEnd("completed", 7, "once", execution)))?.status,
          "completed",
        )
        assert.strictEqual(
          (yield* sql<{
            n: number
          }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${S} AND type = 'session.execution.completed.1'`)[0]
            ?.n,
          1,
        )

        const again = (yield* db.session.startExecution(S, 8)).execution
        const bus = yield* Bus.Service
        yield* bus.transaction(
          bus.publish(
            EnvironmentEvent.OutboxQueued,
            {
              itemId: "66666666-6666-4666-8666-666666666661",
              environmentId: Environment.Id.make("55555555-5555-4555-8555-555555555555"),
              sessionId: S,
              recipientSessionId: S,
              type: "send",
              text: "remote",
              executionId: again,
            },
            { at: 9 },
          ),
        )
        assert.strictEqual(yield* db.inbox.sentIn(S, again), 1)
        yield* bus.transaction(
          bus.publish(
            EnvironmentEvent.OutboxQueued,
            {
              itemId: "66666666-6666-4666-8666-666666666662",
              environmentId: Environment.Id.make("55555555-5555-4555-8555-555555555555"),
              sessionId: S,
              recipientSessionId: S,
              type: "notice",
              text: "a notice",
              executionId: again,
            },
            { at: 10 },
          ),
        )
        assert.strictEqual(yield* db.inbox.sentIn(S, again), 1)
        yield* bus.transaction(
          bus.publish(
            EnvironmentEvent.OutboxAcked,
            {
              environmentId: Environment.Id.make("55555555-5555-4555-8555-555555555555"),
              itemIds: ["66666666-6666-4666-8666-666666666661"],
            },
            { at: 11 },
          ),
        )
        assert.strictEqual(yield* db.inbox.sentIn(S, again), 1)
        yield* db.session.archive(S)
        assert.strictEqual(yield* db.inbox.sentIn(S, again), 1)
        assert.strictEqual(
          (yield* sql<{
            n: number
          }>`SELECT count(*) AS n FROM outbox WHERE session_id = ${S} AND type = 'send' AND acked_at = 11`)[0]?.n,
          1,
        )
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("a lost execution's delayed answer does not complete the successor or allocate another", () =>
    Effect.gen(function* () {
      const db = yield* withSession
      const sql = yield* SqlClient.SqlClient
      const first = (yield* db.session.startExecution(S, 1)).execution
      yield* db.session.acceptExecution(S, first)
      yield* db.session.closeExecution(S, first, "lost", { failure: { message: "no end hook" } })
      const second = (yield* db.session.startExecution(S, 2)).execution
      yield* db.session.acceptExecution(S, second)
      assert.isUndefined(
        yield* db.session.endObserved(S, { ...harnessEnd("completed", 3, "reply A"), conversation: "conv-ambig" }),
      )
      assert.isUndefined(yield* db.session.endObserved(S, harnessEnd("completed", 4, "reply A")))
      const afterAmbiguous = (yield* db.session.getSession(S))!
      assert.strictEqual(afterAmbiguous.process?.harnessSessionId, "conv-ambig")
      assert.strictEqual(
        (yield* sql<{
          n: number
        }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${S} AND type = 'session.execution.completed.1'`)[0]?.n,
        0,
      )
      assert.deepStrictEqual(
        yield* sql<{ id: number; outcome: string | null; reply: string | null }>`SELECT id, outcome, reply
          FROM execution WHERE session_id = ${S} ORDER BY id`,
        [
          { id: first, outcome: "lost", reply: null },
          { id: second, outcome: null, reply: null },
        ],
      )
      yield* db.session.startObserved(S, "second typed", 5)
      assert.strictEqual(
        (yield* sql<{
          n: number
        }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${S} AND data LIKE ${"%second typed%"}`)[0]?.n,
        1,
      )
      assert.notStrictEqual(
        (yield* sql<{
          started: number | null
        }>`SELECT started_at AS started FROM execution WHERE session_id = ${S} AND id = ${second}`)[0]?.started,
        null,
      )
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect(
    "unkeyed end settles sole active owned execution without faking started_at, and unowned unkeyed end only updates the conversation",
    () =>
      Effect.gen(function* () {
        const db = yield* withSession
        const sql = yield* SqlClient.SqlClient
        assert.isUndefined(
          yield* db.session.endObserved(S, { ...harnessEnd("completed", 5, "unowned"), conversation: "conv-unowned" }),
        )
        const unowned = (yield* db.session.getSession(S))!
        assert.strictEqual(unowned.process?.harnessSessionId, "conv-unowned")
        assert.strictEqual(
          (yield* sql<{
            n: number
          }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${S} AND type = 'session.execution.completed.1'`)[0]
            ?.n,
          0,
        )

        const sole = (yield* db.session.startExecution(S, 10)).execution
        assert.strictEqual(
          (yield* db.session.endObserved(S, {
            ...harnessEnd("completed", 11, "sole reply"),
            conversation: "conv-sole",
          }))?.status,
          "completed",
        )
        const settled = (yield* db.session.getSession(S))!
        assert.strictEqual(settled.process?.harnessSessionId, "conv-sole")

        const [row] = yield* sql<{
          id: number
          outcome: string | null
          reply: string | null
          started: number | null
          owner: number
        }>`SELECT id, outcome, reply, started_at AS started, owner FROM execution WHERE session_id = ${S} AND id = ${sole}`

        assert.deepStrictEqual(row, {
          id: sole,
          outcome: "completed",
          reply: "sole reply",
          started: null,
          owner: 0,
        })

        const second = (yield* db.session.startExecution(S, 12)).execution
        assert.strictEqual(
          (yield* db.session.endObserved(S, { ...harnessEnd("completed", 13, "sole reply"), conversation: "conv-2" }))
            ?.status,
          "completed",
        )
        const settledSecond = (yield* db.session.getSession(S))!
        assert.strictEqual(settledSecond.process?.harnessSessionId, "conv-2")

        const [secondRow] = yield* sql<{
          id: number
          outcome: string | null
          reply: string | null
          owner: number
        }>`SELECT id, outcome, reply, owner FROM execution WHERE session_id = ${S} AND id = ${second}`

        assert.deepStrictEqual(secondRow, {
          id: second,
          outcome: "completed",
          reply: "sole reply",
          owner: 0,
        })

        const eventsBeforeReplay = (yield* sql<{
          n: number
        }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${S}`)[0]?.n

        assert.strictEqual(
          (yield* db.session.endObserved(S, harnessEnd("completed", 14, "sole reply")))?.status,
          "completed",
        )
        assert.strictEqual(
          (yield* sql<{ n: number }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${S}`)[0]?.n,
          eventsBeforeReplay,
        )
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect(
    "an end before the open execution is accepted belongs to earlier activity: it neither closes it nor opens another",
    () =>
      Effect.gen(function* () {
        const db = yield* withSession
        yield* db.session.patchLive(S, { ready: 1, pid: 4242 })
        const { execution } = yield* db.session.startExecution(S, 5)
        assert.isUndefined(
          yield* db.session.endObserved(S, { ...harnessEnd("completed", 6, "background"), needsReady: true }),
        )
        assert.strictEqual(yield* db.session.openExecution(S), execution)
        yield* db.session.acceptExecution(S, execution)
        assert.strictEqual(
          (yield* db.session.endObserved(S, { ...harnessEnd("completed", 7, "mine"), needsReady: true }))?.status,
          "completed",
        )
        assert.deepStrictEqual(yield* replies, [{ id: execution, reply: "mine" }])
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("a start or end report from an earlier process of the session is dropped", () =>
    Effect.gen(function* () {
      const db = yield* withSession
      yield* db.session.endProcess(S, "exited")
      yield* db.session.startProcess(S, { harness: "pi", runtime: "herdr" })
      const current = (yield* db.session.currentProcessId(S))!
      const earlier = current - 1
      const { execution } = yield* db.session.startExecution(S, 5)
      yield* db.session.acceptExecution(S, execution)
      assert.isUndefined(yield* db.session.endObserved(S, harnessEnd("completed", 6, "old"), earlier))
      assert.strictEqual(yield* db.session.openExecution(S), execution)
      assert.strictEqual(
        (yield* db.session.endObserved(S, harnessEnd("completed", 7, "new"), current))?.status,
        "completed",
      )
      yield* db.session.startObserved(S, "typed into the old process", 8, earlier)
      assert.isUndefined(yield* db.session.openExecution(S))
      assert.deepStrictEqual(yield* replies, [{ id: execution, reply: "new" }])
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )
})
