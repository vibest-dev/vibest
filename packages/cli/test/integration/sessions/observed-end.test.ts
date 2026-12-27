import { assert, describe } from "@effect/vitest"
import { idleSession, inboxWithStatus, runWorking, test } from "@vibest/cli/fakes/sessions-helpers"
import { exitedAt, executionStateOf } from "@vibest/core/database/rows"
import { PULLING_CLAUDE } from "@vibest/core/fakes/harnesses"
import { replyOf, eventsOf, until, writeEnd, yieldToIo } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { Harnesses } from "@vibest/core/harness/registry"
import { Inbox } from "@vibest/core/inbox"
import { Delivery } from "@vibest/core/session/delivery"
import { executionEndFrom } from "@vibest/core/session/replies"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Clock, Effect, Fiber, type Schema } from "effect"
import { SqlClient } from "effect/sql"

const executionComplete = (reply: string, executionId?: number, interrupted = false) =>
  JSON.stringify({ type: "execution.end", reply, executionId, ...(interrupted && { interrupted }) })

const acceptedBody = (body: Schema.JsonObject) => JSON.stringify({ type: "accepted", ...body })

const typedBody = (text: string) => JSON.stringify({ type: "input", text })

const STARTED = JSON.stringify({ type: "started" })

const ownEnd = (end: Schema.JsonObject) => JSON.stringify({ type: "execution.end", own: true, ...end })

const repliesSince = (id: string, from: number) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ id: number; outcome: string | null; reply: string | null }>`SELECT id, outcome, reply FROM execution
      WHERE session_id = ${id} AND id >= ${from} ORDER BY id`.pipe(Effect.orDie),
  )

const ends = (id: string) =>
  eventsOf(id).pipe(
    Effect.map((rows) =>
      rows.flatMap((row) =>
        row.type === "session.execution.completed" ||
        row.type === "session.execution.failed" ||
        row.type === "session.execution.interrupted" ||
        row.type === "session.execution.unresolved"
          ? [row.data]
          : [],
      ),
    ),
  )

