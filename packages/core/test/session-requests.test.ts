import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { testIdentity } from "@vibest/core/fakes/db"
import { SessionLive } from "@vibest/core/session/live"
import { SessionRequests } from "@vibest/core/session/requests"
import { SessionStore } from "@vibest/core/session/store"
import type { Harness } from "@vibest/plugin/builtin"
import type { Form } from "@vibest/schema/form"
import type { Permission } from "@vibest/schema/permission"
import { Session } from "@vibest/schema/session"
import { Effect, Fiber, Layer } from "effect"
import { SecureRandom } from "effect/crypto"

const LEAD = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")
const HELPER = Session.Id.make("ses_ffffffffffff0bbbbbbbbbbbbb")
const told: Array<{ readonly type: string; readonly data: unknown }> = []

const run = { scheduled: false }

const requests = SessionRequests.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      SessionLive.layer,
      Layer.mock(Bus.Service, {
        publish: (({ type }: { type: string }, data: { sessionId: string }) =>
          Effect.sync(() => void told.push({ type, data }))) as never,
      }),
      Layer.mock(SessionStore.Service, {
        environmentId: testIdentity.id,
        unattended: () => Effect.sync(() => (run.scheduled ? { request: "aut:auto_1:1", execution: 1 } : undefined)),
        getSession: (sessionId: string) => Effect.succeed({ sessionId }) as never,
      }),
      Layer.succeed(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size)),
      ),
    ),
  ),
)

const answers = {
  answer: (answer: Permission.Reply | Form.Answer) => ({ answered: JSON.stringify(answer) }),
  cancelled: (message: string | undefined) => ({ cancelled: message ?? null }),
}

const permission = {
  action: "command",
  title: "npm test",
  detail: "npm test",
  facts: [],
  always: "Yes, and always for npm",
}

const command: Harness.HarnessAsks = {
  type: "permission",
  toolName: "Bash",
  subject: "npm test",
  permission,
  answer: answers.answer,
}

const A_OR_B = [
  { value: "a", label: "A" },
  { value: "b", label: "B" },
]

const asksFor = (fields: ReadonlyArray<Form.Field>): Harness.HarnessAsks => ({
  type: "form",
  form: { title: "Questions", metadata: { kind: "question" }, facts: [], fields },
  ...answers,
})

const question = asksFor([{ key: "q0", type: "string", options: A_OR_B, custom: true }])

const opened = (call: string, asks: Harness.HarnessAsks) =>
  Effect.gen(function* () {
    const service = yield* SessionRequests.Service
    told.length = 0
    const asking = yield* Effect.forkScoped(service.report(LEAD, { call, asks }))
    yield* Effect.yieldNow

    return { service, asking }
  })

const oneForm = Effect.gen(function* () {
  const [form] = yield* (yield* SessionRequests.Service).forms(LEAD)

  return form!
})

