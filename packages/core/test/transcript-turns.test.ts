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
import { noticeEnvelope, withAttachments } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { withTask } from "@vibest/core/session/system-prompt"
import { Transcript } from "@vibest/core/session/transcript"
import { Attention } from "@vibest/schema/attention"
import { Harness } from "@vibest/schema/harness"
import { Layout } from "@vibest/schema/layout"
import { Session } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect"
import { TestClock } from "effect/testing"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

const record: Array<Omit<T.Read, "id">> = []

const disk = { hasRecord: true }

const unread: LoadedHarness = { ...PI, id: Harness.Id.make("pi") }

const pi: LoadedHarness = {
  ...unread,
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

const layerWith = (harness: LoadedHarness) =>
  Transcript.layer.pipe(
    Layer.provideMerge(databaseWithBusAndSql(memorySqlOnly)),
    Layer.provide([
      FileSystem.layerNoop({ exists: () => Effect.sync(() => disk.hasRecord) }),
      Layer.mock(Harnesses.Service, { all: [harness], find: () => harness }),
      Layer.mock(HarnessHost.Service, {}),
      attachments,
      ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home/u" })),
    ]),
  )

const layer = layerWith(pi)

const text = (value: string): T.Part => ({ type: "text", text: value })

const command = (toolCallId: string, failed = false): T.Part =>
  T.toolResult(T.toolCall({ ref: toolCallId, toolCallId, toolName: "bash", kind: "command", title: "" }), { failed })

const edit = (toolCallId: string, added: number, removed: number): T.Part => ({
  type: "data-vibest-edit",
  data: { toolCallId, path: "/work/src/a.ts", added, removed },
})

const say = (role: "user" | "assistant", time: number, ...parts: ReadonlyArray<T.Part>) =>
  record.push({ role, metadata: { harness: "pi", time }, parts: [...parts] })

const given = (time: number, shown: string, whole: string) =>
  record.push({ role: "user", metadata: { harness: "pi", time }, parts: [text(shown)], given: whole })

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

  return { store, inbox, transcript, execution, send, deliver }
})

const textsOf = (message: T.Message) =>
  message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join()

const delivered = (page: Transcript.Page) =>
  page.messages.map(({ metadata }) =>
    metadata.delivered?.map(({ messageId, sender, text: value }) => [messageId, sender?.type, value]),
  )