describe("observed execution end", () => {
  test(
    "an end reported by a pulling harness waits for its execution to be accepted",
    Effect.gen(function* () {
      const harnesses = yield* Harnesses.Service
      const pi = yield* harnesses.get("pulling-pi")
      const observed = yield* pi.executionEnd!({ type: "execution.end", reply: "done" })
      assert.isTrue(executionEndFrom(pi, observed!, 1).needsReady)
    }),
    { hooked: ["pi"] },
  )

  test(
    "an interrupted end from a closed terminal is the exit: the execution fails as the harness exited and the queued send fails",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, "claude")
      yield* sessions.send(id, "queued")
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* (yield* Integration.Service).executionEnd(
        { id, harness: "claude" },
        executionComplete("", undefined, true),
      )
      const row = (yield* sessionStore.getSession(id))!
      assert.strictEqual(executionStateOf(row), "failed")
      assert.isNotNull(exitedAt(row))
      assert.deepStrictEqual(
        (yield* inboxWithStatus(id, "failed")).map((r) => r.text),
        ["queued"],
      )
    }),
    { hooked: ["claude"] },
  )

  test(
    "an unkeyed end between a take and its accept closes nothing, and the accept opens the batch's own execution",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const inbox = yield* Inbox.Service
      const integration = yield* Integration.Service
      const { id, sessionStore, inboxStore, row } = yield* runWorking(yield* makeRepository, "pulling-claude")
      const who = { id, harness: "pulling-claude" as const, process: row.process?.id }
      const first = (yield* sessionStore.openExecution(id))!
      yield* integration.executionEnd(who, executionComplete("Turn 1 answer", first))
      yield* inboxStore.sendOnce(id, "Turn 2 question")
      const taken = (yield* inbox.take(id, row.process?.id))!
      yield* integration.executionEnd(who, executionComplete("Late unkeyed background note"))
      assert.isUndefined(yield* sessionStore.openExecution(id))
      const accepted = yield* integration.prompt(who, acceptedBody({ messageIds: taken.messageIds }))
      assert.deepStrictEqual(accepted, { executionId: first + 1 })
      yield* integration.executionEnd(who, executionComplete("Real Turn 2 answer", first + 1))
      assert.strictEqual(yield* replyOf(id), "Real Turn 2 answer")

      const [delivered] = yield* sql<{ status: string; execution: number }>`SELECT status,
          recipient_execution_id AS execution FROM inbox
        WHERE recipient_session_id = ${id} AND text = 'Turn 2 question'`

      assert.deepStrictEqual(delivered, { status: "delivered", execution: first + 1 })
    }),
    { hooked: ["pi", "pulling-claude"], harnesses: [PULLING_CLAUDE] },
  )

  test(
    "a prompt typed while a turn runs and one typed when idle each open their execution and take nothing: a pending row stays pending",
    Effect.gen(function* () {
      const integration = yield* Integration.Service
      const { id, sessionStore, inboxStore, row } = yield* runWorking(yield* makeRepository, "pulling-claude")
      const who = { id, harness: "pulling-claude" as const, process: row.process?.id }
      yield* inboxStore.sendOnce(id, "WAITING")
      yield* integration.prompt(who, typedBody("typed while a turn runs"))
      yield* integration.executionEnd(who, executionComplete("Turn 1 answer", (yield* sessionStore.openExecution(id))!))
      assert.isDefined(yield* integration.prompt(who, typedBody("a typed question")))
      assert.deepStrictEqual(
        (yield* inboxStore.pendingInbox(id)).map((r) => r.text),
        ["WAITING"],
      )
    }),
    { hooked: ["pi", "pulling-claude"], harnesses: [PULLING_CLAUDE] },
  )

  test(
    "a prompt typed while a batch is claimed is its own execution, the batch's accept opens the next, and each keeps its reply",
    Effect.gen(function* () {
      const inbox = yield* Inbox.Service
      const integration = yield* Integration.Service
      const { id, sessionStore, inboxStore, row } = yield* runWorking(yield* makeRepository, "pulling-claude")
      const who = { id, harness: "pulling-claude" as const, process: row.process?.id }
      yield* integration.executionEnd(who, executionComplete("Turn 1 answer", (yield* sessionStore.openExecution(id))!))
      yield* inboxStore.sendOnce(id, "BATCH")
      const taken = (yield* inbox.take(id, row.process?.id))!
      yield* integration.prompt(who, typedBody("a typed question"))
      const typed = (yield* sessionStore.openExecution(id))!
      yield* integration.executionEnd(who, executionComplete("TYPED-ANSWER"))
      assert.isUndefined(yield* sessionStore.openExecution(id))
      const batch = (yield* integration.prompt(who, acceptedBody({ messageIds: taken.messageIds })))!.executionId
      assert.isAbove(batch, typed)
      yield* integration.executionEnd(who, executionComplete("BATCH-ANSWER", batch))
      assert.deepStrictEqual(yield* repliesSince(id, typed), [
        { id: typed, outcome: "completed", reply: "TYPED-ANSWER" },
        { id: batch, outcome: "completed", reply: "BATCH-ANSWER" },
      ])
      assert.strictEqual((yield* sessionStore.latestReply(id))?.text, "BATCH-ANSWER")
    }),
    { hooked: ["pi", "pulling-claude"], harnesses: [PULLING_CLAUDE] },
  )

  test(
    "a turn Claude starts by itself is its own execution, and its reply is the latest one; no message is sent when it ends, also when it fails",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const integration = yield* Integration.Service
      const { id, sessionStore, row } = yield* runWorking(yield* makeRepository, "pulling-claude")
      const who = { id, harness: "pulling-claude" as const, process: row.process?.id }
      const messages = Effect.map(sql<{ n: number }>`SELECT count(*) AS n FROM inbox`, (rows) => rows[0]?.n)
      const asked = (yield* sessionStore.openExecution(id))!
      yield* integration.executionEnd(who, executionComplete("waiting for the helper", asked))
      const before = yield* messages
      const own = (yield* integration.prompt(who, STARTED))!.executionId
      assert.isAbove(own, asked)
      assert.strictEqual(yield* sessionStore.openExecution(id), own)
      yield* integration.executionEnd(who, ownEnd({ reply: "the last word", executionId: own }))
      assert.strictEqual(yield* replyOf(id), "the last word")
      const failed = (yield* integration.prompt(who, STARTED))!.executionId
      yield* integration.executionEnd(who, ownEnd({ reply: "", failure: "error: an API error", executionId: failed }))
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "failed")
      assert.strictEqual(yield* messages, before)
    }),
    { hooked: ["pi", "pulling-claude"], harnesses: [PULLING_CLAUDE] },
  )

  test(
    "a refused batch retyped behind the person's own prompt is accepted after it and keeps its own reply",
    Effect.gen(function* () {
      const inbox = yield* Inbox.Service
      const integration = yield* Integration.Service
      const { id, sessionStore, inboxStore, row } = yield* runWorking(yield* makeRepository, "pulling-claude")
      const who = { id, harness: "pulling-claude" as const, process: row.process?.id }
      yield* integration.executionEnd(who, executionComplete("Turn 1 answer", (yield* sessionStore.openExecution(id))!))
      yield* inboxStore.sendOnce(id, "BATCH")
      const taken = (yield* inbox.take(id, row.process?.id))!
      yield* integration.prompt(who, acceptedBody({ messageIds: taken.messageIds, refused: true }))
      yield* integration.prompt(who, typedBody("an unrelated question"))
      const typed = (yield* sessionStore.openExecution(id))!
      yield* integration.executionEnd(who, executionComplete("UNRELATED-ANSWER"))
      const batch = (yield* integration.prompt(who, acceptedBody({ messageIds: taken.messageIds })))!.executionId
      yield* integration.executionEnd(who, executionComplete("BATCH-ANSWER", batch))
      assert.deepStrictEqual(yield* repliesSince(id, typed), [
        { id: typed, outcome: "completed", reply: "UNRELATED-ANSWER" },
        { id: batch, outcome: "completed", reply: "BATCH-ANSWER" },
      ])
    }),
    { hooked: ["pi", "pulling-claude"], harnesses: [PULLING_CLAUDE] },
  )

  test(
    "a refused pulled batch that falls back to typed input settles on its unkeyed interrupted end",
    Effect.gen(function* () {
      const inbox = yield* Inbox.Service
      const integration = yield* Integration.Service
      const { id, sessionStore, inboxStore, row } = yield* runWorking(yield* makeRepository, "pulling-claude")
      const who = { id, harness: "pulling-claude" as const, process: row.process?.id }
      yield* integration.executionEnd(who, executionComplete("Turn 1 answer", (yield* sessionStore.openExecution(id))!))
      yield* inboxStore.sendOnce(id, "Hold until stopped")
      yield* inbox.take(id, row.process?.id)
      yield* integration.prompt(who, typedBody("Hold until stopped"))
      yield* integration.executionEnd(who, executionComplete("", undefined, true))
      assert.isUndefined(yield* sessionStore.openExecution(id))
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "interrupted")
      assert.strictEqual(yield* replyOf(id), "")
    }),
    { hooked: ["pi", "pulling-claude"], harnesses: [PULLING_CLAUDE] },
  )

  test(
    "a finished execution's report does not change the successor, which its own report can still finish",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const { id, sessionStore, row } = yield* runWorking(yield* makeRepository, "claude")
      const integration = yield* Integration.Service
      const a = (yield* sessionStore.openExecution(id))!
      const who = { id, harness: "claude" as const, process: row.process?.id }

      const report = (execution: number, reply: string) =>
        JSON.stringify({ type: "execution.end", reply, executionId: execution })

      yield* integration.executionEnd(who, report(a, "reply A"))
      const b = (yield* sessionStore.startExecution(id, yield* Clock.currentTimeMillis)).execution
      yield* sessionStore.acceptExecution(id, b)
      yield* sessionStore.setStatus(id, "working")
      const before = yield* sessionStore.getSession(id)
      const facts = (yield* sql<{ n: number }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${id}`)[0]?.n
      yield* integration.executionEnd(who, report(a, "reply A"))
      yield* integration.executionEnd(
        { ...who, process: who.process! - 1 },
        JSON.stringify({ type: "execution.end", reply: "reply A" }),
      )
      assert.deepStrictEqual(yield* sessionStore.getSession(id), before)
      assert.strictEqual(
        (yield* sql<{ n: number }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${id}`)[0]?.n,
        facts,
      )
      assert.deepStrictEqual(yield* sessionStore.openExecution(id), b)
      yield* integration.executionEnd(who, report(b, "reply A"))
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
      assert.strictEqual(yield* replyOf(id), "reply A")
    }),
    { hooked: ["claude"] },
  )

  test(
    "a hook end is written while check holds the session lock",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository)
      const held = yield* herdr.hold("state", id)
      const checking = yield* Effect.forkChild(sessions.check(id))
      yield* held.reached
      const execution = (yield* sessionStore.openExecution(id))!
      yield* (yield* Integration.Service).executionEnd(
        { id, harness: "pi" },
        JSON.stringify({ type: "execution.end", reply: "done while locked", executionId: execution }),
      )
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
      assert.strictEqual(yield* replyOf(id), "done while locked")
      yield* held.release()
      yield* Fiber.join(checking)
      assert.lengthOf(yield* ends(id), 1)
    }),
    { hooked: ["pi"] },
  )

  test(
    "a message is delivered into the execution it was handed to, even when that execution ended before the delivery was recorded",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* idleSession(yield* makeRepository)
      const held = yield* herdr.hold("send", id)
      yield* sessions.send(id, "next")
      yield* held.reached
      const handed = yield* sessionStore.openExecution(id)
      yield* writeEnd(id, "pi", { type: "execution.end", reply: "done fast" })
      yield* held.release()

      const [row] = yield* until(
        sql<{ status: string; execution: number | null }>`SELECT status, recipient_execution_id AS execution FROM inbox
          WHERE recipient_session_id = ${id} AND text = 'next'`.pipe(Effect.orDie),
        (rows) => rows[0]?.status === "delivered",
      )

      assert.isDefined(handed)
      assert.strictEqual(row!.execution, handed)
    }),
    { hooked: ["pi"] },
  )

  test(
    "a forced archive closes the execution the user typed while it waited for the interrupt",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const delivery = yield* Delivery.Service
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository)
      yield* herdr.updateAgent(id, (agent) => ({ ...agent, status: "working" }))
      const held = yield* herdr.hold("send", id)
      const removing = yield* Effect.forkChild(sessions.archive(id))
      yield* held.reached
      yield* writeEnd(id, "pi", { type: "execution.end", reply: "", interrupted: true })
      yield* delivery.userPrompt(id, "typed during the archive")
      assert.isDefined(yield* sessionStore.openExecution(id))
      yield* held.release()
      yield* Fiber.join(removing)
      assert.isUndefined(yield* sessionStore.openExecution(id))
      assert.notStrictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
      yield* delivery.userPrompt(id, "typed after the archive")
      assert.isUndefined(yield* sessionStore.openExecution(id))
    }),
    { hooked: ["pi"] },
  )

  test(
    "an interrupt that loses to the execution end reports the execution finished and keeps its reply",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository)
      const held = yield* herdr.hold("send", id)
      const interrupting = yield* Effect.forkChild(sessions.interrupt(id))
      yield* held.reached
      yield* writeEnd(id, "pi", { type: "execution.end", reply: "finished first" })
      yield* herdr.endExecution(id)
      yield* held.release()
      const result = yield* Fiber.join(interrupting)
      assert.include(result.message, "finished its execution before the interrupt took effect")
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
      assert.strictEqual(yield* replyOf(id), "finished first")
    }),
    { hooked: ["pi"] },
  )

  test(
    "an interrupt whose runtime goes idle before the integration's aborted end arrives waits for and confirms the interrupt",
    Effect.gen(function* () {
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository)
      const execution = (yield* sessionStore.openExecution(id))!
      const interrupting = yield* Effect.forkChild(sessions.interrupt(id))
      yield* yieldToIo
      assert.isUndefined(interrupting.pollUnsafe())
      yield* (yield* Integration.Service).executionEnd(
        { id, harness: "pi" },
        JSON.stringify({ type: "execution.end", reply: "", interrupted: true, executionId: execution }),
      )
      const result = yield* Fiber.join(interrupting)
      assert.strictEqual(result.message, `${id} interrupted; its terminal, worktree and session are kept`)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "interrupted")
    }),
    { hooked: ["pi"] },
  )
})
