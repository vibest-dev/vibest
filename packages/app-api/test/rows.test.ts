import { Transcript } from "@vibest/schema/transcript"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"

import { DEMO, DEMO_MACHINE } from "../src/demo.ts"
import { doingOf, duration, type Row, turnRows } from "../src/rows.ts"
import { tookOf } from "../src/step.ts"
import { turnsOf } from "../src/turns.ts"

const tool = (id: string, kind: Transcript.ToolKind, title: string, state = "output-available"): Transcript.Part => {
  const part = {
    type: "dynamic-tool" as const,
    toolName: "mcp__github__create_issue",
    toolCallId: id,
    input: null,
    callProviderMetadata: { vibest: { ref: id, size: 1, title, kind } },
  }

  if (state === "output-error") return { ...part, state, errorText: "failed" }

  return state === "output-available" ? { ...part, state, output: null } : { ...part, state: "input-available" }
}

const text = (value: string): Transcript.Part => ({ type: "text", text: value })

const message = (
  id: string,
  role: "user" | "assistant",
  parts: Transcript.Part[],
  metadata: Partial<Transcript.Metadata> = {},
): Transcript.Message => ({ id, role, metadata: { harness: "claude", time: 5, ...metadata }, parts })

const fact = (endedAt: number | null, more: Partial<Transcript.Turn> = {}): Transcript.Turn => ({
  executionId: 1,
  allocatedAt: 0,
  endedAt,
  outcome: endedAt === null ? null : "completed",
  failure: null,
  files: [],
  commands: { total: 0, failed: 0 },
  ...more,
})

const turn = (parts: readonly Transcript.Part[], turnFact: Transcript.Turn) =>
  turnsOf(
    [
      message("m", "user", [text("Go")], { executionId: 1 }),
      message("a", "assistant", [...parts, text("Done.")], { executionId: 1 }),
    ],
    [turnFact],
    false,
  )[0]!

const keys = (rows: readonly Row[]) => rows.map(({ key }) => key)

const NONE = new Set<string>()

const decodeInbox = Schema.decodeUnknownSync(Transcript.InboxMessage)

