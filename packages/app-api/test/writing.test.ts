import { EventStream } from "@vibest/schema/event-stream"
import type { Transcript } from "@vibest/schema/transcript"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"

import { DEMO, DEMO_MACHINE } from "../src/demo-data.ts"
import { asked, notRead, notRecorded, type Writing, written, writingRows } from "../src/writing.ts"

const item = Schema.decodeUnknownSync(EventStream.Item)

const hear = (writing: Writing, type: string, data: Readonly<Record<string, string | number>> = {}): Writing =>
  written(
    writing,
    item({
      eventId: "evt_000000000002TestTestTestTe",
      createdAt: 1,
      environmentId: DEMO_MACHINE,
      type,
      data: { sessionId: DEMO.runner, ordinal: 0, ...data },
    }),
  )

const says = (writing: Writing) => writing.map(({ type, text }) => `${type}: ${text}`)

const answer = (text: string): Transcript.Message => ({
  id: "a",
  role: "assistant",
  metadata: { harness: "pi" },
  parts: [{ type: "text", text }],
})

describe("the text while it is written", () => {
  it("grows piece by piece, and stands until the record was read after its end", () => {
    const begun = hear(hear([], "session.reasoning.started"), "session.text.started", { ordinal: 1 })

    const page = hear(hear(begun, "session.text.delta", { ordinal: 1, delta: "The page" }), "session.text.delta", {
      ordinal: 1,
      delta: " asks",
    })

    expect(says(page)).toEqual(["thought: ", "text: The page asks"])

    const over = hear(hear(page, "session.reasoning.ended"), "session.text.ended", { ordinal: 1 })

    expect(says(notRead(over))).toEqual(says(page))
    expect(notRead(asked(over))).toEqual([])
    expect(says(notRead(asked(page)))).toEqual(says(page))
  })

  it("starts over with a new line to the computer", () => {
    const page = hear([], "session.text.delta", { delta: "The page" })

    expect(says(page)).toEqual(["text: The page"])
    expect(
      written(
        page,
        item({
          eventId: "evt_000000000002TestTestTestTe",
          createdAt: 1,
          environmentId: DEMO_MACHINE,
          type: "server.connected",
          data: { stream: "s2" },
        }),
      ),
    ).toEqual([])
  })

  it("stands once, also when the record has it first or starts with an empty line", () => {
    const writing = hear([], "session.text.delta", { delta: "The page asks" })

    expect(notRecorded(writing, [answer("The page asks the database.\n")])).toEqual([])
    expect(notRecorded(writing, [answer("I look at the page.")])).toEqual(writing)
    expect(notRecorded(writing, [{ ...answer("The page asks why"), role: "user" }])).toEqual(writing)

    const leadingBlank = hear([], "session.text.delta", { delta: "\nThe page asks" })

    expect(notRecorded(leadingBlank, [answer("\nThe page asks the database.")])).toEqual([])
    expect(writingRows(leadingBlank, [])[0]?.line).toMatchObject({ item: { text: "\nThe page asks" } })
  })

  it("hides recorded text and earlier thoughts after a turn end or step, but not across turns", () => {
    const writing = hear(hear([], "session.reasoning.started"), "session.text.delta", { ordinal: 1, delta: "Done" })
    const user: Transcript.Message = { id: "u", role: "user", metadata: { harness: "pi" }, parts: [] }

    const idle: Transcript.Message = {
      id: "idle:1",
      role: "system",
      metadata: { harness: "pi", executionId: 1 },
      parts: [
        {
          type: "data-vibest-idle",
          data: { outcome: "completed", allocatedAt: 1, endedAt: 2, files: [], commands: { total: 0, failed: 0 } },
        },
      ],
    }

    const withStep: Transcript.Message = {
      ...answer("Done."),
      parts: [
        { type: "text", text: "Done." },
        {
          type: "dynamic-tool",
          toolName: "read",
          toolCallId: "t1",
          input: null,
          state: "input-available",
          callProviderMetadata: { vibest: { ref: "s1", size: 1, title: "a.ts", kind: "read" } },
        },
      ],
    }

    expect(notRecorded(writing, [user, answer("Done."), idle])).toEqual([])
    expect(notRecorded(writing, [user, withStep])).toEqual([])
    expect(notRecorded(writing, [user, answer("Done."), idle, { ...user, id: "u2" }])).toEqual(writing)
  })

  it("never takes the place of a text that was written before it and skips reasoning rows", () => {
    let next = 0
    const nextId = () => next++

    const step = (writing: Writing, type: string, data: Readonly<Record<string, string | number>> = {}) =>
      written(
        writing,
        item({
          eventId: "evt_000000000002TestTestTestTe",
          createdAt: 1,
          environmentId: DEMO_MACHINE,
          type,
          data: { sessionId: DEMO.runner, ordinal: 0, ...data },
        }),
        nextId,
      )

    const thought = step([], "session.reasoning.started")

    expect(writingRows(thought, [])).toEqual([])

    const firstBlock = step(thought, "session.text.delta", { ordinal: 1, delta: "One" })
    const [first] = writingRows(firstBlock, [])
    const [second] = writingRows(step([], "session.text.delta", { delta: "Two" }), [first!])

    expect([first?.key, second?.key]).toEqual(["writing/1", "writing/2"])
    expect(writingRows(firstBlock, [first!])).toEqual([])
  })
})
