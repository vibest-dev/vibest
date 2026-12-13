import { assert, describe, it } from "@effect/vitest"
import { withHeaders } from "@vibest/client/unix-http"
import { Inbound } from "@vibest/core/environment/inbound"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { randomId } from "@vibest/schema/id"
import { until, newSessionId } from "@vibest/testkit/fakes"
import { peerRow, repoStack, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect, Stream } from "effect"
import { SqlClient, Statement } from "effect/sql"

const outboxCount = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  sql`SELECT id FROM outbox WHERE acked_at IS NULL`.pipe(Effect.map((r) => r.length)),
)

const inboxCount = (recipient: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql`SELECT id FROM inbox WHERE recipient_session_id = ${recipient}`.pipe(Effect.map((r) => r.length)),
  )

describe("a Send retried with the same request across environments", () => {
  it.effect("reaches A once, to the creator and past an ended session, also after the ack", () =>
    Effect.gen(function* () {
      const { a, b, entryId, asEntry } = yield* twoMachines()

      const ran = yield* asEntry(
        a.raw["server.session"]["session.run"]({
          payload: { agent: "general", environmentId: b.id, prompt: "ask me", callerEnv: {} },
        }),
      )

      const middle = ran.sessionId
      const child = "ses_cccccccccccccccccccccccccc"
      yield* b.db.session.insertSession(peerRow(child, { name: "child" }), b.project, {
        parentSessionId: middle,
      })

      const asB =
        (sessionId: string) =>
        <A, E>(effect: Effect.Effect<A, E>) =>
          withHeaders(effect, sessionHeaders({ sessionId, projectId: b.project }))

      const sendTwice = (from: string, to: string, request: string, environmentId?: Environment.Id) =>
        Effect.gen(function* () {
          for (let attempt = 0; attempt < 2; attempt++)
            yield* asB(from)(
              b.raw["server.session"]["session.send"]({
                headers: { [ENVIRONMENT_ID_HEADER]: environmentId },
                params: { sessionId: to },
                payload: { text: request, requestId: request },
              }),
            )
        })

      const arrived = (count: number) =>
        Effect.gen(function* () {
          yield* until(a.run(inboxCount(entryId)), (n) => n === count)
          yield* until(b.run(outboxCount), (n) => n === 0)
          assert.strictEqual(yield* a.run(inboxCount(entryId)), count)
        })

      const toCreator = "opaque:request"
      yield* sendTwice(middle, entryId, toCreator, a.id)
      yield* arrived(1)
      assert.isTrue(
        yield* a.db.inbox.queuedFrom({ type: "session", environmentId: b.id, sessionId: middle }, toCreator),
      )
      yield* sendTwice(middle, entryId, toCreator, a.id)
      yield* arrived(1)

      yield* b.db.session.archive(middle)
      const pastEnded = randomId()
      yield* sendTwice(child, middle, pastEnded)
      yield* arrived(2)
      yield* sendTwice(child, middle, pastEnded)
      yield* arrived(2)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "items queued while the remote was away are all sent once, in order, across many outbox pages, after it connects",
    () =>
      Effect.gen(function* () {
        const b = yield* repoStack()
        const remote = Environment.Id.make(randomId())
        const recipients = Array.from({ length: 2500 }, () => newSessionId())
        yield* b.as(remote, "p1")

        for (const recipient of recipients)
          yield* b.db.remote.sendToRemote(newSessionId(), remote, recipient, "x", randomId())
        const inbound = yield* b.run(Inbound.Service)
        const reads: Array<string> = []

        const countReads: Statement.Transformer = (statement) => {
          const [text] = statement.compile()

          if (text.includes("FROM outbox o")) reads.push(text)

          return Effect.succeed(statement)
        }

        const sent = yield* inbound
          .outbox(remote)
          .pipe(
            Stream.take(recipients.length),
            Stream.runCollect,
            Effect.provideService(Statement.CurrentTransformer, countReads),
          )

        assert.deepStrictEqual(
          sent.map((row) => row.recipientSessionId),
          recipients,
        )
        assert.strictEqual(new Set(sent.map((row) => row.itemId)).size, recipients.length)
        assert.isAbove(reads.length, 1)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