describe("the lines of a turn", () => {
  it("folds what the agent did before its answer into one line that opens", () => {
    const edit = { type: "data-vibest-edit" as const, data: { toolCallId: "s2", path: "a.rs", added: 3, removed: 1 } }

    const over = turn(
      [tool("s1", "command", "cargo test", "output-error"), text("Now the fix."), tool("s2", "edit", "a.rs"), edit],
      fact(20_000, { files: [{ path: "a.rs", added: 3, removed: 1 }], commands: { total: 1, failed: 1 } }),
    )

    const folded = turnRows(over, NONE)

    expect(keys(folded)).toEqual(["m", "turn-1/worked", "a/4", "turn-1/end"])
    expect(folded[1]!.line).toEqual({ type: "worked", went: "20s", steps: "2 steps", asked: [] })
    expect(folded[3]!.line).toEqual({
      type: "ended",
      took: null,
      result: { files: 1, added: 3, removed: 1, commands: 1, failed: 1 },
      answer: "Done.",
    })

    const opened = turnRows(over, new Set(["turn-1/worked"]))

    expect(keys(opened)).toEqual(["m", "turn-1/worked", "s1", "a/1", "s2", "a/4", "turn-1/end"])
    expect(opened[4]!.line).toMatchObject({ item: { added: 3, removed: 1, state: "done" } })
  })

  it("knows the questions a finished turn asked the person, but not one that was refused", () => {
    const asked = [
      tool("s1", "command", "ls"),
      tool("s2", "other", "Question"),
      tool("s3", "other", "Question · Where should it live?"),
      tool("s4", "other", "Question", "output-error"),
      tool("s5", "other", "Questions of the day"),
    ]

    expect(turnRows(turn(asked, fact(20_000)), NONE)[1]!.line).toMatchObject({
      steps: "5 steps",
      asked: [{ ref: "s2" }, { ref: "s3" }],
    })
  })

  it("makes one line of steps that only look, and keeps a failed one for itself", () => {
    const goesOn = turn(
      [
        tool("s1", "read", "a.rs"),
        tool("s2", "search", "Pane", "input-available"),
        tool("s3", "read", "b.rs", "output-error"),
        tool("s4", "read", "c.rs"),
      ],
      fact(null),
    )

    const rows = turnRows(goesOn, NONE)

    expect(keys(rows)).toEqual(["m", "s1/group", "s3", "s4", "a/4"])
    expect(rows[1]!.line).toEqual({ type: "group", title: "Read 1 file, searched 1 time", running: true })
    expect(turnRows(goesOn, new Set(["s1/group"])).map(({ inside }) => inside)).toEqual([
      false,
      false,
      true,
      true,
      false,
      false,
      false,
    ])
  })

  it("says once that a turn was stopped, with no answer, and what came after it below", () => {
    const parts = [
      text("I wait for it."),
      tool("s1", "command", "sleep 120", "output-error"),
      Transcript.notice("compacted", "The conversation was compacted"),
    ]

    const [stopped] = turnsOf(
      [message("a", "assistant", parts, { executionId: 1 })],
      [fact(8000, { outcome: "interrupted" })],
      false,
    )

    expect(turnRows(stopped!, NONE).map(({ line }) => line)).toMatchObject([
      { type: "worked", went: "Stopped after 8s", steps: "1 step" },
      { type: "item", item: { type: "note" } },
    ])
    expect(stopped!.items[1]).toMatchObject({ type: "step", state: "stopped" })
    expect(
      stopped!.items.flatMap((item) => (item.type === "step" ? [tookOf({ ...item, startedAt: 0 }, 90_000)] : [])),
    ).toEqual([null])
  })

  it("starts a part of its own with a message of the person in the middle of a turn", () => {
    const messages = [
      message("a", "user", [text("Write a long answer")], { executionId: 1, time: 0 }),
      message("b", "assistant", [text("Sixty lines.")], { executionId: 1, time: 10 }),
      message("c", "user", [text("Then change a file")], { executionId: 1, time: 58_000 }),
      message("d", "assistant", [tool("s1", "edit", "notes.md"), text("I wrote it.")], {
        executionId: 1,
        time: 58_010,
      }),
    ]

    const rowsOf = (many: number, endedAt: number) =>
      turnsOf(messages.slice(0, many), [fact(endedAt)], false).flatMap((each) => turnRows(each, NONE))

    const all = rowsOf(4, 60_000)

    expect(keys(all)).toEqual(["a", "b/0", "turn-1/end", "c", "turn-1/c/worked", "d/1", "turn-1/c/end"])
    expect(all[4]!.line).toMatchObject({ type: "worked", went: "2s", steps: "1 step" })

    const before = rowsOf(3, 57_000)

    expect(keys(before)).toEqual(["a", "b/0", "turn-1/end", "c"])
    expect(before[2]!.line).toMatchObject({ took: "57s" })
  })

  it("keeps an answer in sight when the agent adds a word to it after a command in its background ended", () => {
    const rows = turnRows(turn([tool("s1", "command", "ls"), text("I can see it.")], fact(20_000)), NONE)

    expect(keys(rows)).toEqual(["m", "turn-1/worked", "a/1", "a/2", "turn-1/end"])
    expect(rows.at(-1)!.line).toMatchObject({ type: "ended", answer: "I can see it.\n\nDone." })
  })

  it("says no time for less than a second", () => {
    expect(turnRows(turn([tool("s1", "command", "ls")], fact(900)), NONE)[1]!.line).toMatchObject({
      type: "worked",
      went: null,
      steps: "1 step",
    })
    expect(turnRows(turn([], fact(900)), NONE).at(-1)!.line).toMatchObject({ type: "ended", took: null })
  })

  it("says why a turn failed and after how long", () => {
    const rows = turnRows(turn([], fact(65_000, { outcome: "failed", failure: "Limit reached" })), NONE)

    expect(rows.map(({ line }) => line)).toMatchObject([
      { type: "item" },
      { type: "item" },
      { type: "failed", why: "Limit reached" },
      { type: "ended", took: "Failed after 1m 5s" },
    ])
  })
})

