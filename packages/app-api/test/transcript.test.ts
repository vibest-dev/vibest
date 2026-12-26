import type { Transcript as Schema } from "@vibest/schema/transcript"
import { describe, expect, it } from "vitest"

import {
  firstPage,
  notRecorded,
  saidNow,
  type Sent,
  type Transcript,
  unsupportedOf,
  waitingOf,
  waitingText,
  waitsFor,
  withNewer,
  withOlder,
} from "../src/transcript.ts"

const turn = (executionId: number): Schema.Turn => ({
  executionId,
  allocatedAt: 1,
  endedAt: null,
  outcome: null,
  failure: null,
  files: [],
  commands: { total: 0, failed: 0 },
})

const page = (ids: readonly string[], more: Partial<Schema.Page> = {}): Schema.Page => ({
  messages: ids.map((id) => ({
    id,
    role: "user",
    metadata: { harness: "pi" },
    parts: [{ type: "text", text: id }],
  })),
  waiting: [],
  cursor: { before: null, after: ids.at(-1) ?? null },
  replaced: false,
  ...more,
})

const ids = ({ messages }: Transcript) => messages.map(({ id }) => id)

const waiting = (t: Transcript) => waitingOf(t).map(({ text }) => text)

const withSent = (t: Transcript, text: string, rests: boolean, way: Sent["way"] = "asked"): Transcript => ({
  ...t,
  sent: [...t.sent, { id: -1 - t.sent.length, text, files: [], at: 9, rests, way }],
})

describe("the pages of a conversation", () => {
  it("says what a waiting message waits for", () => {
    expect(waitsFor({ messageId: -1, text: "Go" })).toBe("Waiting")
    expect(waitsFor({ messageId: 1, text: "Go", delivery: "queue" })).toBe("Waiting")
    expect(waitsFor({ messageId: 1, text: "Go", delivery: "steer" })).toBe("Waiting for the next step")
    expect(waitsFor({ messageId: 1, text: "Go" })).toBe("Waiting for the next step")
    expect(waitsFor({ messageId: 1, text: "Go", failed: "the agent ended" })).toBe("Not delivered: the agent ended")
  })

  it("names an agent by its title in a notice that waits, and leaves the words of a person alone", () => {
    const text = "ses_d4f3eeb21ffezt3KNucplpjlbt (Ask the warehouse) waits for the user since 05:10"

    expect(waitingText({ messageId: 1, text, sender: { type: "vibest" } })).toBe(
      "Ask the warehouse waits for the user since 05:10",
    )
    expect(waitingText({ messageId: 2, text: `${text}\nWhy?` })).toBe(`${text}\nWhy?`)
  })

  it("puts older messages before, and lets a newer page take the place of all from its first message on", () => {
    const first = firstPage(page(["c", "d"], { turns: [turn(2)], cursor: { before: "c", after: "d" } }))
    const older = withOlder(first, page(["a", "b"], { turns: [turn(1), turn(2)] }))
    const newer = withNewer(older, page(["d", "e"], { turns: [turn(2), turn(3)] }))

    expect(ids(newer)).toEqual(["a", "b", "c", "d", "e"])
    expect(newer.turns.map(({ executionId }) => executionId)).toEqual([1, 2, 3])
    expect([newer.before, newer.after]).toEqual([null, "e"])
  })

  it("starts over when the harness began another record", () => {
    const over = withNewer(firstPage(page(["a"], { turns: [turn(1)] })), page(["z"], { replaced: true }))

    expect([ids(over), over.turns]).toEqual([["z"], []])
  })

  it("keeps the older pages when a long turn was read from its end", () => {
    const older = withOlder(firstPage(page(["c", "d"])), page(["a", "b"], { cursor: { before: "a", after: null } }))
    const newer = withNewer(older, page(["d", "e"], { replaced: true, cursor: { before: "d", after: "d" } }))

    expect(ids(newer)).toEqual(["a", "b", "c", "d", "e"])
    expect([newer.before, newer.after]).toEqual(["a", "d"])
  })

  it("shows the text that was written once, also when the record has it first", () => {
    const answer = (text: string) => ({
      messages: [
        { id: "a", role: "assistant" as const, metadata: { harness: "pi" }, parts: [{ type: "text" as const, text }] },
      ],
    })

    const writing = [{ type: "text" as const, text: "The page asks" }]

    expect(notRecorded(writing, answer("The page asks the database.\n"))).toEqual([])
    expect(notRecorded(writing, answer("I look at the page."))).toBe(writing)
    expect(notRecorded(writing, page(["The page asks why"]))).toBe(writing)
  })

  it("says why a conversation cannot be shown", () => {
    const cannot = page(["m"]).messages.map((message) => ({
      ...message,
      parts: [{ type: "data-vibest-notice" as const, data: { kind: "unsupported" as const, text: "Not for Pi." } }],
    }))

    expect(unsupportedOf(firstPage(page([], { messages: cannot })))).toBe("Not for Pi.")
    expect(unsupportedOf(firstPage(page(["a"])))).toBeNull()
  })
})

describe("a message that was sent just now", () => {
  it("stands in the conversation until an agent that rests took it", () => {
    const sent = withSent(firstPage(page(["a"])), "Go on", true)
    const queued = withNewer(sent, page(["a"], { waiting: [{ messageId: 1, text: "Go on" }] }))

    expect([saidNow(queued).length, waiting(queued)]).toEqual([1, []])
    expect(saidNow(withNewer(queued, page(["a", "Go on"])))).toEqual([])
  })

  it("waits while the agent works", () => {
    const sent = withSent(firstPage(page(["a"], { waiting: [{ messageId: 1, text: "First" }] })), "Then", false)

    expect(waiting(sent)).toEqual(["First", "Then"])

    const both = [
      { messageId: 1, text: "First" },
      { messageId: 2, text: "Then" },
    ]

    expect(waiting(withNewer(sent, page(["a"], { waiting: both })))).toEqual(["First", "Then"])
  })

  it("stays while it is still on its way", () => {
    expect(saidNow(withNewer(withSent(firstPage(page(["a"])), "Go on", true, "sending"), page(["a"])))).toHaveLength(1)
  })
})
