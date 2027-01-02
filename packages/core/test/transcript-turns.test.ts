import { assert, describe, it } from "@effect/vitest"
import { databaseWithBusAndSql, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { PI } from "@vibest/core/fakes/harnesses"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { openMessages } from "@vibest/core/fakes/transcript"
import { Harness as HarnessHost } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import type { LoadedHarness } from "@vibest/core/plugin/domains"
import { Attachments } from "@vibest/core/session/attachments"
import { detailOf, noticeEnvelope, withAttachments } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { withTask } from "@vibest/core/session/system-prompt"
import { Transcript } from "@vibest/core/session/transcript"
import { withIdles } from "@vibest/core/session/transcript-turns"
import { Attention } from "@vibest/schema/attention"
import { Environment } from "@vibest/schema/environment"
import { Harness } from "@vibest/schema/harness"
import { Layout } from "@vibest/schema/layout"
import { formatDelivery, Session } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect"
import { TestClock } from "effect/testing"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

const record: Array<Omit<T.Read, "id">> = []

const disk = { hasRecord: true }

const pi: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("pi"),
  transcript: {
    file: () => Effect.succeed("/record"),
    version: () => Effect.sync(() => record.length),
    open: openMessages((_file, key) => record.map((message, n) => ({ ...message, id: T.refAt(key, n) }))),
  },
}

const attachments = Attachments.layer.pipe(
  Layer.provide([
    FileSystem.layerNoop({
      readFile: (path) =>
        path === "/vibest/ses/files/2/shot.png" ? Effect.succeed(new Uint8Array([1, 2, 3])) : Effect.die(path),
    }),
    Path.layer,
    Layer.succeed(Layout, { sessionFolder: () => "/vibest/ses" } as never),
  ]),
)

const layer = Transcript.layer.pipe(
  Layer.provideMerge(databaseWithBusAndSql(memorySqlOnly)),
  Layer.provide([
    FileSystem.layerNoop({ exists: () => Effect.sync(() => disk.hasRecord) }),
    Path.layer,
    Layer.mock(Harnesses.Service, { all: [pi], find: () => pi }),
    Layer.mock(HarnessHost.Service, {}),
    attachments,
    ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home/u" })),
  ]),
)

const text = (value: string): T.Part => ({ type: "text", text: value })

const command = (toolCallId: string, failed = false): T.Part =>
  T.toolResult(T.toolCall({ ref: toolCallId, toolCallId, toolName: "bash", kind: "command", title: "" }), { failed })

const edit = (toolCallId: string, added: number, removed: number): T.Part => ({
  type: "data-vibest-edit",
  data: { toolCallId, path: "/work/src/a.ts", added, removed },
})

const say = (role: "user" | "assistant", time: number, ...parts: ReadonlyArray<T.Part>) =>
  record.push({ role, metadata: { harness: "pi", time }, parts: [...parts] })

const given = (time: number, shown: string, whole: string, ...messageIds: ReadonlyArray<number>) =>
  record.push({ role: "user", metadata: { harness: "pi", time }, parts: [text(shown)], given: whole, messageIds })

const start = Effect.gen(function* () {
  record.length = 0
  const store = yield* SessionStore.Service
  const inbox = yield* InboxStore.Service
  const transcript = yield* Transcript.Service
  yield* TestClock.setTime(100_000)
  yield* store.insertSession(session(S, { harnessSessionId: "c1" }), yield* projectOf("r"), {
    cwd: "/work",
    task: "Fix the test",
  })
  const { execution } = yield* store.startExecution(S, 100_000)
  yield* store.acceptExecution(S, execution)

  const send = (value: string, sender?: Parameters<typeof inbox.sendOnce>[2]) =>
    Effect.map(inbox.sendOnce(S, value, sender), (sent) => sent!.row!)

  const deliver = (ids: ReadonlyArray<number>, to = execution) =>
    inbox.setInboxStatus(S, ids, "delivered", "pending", to)

  const list = (query: Partial<Transcript.ListQuery> = {}) =>
    Effect.map(transcript.list(S, { limit: 50, ...query }), ({ data, cursor }) => ({
      messages: data.toReversed(),
      cursor,
    }))

  return { store, inbox, transcript, list, execution, send, deliver }
})

type Listed = Pick<T.MessagePage, "cursor"> & { readonly messages: ReadonlyArray<T.Message> }

const textsOf = (message: T.Message) =>
  message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join()

const saidIn = ({ messages }: Listed) => messages.filter(({ role }) => role !== "system")

const idlesIn = ({ messages }: Listed) =>
  messages.flatMap(({ parts }) => parts.flatMap((part) => (part.type === "data-vibest-idle" ? [part.data] : [])))

