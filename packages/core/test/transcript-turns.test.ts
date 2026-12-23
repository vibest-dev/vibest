import { assert, describe, it } from "@effect/vitest"
import { databaseWithSql, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { PI } from "@vibest/core/fakes/harnesses"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Harnesses } from "@vibest/core/harness/registry"
import { InboxStore } from "@vibest/core/inbox/store"
import type { LoadedHarness } from "@vibest/core/plugin/domains"
import { Attachments } from "@vibest/core/session/attachments"
import { noticeEnvelope, withAttachments } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { withTask } from "@vibest/core/session/system-prompt"
import { Transcript } from "@vibest/core/session/transcript"
import { Harness } from "@vibest/schema/harness"
import { Layout } from "@vibest/schema/layout"
import { Session } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect"
import { TestClock } from "effect/testing"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

const record: Array<T.Message> = []

const pi: LoadedHarness = {
  ...PI,
  id: Harness.Id.make("pi"),
  transcript: (_source, from) => Effect.sync(() => record.slice(from)),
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
  Layer.provideMerge(databaseWithSql(memorySqlOnly)),
  Layer.provide([
    attachments,
    Layer.mock(Harnesses.Service, { all: [pi], find: () => pi }),
    FileSystem.layerNoop({}),
    ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home/u" })),
  ]),
)

const text = (value: string): T.Part => ({ type: "text", text: value })

const command = (toolCallId: string, result: T.Result): T.Part =>
  T.toolResult(
    T.toolCall({ ref: toolCallId, toolCallId, toolName: "bash", kind: "command", title: "", input: {} }),
    result,
  )

const edit = (toolCallId: string, added: number, removed: number, overwrote = false): T.Part => ({
  type: "data-vibest-edit",
  data: { toolCallId, path: "/work/src/a.ts", added, removed, ...(overwrote && { removedUnknown: true as const }) },
})

const say = (role: "user" | "assistant", time: number, ...parts: ReadonlyArray<T.Part>) =>
  record.push({ id: T.refAt("c1", record.length), role, metadata: { harness: "pi", time }, parts: [...parts] })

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

  const deliver = (ids: ReadonlyArray<number>) => inbox.setInboxStatus(S, ids, "delivered", "pending", execution)

  return { store, inbox, transcript, execution, deliver }
})

const shown = (page: T.Page) =>
  page.messages.map(({ id, metadata, parts }) => [
    id,
    metadata.executionId,
    metadata.messageId,
    metadata.sender?.type,
    parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(),
  ])

