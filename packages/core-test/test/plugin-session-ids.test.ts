import { assert, it } from "@effect/vitest"
import { testLayer } from "@vibest/cli/fakes/session"
import { Plugin, SessionSendFailed } from "@vibest/plugin/builtin"
import { Session as PublicSession } from "@vibest/schema"
import { Effect } from "effect"

const missingId = PublicSession.Id.make("ses_0123456789abABCDEFGHIJKLMN")

it.effect(
  "a builtin plugin's send and sentIn treat a qualified id as no local session, without reading the store",
  () =>
    Effect.gen(function* () {
      const id = `mb/${missingId}`
      const seen: Array<unknown> = []
      const reads: Array<string> = []

      const layer = testLayer({
        plugins: [
          Plugin.define({
            id: "builtin-probe",
            effect: ({ session }) =>
              Effect.gen(function* () {
                seen.push(yield* session.send(id, { text: "hi" }).pipe(Effect.flip, Effect.orDie))
                seen.push(yield* session.sentIn(id, 1))
              }),
          }),
        ],
        sessionStore: (store) => ({
          ...store,
          sessionIdentity: (key) => {
            reads.push(key)

            return store.sessionIdentity(key)
          },
        }),
      })

      yield* Effect.void.pipe(Effect.provide(layer))

      assert.instanceOf(seen[0], SessionSendFailed)
      assert.strictEqual((seen[0] as SessionSendFailed).message, `no session ${id}`)
      assert.strictEqual(seen[1], 0)
      assert.isEmpty(reads)
    }),
)
