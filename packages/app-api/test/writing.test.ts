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

  it("never takes the place of a text that was written before it and skips reasoning rows", () => {
    const thought = hear([], "session.reasoning.started")

    expect(writingRows(thought, [])).toEqual([])

    const [first] = writingRows(hear(thought, "session.text.delta", { ordinal: 1, delta: "One" }), [])
    const [second] = writingRows(hear([], "session.text.delta", { delta: "Two" }), [first!])

    expect([first?.key, second?.key]).toEqual(["writing/0", "writing/1"])
  })
})
