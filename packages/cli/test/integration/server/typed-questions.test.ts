import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { withHeaders } from "@vibest/client/unix-http"
import { textFiles } from "@vibest/core/fakes/files"
import { AGY } from "@vibest/core/fakes/harnesses"
import { settled, until, untilVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { agy, grok } from "@vibest/plugin-harnesses"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

const native = agy(textFiles(() => undefined))

const options = {
  harnesses: [grok, { ...AGY, interrupt: native.interrupt, request: native.request! }],
  interruptIgnored: true,
}

const order = [
  { question: "What size?", options: ["Small", "Large"], is_multi_select: false },
  { question: "Which toppings?", options: ["Cheese", "Olives", "Peppers"], is_multi_select: true },
]

const dialog = (page: number, count: number) =>
  `Question 2/2: not part of the dialog\nQuestion\n────────────\n\nQuestion ${page}/${count}: ${order[page - 1]?.question}\n  enter Select · esc Skip`

const asking = Effect.fnUntraced(function* (harness: "grok" | "agy", count: number) {
  const repo = yield* makeRepository
  const { id, sessions, sessionStore } = yield* runWorking(repo, harness)
  const runtime = yield* FakeRuntime
  const terminal = (yield* runtime.terminalOf(id))!.id
  const api = yield* client
  const user = (yield* asCli(api, repo))["server.session"]
  const process = yield* sessionStore.currentProcessId(id)
  const questions = order.slice(0, count)

  const hook = (event: string, call = "order") =>
    withHeaders(
      api["server.hook"]["hook.request"]({
        params: { harness },
        payload: JSON.stringify(
          harness === "agy"
            ? {
                hookEventName: event,
                toolCall: { name: "ask_question", id: call, args: { questions } },
              }
            : {
                hook_event_name: event,
                toolName: "ask_user_question",
                toolUseId: call,
                toolInput: {
                  title: "Order",
                  questions: questions.map(({ question, options, is_multi_select }) => ({
                    prompt: question,
                    options: options.map((label) => ({ label })),
                    allow_multiple: is_multi_select,
                  })),
                },
              },
        ),
      }),
      sessionHeaders({ sessionId: id, process: String(process) }),
    )

  const listed = user["experimental.session.form.list"]({ params: { sessionId: id } }).pipe(
    Effect.map(({ data }) => data),
  )

  assert.isUndefined(yield* hook("PreToolUse"))
  const [form] = yield* until(listed, (forms) => forms.length === 1)
  assert.strictEqual(form!.metadata.kind, "question")
  assert.lengthOf(form!.fields, count)
  const params = { sessionId: id, formId: form!.id }

  const show = (status: "working" | "blocked" | "idle", screen = "") =>
    runtime.updateAgent(id, (agent) => ({ ...agent, status, screen }))

  yield* show("blocked", dialog(1, count))
  yield* sessions.check(id)
  const before = (yield* runtime.callsTo("send")).length

  const sent = Effect.map(runtime.callsTo("send"), (all) =>
    all.slice(before).filter((call) => call.terminal === terminal),
  )

  const keys = Effect.map(sent, (all) => all.flatMap(({ keys }) => (keys ? [keys] : [])))

  const presses = Effect.map(
    keys,
    (all) => all.filter((batch) => batch.includes("esc") || batch.includes("ctrl+c")).length,
  )

  const typed = Effect.map(sent, (all) => all.flatMap(({ text }) => text ?? []))

  const replyWith = (answer: Record<string, string | ReadonlyArray<string>>) =>
    user["experimental.session.form.reply"]({ params, payload: { answer } })

  const reply = replyWith({ q0: "Large", ...(count > 1 && { q1: ["Cheese", "Peppers"] }) })

  const agent = (yield* asSession(api, id))["server.session"]
  const unauthorized = agent["experimental.session.form.reply"]({ params, payload: { answer: { q0: "Small" } } })
  const cancel = user["experimental.session.form.cancel"]({ params, query: {} })
  const closed = until(listed, (forms) => forms.length === 0)

  return {
    id,
    hook,
    show,
    keys,
    presses,
    typed,
    listed,
    reply,
    replyWith,
    unauthorized,
    cancel,
    closed,
    sessions,
    sessionStore,
  }
})

for (const harness of ["grok", "agy"] as const) {
  for (const action of ["one", "several", "dismiss"] as const) {
    test(
      `S96 ${harness}: ${action} closes the whole dialog and stops the turn before any answer is typed`,
      Effect.gen(function* () {
        const count = action === "one" ? 1 : 2
        const q = yield* asking(harness, count)
        const answering = yield* Effect.forkChild(action === "dismiss" ? q.cancel : q.reply)
        yield* untilVirtual(q.presses, (n) => n === 1)
        const batch = harness === "grok" ? ["esc", "ctrl+c"] : count === 1 ? ["esc", "esc"] : ["esc", "esc", "esc"]
        assert.deepStrictEqual(yield* q.keys, [batch])

        if (harness === "agy") yield* q.hook("PostToolUse")
        yield* q.show("working")
        yield* TestClock.adjust("500 millis")
        assert.isEmpty(yield* q.typed)
        yield* q.show("idle", "⎿  Interrupted · What should Antigravity CLI do instead?")

        if (harness === "grok")
          yield* (yield* Integration.Service).executionEnd(
            { id: q.id, harness },
            JSON.stringify({ hook_event_name: "StopCancelled", cancelledBy: "user" }),
          )
        yield* untilVirtual(q.sessionStore.latestReply(q.id), (last) => last?.outcome === "interrupted")
        yield* Fiber.join(answering)
        yield* q.closed
        yield* q.sessions.check(q.id)

        if (action === "dismiss") {
          yield* settled
          assert.isEmpty(yield* q.typed)
        } else {
          assert.deepStrictEqual(yield* untilVirtual(q.typed, (all) => all.length > 0), [
            action === "one" ? "Large" : "What size? Large. Which toppings? Cheese, Peppers.",
          ])
        }

        assert.strictEqual(yield* q.presses, 1)
      }),
      options,
    )
  }

  test(
    `S96 ${harness}: typed words outside the choices are accepted and delivered`,
    Effect.gen(function* () {
      const q = yield* asking(harness, 1)
      const answering = yield* Effect.forkChild(q.replyWith({ q0: "On the receipt too." }))
      yield* untilVirtual(q.presses, (n) => n === 1)

      if (harness === "agy") yield* q.hook("PostToolUse")
      yield* q.show("idle", "⎿  Interrupted · What should Antigravity CLI do instead?")

      if (harness === "grok")
        yield* (yield* Integration.Service).executionEnd(
          { id: q.id, harness },
          JSON.stringify({ hook_event_name: "StopCancelled", cancelledBy: "user" }),
        )
      yield* untilVirtual(q.sessionStore.latestReply(q.id), (last) => last?.outcome === "interrupted")
      yield* Fiber.join(answering)
      yield* q.closed
      yield* q.sessions.check(q.id)
      assert.deepStrictEqual(yield* untilVirtual(q.typed, (all) => all.length > 0), ["On the receipt too."])
    }),
    options,
  )

  test(
    `S96 ${harness}: answering in the terminal ends only that call and the client cannot answer again`,
    Effect.gen(function* () {
      const q = yield* asking(harness, 1)
      assert.strictEqual(failureTag(yield* Effect.exit(q.unauthorized)), "Forbidden")
      yield* q.hook("PostToolUse", "other")
      assert.lengthOf(yield* q.listed, 1)
      yield* q.hook("PostToolUse")
      yield* q.closed
      assert.strictEqual(failureTag(yield* Effect.exit(q.reply)), "FormNotFound")
      assert.strictEqual(yield* q.presses, 0)
      assert.isEmpty(yield* q.typed)
    }),
    options,
  )
}

test(
  "S96 a choice steers ahead of a user message that was already waiting",
  Effect.gen(function* () {
    const q = yield* asking("grok", 1)
    yield* q.sessions.send(q.id, "for later")
    const answering = yield* Effect.forkChild(q.reply)
    yield* untilVirtual(q.presses, (n) => n === 1)
    assert.deepStrictEqual(yield* q.keys, [["esc", "ctrl+c"]])
    assert.isEmpty(yield* q.typed)
    yield* q.show("idle")
    yield* (yield* Integration.Service).executionEnd(
      { id: q.id, harness: "grok" },
      JSON.stringify({ hook_event_name: "StopCancelled", cancelledBy: "user" }),
    )
    yield* Fiber.join(answering)
    yield* q.sessions.check(q.id)
    assert.deepStrictEqual(yield* untilVirtual(q.typed, (all) => all.length > 0), ["Large\n\nfor later"])
  }),
  options,
)

test(
  "S96 a second question blocks the stop: the first stays retryable with its choices and cannot inherit a later stop",
  Effect.gen(function* () {
    const q = yield* asking("agy", 2)
    const [first] = yield* q.listed
    const answering = yield* Effect.forkChild(Effect.exit(q.reply))
    yield* untilVirtual(q.presses, (n) => n === 1)
    yield* q.hook("PostToolUse")
    yield* q.hook("PreToolUse", "second")
    yield* TestClock.adjust("11 seconds")
    assert.deepStrictEqual(yield* q.keys, [["esc", "esc", "esc"]])
    assert.strictEqual(failureTag(yield* Fiber.join(answering)), "InvalidFormAnswer")
    const open = yield* until(q.listed, (forms) => forms.length === 2)
    const original = open.find((form) => form.id === first!.id)
    assert.deepStrictEqual(
      original?.fields.map((field) => field.default),
      ["Large", ["Cheese", "Peppers"]],
    )
    assert.isEmpty(yield* q.typed)
    yield* q.hook("PostToolUse", "second")
    yield* q.show("idle")
    yield* q.sessionStore.closeExecution(q.id, (yield* q.sessionStore.openExecution(q.id))!, "interrupted")
    yield* q.closed
    yield* q.sessions.check(q.id)
    yield* settled
    assert.isEmpty(yield* q.typed)
  }),
  options,
)

test(
  "S96 no answer is typed if the turn finishes before its interrupt",
  Effect.gen(function* () {
    const q = yield* asking("grok", 1)
    const answering = yield* Effect.forkChild(Effect.exit(q.reply))
    yield* untilVirtual(q.presses, (n) => n === 1)
    yield* q.show("idle")
    yield* q.sessionStore.closeExecution(q.id, (yield* q.sessionStore.openExecution(q.id))!, "completed")
    assert.strictEqual(failureTag(yield* Fiber.join(answering)), "InvalidFormAnswer")
    yield* q.sessions.check(q.id)
    yield* settled
    assert.strictEqual(yield* q.presses, 1)
    assert.isEmpty(yield* q.typed)
  }),
  options,
)

test(
  "S96 agy: if the terminal is already on the last question, only that one is skipped",
  Effect.gen(function* () {
    const q = yield* asking("agy", 2)
    yield* q.show("blocked", dialog(2, 2))
    const dismissing = yield* Effect.forkChild(q.cancel)
    yield* untilVirtual(q.presses, (n) => n === 1)
    assert.deepStrictEqual(yield* q.keys, [["esc", "esc"]])
    yield* q.show("idle", "⎿  Interrupted · What should Antigravity CLI do instead?")
    yield* untilVirtual(q.sessionStore.latestReply(q.id), (last) => last?.outcome === "interrupted")
    yield* Fiber.join(dismissing)
    assert.isEmpty(yield* q.typed)
  }),
  options,
)

for (const end of ["refused", "completed", "interrupted", "exited"] as const) {
  test(
    `S96 no question stays after ${end}`,
    Effect.gen(function* () {
      const q = yield* asking(end === "exited" ? "agy" : "grok", 1)

      if (end === "refused") yield* q.hook("PostToolUseFailure")
      else if (end === "exited") yield* q.sessionStore.endProcess(q.id, "exited")
      else yield* q.sessionStore.closeExecution(q.id, (yield* q.sessionStore.openExecution(q.id))!, end)
      yield* q.closed
      assert.strictEqual(yield* q.presses, 0)
      assert.isEmpty(yield* q.typed)
    }),
    options,
  )
}
