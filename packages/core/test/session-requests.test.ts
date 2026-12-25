import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { testIdentity } from "@vibest/core/fakes/db"
import { SessionLive } from "@vibest/core/session/live"
import { SessionRequests } from "@vibest/core/session/requests"
import { SessionStore } from "@vibest/core/session/store"
import type { Harness } from "@vibest/plugin/builtin"
import type { Request } from "@vibest/schema/request"
import { Session } from "@vibest/schema/session"
import { Effect, Fiber, Layer } from "effect"
import { SecureRandom } from "effect/crypto"

const LEAD = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")
const HELPER = Session.Id.make("ses_ffffffffffff0bbbbbbbbbbbbb")
const changes: Array<string> = []

const requests = SessionRequests.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      SessionLive.layer,
      Layer.mock(Bus.Service, {
        publish: ((...[, { sessionId }]: [unknown, { sessionId: string }]) =>
          Effect.sync(() => void changes.push(sessionId))) as never,
      }),
      Layer.mock(SessionStore.Service, {
        environmentId: testIdentity.id,
        getSession: (sessionId: string) => Effect.succeed({ sessionId }) as never,
      }),
      Layer.succeed(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size)),
      ),
    ),
  ),
)

const command: Request.Asked = {
  type: "permission",
  toolName: "Bash",
  kind: "command",
  title: "npm test",
  detail: "npm test",
  facts: [],
  options: [
    { optionId: "allow", label: "Yes", effect: "allow" },
    { optionId: "deny", label: "No", effect: "deny" },
  ],
}

const asks = (call: string, asked: Request.Asked, subagent?: string): Harness.HarnessRequest => ({
  call,
  asks: {
    asked,
    ...(subagent !== undefined && { subagent }),
    answer: (answer) => ({ answered: JSON.stringify(answer) }),
  },
})

const question: Request.Asked = {
  type: "question",
  questions: [{ question: "Which one?", options: [{ label: "A" }, { label: "B" }], multiple: false }],
}

describe("what a session's harness asks the person", () => {
  it.effect("each request is listed on its own session until its answer reaches the one who asked", () =>
    Effect.gen(function* () {
      const service = yield* SessionRequests.Service
      changes.length = 0
      const first = yield* Effect.forkScoped(service.report(LEAD, asks("Bash", command)))
      const second = yield* Effect.forkScoped(service.report(LEAD, asks("AskUserQuestion", question, "Explore")))
      yield* Effect.yieldNow

      const open = yield* service.list(LEAD)
      assert.deepStrictEqual(
        open.map(({ subagent, asked }) => [subagent, asked]),
        [
          [undefined, command],
          ["Explore", question],
        ],
      )
      assert.deepStrictEqual(yield* service.list(HELPER), [])

      yield* service.reply(LEAD, open[0]!.requestId, { type: "option", optionId: "deny", text: "Use bun" })
      yield* service.reply(LEAD, open[1]!.requestId, { type: "choices", choices: [["B"]] })
      assert.deepStrictEqual(yield* Fiber.join(first), {
        answered: '{"type":"option","optionId":"deny","text":"Use bun"}',
      })
      assert.deepStrictEqual(yield* Fiber.join(second), { answered: '{"type":"choices","choices":[["B"]]}' })
      assert.deepStrictEqual(yield* service.list(LEAD), [])
      assert.deepStrictEqual(changes, [LEAD, LEAD, LEAD, LEAD])
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("an answer the request does not offer, or for a request that is closed, is refused", () =>
    Effect.gen(function* () {
      const service = yield* SessionRequests.Service
      const asking = yield* Effect.forkScoped(service.report(LEAD, asks("Bash", command)))
      yield* Effect.yieldNow
      const { requestId } = (yield* service.list(LEAD))[0]!
      const reply = (answer: Request.Answer) => Effect.flip(service.reply(LEAD, requestId, answer))

      assert.strictEqual((yield* reply({ type: "option", optionId: "always" }))._tag, "RequestNotOpen")
      assert.strictEqual((yield* reply({ type: "choices", choices: [["Yes"]] }))._tag, "RequestNotOpen")
      yield* service.reply(LEAD, requestId, { type: "option", optionId: "allow" })
      yield* Fiber.join(asking)
      assert.strictEqual((yield* reply({ type: "option", optionId: "allow" }))._tag, "RequestNotOpen")
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a question that takes only its options refuses other words", () =>
    Effect.gen(function* () {
      const service = yield* SessionRequests.Service
      const strict = { ...question, questions: question.questions.map((each) => ({ ...each, ownWords: false })) }
      yield* Effect.forkScoped(service.report(LEAD, asks("one", strict)))
      yield* Effect.yieldNow
      const { requestId } = (yield* service.list(LEAD))[0]!
      const reply = (choice: string) => service.reply(LEAD, requestId, { type: "choices", choices: [[choice]] })

      assert.strictEqual((yield* Effect.flip(reply("C")))._tag, "RequestNotOpen")
      yield* reply("B")
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a request that the terminal answered closes without an answer, and the other one stays", () =>
    Effect.gen(function* () {
      const service = yield* SessionRequests.Service
      const first = yield* Effect.forkScoped(service.report(LEAD, asks("one", question)))
      yield* Effect.forkScoped(service.report(LEAD, asks("two", question)))
      yield* Effect.yieldNow
      const [, second] = yield* service.list(LEAD)
      assert.isUndefined(yield* service.report(LEAD, { call: "one" }))
      assert.isUndefined(yield* Fiber.join(first))
      assert.deepStrictEqual(yield* service.list(LEAD), [second!])
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )
})