const turnsIn = (listed: Listed) => saidIn(listed).map(({ metadata }) => metadata.executionId)

const delivered = (listed: Listed) =>
  saidIn(listed).map(({ metadata }) =>
    metadata.delivered?.map(({ messageId, sender, text: value }) => [messageId, sender?.type, value]),
  )

describe("Transcript turns", () => {
  it.effect(
    "a message says which turn it belongs to, and one of its own ends a turn and says what it did; previous reads the whole last turn again, also when it only ended",
    () =>
      Effect.gen(function* () {
        const { store, inbox, list, execution: first, send, deliver } = yield* start
        const task = (yield* inbox.untakenTask(S))!
        const steer = yield* send("Also the docs", { type: "vibest" })
        yield* deliver([task.id, steer.id])

        say("user", 100_500, text("You are general.\n\n# Task\n\nFix the test"))
        say("assistant", 101_000, command("t1", true), edit("t2", 1, 1), command("t3"))
        say("user", 150_000, text(`Steer: arrived while you worked.\n\n${steer.text}`))
        say("assistant", 151_000, edit("t4", 2, 0), text("Done."))
        yield* TestClock.setTime(200_000)
        yield* store.closeExecution(S, first, "failed", { failure: { message: "usage limit" } })

        say("user", 299_000, text("Now the README"))
        const { execution: second } = yield* store.startExecution(S, 300_000)
        say("assistant", 301_000, text("On it."))

        const page = yield* list()
        assert.deepStrictEqual(
          page.messages.map((message) => [message.metadata.executionId, textsOf(message)]),
          [
            [first, "You are general.\n\n# Task\n\nFix the test"],
            [first, ""],
            [first, `Steer: arrived while you worked.\n\n${steer.text}`],
            [first, "Done."],
            [first, ""],
            [second, "Now the README"],
            [second, "On it."],
          ],
        )
        assert.deepStrictEqual(delivered(page), [
          [[task.id, undefined, "Fix the test"]],
          undefined,
          [[steer.id, "vibest", "Also the docs"]],
          undefined,
          undefined,
          undefined,
        ])
        assert.deepStrictEqual(page.messages[4], {
          id: `idle:${first}`,
          role: "system",
          metadata: { harness: "pi", executionId: first, time: 200_000 },
          parts: [
            {
              type: "data-vibest-idle",
              data: {
                outcome: "failed",
                error: { message: "usage limit" },
                allocatedAt: 100_000,
                endedAt: 200_000,
                files: [{ path: "src/a.ts", added: 3, removed: 1 }],
                commands: { total: 2, failed: 1 },
              },
            },
          ],
        })

        const look = Effect.suspend(() => list({ cursor: page.cursor.previous }))
        assert.deepStrictEqual(yield* look, { messages: [], cursor: page.cursor })

        yield* TestClock.setTime(310_000)
        yield* store.closeExecution(S, second, "interrupted")
        const newer = yield* look
        assert.deepStrictEqual(saidIn(newer), page.messages.slice(-2))
        assert.deepStrictEqual(idlesIn(newer), [
          {
            outcome: "interrupted",
            allocatedAt: 300_000,
            endedAt: 310_000,
            files: [],
            commands: { total: 0, failed: 0 },
          },
        ])

        say("assistant", 302_000, command("t5", true))
        say("user", 305_000, text("!git status"), command("t6"))
        const stopped = yield* list()
        assert.deepStrictEqual(idlesIn(stopped).at(-1)?.commands, { total: 1, failed: 0 })
        assert.isUndefined(stopped.messages.at(-1)?.metadata.executionId)
      }).pipe(Effect.provide(layer)),
  )

  it("a resend leaves out failed turns only from the turn it replaced", () => {
    const said = (executionId: number): T.Read => ({
      id: T.refAt("key", executionId),
      role: "user",
      metadata: { harness: "pi", executionId },
      parts: [],
    })

    const turn = (executionId: number, outcome: "completed" | "failed", resent: number | null = null) => ({
      executionId,
      allocatedAt: 0,
      endedAt: 0,
      outcome,
      failure: null,
      resent,
    })

    const messages = [said(1), said(4)]

    const idles = (replaced: number) =>
      withIdles(messages, messages, [
        turn(1, "completed"),
        turn(2, "failed"),
        turn(3, "completed"),
        turn(4, "completed", replaced),
      ])
        .filter((message) => message.role === "system")
        .map((message) => message.metadata.executionId)

    assert.deepStrictEqual(idles(3), [1, 2, 4])
    assert.deepStrictEqual(idles(2), [1, 4])
  })

  it.effect("a command that failed, which leaves no message, ends with its reason, after the turn before it", () =>
    Effect.gen(function* () {
      const { store, list, execution: first } = yield* start
      say("user", 100_500, text("Fix the test"))
      say("assistant", 101_000, text("Done."))
      yield* TestClock.setTime(110_000)
      yield* store.closeExecution(S, first, "completed")
      const { execution: compact } = yield* store.startExecution(S, 120_000)
      yield* store.acceptExecution(S, compact)

      const before = yield* list()
      yield* TestClock.setTime(121_000)
      const message = "Nothing to compact (session too small)"
      yield* store.closeExecution(S, compact, "failed", { failure: { message } })
      const after = yield* list({ cursor: before.cursor.previous })
      assert.deepStrictEqual(after.messages, [
        ...before.messages,
        {
          id: `idle:${compact}`,
          role: "system",
          metadata: { harness: "pi", executionId: compact, time: 121_000 },
          parts: [
            {
              type: "data-vibest-idle",
              data: {
                outcome: "failed",
                error: { message },
                allocatedAt: 120_000,
                endedAt: 121_000,
                files: [],
                commands: { total: 0, failed: 0 },
              },
            },
          ],
        },
      ])

      const { execution: next } = yield* store.startExecution(S, 130_000)
      say("user", 130_500, text("Then push"))
      say("assistant", 131_000, text("Pushed."))
      const whole = yield* list()
      assert.deepStrictEqual(whole.messages.slice(0, 4), after.messages)
      assert.deepStrictEqual(turnsIn(whole), [first, first, next, next])

      const last = yield* list({ limit: 2 })
      assert.deepStrictEqual(last.messages, whole.messages.slice(-2))
      assert.deepStrictEqual((yield* list({ cursor: last.cursor.next })).messages, after.messages)
    }).pipe(Effect.provide(layer)),
  )

  it.effect("the conversation lacks a message the running turn was handed until its record has it", () =>
    Effect.gen(function* () {
      const { inbox, transcript, send, deliver } = yield* start
      const task = (yield* inbox.untakenTask(S))!
      const steer = yield* send("Also the docs")
      yield* deliver([task.id, steer.id])
      const lacks = transcript.lacks(S, [task.id, steer.id])

      disk.hasRecord = false
      assert.deepStrictEqual(yield* lacks, [task.id, steer.id])
      disk.hasRecord = true
      say("user", 100_500, text("Fix the test"))
      say("assistant", 101_000, command("t1"))
      assert.deepStrictEqual(yield* lacks, [steer.id])
      say("user", 150_000, text("Also the docs"))
      assert.deepStrictEqual(yield* lacks, [])
    }).pipe(Effect.ensuring(Effect.sync(() => (disk.hasRecord = true))), Effect.provide(layer)),
  )

  it.effect(
    "a turn that ends in the second it began has its messages, though their time is rounded up past its end",
    () =>
      Effect.gen(function* () {
        const { store, inbox, list, execution, deliver } = yield* start
        const task = (yield* inbox.untakenTask(S))!
        yield* deliver([task.id])
        say("user", 100_999, text("You are general.\n\n# Task\n\nFix the test"))
        say("assistant", 100_999, text("Done."))
        yield* TestClock.setTime(100_611)
        yield* store.closeExecution(S, execution, "completed")

        const page = yield* list()
        assert.deepStrictEqual(delivered(page), [[[task.id, undefined, "Fix the test"]], undefined])
        assert.deepStrictEqual(turnsIn(page), [execution, execution])

        const { execution: second } = yield* store.startExecution(S, 105_000)
        say("user", 105_999, text("Go on"))
        assert.deepStrictEqual(turnsIn(yield* list({ cursor: page.cursor.previous })), [execution, execution, second])
      }).pipe(Effect.provide(layer)),
  )

  it.effect("a file one of whose edits has no counts has none in the sum of its turn; the others keep theirs", () =>
    Effect.gen(function* () {
      const { store, list, execution } = yield* start

      const wrote = (path: string, counts: Omit<T.FileCounts, "path"> = {}): T.Part => ({
        type: "data-vibest-edit",
        data: { path, ...counts },
      })

      say("user", 100_500, text("Write three files"))
      say("assistant", 101_000, wrote("new.md", { added: 3, removed: 0 }), wrote("old.md"), edit("t3", 1, 2))
      say("assistant", 102_000, wrote("old.md", { added: 1, removed: 1 }), wrote("new.md", { added: 1, removed: 0 }))
      yield* TestClock.setTime(103_000)
      yield* store.closeExecution(S, execution, "completed")

      assert.deepStrictEqual(idlesIn(yield* list())[0]?.files, [
        { path: "new.md", added: 4, removed: 0 },
        { path: "old.md" },
        { path: "src/a.ts", added: 1, removed: 2 },
      ])
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a page that begins or ends inside a long turn tells all the turn did", () =>
    Effect.gen(function* () {
      const { store, list, execution: first } = yield* start

      const work = (from: number) => {
        for (let i = 0; i < 20; i++) {
          say("user", from + i * 100, text(`Steer ${i}`))
          say("assistant", from + i * 100 + 50, edit(`t${from}-${i}`, 1, 0))
        }
      }

      work(100_500)
      yield* TestClock.setTime(200_000)
      yield* store.closeExecution(S, first, "completed")
      yield* store.startExecution(S, 300_000)
      work(300_500)

      const whole = yield* list({ limit: 100 })
      assert.lengthOf(whole.messages, 81)
      const [idle] = idlesIn(whole)
      assert.deepStrictEqual(idle?.files, [{ path: "src/a.ts", added: 20, removed: 0 }])

      const last = yield* list({ limit: 10 })
      assert.deepStrictEqual(last.messages, whole.messages.slice(-10))
      assert.strictEqual(last.cursor.previous, whole.cursor.previous)

      const between = yield* list({ limit: 35, cursor: last.cursor.next })
      assert.deepStrictEqual(between.messages, whole.messages.slice(36, 71))
      assert.deepStrictEqual(idlesIn(between), [idle])
      assert.isUndefined(between.cursor.previous)

      const older = yield* list({ limit: 10, cursor: between.cursor.next })
      assert.deepStrictEqual(older.messages, whole.messages.slice(26, 36))
      const full = yield* list({ limit: 41, cursor: last.cursor.next })
      assert.deepStrictEqual(full.messages, whole.messages.slice(30, 71))
      const beside = yield* list({ limit: 30, cursor: last.cursor.next })
      assert.deepStrictEqual(beside.messages, whole.messages.slice(41, 71), "an end stays with its last message")
      const rest = yield* list({ limit: 2, cursor: beside.cursor.next })
      assert.deepStrictEqual(rest.messages, whole.messages.slice(39, 41))
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a step stays in its own turn when the next one follows at once, also on a page that begins there", () =>
    Effect.gen(function* () {
      const { store, list, execution: first } = yield* start
      say("user", 100_500, text("One"))
      say("assistant", 195_000, command("t1"))
      yield* TestClock.setTime(200_000)
      yield* store.closeExecution(S, first, "completed")
      const { execution: second } = yield* store.startExecution(S, 200_010)
      say("user", 200_100, text("Two"))
      say("assistant", 201_000, text("Done."))

      assert.deepStrictEqual(turnsIn(yield* list({ limit: 2 })), [second, second])

      yield* TestClock.setTime(210_000)
      yield* store.closeExecution(S, second, "completed")
      yield* store.startExecution(S, 300_000)
      say("assistant", 299_000, text("Between two turns"))

      const whole = yield* list()
      assert.deepStrictEqual(turnsIn(whole), [first, first, second, second, undefined])
      assert.deepStrictEqual(
        idlesIn(whole).map(({ commands }) => commands.total),
        [1, 0],
      )
    }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "the prompt shows what vibest delivered with it: messages given together, one whose prompt is only its header, and one behind a line that announces it",
    () =>
      Effect.gen(function* () {
        const { list, send, deliver } = yield* start
        const run = yield* send("Run it")
        const push = yield* send("Then push")
        const built = yield* send("The build finished\nin 3 minutes", { type: "plugin", plugin: "reminder" })
        const late = yield* send("A note", { type: "vibest" })
        yield* deliver([run.id, push.id, built.id, late.id])

        say("user", 100_500, text("Run it\n\nThen push"))
        given(101_000, "Message from Vibest · reminder", `Steer: arrived while you worked.\n\n${built.text}`)
        say("user", 102_000, text("vibest: you have new messages [abc123]"))

        assert.deepStrictEqual(delivered(yield* list()), [
          [
            [run.id, undefined, "Run it"],
            [push.id, undefined, "Then push"],
          ],
          [[built.id, "plugin", "The build finished\nin 3 minutes"]],
          [[late.id, "vibest", "A note"]],
        ])
      }).pipe(Effect.provide(layer)),
  )

  it.effect("a command of the person is delivered in the message with its text, beside what was sent meanwhile", () =>
    Effect.gen(function* () {
      const { list, send, deliver } = yield* start
      const command = yield* send("/again")
      const steer = yield* send("/usr/bin/env is missing")
      yield* deliver([command.id, steer.id])

      say("user", 100_500, text("Take one step"))
      say("user", 101_000, text("/usr/bin/env is missing"))

      assert.deepStrictEqual(delivered(yield* list()), [
        [[command.id, undefined, "/again"]],
        [[steer.id, undefined, "/usr/bin/env is missing"]],
      ])
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a steer that no tool call took begins the next turn, also on a page that starts there", () =>
    Effect.gen(function* () {
      const { store, inbox, list, execution, deliver } = yield* start
      const steer = (yield* inbox.sendOnce(S, "Then push", { type: "user" }, undefined, "steer"))!.row!

      say("user", 100_500, text("Fix the test"))
      yield* deliver([steer.id])
      yield* TestClock.setTime(200_000)
      say("assistant", 199_000, text("Done."))
      yield* store.closeExecution(S, execution, "completed")
      yield* TestClock.setTime(200_100)
      const { execution: next } = yield* store.startExecution(S, 200_100)

      for (const written of [199_990, 200_200]) {
        record.length = 2
        given(written, "Message from User\nThen push", `Steer: arrived while you worked.\n\n${steer.text}`, steer.id)
        say("assistant", 201_000, text("Pushed."))

        const page = yield* list()
        assert.deepStrictEqual(turnsIn(page), [execution, execution, next, next])
        assert.deepStrictEqual(delivered(page)[2], [[steer.id, undefined, "Then push"]])

        const again = yield* list({ cursor: page.cursor.previous?.replace(/@.*/, "") })
        assert.deepStrictEqual(delivered(again), [[[steer.id, undefined, "Then push"]], undefined])
      }
    }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "a steer delivered to the next execution keeps its turn and reply there even when written just before the previous turn's end reached vibestd",
    () =>
      Effect.gen(function* () {
        const { store, inbox, transcript, list, execution: first, deliver } = yield* start
        const steer = (yield* inbox.sendOnce(S, "Stop at plant 3", { type: "user" }, undefined, "steer"))!.row!

        say("user", 100_500, text("Write a long answer"))
        say("assistant", 101_000, text("1. plant 1"))
        yield* TestClock.setTime(200_100)
        yield* store.closeExecution(S, first, "interrupted")
        yield* TestClock.setTime(200_300)
        const { execution: second } = yield* store.startExecution(S, 200_300)
        yield* deliver([steer.id], second)

        given(
          200_030,
          "Message from User\n\nSteer: arrived while you worked.\n\nStop at plant 3",
          "Message from User\n\nSteer: arrived while you worked.\n\nStop at plant 3",
          steer.id,
        )
        say("assistant", 200_090, text('Understood: "Stop at plant 3"'))
        yield* TestClock.setTime(200_600)
        yield* store.closeExecution(S, second, "completed")

        const page = yield* list()
        assert.deepStrictEqual(turnsIn(page), [first, first, second, second])
        assert.deepStrictEqual(delivered(page)[2], [[steer.id, undefined, "Stop at plant 3"]])
        assert.deepStrictEqual(
          page.messages.map((m) => m.id),
          [
            page.messages[0]!.id,
            page.messages[1]!.id,
            `idle:${first}`,
            page.messages[3]!.id,
            page.messages[4]!.id,
            `idle:${second}`,
          ],
        )

        const prompt = yield* transcript.get(S, page.messages[3]!.id)
        const answer = yield* transcript.get(S, page.messages[4]!.id)
        assert.strictEqual(prompt.metadata.executionId, second)
        assert.strictEqual(answer.metadata.executionId, second)
      }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "delivered recognises two short user steers and a mixed user-and-agent batch in one prompt when context carries only what the submitted text lacks",
    () =>
      Effect.gen(function* () {
        const { store, transcript, list, send, deliver } = yield* start
        const W = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
        yield* store.insertSession(session(W, { agent: "worker", name: "Stock" }), yield* projectOf("r"), {
          cwd: "/work",
          task: "Stock",
        })
        const one = yield* send("Switch to Sunday pickup")
        const two = yield* send("Keep the blue pots")
        const three = yield* send("Close at six")
        const four = yield* send("Lock the back door")

        const worker = yield* send("Checked the stock", {
          type: "session",
          environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
          sessionId: W,
          agent: "worker",
          title: "Stock",
        })

        yield* deliver([one.id, two.id, worker.id, three.id, four.id])

        const header = formatDelivery(detailOf([worker]))
        assert.strictEqual(header, `Message from @Worker · Stock (${W})`)

        given(
          100_500,
          ["Message from User\nSwitch to Sunday pickup", header, "Message from User\nKeep the blue pots"].join("\n\n"),
          `Steer: arrived while you worked.\n\n${worker.text}`,
        )
        given(
          101_000,
          "Message from User\nClose at six\n\nMessage from User\nLock the back door",
          "Steer: arrived while you worked.",
        )

        const page = yield* list()
        assert.deepStrictEqual(delivered(page), [
          [
            [one.id, undefined, "Switch to Sunday pickup"],
            [worker.id, "session", "Checked the stock"],
            [two.id, undefined, "Keep the blue pots"],
          ],
          [
            [three.id, undefined, "Close at six"],
            [four.id, undefined, "Lock the back door"],
          ],
        ])
        assert.deepStrictEqual(yield* transcript.get(S, page.messages[0]!.id), page.messages[0])
        assert.deepStrictEqual(yield* transcript.get(S, page.messages[1]!.id), page.messages[1])
      }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "two steers from the same agent in one execution keep their own message when the second prompt is read alone",
    () =>
      Effect.gen(function* () {
        const { store, transcript, list, send, deliver } = yield* start
        const W = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
        yield* store.insertSession(session(W, { agent: "worker", name: "Stock" }), yield* projectOf("r"), {
          cwd: "/work",
          task: "Stock",
        })

        const sender = {
          type: "session" as const,
          environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
          sessionId: W,
          agent: "worker",
          title: "Stock",
        }

        const started = yield* send("Started", sender)
        const finished = yield* send("Finished", sender)
        yield* deliver([started.id, finished.id])

        const header = formatDelivery(detailOf([started]))
        assert.strictEqual(header, `Message from @Worker · Stock (${W})`)
        assert.strictEqual(formatDelivery(detailOf([finished])), header)

        given(100_500, header, `Steer: arrived while you worked.\n\n${started.text}`)
        given(101_000, header, `Steer: arrived while you worked.\n\n${finished.text}`)

        const page = yield* list()
        assert.deepStrictEqual(delivered(page), [
          [[started.id, "session", "Started"]],
          [[finished.id, "session", "Finished"]],
        ])
        assert.deepStrictEqual(yield* transcript.get(S, page.messages[1]!.id), page.messages[1])
      }).pipe(Effect.provide(layer)),
  )

  it.effect("the same words in two turns: each message is its own delivery, in a list, a refresh and alone", () =>
    Effect.gen(function* () {
      const { store, inbox, transcript, list, execution, deliver } = yield* start

      const steered = Effect.map(
        inbox.sendOnce(S, "continue", { type: "user" }, undefined, "steer"),
        (sent) => sent!.row!.id,
      )

      const idsIn = (listed: Listed) =>
        saidIn(listed).flatMap(({ metadata }) => metadata.delivered?.map(({ messageId }) => messageId) ?? [])

      say("user", 100_500, text("Fix the test"))
      const first = yield* steered
      yield* deliver([first])
      say("user", 110_000, text("continue"))
      say("assistant", 111_000, text("Going on."))
      yield* TestClock.setTime(200_000)
      yield* store.closeExecution(S, execution, "completed")
      const second = yield* steered
      const { execution: next } = yield* store.startExecution(S, 200_100)
      yield* deliver([second], next)
      say("user", 200_500, text("continue"))
      say("assistant", 201_000, text("Done."))

      const page = yield* list()
      assert.deepStrictEqual(idsIn(page), [first, second])

      const refreshed = yield* list({ cursor: page.cursor.previous?.replace(/@.*/, "") })
      assert.deepStrictEqual(idsIn(refreshed), [second])
      assert.deepStrictEqual(yield* transcript.get(S, refreshed.messages[0]!.id), refreshed.messages[0])
    }).pipe(Effect.provide(layer)),
  )

  it.effect("chat shows only the delivered texts for old file notices and inline batches with a waiting count", () =>
    Effect.gen(function* () {
      const { list, send, deliver } = yield* start
      const old = yield* send("Old message", { type: "vibest" })
      const next = yield* send("Current message", { type: "vibest" })
      yield* deliver([old.id, next.id])
      say("user", 100_500, text("3 queued messages were written to /scratchpad/inbox.md so you can review them"))
      say("user", 101_000, text(next.text + "\n\n3 more messages wait."))
      assert.deepStrictEqual(delivered(yield* list()), [
        [[old.id, "vibest", "Old message"]],
        [[next.id, "vibest", "Current message"]],
      ])
    }).pipe(Effect.provide(layer)),
  )

  it.effect("an answer to an attention item is told without the item's id, which the agent still gets", () =>
    Effect.gen(function* () {
      const { inbox, list, deliver } = yield* start

      const item = {
        attentionId: Attention.ID.make("att_2ad8a2c4f001AAAAAAAAAAAAAA"),
        summary: "Which wait should the shop use?",
      }

      const answered = (yield* inbox.sendOnce(S, "25 s", { type: "user" }, undefined, undefined, item))!.row!
      const told = `Re: "${item.summary}"\n25 s`
      assert.strictEqual(answered.text, `Re: ${item.attentionId} "${item.summary}"\n25 s`)
      yield* deliver([answered.id])
      say("user", 101_000, text(answered.text))
      assert.deepStrictEqual(delivered(yield* list()), [[[answered.id, undefined, told]]])
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a file the person sent is named with their message, and only the message alone has its content", () =>
    Effect.gen(function* () {
      const { transcript, list, send, deliver } = yield* start
      const sent = withAttachments("What is wrong here?", ["/vibest/ses/files/2/shot.png"])
      const row = yield* send(sent)

      yield* deliver([row.id])
      say("user", 100_500, text(sent))

      const shown = (url: string) => [
        {
          messageId: row.id,
          text: "What is wrong here?",
          files: [
            {
              type: "file" as const,
              mediaType: "image/png",
              filename: "shot.png",
              url,
              providerMetadata: { vibest: { ref: "file:2/shot.png", size: 0 } },
            },
          ],
        },
      ]

      const [listed] = (yield* list()).messages
      assert.deepStrictEqual(listed!.metadata.delivered, shown(""))
      const read = yield* transcript.get(S, listed!.id)
      assert.deepStrictEqual(read, {
        ...listed!,
        metadata: { ...listed!.metadata, delivered: shown("data:image/png;base64,AQID") },
      })

      const { delivered: _, ...metadata } = listed!.metadata
      const parts = shown("data:image/png;base64,AQID")[0]!.files
      assert.deepStrictEqual(yield* transcript.get(S, listed!.id, "file:2/shot.png"), { ...listed!, metadata, parts })
    }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "a record that is not found is said once a turn of its conversation has ended, not in the first turn nor after /new",
    () =>
      Effect.gen(function* () {
        const { store, list, execution } = yield* start
        disk.hasRecord = false
        const told = Effect.map(list(), ({ messages }) => messages.flatMap((m) => m.parts))
        assert.deepStrictEqual(yield* told, [])

        yield* TestClock.setTime(200_000)
        yield* store.closeExecution(S, execution, "completed")
        assert.deepStrictEqual(yield* told, [
          T.notice(
            "unsupported",
            "Vibest did not find the record of this conversation on the computer where the agent runs",
          ),
        ])

        yield* TestClock.setTime(300_000)
        yield* store.noteConversation(S, "c2")
        assert.deepStrictEqual(yield* told, [])
      }).pipe(Effect.ensuring(Effect.sync(() => (disk.hasRecord = true))), Effect.provide(layer)),
  )

  it.effect("a photo and a handoff show the same on the newest page and on an older one", () =>
    Effect.gen(function* () {
      const { store, inbox, list, execution, send, deliver } = yield* start
      yield* deliver([(yield* inbox.untakenTask(S))!.id])
      const input = withTask("You are general.", noticeEnvelope("This session was handed over to you."))
      yield* store.switchCarrier(S, { harness: "pi", runtime: "herdr", actor: { type: "user" } }, input, "handed off")
      const [handoff] = yield* inbox.pendingInbox(S)
      const asked = withAttachments("What is wrong here?", ["/vibest/ses/files/3/shot.png"])
      const photo = yield* send(asked)
      yield* deliver([handoff!.id, photo.id])
      say("user", 100_500, text(input))
      say("assistant", 100_600, text("Ready."))
      say("user", 100_700, text(asked))
      say("assistant", 100_800, text("A brace is missing."))
      yield* TestClock.setTime(200_000)
      yield* store.closeExecution(S, execution, "completed")
      yield* store.startExecution(S, 300_000)
      say("user", 300_500, text("Now the docs"))
      say("assistant", 301_000, text("On it."))

      const whole = yield* list()

      const told = whole.messages.flatMap(({ metadata }) =>
        (metadata.delivered ?? []).map(({ messageId, text: value, files }) => [
          messageId,
          value,
          files?.map(({ filename }) => filename),
        ]),
      )

      assert.deepStrictEqual(told, [
        [handoff!.id, "This session was handed over to you.", undefined],
        [photo.id, "What is wrong here?", ["shot.png"]],
      ])

      const newest = yield* list({ limit: 2 })
      assert.deepStrictEqual(newest.messages, whole.messages.slice(-2))
      const older = yield* list({ limit: 5, cursor: newest.cursor.next })
      assert.deepStrictEqual(older.messages, whole.messages.slice(0, 5))
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a handoff to a harness that gets its instructions in the prompt shows as the handoff alone", () =>
    Effect.gen(function* () {
      const { store, inbox, list, deliver } = yield* start
      yield* deliver([(yield* inbox.untakenTask(S))!.id])
      const input = withTask("You are general.", noticeEnvelope("This session was handed over to you."))
      yield* store.switchCarrier(S, { harness: "pi", runtime: "herdr", actor: { type: "user" } }, input, "handed off")
      const [handoff] = yield* inbox.pendingInbox(S)
      yield* deliver([handoff!.id])
      say("user", 100_500, text(input))

      assert.deepStrictEqual(delivered(yield* list()), [
        [[handoff!.id, "vibest", "This session was handed over to you."]],
      ])
    }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "delivered keeps delivery order when a steer goes ahead of a queued message, by text, by message ids and when spilled",
    () =>
      Effect.gen(function* () {
        const { store, inbox, list, execution: first, send, deliver } = yield* start
        yield* deliver([(yield* inbox.untakenTask(S))!.id])
        say("user", 100_500, text("Fix the test"))
        say("assistant", 101_000, text("Where?"))
        yield* TestClock.setTime(110_000)
        yield* store.closeExecution(S, first, "interrupted")

        const steer = (value: string) =>
          Effect.map(inbox.sendOnce(S, value, { type: "user" }, undefined, "steer"), (sent) => sent!.row!)

        const queued = yield* send("On the receipt too.")
        const answer = yield* steer("At the checkout")
        const { execution: second } = yield* store.startExecution(S, 120_000)
        yield* deliver([queued.id, answer.id], second)
        say("user", 120_500, text("At the checkout\n\nOn the receipt too."))
        say("assistant", 121_000, text("Noted."))
        yield* TestClock.setTime(130_000)
        yield* store.closeExecution(S, second, "completed")

        const queuedTwo = yield* send("After that, push.")
        const steerTwo = yield* steer("Check the price first.")
        const { execution: third } = yield* store.startExecution(S, 140_000)
        yield* deliver([queuedTwo.id, steerTwo.id], third)
        given(
          140_500,
          "Check the price first.\n\nAfter that, push.",
          "Check the price first.\n\nAfter that, push.",
          steerTwo.id,
          queuedTwo.id,
        )
        say("assistant", 141_000, text("Checked."))
        yield* TestClock.setTime(150_000)
        yield* store.closeExecution(S, third, "completed")

        const queuedThree = yield* send("Second note")
        const steerThree = yield* steer("First answer")
        const { execution: fourth } = yield* store.startExecution(S, 160_000)
        yield* deliver([queuedThree.id, steerThree.id], fourth)
        say("user", 160_500, text("vibest: you have new messages [abc123]"))

        assert.deepStrictEqual(delivered(yield* list()), [
          [[1, undefined, "Fix the test"]],
          undefined,
          [
            [answer.id, undefined, "At the checkout"],
            [queued.id, undefined, "On the receipt too."],
          ],
          undefined,
          [
            [steerTwo.id, undefined, "Check the price first."],
            [queuedTwo.id, undefined, "After that, push."],
          ],
          undefined,
          [
            [steerThree.id, undefined, "First answer"],
            [queuedThree.id, undefined, "Second note"],
          ],
        ])
      }).pipe(Effect.provide(layer)),
  )

  it.effect("a command the person refused is not counted as run or failed", () =>
    Effect.gen(function* () {
      const { store, list, execution } = yield* start

      const denied = (toolCallId: string, reason?: string): T.Part =>
        T.toolResult(
          T.toolCall({
            ref: toolCallId,
            toolCallId,
            toolName: "Bash",
            kind: "command",
            title: "Make the build folder",
          }),
          { failed: false, denied: { reason } },
        )

      say("user", 100_500, text("Set up the build"))
      say(
        "assistant",
        101_000,
        denied("t1", "Skip build folder for now."),
        denied("t2"),
        text("Okay, I will skip the build folder for now."),
      )
      yield* TestClock.setTime(102_000)
      yield* store.closeExecution(S, execution, "completed")

      assert.deepStrictEqual(idlesIn(yield* list())[0]?.commands, { total: 0, failed: 0 })

      const { execution: second } = yield* store.startExecution(S, 110_000)
      say("user", 110_500, text("Run it"))
      say("assistant", 111_000, denied("t3", "Not that one"), command("t4", true))
      yield* TestClock.setTime(112_000)
      yield* store.closeExecution(S, second, "completed")

      assert.deepStrictEqual(idlesIn(yield* list())[1]?.commands, { total: 1, failed: 1 })
    }).pipe(Effect.provide(layer)),
  )
})
