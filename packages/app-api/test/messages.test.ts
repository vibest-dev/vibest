import type { InboxItem } from "@vibest/schema/inbox-item"
import type { Transcript as Schema } from "@vibest/schema/transcript"
import { describe, expect, it } from "vitest"

import {
  firstPage,
  type Messages,
  saidNow,
  type Sent,
  unsupportedOf,
  type Waiting,
  waitingOf,
  waitingShown,
  waitingText,
  waitsFrom,
  withNewer,
  withNewest,
  withOlder,
} from "../src/messages.ts"

const said = (id: string, delivered?: number): Schema.Message => ({
  id,
  role: "user",
  metadata: { harness: "pi", ...(delivered !== undefined && { delivered: [{ messageId: delivered, text: id }] }) },
  parts: [{ type: "text", text: id }],
})

const page = (
  ids: readonly string[],
  cursor: Schema.MessagePage["cursor"] = {},
  ...more: readonly Schema.Message[]
): Schema.MessagePage => ({ data: [...ids.map((id) => said(id)), ...more].reverse(), cursor })

const waits = (id: number, text: string, more: Partial<InboxItem.Info> = {}): InboxItem.Info => ({
  id,
  type: "user",
  payload: { text, files: [] },
  delivery: "queue",
  sender: { type: "user" },
  time: { created: 1 },
  ...more,
})

const waiting = (more: Partial<Waiting> = {}): Waiting => ({
  id: 1,
  text: "Go",
  files: [],
  delivery: "queue",
  sender: { type: "user" },
  ...more,
})

const ids = ({ messages }: Messages) => messages.map(({ id }) => id)

const texts = (t: Messages) => waitingOf(t).map(({ text }) => text)

const withSent = (t: Messages, text: string, rests: boolean, more: Partial<Sent> = {}): Messages => ({
  ...t,
  sent: [
    ...t.sent,
    { id: -1 - t.sent.length, requestId: text, inboxId: null, text, files: [], at: 9, rests, way: "asked", ...more },
  ],
})

describe("the pages of a conversation", () => {
  it("shows the last three waiting messages of the person, and leaves the others to one line", () => {
    const sender = { type: "vibest" as const }
    const all = [waiting({ id: 1 }), waiting({ id: 2, sender }), ...[3, 4, 5].map((id) => waiting({ id }))]
    const { mine, others } = waitingShown(all)

    expect(mine.map(({ id }) => id)).toEqual([3, 4, 5])
    expect(others.map(({ id }) => id)).toEqual([1, 2])
    expect(others.map(waitsFrom)).toEqual([null, "Vibest"])
  })

  it("names an agent by its title in a notice that waits, and leaves the words of a person alone", () => {
    const text = "ses_d4f3eeb21ffezt3KNucplpjlbt (Ask the warehouse) waits for the user since 05:10"

    expect(waitingText(waiting({ text, sender: { type: "vibest" } }))).toBe(
      "Ask the warehouse waits for the user since 05:10",
    )
    expect(waitingText(waiting({ text: `${text}\nWhy?` }))).toBe(`${text}\nWhy?`)
    expect(waitingText(waiting({ text: "", files: ["a.png", "b.png"] }))).toBe("a.png, b.png")
  })

  it("puts older messages before, and lets a newer page take the place of all from its first message on", () => {
    const first = firstPage(page(["c", "d"], { next: "before c", previous: "after d" }), [])
    const older = withOlder(first, page(["a", "b"]))
    const newer = withNewer(older, page(["d", "e"], { previous: "after e" }), [])

    expect(ids(newer)).toEqual(["a", "b", "c", "d", "e"])
    expect([newer.before, newer.after]).toEqual([null, "after e"])
    expect(withNewer(newer, page([]), []).after).toBe("after e")
  })

  it("keeps the older messages when a turn is too long for a newer page, and starts again after a gap", () => {
    const messages = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => `m${from + n}`)
    const first = firstPage(page(messages(51, 100), { next: "before 51", previous: "from 90" }), [])
    const older = withOlder(first, page(messages(1, 50), { next: "before 1" }))
    const longer = withNewest(older, page(messages(92, 141), { next: "before 92", previous: "from 90" }), [])
    const gone = withNewest(older, page(messages(151, 200), { next: "before 151", previous: "from 190" }), [])

    expect(ids(longer)).toEqual(messages(1, 141))
    expect([longer.before, longer.after]).toEqual(["before 1", "from 90"])
    expect(ids(gone)).toEqual(messages(151, 200))
    expect([gone.before, gone.after]).toEqual(["before 151", "from 190"])
  })

  it("says why a conversation cannot be shown", () => {
    const notice = { type: "data-vibest-notice" as const, data: { kind: "unsupported" as const, text: "Not for Pi." } }

    expect(unsupportedOf(firstPage(page([], {}, { ...said("m"), parts: [notice] }), []))).toBe("Not for Pi.")
    expect(unsupportedOf(firstPage(page(["a"]), []))).toBeNull()
  })
})

describe("a message that was sent just now", () => {
  it("stands in the conversation until an agent that rests took it, and never twice", () => {
    const sent = withSent(firstPage(page(["a"]), []), "Go on", true, { inboxId: 1 })
    const queued = withNewer(sent, page(["a"]), [waits(1, "Go on")])
    const taken = withNewer(queued, page(["a"], {}, said("b", 1)), [])

    expect([saidNow(queued).length, texts(queued)]).toEqual([1, []])
    expect([saidNow(taken), texts(taken)]).toEqual([[], []])
  })

  it("waits once while the agent works", () => {
    const sent = withSent(firstPage(page(["a"]), [waits(1, "First")]), "Then", false, { inboxId: 2, way: "there" })

    expect(texts(sent)).toEqual(["First", "Then"])
    expect(texts(withNewer(sent, page(["a"]), [waits(1, "First"), waits(2, "Then")]))).toEqual(["First", "Then"])
    expect(texts(withNewer(sent, page(["a"], {}, said("b", 2)), [waits(1, "First")]))).toEqual(["First"])
  })

  it("stays while it is still on its way", () => {
    const sent = withSent(firstPage(page(["a"]), []), "Go on", true, { way: "sending" })

    expect(saidNow(withNewer(sent, page(["a"]), []))).toHaveLength(1)
  })
})
