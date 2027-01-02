import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { Harness } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { Inbox } from "@vibest/core/inbox"
import { SessionChat } from "@vibest/core/session/chat"
import { HarnessStates } from "@vibest/core/session/harness-state"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { Environment } from "@vibest/schema/environment"
import { Session } from "@vibest/schema/session"
import { Deferred, Effect, Fiber, Layer, PubSub } from "effect"
import { SecureRandom } from "effect/crypto"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

describe("SessionChat", () => {
  it.effect("a stopped session is opened, then goes back, and answers only after the agent has", () =>
    Effect.gen(function* () {
      const order: Array<string> = []
      let process = 1
      let endedAt: number | null = 1
      const row = () => ({ id: S, process: { harness: "pi", endedAt } }) as never
      const handed = yield* Deferred.make<string>()
      const handedAgain = yield* Deferred.make<string>()

      const layer = SessionChat.layer.pipe(
        Layer.provide([
          Layer.mock(Bus.Service, { subscribe: (() => Effect.flatMap(PubSub.unbounded(), PubSub.subscribe)) as never }),
          Layer.mock(SessionStore.Service, {
            environmentId: Environment.Id.make("11111111-1111-4111-8111-111111111111"),
            getSession: () => Effect.sync(row),
            currentProcessId: () => Effect.sync(() => process),
            openExecution: () => Effect.succeed(undefined),
          }),
          Layer.mock(Harnesses.Service, { all: [], find: () => ({ editMessages: true }) as never }),
          Layer.mock(Harness.Service, {}),
          Layer.mock(HarnessStates.Service, {
            of: () => ({}) as never,
            reported: () => false,
            merge: () => Effect.void,
          }),
          Layer.mock(Transcript.Service, { anchor: () => Effect.succeed({ at: "entry-2", turn: 2 }) }),
          Layer.mock(Dispatch.Service, {
            reopen: () =>
              Effect.sync(() => {
                order.push("opened")
                process = 2
                endedAt = null
              }),
          }),
          Layer.mock(Inbox.Service, {
            pulls: () => false,
            hand: (_id, to, asked) =>
              Effect.suspend(() => {
                order.push(`asked process ${to} to go back`)

                const id = "rewind" in asked ? asked.rewind.rewindId : ""

                return Effect.as(
                  Effect.flatMap(Deferred.succeed(handed, id), (first) =>
                    first ? Effect.void : Deferred.succeed(handedAgain, id),
                  ),
                  true,
                )
              }),
          }),
          SecureRandom.layerWebCrypto,
        ]),
      )

      const chat = yield* Effect.provide(SessionChat.Service, yield* Layer.build(layer))

      const asked = yield* Effect.forkChild(
        Effect.tap(chat.rewind(S, "c1:10"), () => Effect.sync(() => order.push("answered"))),
      )

      const rewindId = yield* Deferred.await(handed)
      yield* chat.report(S, 2, "pi", { rewound: { rewindId, failure: null } })
      yield* Fiber.join(asked)

      assert.deepStrictEqual(order, ["opened", "asked process 2 to go back", "answered"])

      const again = yield* Effect.forkChild(Effect.flip(chat.rewind(S, "c1:10")))
      yield* Effect.yieldNow
      const refusedId = yield* Deferred.await(handedAgain)
      yield* chat.report(S, 2, "pi", { rewound: { rewindId: refusedId, failure: "on hold" } })
      assert.include((yield* Fiber.join(again)).message, "on hold")
    }).pipe(Effect.scoped),
  )
})
