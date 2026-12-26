import { assert, it } from "@effect/vitest"
import { databaseWithBusAndSql, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { pathsLayer } from "@vibest/core/fakes/files"
import { inertSecret } from "@vibest/core/fakes/secret"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { Drain } from "@vibest/core/runtime/drain"
import { Secret } from "@vibest/core/secret/secret"
import { Attachments } from "@vibest/core/session/attachments"
import { SessionLocks } from "@vibest/core/session/locks"
import { Sends } from "@vibest/core/session/sends"
import { SessionStore } from "@vibest/core/session/store"
import { Session } from "@vibest/schema/session"
import { Effect, Fiber, Layer } from "effect"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

const layer = Sends.layer.pipe(
  Layer.provideMerge(SessionLocks.layer.pipe(Layer.provide(Drain.layer))),
  Layer.provideMerge(databaseWithBusAndSql(memorySqlOnly)),
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(Attachments.Service, { shown: (_session, { text }) => Effect.succeed({ text, files: [] }) }),
      Layer.succeed(Secret.Service, inertSecret),
      pathsLayer(new Map()),
    ),
  ),
)

it.effect("a message that is being handed to the agent cannot be taken back", () =>
  Effect.gen(function* () {
    const inbox = yield* InboxStore.Service
    const sends = yield* Sends.Service
    yield* (yield* SessionStore.Service).insertSession(session(S), yield* projectOf("r"))
    const { id } = (yield* inbox.sendOnce(S, "Then push"))!.row!

    const taking = yield* (yield* SessionLocks.Service).withLock(S)(
      Effect.gen(function* () {
        const taking = yield* Effect.forkChild(sends.takeBack(S, id), { startImmediately: true })
        assert.strictEqual((yield* inbox.setInboxStatus(S, [id], "delivering", "pending")).length, 1)

        return taking
      }),
    )

    assert.strictEqual((yield* Effect.flip(Fiber.join(taking)))._tag, "MessageNotWaiting")
  }).pipe(Effect.provide(layer)),
)
