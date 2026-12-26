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
const told: Array<{ readonly type: string; readonly data: unknown }> = []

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
        getSession: (sessionId: string) => Effect.succeed({ sessionId }) as never,
      }),
      Layer.succeed(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size)),
      ),
    ),
  ),
)

const command: Extract<Request.Asked, { readonly type: "permission" }> = {
  type: "permission",
  toolName: "Bash",
  kind: "command",
  title: "npm test",
  detail: "npm test",
  facts: [],
  options: [
    { optionId: "allow", label: "Yes", effect: "allow" },
    { optionId: "always", label: "Yes, and always for npm", effect: "allow_always" },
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

const question: Extract<Request.Asked, { readonly type: "question" }> = {
  type: "question",
  questions: [{ question: "Which one?", options: [{ label: "A" }, { label: "B" }], multiple: false }],
}

const plan: Request.Asked = {
  type: "plan",
  plan: "# Plan",
  facts: ["Leaves plan mode"],
  options: [
    { optionId: "go", label: "Yes, go", effect: "allow" },
    { optionId: "keep", label: "No, keep planning", effect: "deny" },
  ],
}

const opened = (call: string, asked: Request.Asked, subagent?: string) =>
  Effect.gen(function* () {
    const service = yield* SessionRequests.Service
    told.length = 0
    const asking = yield* Effect.forkScoped(service.report(LEAD, asks(call, asked, subagent)))
    yield* Effect.yieldNow

    return { service, asking }
  })

describe("what a session's harness asks the person", () => {
  it.effect("a permission is listed on its own session until its answer reaches the one who asked", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("Bash", command, "Explore")
      const [permission] = yield* service.permissions(LEAD)
      const { id } = permission!

      assert.deepStrictEqual(permission, {
        id,
        action: "command",
        title: "npm test",
        detail: "npm test",
        facts: [],
        always: "Yes, and always for npm",
        subagent: "Explore",
      })
      assert.deepStrictEqual(yield* service.permissions(HELPER), [])
      assert.deepStrictEqual(yield* service.forms(LEAD), [])

      yield* service.decide(LEAD, id, { decision: "reject", message: "Use bun" })
      assert.deepStrictEqual(yield* Fiber.join(asking), {
        answered: '{"type":"option","optionId":"deny","text":"Use bun"}',
      })
      assert.deepStrictEqual(yield* service.permissions(LEAD), [])
      assert.deepStrictEqual(told, [
        { type: "permission.asked", data: { sessionId: LEAD, permission } },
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
      const options = command.options.filter(({ effect }) => effect !== "allow_always")
      const { service, asking } = yield* opened("Bash", { ...command, options })
      const [permission] = yield* service.permissions(LEAD)
      const { id, always } = permission!

      assert.isNull(always)
      assert.strictEqual(
        (yield* Effect.flip(service.decide(LEAD, id, { decision: "always" })))._tag,
        "PermissionNotFound",
      )
      yield* service.decide(LEAD, id, { decision: "once" })
      assert.deepStrictEqual(yield* Fiber.join(asking), { answered: '{"type":"option","optionId":"allow"}' })
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a question is a form with a field for each, and takes the choices and own words", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("AskUserQuestion", {
        type: "question",
        questions: [
          { ...question.questions[0]!, header: "Tool" },
          {
            question: "Where?",
            options: [{ label: "Mac", description: "14 or newer" }, { label: "Linux" }],
            multiple: true,
          },
        ],
      })

      const [form] = yield* service.forms(LEAD)
      const { id } = form!

      assert.deepStrictEqual(form, {
        id,
        title: "Questions",
        metadata: { kind: "question" },
        facts: [],
        fields: [
          {
            key: "q0",
            title: "Tool",
            description: "Which one?",
            custom: true,
            type: "string",
            options: [
              { value: "A", label: "A" },
              { value: "B", label: "B" },
            ],
          },
          {
            key: "q1",
            description: "Where?",
            custom: true,
            type: "multiselect",
            options: [
              { value: "Mac", label: "Mac", description: "14 or newer" },
              { value: "Linux", label: "Linux" },
            ],
          },
        ],
      })
      const answer = { q0: "neither", q1: ["Mac", "Linux"] }
      yield* service.fill(LEAD, id, answer)
      assert.deepStrictEqual(yield* Fiber.join(asking), {
        answered: '{"type":"choices","choices":[["neither"],["Mac","Linux"]]}',
      })
      assert.deepStrictEqual(told, [
        { type: "form.created", data: { sessionId: LEAD, form } },
        { type: "form.replied", data: { sessionId: LEAD, formId: id, answer } },
      ])
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a question that takes only its options refuses other words", () =>
    Effect.gen(function* () {
      const { service } = yield* opened("one", {
        ...question,
        questions: question.questions.map((each) => ({ ...each, ownWords: false })),
      })

      const { id } = (yield* service.forms(LEAD))[0]!

      assert.strictEqual((yield* Effect.flip(service.fill(LEAD, id, { q0: "C" })))._tag, "InvalidFormAnswer")
      yield* service.fill(LEAD, id, { q0: "B" })
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a plan is a form with the harness's own choices, and a no takes words", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("ExitPlanMode", plan)
      const [form] = yield* service.forms(LEAD)

      assert.deepStrictEqual(form, {
        id: form!.id,
        title: "Plan",
        description: "# Plan",
        metadata: { kind: "plan" },
        facts: ["Leaves plan mode"],
        fields: [
          {
            key: "choice",
            type: "string",
            required: true,
            options: [
              { value: "go", label: "Yes, go" },
              { value: "keep", label: "No, keep planning" },
            ],
          },
          { key: "message", type: "string", when: [{ key: "choice", op: "eq", value: "keep" }] },
        ],
      })
      yield* service.fill(LEAD, form!.id, { choice: "keep", message: "Smaller steps" })
      assert.deepStrictEqual(yield* Fiber.join(asking), {
        answered: '{"type":"option","optionId":"keep","text":"Smaller steps"}',
      })
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a cancelled plan is the harness's no, with the person's words", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("ExitPlanMode", plan)
      const { id } = (yield* service.forms(LEAD))[0]!

      yield* service.cancel(LEAD, id, "Smaller steps")
      assert.deepStrictEqual(yield* Fiber.join(asking), {
        answered: '{"type":"option","optionId":"keep","text":"Smaller steps"}',
      })
      assert.deepStrictEqual(told.at(-1), { type: "form.cancelled", data: { sessionId: LEAD, formId: id } })
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )

  it.effect("a form that the terminal answered closes without an answer, and the other one stays", () =>
    Effect.gen(function* () {
      const { service, asking } = yield* opened("one", question)
      yield* Effect.forkScoped(service.report(LEAD, asks("two", question)))
      yield* Effect.yieldNow
      const [first, second] = yield* service.forms(LEAD)
      assert.isUndefined(yield* service.report(LEAD, { call: "one" }))
      assert.isUndefined(yield* Fiber.join(asking))
      assert.deepStrictEqual(yield* service.forms(LEAD), [second!])
      assert.deepStrictEqual(told.at(-1), { type: "form.replied", data: { sessionId: LEAD, formId: first!.id } })
    }).pipe(Effect.scoped, Effect.provide(requests)),
  )
})