describe("Transcript turns", () => {
  it.effect(
    "a page says which turn each message belongs to and what each turn did; after answers the whole last turn again",
    () =>
      Effect.gen(function* () {
        const { store, inbox, transcript, execution: first, deliver } = yield* start
        const task = (yield* inbox.untakenTask(S))!
        const steer = (yield* inbox.sendOnce(S, "Also the docs", { type: "vibest" }))!.row!
        yield* deliver([task.id, steer.id])

        say("user", 100_500, text("You are general.\n\n# Task\n\nFix the test"))
        say("assistant", 101_000, command("t1", { error: "1 failed" }), edit("t2", 1, 1), command("t3", { output: "" }))
        say("user", 150_000, text(`Steer: arrived while you worked.\n\n${steer.text}`))
        say("assistant", 151_000, edit("t4", 2, 0), text("Done."))
        yield* TestClock.setTime(200_000)
        yield* store.closeExecution(S, first, "failed", { failure: { message: "usage limit" } })

        say("user", 299_000, text("Now the README"))
        const { execution: second } = yield* store.startExecution(S, 300_000)
        say("assistant", 301_000, text("On it."))

        const page = yield* transcript.page(S, { limit: 50 })
        assert.deepStrictEqual(shown(page), [
          ["c1:0", first, task.id, undefined, "Fix the test"],
          ["c1:1", first, undefined, undefined, ""],
          ["c1:2", first, steer.id, "vibest", "Also the docs"],
          ["c1:3", first, undefined, undefined, "Done."],
          ["c1:4", second, undefined, undefined, "Now the README"],
          ["c1:5", second, undefined, undefined, "On it."],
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

        const newer = yield* transcript.page(S, { after: page.cursor.after!, limit: 50 })
        assert.isFalse(newer.replaced)
        assert.deepStrictEqual(newer.messages, page.messages.slice(-2))
        assert.deepStrictEqual(newer.turns, page.turns?.slice(-1))
      }).pipe(Effect.provide(layer)),
  )

  it.effect(
    "messages delivered together, as a list of senders or behind a line that announces them show as one message each, in the order of the text",
    () =>
      Effect.gen(function* () {
        const { inbox, transcript, execution, deliver } = yield* start

        const send = (value: string, sender?: Parameters<typeof inbox.sendOnce>[2]) =>
          Effect.map(inbox.sendOnce(S, value, sender), (sent) => sent!.row!.id)

        const run = yield* send("Run it")
        const push = yield* send("Then push")
        const built = yield* send("The build finished\nin 3 minutes", { type: "plugin", plugin: "reminder" })
        const late = yield* send("A note", { type: "vibest" })
        yield* deliver([run, push, built, late])

        say("user", 100_500, text("Then push\n\nRun it"))
        say("user", 101_000, text("Message from Vibest · reminder\nThe build finished…"))
        say("user", 102_000, text("vibest: you have new messages [abc123]"))

        assert.deepStrictEqual(shown(yield* transcript.page(S, { limit: 50 })), [
          ["c1:0", execution, push, undefined, "Then push"],
          [`c1:0.m${run}`, execution, run, undefined, "Run it"],
          ["c1:1", execution, built, "plugin", "The build finished\nin 3 minutes"],
          ["c1:2", execution, late, "vibest", "A note"],
        ])
      }).pipe(Effect.provide(layer)),
  )

  it.effect("a file the person sent shows as a part of their message, without the line that names its path", () =>
    Effect.gen(function* () {
      const { inbox, transcript, deliver } = yield* start
      const sent = withAttachments("What is wrong here?", ["/vibest/ses/files/2/shot.png"])
      const row = (yield* inbox.sendOnce(S, sent))!.row!
      yield* deliver([row.id])
      say("user", 100_500, text(sent))

      const page = yield* transcript.page(S, { limit: 50 })
      assert.deepStrictEqual(page.messages[0]!.parts, [
        { type: "text", text: "What is wrong here?" },
        T.file("file:2/shot.png", "image/png", "", "shot.png", 0),
      ])

      const { part } = yield* transcript.part(S, "file:2/shot.png")
      assert.strictEqual(part.type === "file" && part.url, "data:image/png;base64,AQID")
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a handoff to a harness that gets its instructions in the prompt shows as the handoff alone", () =>
    Effect.gen(function* () {
      const { store, inbox, transcript, execution, deliver } = yield* start
      yield* deliver([(yield* inbox.untakenTask(S))!.id])
      const input = withTask("You are general.", noticeEnvelope("This session was handed over to you."))
      yield* store.switchCarrier(S, { harness: "pi", runtime: "herdr", actor: { type: "user" } }, input, "handed off")
      const [handoff] = yield* inbox.pendingInbox(S)
      yield* deliver([handoff!.id])
      say("user", 100_500, text(input))

      assert.deepStrictEqual(shown(yield* transcript.page(S, { limit: 50 })), [
        ["c1:0", execution, handoff!.id, "vibest", "This session was handed over to you."],
      ])
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a turn says that the removed lines of a file are not known when one of its steps overwrote it", () =>
    Effect.gen(function* () {
      const { transcript } = yield* start
      say("user", 100_500, text("Fix the test"))
      say("assistant", 101_000, edit("t1", 4, 0, true), edit("t2", 1, 1))

      const page = yield* transcript.page(S, { limit: 50 })
      assert.deepStrictEqual(page.turns?.[0]?.files, [{ path: "src/a.ts", added: 5, removed: 1, removedUnknown: true }])
    }).pipe(Effect.provide(layer)),
  )
})