describe("Transcript turns", () => {
  it.effect(
    "a page says which turn each message belongs to and what each turn did; after answers the whole last turn again, also when it only ended",
    () =>
      Effect.gen(function* () {
        const { store, inbox, transcript, execution: first, send, deliver } = yield* start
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

        const page = yield* transcript.page(S, { limit: 50 })
        assert.deepStrictEqual(
          page.messages.map((message) => [message.metadata.executionId, textsOf(message)]),
          [
            [first, "You are general.\n\n# Task\n\nFix the test"],
            [first, ""],
            [first, `Steer: arrived while you worked.\n\n${steer.text}`],
            [first, "Done."],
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
        assert.deepStrictEqual(page.turns, [
          {
            executionId: first,
            allocatedAt: 100_000,
            endedAt: 200_000,
            outcome: "failed",
            failure: "usage limit",
            files: [{ path: "src/a.ts", added: 3, removed: 1 }],
            commands: { total: 2, failed: 1 },
          },
          {
            executionId: second,
            allocatedAt: 300_000,
            endedAt: null,
            outcome: null,
            failure: null,
            files: [],
            commands: { total: 0, failed: 0 },
          },
        ])

        const look = Effect.suspend(() => transcript.page(S, { after: page.cursor.after!, limit: 50 }))

        assert.deepStrictEqual(yield* look, {
          messages: [],
          turns: [],
          ends: new Set<string>(),
          waiting: [],
          cursor: { before: null, after: page.cursor.after },
          replaced: false,
        })

        yield* TestClock.setTime(310_000)
        yield* store.closeExecution(S, second, "interrupted")
        const newer = yield* look
        assert.isFalse(newer.replaced)
        assert.deepStrictEqual(newer.messages, page.messages.slice(-2))
        assert.deepStrictEqual(newer.turns, [{ ...page.turns![1]!, endedAt: 310_000, outcome: "interrupted" }])

        say("assistant", 302_000, command("t5", true))
        say("user", 305_000, text("!git status"), command("t6"))
        const stopped = yield* transcript.page(S, { limit: 50 })
        assert.deepStrictEqual(stopped.turns?.at(-1)?.commands, { total: 1, failed: 0 })
        assert.isUndefined(stopped.messages.at(-1)?.metadata.executionId)
      }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "a turn that ends in the second it began has its messages, though their time is rounded up past its end",
    () =>
      Effect.gen(function* () {
        const { store, inbox, transcript, execution, deliver } = yield* start
        const task = (yield* inbox.untakenTask(S))!
        yield* deliver([task.id])
        say("user", 100_999, text("You are general.\n\n# Task\n\nFix the test"))
        say("assistant", 100_999, text("Done."))
        yield* TestClock.setTime(100_611)
        yield* store.closeExecution(S, execution, "completed")

        const page = yield* transcript.page(S, { limit: 50 })
        assert.deepStrictEqual(delivered(page), [[[task.id, undefined, "Fix the test"]], undefined])
        assert.deepStrictEqual(
          page.messages.map(({ metadata }) => metadata.executionId),
          [execution, execution],
        )

        const { execution: second } = yield* store.startExecution(S, 105_000)
        say("user", 105_999, text("Go on"))
        const newer = yield* transcript.page(S, { after: page.cursor.after!, limit: 50 })
        assert.deepStrictEqual(
          newer.messages.map(({ metadata }) => metadata.executionId),
          [execution, execution, second],
        )
      }).pipe(Effect.provide(layer)),
  )

  it.effect("a page that begins or ends inside a long turn tells all the turn did", () =>
    Effect.gen(function* () {
      const { store, transcript, execution: first } = yield* start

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

      const whole = yield* transcript.page(S, { limit: 100 })
      assert.lengthOf(whole.messages, 80)
      assert.deepStrictEqual(
        whole.turns?.map(({ files }) => files),
        [[{ path: "src/a.ts", added: 20, removed: 0 }], [{ path: "src/a.ts", added: 20, removed: 0 }]],
      )

      const last = yield* transcript.page(S, { limit: 10 })
      assert.deepStrictEqual(last.messages, whole.messages.slice(-10))
      assert.deepStrictEqual(last.turns, whole.turns?.slice(-1))
      assert.strictEqual(last.cursor.after, whole.cursor.after)

      const older = yield* transcript.page(S, { before: whole.messages[30]!.id, limit: 10 })
      assert.deepStrictEqual(older.messages, whole.messages.slice(20, 30))
      assert.deepStrictEqual(older.turns, whole.turns?.slice(0, 1))
      assert.strictEqual(older.cursor.after, whole.messages[40]!.id)
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a step stays in its own turn when the next one follows at once, also on a page that begins there", () =>
    Effect.gen(function* () {
      const { store, transcript, execution: first } = yield* start
      say("user", 100_500, text("One"))
      say("assistant", 195_000, command("t1"))
      yield* TestClock.setTime(200_000)
      yield* store.closeExecution(S, first, "completed")
      const { execution: second } = yield* store.startExecution(S, 200_010)
      say("user", 200_100, text("Two"))
      say("assistant", 201_000, text("Done."))

      const page = yield* transcript.page(S, { limit: 2 })
      assert.deepStrictEqual(
        page.turns?.map(({ executionId, commands }) => [executionId, commands.total]),
        [[second, 0]],
      )

      yield* TestClock.setTime(210_000)
      yield* store.closeExecution(S, second, "completed")
      yield* store.startExecution(S, 300_000)
      say("assistant", 299_000, text("Between two turns"))

      const whole = yield* transcript.page(S, { limit: 50 })
      assert.deepStrictEqual(
        whole.messages.map(({ metadata }) => metadata.executionId),
        [first, first, second, second, undefined],
      )
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a harness whose conversation Vibest cannot read still says what waits for it", () =>
    Effect.gen(function* () {
      const { inbox, transcript, send, deliver } = yield* start
      yield* deliver([(yield* inbox.untakenTask(S))!.id])
      const push = yield* send("Then push")
      const page = yield* transcript.page(S, { limit: 50 })

      assert.deepStrictEqual(page.messages[0]?.parts, [
        T.notice("unsupported", "Vibest cannot read pi transcripts yet"),
      ])
      assert.deepStrictEqual(page.waiting, [{ messageId: push.id, text: "Then push", delivery: "queue" }])
    }).pipe(Effect.provide(layerWith(unread))),
  )

  it.effect(
    "the prompt shows what vibest delivered with it: messages given together, one whose prompt is only its header, and one behind a line that announces it",
    () =>
      Effect.gen(function* () {
        const { transcript, send, deliver } = yield* start
        const run = yield* send("Run it")
        const push = yield* send("Then push")
        const built = yield* send("The build finished\nin 3 minutes", { type: "plugin", plugin: "reminder" })
        const late = yield* send("A note", { type: "vibest" })
        yield* deliver([run.id, push.id, built.id, late.id])

        say("user", 100_500, text("Run it\n\nThen push"))
        given(101_000, "Message from Vibest · reminder", `Steer: arrived while you worked.\n\n${built.text}`)
        say("user", 102_000, text("vibest: you have new messages [abc123]"))

        assert.deepStrictEqual(delivered(yield* transcript.page(S, { limit: 50 })), [
          [
            [run.id, undefined, "Run it"],
            [push.id, undefined, "Then push"],
          ],
          [[built.id, "plugin", "The build finished\nin 3 minutes"]],
          [[late.id, "vibest", "A note"]],
        ])
      }).pipe(Effect.provide(layer)),
  )

  it.effect("a steer that no tool call took begins the next turn, also on a page that starts there", () =>
    Effect.gen(function* () {
      const { store, inbox, transcript, execution, deliver } = yield* start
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
        given(written, "Message from User\nThen push", `Steer: arrived while you worked.\n\n${steer.text}`)
        say("assistant", 201_000, text("Pushed."))

        const page = yield* transcript.page(S, { limit: 50 })
        assert.deepStrictEqual(
          page.messages.map(({ metadata }) => metadata.executionId),
          [execution, execution, next, next],
        )

        assert.deepStrictEqual(delivered(page)[2], [[steer.id, undefined, "Then push"]])
        assert.deepStrictEqual(delivered(yield* transcript.page(S, { limit: 50, after: page.messages[2]!.id }))[0], [
          [steer.id, undefined, "Then push"],
        ])
      }
    }).pipe(Effect.provide(layer)),
  )

  it.effect("chat shows only the delivered texts for old file notices and inline batches with a waiting count", () =>
    Effect.gen(function* () {
      const { transcript, send, deliver } = yield* start
      const old = yield* send("Old message", { type: "vibest" })
      const next = yield* send("Current message", { type: "vibest" })
      yield* deliver([old.id, next.id])
      say("user", 100_500, text("3 queued messages were written to /scratchpad/inbox.md so you can review them"))
      say("user", 101_000, text(next.text + "\n\n3 more messages wait."))
      assert.deepStrictEqual(delivered(yield* transcript.page(S, { limit: 50 })), [
        [[old.id, "vibest", "Old message"]],
        [[next.id, "vibest", "Current message"]],
      ])
    }).pipe(Effect.provide(layer)),
  )

  it.effect("an answer to an attention item is told without the item's id, which the agent still gets", () =>
    Effect.gen(function* () {
      const { inbox, transcript, deliver } = yield* start

      const item = {
        attentionId: Attention.ID.make("att_2ad8a2c4f001AAAAAAAAAAAAAA"),
        summary: "Which wait should the shop use?",
      }

      const answered = (yield* inbox.sendOnce(S, "25 s", { type: "user" }, undefined, undefined, item))!.row!
      const told = `Re: "${item.summary}"\n25 s`
      assert.strictEqual(answered.text, `Re: ${item.attentionId} "${item.summary}"\n25 s`)
      assert.strictEqual((yield* transcript.page(S, { limit: 50 })).waiting?.at(-1)?.text, told)

      yield* deliver([answered.id])
      say("user", 101_000, text(answered.text))
      assert.deepStrictEqual(delivered(yield* transcript.page(S, { limit: 50 })), [[[answered.id, undefined, told]]])
    }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "a message waits on the page until the conversation has it; one that failed says why until the next arrives, the person's own also after",
    () =>
      Effect.gen(function* () {
        const { store, inbox, transcript, execution, send, deliver } = yield* start
        const task = (yield* inbox.untakenTask(S))!

        let after: string | undefined

        const waiting = Effect.gen(function* () {
          const page = yield* transcript.page(S, { limit: 50 })
          const look = yield* transcript.page(S, { after, limit: 50 })
          after = look.cursor.after ?? undefined
          const again = yield* transcript.page(S, { after, limit: 50 })
          assert.deepStrictEqual([look.waiting, again.waiting], [page.waiting, page.waiting])

          return page.waiting?.map(({ messageId, text: value, failed }) => [messageId, value, failed])
        })

        assert.deepStrictEqual(yield* waiting, [[task.id, "Fix the test", undefined]])

        yield* deliver([task.id])
        assert.deepStrictEqual(yield* waiting, [[task.id, "Fix the test", undefined]])

        say("user", 100_500, text("Fix the test"))
        const push = yield* send("Then push")
        assert.deepStrictEqual(yield* waiting, [[push.id, "Then push", undefined]])

        yield* store.closeExecution(S, execution, "completed")
        const note = (yield* inbox.sendOnce(S, "A note", { type: "plugin", plugin: "reminder" }))!.row!
        yield* inbox.setInboxStatus(S, [push.id, note.id], "failed", "pending", undefined, "the terminal closed")
        const own = [push.id, "Then push", "the terminal closed"]
        assert.deepStrictEqual(yield* waiting, [own, [note.id, "A note", "the terminal closed"]])

        const next = yield* send("Go on")
        const { execution: second } = yield* store.startExecution(S, 300_000)
        yield* deliver([next.id], second)
        say("user", 300_500, text("Go on"))
        assert.deepStrictEqual(yield* waiting, [own])
      }).pipe(Effect.provide(layer)),
  )

  it.effect("a file the person sent is named with their message, without the line that names its path", () =>
    Effect.gen(function* () {
      const { transcript, send, deliver } = yield* start
      const sent = withAttachments("What is wrong here?", ["/vibest/ses/files/2/shot.png"])
      const row = yield* send(sent)

      const shown = {
        messageId: row.id,
        text: "What is wrong here?",
        files: [
          {
            type: "file" as const,
            mediaType: "image/png",
            filename: "shot.png",
            url: "",
            providerMetadata: { vibest: { ref: "file:2/shot.png", size: 0 } },
          },
        ],
      }

      assert.deepStrictEqual((yield* transcript.page(S, { limit: 50 })).waiting?.at(-1), {
        ...shown,
        delivery: "queue",
      })
      yield* deliver([row.id])
      say("user", 100_500, text(sent))
      assert.deepStrictEqual((yield* transcript.page(S, { limit: 50 })).messages[0]!.metadata.delivered, [shown])

      const { part } = yield* transcript.part(S, "file:2/shot.png")
      assert.strictEqual(part.type === "file" && part.url, "data:image/png;base64,AQID")
    }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "a record that is not found is said once a turn of its conversation has ended, not in the first turn nor after /new",
    () =>
      Effect.gen(function* () {
        const { store, transcript, execution } = yield* start
        disk.hasRecord = false
        const told = Effect.map(transcript.page(S, { limit: 50 }), ({ messages }) => messages.flatMap((m) => m.parts))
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

  it.effect("a photo, a handoff and a waiting file show the same on the newest page and on an older one", () =>
    Effect.gen(function* () {
      const { store, inbox, transcript, execution, send, deliver } = yield* start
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
      const notes = yield* send(withAttachments("Use these", ["/vibest/ses/files/4/notes.txt"]))

      const told = (messages: ReadonlyArray<T.Delivered & { readonly delivery?: Session.Delivery }> = []) =>
        messages.map(({ messageId, text: value, files, delivery }) => [
          messageId,
          value,
          files?.map(({ filename }) => filename),
          delivery,
        ])

      const whole = yield* transcript.page(S, { limit: 50 })
      assert.deepStrictEqual(told(whole.messages.flatMap(({ metadata }) => metadata.delivered ?? [])), [
        [handoff!.id, "This session was handed over to you.", undefined, undefined],
        [photo.id, "What is wrong here?", ["shot.png"], undefined],
      ])
      assert.deepStrictEqual(told(whole.waiting), [[notes.id, "Use these", ["notes.txt"], "queue"]])

      const newest = yield* transcript.page(S, { limit: 2 })
      assert.deepStrictEqual(newest.messages, whole.messages.slice(-2))
      assert.deepStrictEqual(newest.waiting, whole.waiting)

      const older = yield* transcript.page(S, { before: newest.cursor.before!, limit: 4 })
      assert.deepStrictEqual(older.messages, whole.messages.slice(0, 4))
      assert.isUndefined(older.waiting)
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a handoff to a harness that gets its instructions in the prompt shows as the handoff alone", () =>
    Effect.gen(function* () {
      const { store, inbox, transcript, deliver } = yield* start
      yield* deliver([(yield* inbox.untakenTask(S))!.id])
      const input = withTask("You are general.", noticeEnvelope("This session was handed over to you."))
      yield* store.switchCarrier(S, { harness: "pi", runtime: "herdr", actor: { type: "user" } }, input, "handed off")
      const [handoff] = yield* inbox.pendingInbox(S)
      yield* deliver([handoff!.id])
      say("user", 100_500, text(input))

      assert.deepStrictEqual(delivered(yield* transcript.page(S, { limit: 50 })), [
        [[handoff!.id, "vibest", "This session was handed over to you."]],
      ])
    }).pipe(Effect.provide(layer)),
  )
})