describe("what a session's harness asks the person", () => {
  it.effect("in a scheduled execution a question is refused with words and never listed", () =>
    Effect.gen(function* () {
      const service = yield* SessionRequests.Service
      told.length = 0
      run.scheduled = true
      const permitted = yield* service.report(LEAD, { call: "c1", asks: command })
      const formed = yield* service.report(LEAD, { call: "c2", asks: question })
      run.scheduled = false

      assert.deepStrictEqual(permitted, {
        answered: JSON.stringify({ decision: "reject", message: SessionRequests.NOBODY_HERE }),
      })
      assert.deepStrictEqual(formed, { cancelled: SessionRequests.NOBODY_HERE })
      assert.deepStrictEqual(told, [])
    }).pipe(Effect.provide(requests)),
  )

  it.effect("a permission is listed on its own session until its answer reaches the one who asked", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("Bash", command)
      const [listed] = yield* service.permissions(LEAD)
      const { id } = listed!

      assert.deepStrictEqual(listed, { id, ...permission })
      assert.deepStrictEqual(yield* service.permissions(HELPER), [])
      assert.deepStrictEqual(yield* service.forms(LEAD), [])

      yield* service.decide(LEAD, id, { decision: "reject", message: "Use bun" })
      assert.deepStrictEqual(yield* Fiber.join(asking), { answered: '{"decision":"reject","message":"Use bun"}' })
      assert.deepStrictEqual(yield* service.permissions(LEAD), [])
      assert.deepStrictEqual(told, [
        { type: "permission.asked", data: { sessionId: LEAD, permission: listed } },
        { type: "permission.replied", data: { sessionId: LEAD, requestId: id, reply: "reject" } },
      ])
      assert.strictEqual(
        (yield* Effect.flip(service.decide(LEAD, id, { decision: "once" })))._tag,
        "PermissionNotFound",
      )
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("always is refused where the harness does not offer it, and the permission stays open", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("Bash", { ...command, permission: { ...permission, always: null } })
      const { id } = (yield* service.permissions(LEAD))[0]!

      assert.strictEqual(
        (yield* Effect.flip(service.decide(LEAD, id, { decision: "always" })))._tag,
        "PermissionNotFound",
      )
      yield* service.decide(LEAD, id, { decision: "once" })
      assert.deepStrictEqual(yield* Fiber.join(asking), { answered: '{"decision":"once"}' })
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a form is listed until it is answered, and everyone hears the answer", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("AskUserQuestion", question)
      const form = yield* oneForm
      const answer = { q0: "neither" }

      yield* service.fill(LEAD, form.id, answer)
      assert.deepStrictEqual(yield* Fiber.join(asking), { answered: '{"q0":"neither"}' })
      assert.deepStrictEqual(yield* service.forms(LEAD), [])
      assert.deepStrictEqual(told, [
        { type: "form.created", data: { sessionId: LEAD, form } },
        { type: "form.replied", data: { sessionId: LEAD, formId: form.id, answer } },
      ])
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("an answer that does not fit the fields is refused, and the form stays open", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened(
        "one",
        asksFor([
          { key: "choice", type: "string", required: true, options: A_OR_B },
          { key: "words", type: "string", when: [{ key: "choice", op: "eq", value: "b" }] },
          { key: "many", type: "multiselect", options: A_OR_B },
        ]),
      )

      const { id } = yield* oneForm

      const refused: ReadonlyArray<Form.Answer> = [
        {},
        { choice: "A" },
        { choice: ["a"] },
        { choice: "a", words: "only with b" },
        { choice: "a", many: "a" },
        { choice: "a", many: ["c"] },
        { choice: "a", other: "x" },
      ]

      for (const answer of refused)
        assert.strictEqual((yield* Effect.flip(service.fill(LEAD, id, answer)))._tag, "InvalidFormAnswer")

      yield* service.fill(LEAD, id, { choice: "b", words: "because", many: ["a", "b"] })
      assert.deepStrictEqual(yield* Fiber.join(asking), {
        answered: '{"choice":"b","words":"because","many":["a","b"]}',
      })
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a declined form tells the harness so, with the person's words", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("AskUserQuestion", question)
      const { id } = yield* oneForm

      yield* service.cancel(LEAD, id, "Smaller steps")
      assert.deepStrictEqual(yield* Fiber.join(asking), { cancelled: "Smaller steps" })
      assert.deepStrictEqual(told.at(-1), { type: "form.cancelled", data: { sessionId: LEAD, formId: id } })
      assert.strictEqual((yield* Effect.flip(service.cancel(LEAD, id)))._tag, "FormNotFound")
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a refused question is cancelled and a later reply cannot change its closing event", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("one", question)
      const { id } = yield* oneForm
      yield* service.report(LEAD, { call: "one", asks: null })
      assert.strictEqual((yield* Effect.flip(service.fill(LEAD, id, { q0: "a" })))._tag, "FormNotFound")
      assert.isUndefined(yield* Fiber.join(asking))
      assert.deepStrictEqual(told.at(-1), { type: "form.cancelled", data: { sessionId: LEAD, formId: id } })
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a form that the terminal answered closes without an answer, and the other one stays", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("one", question)
      yield* Effect.forkScoped(service.report(LEAD, { call: "two", asks: question }))
      yield* Effect.yieldNow
      const [first, second] = yield* service.forms(LEAD)
      assert.isUndefined(yield* service.report(LEAD, { call: "one" }))
      assert.isUndefined(yield* Fiber.join(asking))
      assert.deepStrictEqual(yield* service.forms(LEAD), [second!])
      assert.deepStrictEqual(told.at(-1), { type: "form.replied", data: { sessionId: LEAD, formId: first!.id } })
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )
})
