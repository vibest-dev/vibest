import { assert, describe, it } from "@effect/vitest"
import { WebLogin } from "@vibest/server/web-login"
import { Effect, Layer, Option } from "effect"
import { SecureRandom } from "effect/crypto"
import { TestClock } from "effect/testing"

const counting = () => {
  let draws = 0

  return SecureRandom.make((size) => new Uint8Array(size).fill(++draws))
}

const login = WebLogin.layer.pipe(Layer.provide(Layer.sync(SecureRandom.SecureRandom, counting)))

const ticketOf = (url: string) => /ticket=([0-9a-f]+)/.exec(url)?.[1] ?? ""

describe("the web login", () => {
  it.effect("a ticket opens one sign-in, once", () =>
    Effect.gen(function* () {
      const web = yield* WebLogin.Service
      yield* web.listen("http://127.0.0.1:4100")

      const url = yield* web.open("/web/p/prj_1/files/artifacts/x.md")
      assert.match(url, /^http:\/\/127\.0\.0\.1:4100\/web\/enter\?ticket=[0-9a-f]{64}&next=%2Fweb%2Fp%2Fprj_1/)

      const cookie = yield* web.enter(ticketOf(url))
      assert.isTrue(Option.isSome(cookie))
      assert.isTrue(web.admits(Option.getOrUndefined(cookie)))
      assert.isTrue(Option.isNone(yield* web.enter(ticketOf(url))))
      assert.isFalse(web.admits("0".repeat(64)))
      assert.isFalse(web.admits(undefined))
    }).pipe(Effect.provide(login)),
  )

  it.effect("a ticket expires after 60 seconds", () =>
    Effect.gen(function* () {
      const web = yield* WebLogin.Service
      yield* web.listen("http://127.0.0.1:4100")

      const late = yield* web.open("/web/")
      const inTime = yield* web.open("/web/")
      yield* TestClock.adjust(WebLogin.TICKET_MS - 1)
      assert.isTrue(Option.isSome(yield* web.enter(ticketOf(inTime))))
      yield* TestClock.adjust(1)
      assert.isTrue(Option.isNone(yield* web.enter(ticketOf(late))))
    }).pipe(Effect.provide(login)),
  )
})