describe("the turns of a conversation", () => {
  it("shows whole messages with who sent them in place of the text of the harness", () => {
    const delivered = [
      { messageId: 7, text: "Fix it." },
      {
        messageId: 8,
        text: "Also the docs.",
        sender: { type: "session", environmentId: DEMO_MACHINE, sessionId: DEMO.reviewer, title: "Reviewer" },
      },
      { messageId: 9, text: "The run ended", sender: { type: "plugin", plugin: "automation" } },
    ].map((each) => decodeInbox(each))

    const [first] = turnsOf([message("m", "user", [text("<wrapped>")], { delivered })], [], false)

    expect(first!.items).toMatchObject([
      { id: "message-7", from: { type: "person" }, text: "Fix it." },
      { id: "message-8", from: { type: "session", title: "Reviewer" } },
      { id: "message-9", from: { type: "system", name: "automation" } },
    ])
  })

  it("goes on with a turn vibest does not know while the agent works, and calls a step by its tool", () => {
    const messages = [message("a", "user", [text("One")]), message("b", "assistant", [tool("s", "other", "", "input")])]

    const stateOf = (works: boolean) => turnsOf(messages, [], works)[0]!.items[1]

    expect(stateOf(true)).toMatchObject({ state: "running", title: "mcp__github__create_issue" })
    expect(stateOf(false)).toMatchObject({ state: "stopped" })
  })

  it("puts files that follow each other together, and names an agent a step started", () => {
    const file = (ref: string): Transcript.Part => ({
      type: "file",
      mediaType: "image/png",
      url: "",
      providerMetadata: { vibest: { ref, size: 9 } },
    })

    const [first] = turnsOf(
      [
        message("m", "user", [text("Look"), file("f1"), file("f2")]),
        message("n", "assistant", [
          tool("s", "command", "vibest run"),
          { type: "data-vibest-session", data: { sessionId: "s2", environmentId: null, title: "Check the retry" } },
        ]),
      ],
      [],
      false,
    )

    expect(first!.items).toMatchObject([
      { type: "message" },
      { type: "files", mine: true, files: [{ ref: "f1" }, { ref: "f2" }] },
      { type: "step", kind: "agent", title: "Check the retry", agent: { sessionId: "s2" } },
    ])
  })

  it("keeps a picture with the step that read it", () => {
    const picture: Transcript.Part = {
      type: "file",
      mediaType: "image/png",
      url: "",
      providerMetadata: { vibest: { ref: "f1", size: 9 } },
    }

    const [first] = turnsOf([message("n", "assistant", [tool("s", "read", "logo.png"), picture])], [], false)

    expect(first!.items).toMatchObject([{ type: "step", kind: "read", files: [{ ref: "f1" }] }])
  })
})

describe("what the agent does now", () => {
  it("works, asks here, or waits in its terminal once it is known that it asks nothing here", () => {
    const turns = turnsOf([message("m", "user", [text("Go")], { time: 9 })], [], true)
    const asked = { requestId: "r", asked: { type: "question" as const, questions: [] } }

    expect(doingOf("working", turns, undefined)).toEqual({ type: "works", since: 9 })
    expect(doingOf("blocked", turns, undefined)).toBeNull()
    expect(doingOf("blocked", turns, [])).toEqual({ type: "terminal" })
    expect(doingOf("blocked", turns, [asked])).toEqual({ type: "asks" })
    expect(doingOf("idle", turns, [])).toBeNull()
  })

  it("writes a duration in at most two units", () => {
    expect([12_400, 252_000, 3_780_000].map(duration)).toEqual(["12s", "4m 12s", "1h 3m"])
  })
})
