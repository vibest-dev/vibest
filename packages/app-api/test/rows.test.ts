import { SessionActor } from "@vibest/schema/event"
import { EventStream } from "@vibest/schema/event-stream"
import { Transcript } from "@vibest/schema/transcript"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"

import { DEMO, DEMO_MACHINE } from "../src/demo.ts"
import { doingOf, duration, type Row, runningWork, turnRows } from "../src/rows.ts"
import { tookOf } from "../src/step.ts"
import { turnsOf } from "../src/turns.ts"
import { written } from "../src/writing.ts"

const tool = (
  id: string,
  kind: Transcript.ToolKind,
  title: string,
  state = "output-available",
  reason?: string,
): Transcript.Part => {
  const part = {
    type: "dynamic-tool" as const,
    toolName: "mcp__github__create_issue",
    toolCallId: id,
    input: null,
    callProviderMetadata: { vibest: { ref: id, size: 1, title, kind } },
  }

  if (state === "output-error") return { ...part, state, errorText: "failed" }

  if (state === "output-denied")
    return { ...part, state, approval: { id, approved: false, ...(reason !== undefined && { reason }) } }

  return state === "output-available" ? { ...part, state, output: null } : { ...part, state: "input-available" }
}

const question = (id: string, answer: string, failed = false): Transcript.Part => {
  const input = { questions: [{ question: "Which?", options: [] }] }

  const call = {
    ref: id,
    toolCallId: id,
    toolName: "AskUserQuestion",
    kind: "other",
    title: "Question",
    input,
  } as const

  return Transcript.toolResult(Transcript.toolCall(call), {
    failed,
    output: { ...input, answers: { "Which?": answer } },
  })
}

const text = (value: string): Transcript.Part => ({ type: "text", text: value })

const thought = (ref: string): Transcript.Part => ({
  type: "reasoning",
  text: "",
  providerMetadata: { vibest: { ref, size: 1 } },
})

const picture = (ref: string): Transcript.Part => Transcript.file(ref, { mediaType: "image/png", url: "", size: 9 })

const message = (
  id: string,
  role: Transcript.Message["role"],
  parts: Transcript.Part[],
  metadata: Partial<Transcript.Metadata> = {},
): Transcript.Message => ({ id, role, metadata: { harness: "claude", time: 5, ...metadata }, parts })

const ended = (endedAt: number, more: Partial<Transcript.Idle> = {}): Transcript.Message => {
  const facts = { files: [], commands: { total: 0, failed: 0 }, ...more }
  const data: Transcript.Idle = { outcome: "completed", allocatedAt: 0, endedAt, ...facts }

  return message("idle:1", "system", [{ type: "data-vibest-idle", data }], { executionId: 1 })
}

const turn = (parts: readonly Transcript.Part[], ...end: readonly Transcript.Message[]) =>
  turnsOf(
    [
      message("m", "user", [text("Go")], { executionId: 1 }),
      message("a", "assistant", [...parts, text("Done.")], { executionId: 1 }),
      ...end,
    ],
    false,
  )[0]!

const keys = (rows: readonly Row[]) => rows.map(({ key }) => key)

const NONE = new Set<string>()

const decodeActor = Schema.decodeUnknownSync(SessionActor)

const picturesIn = (rows: readonly Row[]) =>
  rows.flatMap(({ key, line }) =>
    line.type === "pictures" ? [[key, line.files.map(({ place }) => place?.part).join("")]] : [],
  )

describe("the lines of a turn", () => {
  it("folds what the agent did before its answer into one line that opens", () => {
    const edit = { type: "data-vibest-edit" as const, data: { toolCallId: "s2", path: "a.rs", added: 3, removed: 1 } }

    const over = turn(
      [tool("s1", "command", "cargo test", "output-error"), text("Now the fix."), tool("s2", "edit", "a.rs"), edit],
      ended(20_000, { files: [{ path: "a.rs", added: 3, removed: 1 }], commands: { total: 1, failed: 1 } }),
    )

    const folded = turnRows(over, NONE)

    expect(keys(folded)).toEqual(["m", "turn-1/worked", "a/4", "turn-1/end"])
    expect(folded[1]!.line).toEqual({ type: "worked", went: "20s", steps: "2 steps", answers: "" })
    expect(folded[3]!.line).toEqual({
      type: "ended",
      took: null,
      result: { files: 1, added: 3, removed: 1, failed: 1 },
      answer: "Done.",
    })

    const opened = turnRows(over, new Set(["turn-1/worked"]))

    expect(keys(opened)).toEqual(["m", "turn-1/worked", "s1", "a/1", "s2", "a/4", "turn-1/end"])
    expect(opened[4]!.line).toMatchObject({ item: { added: 3, removed: 1, state: "done" } })
  })

  it("knows the questions a finished turn asked the person, but not one that was refused", () => {
    const asked = [
      tool("s1", "command", "ls"),
      question("s2", "On our server"),
      question("s3", "Friday"),
      question("s4", "", true),
      tool("s5", "other", "Question"),
    ]

    expect(turnRows(turn(asked, ended(20_000)), NONE)[1]!.line).toMatchObject({
      steps: "5 steps",
      answers: "On our server, Friday",
    })
  })

  it("makes one line of steps that only look in an opened finished turn, and keeps a failed one for itself", () => {
    const over = turn(
      [
        tool("s1", "read", "a.rs"),
        tool("s2", "search", "Pane"),
        tool("s3", "read", "b.rs", "output-error"),
        tool("s4", "read", "c.rs"),
      ],
      ended(20_000),
    )

    const rows = turnRows(over, new Set(["turn-1/worked"]))

    expect(keys(rows)).toEqual(["m", "turn-1/worked", "s1/group", "s3", "s4", "a/4", "turn-1/end"])
    expect(rows[2]!.line).toEqual({ type: "group", title: "Read 1 file, searched 1 time", looks: true })
    expect(turnRows(over, new Set(["turn-1/worked", "s1/group"])).map(({ inside }) => inside)).toEqual([
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
    ])
  })

  it("folds consecutive steps of any kind from the first step on while a turn runs and names failures", () => {
    const running = (parts: readonly Transcript.Part[]) =>
      turnsOf(
        [
          message("m", "user", [text("Go")], { executionId: 1 }),
          message("a", "assistant", [...parts], { executionId: 1 }),
        ],
        true,
      )[0]!

    const one = turnRows(running([tool("s1", "command", "git status", "input-available")]), NONE)

    expect(keys(one)).toEqual(["m", "s1/group"])
    expect(one[1]!.line).toEqual({ type: "group", title: "1 step", looks: false })

    const mixed = running([
      thought("r0"),
      tool("s1", "read", "a.rs"),
      tool("s2", "search", "UIMessage"),
      thought("r1"),
      tool("s3", "command", "pnpm test", "output-error"),
      tool("s4", "edit", "a.rs"),
      tool("s5", "other", "Poll"),
      tool("s6", "command", "git grep -n UIMessage", "input-available"),
    ])

    const folded = turnRows(mixed, NONE)

    expect(keys(folded)).toEqual(["m", "s1/group"])
    expect(folded[1]!.line).toEqual({ type: "group", title: "6 steps, 1 failed", looks: false })

    const opened = turnRows(mixed, new Set(["s1/group"]))

    expect(keys(opened)).toEqual(["m", "s1/group", "s1", "s2", "s3", "s4", "s5", "s6"])
    expect(opened.slice(2).every(({ inside }) => inside)).toBe(true)

    const withMore = running([
      thought("r0"),
      tool("s1", "read", "a.rs"),
      tool("s2", "search", "UIMessage"),
      thought("r1"),
      tool("s3", "command", "pnpm test", "output-error"),
      tool("s4", "edit", "a.rs"),
      tool("s5", "other", "Poll"),
      tool("s6", "command", "git grep -n UIMessage"),
      tool("s7", "command", "pnpm check", "input-available"),
    ])

    const stillOpen = turnRows(withMore, new Set(["s1/group"]))

    expect(keys(stillOpen)).toEqual(["m", "s1/group", "s1", "s2", "s3", "s4", "s5", "s6", "s7"])
    expect(stillOpen[1]!.line).toEqual({ type: "group", title: "7 steps, 1 failed", looks: false })
  })

  it("keeps text, open questions, waiting plans, own commands, notices and pictures outside running groups", () => {
    const openQuestion: Transcript.Part = Transcript.toolCall({
      ref: "q1",
      toolCallId: "q1",
      toolName: "AskUserQuestion",
      kind: "other",
      title: "Question",
      input: { questions: [{ question: "Where?", options: [{ label: "Here" }] }] },
    })

    const waitingPlan: Transcript.Part = Transcript.toolCall({
      ref: "p1",
      toolCallId: "p1",
      toolName: "ExitPlanMode",
      kind: "other",
      title: "Plan",
      input: null,
    })

    const [running] = turnsOf(
      [
        message("m", "user", [text("!ls"), tool("own1", "command", "ls")], { executionId: 1 }),
        message(
          "a",
          "assistant",
          [
            tool("s1", "read", "shot.png"),
            picture("img1"),
            text("Between steps."),
            openQuestion,
            waitingPlan,
            tool("s2", "edit", "a.rs"),
            Transcript.notice("compacted", "The conversation was compacted"),
          ],
          { executionId: 1 },
        ),
      ],
      true,
    )

    const rows = turnRows(running!, NONE)

    expect(keys(rows)).toEqual(["m", "own1", "s1/group", "s1/group/pictures", "a/2", "q1", "p1", "s2/group", "a/6"])
    expect(rows[1]!.inside).toBe(false)
    expect(rows[5]!.inside).toBe(false)
    expect(rows[6]!.inside).toBe(false)
  })

  it("hides reasoning rows while a turn runs and keeps Thought when an ended turn is opened", () => {
    const [running] = turnsOf(
      [
        message("m", "user", [text("Go")], { executionId: 1 }),
        message("a", "assistant", [thought("r0")], { executionId: 1 }),
      ],
      true,
    )

    expect(keys(turnRows(running!, NONE))).toEqual(["m"])
    expect(runningWork(running!)).toEqual({ type: "thinking" })

    const over = turn([thought("r0"), tool("s1", "read", "a.rs"), thought("r1")], ended(20_000))
    const opened = turnRows(over, new Set(["turn-1/worked"]))

    expect(keys(opened)).toEqual(["m", "turn-1/worked", "a/0", "s1", "a/2", "a/3", "turn-1/end"])
    expect(opened[2]!.line).toMatchObject({ type: "item", item: { type: "thought" } })
  })

  it("says once that a turn was stopped, with no answer, and what came after it below", () => {
    const parts = [
      text("I wait for it."),
      tool("s1", "command", "sleep 120", "output-error"),
      Transcript.notice("compacted", "The conversation was compacted"),
    ]

    const [stopped] = turnsOf(
      [message("a", "assistant", parts, { executionId: 1 }), ended(8000, { outcome: "interrupted" })],
      false,
    )

    expect(turnRows(stopped!, NONE).map(({ line }) => line)).toMatchObject([
      { type: "worked", went: "Stopped after 8s", steps: "1 step" },
      { type: "item", item: { type: "note" } },
    ])
    expect(stopped!.items[1]).toMatchObject({ type: "step", state: "stopped" })
    expect(stopped!.items.flatMap((item) => (item.type === "step" ? [tookOf({ ...item, startedAt: 0 })] : []))).toEqual(
      [null],
    )
  })

  it("keeps the running layout for a finished turn when keepRunning is set", () => {
    const parts = [
      tool("s1", "command", "pnpm test"),
      tool("s2", "edit", "a.rs"),
      text("Found it."),
      tool("s3", "read", "b.rs"),
      tool("s4", "command", "pnpm check"),
    ]

    const over = turn(
      parts,
      ended(20_000, { files: [{ path: "a.rs", added: 2, removed: 1 }], commands: { total: 2, failed: 0 } }),
    )

    const kept = turnRows(over, new Set(["s3/group"]), undefined, true)

    expect(keys(kept)).toEqual(["m", "s1/group", "a/2", "s3/group", "s3", "s4", "a/5", "turn-1/end"])
    expect(kept.at(-1)!.line).toMatchObject({ type: "ended", took: "20s", result: { files: 1 } })

    const finished = turnRows(over, NONE)

    expect(keys(finished)).toEqual(["m", "turn-1/worked", "a/5", "turn-1/end"])
    expect(finished[1]!.line).toMatchObject({ type: "worked", went: "20s", steps: "4 steps" })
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
      turnsOf([...messages.slice(0, many), ended(endedAt)], false).flatMap((each) => turnRows(each, NONE))

    const all = rowsOf(4, 60_000)

    expect(keys(all)).toEqual(["a", "b/0", "turn-1/end", "c", "turn-1/c/worked", "d/1", "turn-1/c/end"])
    expect(all[4]!.line).toMatchObject({ type: "worked", went: "2s", steps: "1 step" })

    const before = rowsOf(3, 57_000)

    expect(keys(before)).toEqual(["a", "b/0", "turn-1/end", "c"])
    expect(before[2]!.line).toMatchObject({ took: "57s" })
  })

  it("keeps an answer in sight when the agent adds a word to it after a command in its background ended", () => {
    const rows = turnRows(turn([tool("s1", "command", "ls"), text("I can see it.")], ended(20_000)), NONE)

    expect(keys(rows)).toEqual(["m", "turn-1/worked", "a/1", "a/2", "turn-1/end"])
    expect(rows.at(-1)!.line).toMatchObject({ type: "ended", answer: "I can see it.\n\nDone." })
  })

  it("says why a command failed that left nothing else in the conversation", () => {
    const why = "Nothing to compact (session too small)"

    const data: Transcript.Idle = {
      outcome: "failed",
      error: { message: why },
      allocatedAt: 20_000,
      endedAt: 20_100,
      files: [],
      commands: { total: 0, failed: 0 },
    }

    const turns = turnsOf(
      [
        message("m", "user", [text("Go")], { executionId: 1 }),
        message("a", "assistant", [text("Done.")], { executionId: 1 }),
        ended(20_000),
        message("idle:2", "system", [{ type: "data-vibest-idle", data }], { executionId: 2 }),
      ],
      false,
    )

    expect(turns).toHaveLength(2)
    expect(turnRows(turns[1]!, NONE)).toEqual([{ key: "turn-2/failed", inside: false, line: { type: "failed", why } }])
  })

  it("says no time for less than a second", () => {
    expect(turnRows(turn([tool("s1", "command", "ls")], ended(900)), NONE)[1]!.line).toMatchObject({
      type: "worked",
      went: null,
      steps: "1 step",
    })
    expect(turnRows(turn([], ended(900)), NONE).at(-1)!.line).toMatchObject({ type: "ended", took: null })
  })

  it("says why a turn failed and after how long", () => {
    const rows = turnRows(turn([], ended(65_000, { outcome: "failed", error: { message: "Limit reached" } })), NONE)

    expect(rows.map(({ line }) => line)).toMatchObject([
      { type: "item" },
      { type: "item" },
      { type: "failed", why: "Limit reached" },
      { type: "ended", took: "Failed after 1m 5s" },
    ])
  })

  it("shows the pictures of folded steps in one row under the fold, and each under its step once it is open", () => {
    const steps = [
      tool("s1", "read", "a.png"),
      picture("a"),
      tool("s2", "read", "b.png"),
      picture("b"),
      tool("s3", "command", "shoot"),
      picture("c"),
      tool("s4", "command", "shoot"),
      picture("d"),
    ]

    const rowsWith = (...open: readonly string[]) => turnRows(turn(steps, ended(20_000)), new Set(open))

    expect(picturesIn(rowsWith())).toEqual([["turn-1/worked/pictures", "abc"]])
    expect(picturesIn(rowsWith("turn-1/worked"))).toEqual([["s1/group/pictures", "ab"]])
    expect(keys(rowsWith())).toContain("a/7")

    const { line } = rowsWith()[2]!

    expect(line.type === "pictures" && picturesIn(rowsWith(...line.folds))).toEqual([])
  })

  it("hides only a read of the exact photo just sent in the folded strip, keeping other photos of the same name and unfolded steps", () => {
    const sent: typeof Transcript.FilePart.Type = {
      type: "file",
      mediaType: "image/png",
      filename: "photo.png",
      url: "",
      providerMetadata: { vibest: { ref: "file:7/photo.png", size: 9 } },
    }

    const sentPath = "/home/user/.vibest/projects/prj_1/sessions/ses_1/files/7/photo.png"
    const otherSessionPath = "/home/user/.vibest/projects/prj_1/sessions/ses_2/files/7/photo.png"

    const [first, second] = turnsOf(
      [
        message("m1", "user", [text("<wrapped>")], {
          executionId: 1,
          delivered: [{ messageId: 7, text: "Check this", files: [sent] }],
        }),
        message(
          "a1",
          "assistant",
          [
            tool("s1", "read", sentPath),
            picture("r1"),
            tool("s2", "read", "assets/photo.png"),
            picture("r2"),
            tool("s3", "read", otherSessionPath),
            picture("r3"),
            text("Checked."),
          ],
          { executionId: 1 },
        ),
        ended(20_000),
        message("m2", "user", [text("Check it again")], { executionId: 2 }),
        message("a2", "assistant", [tool("s4", "read", sentPath), picture("r4"), text("Still good.")], {
          executionId: 2,
        }),
        message(
          "idle:2",
          "system",
          [
            {
              type: "data-vibest-idle",
              data: {
                outcome: "completed",
                allocatedAt: 20_000,
                endedAt: 30_000,
                files: [],
                commands: { total: 0, failed: 0 },
              },
            },
          ],
          { executionId: 2 },
        ),
      ],
      false,
    )

    expect(picturesIn(turnRows(first!, NONE, "ses_1"))).toEqual([["turn-1/worked/pictures", "r2r3"]])
    expect(picturesIn(turnRows(first!, new Set(["turn-1/worked"]), "ses_1"))).toEqual([["s1/group/pictures", "r2r3"]])

    const opened = turnRows(first!, new Set(["turn-1/worked", "s1/group"]), "ses_1")
    const firstStep = opened.find(({ key }) => key === "s1")

    expect(firstStep?.line).toMatchObject({ type: "item", item: { files: [{ place: { part: "r1" } }] } })
    expect(picturesIn(turnRows(second!, NONE, "ses_1"))).toEqual([["turn-2/worked/pictures", "r4"]])
  })
})

describe("the turns of a conversation", () => {
  it("shows whole messages with who sent them in place of the text of the harness", () => {
    const reviewer = decodeActor({
      type: "session",
      environmentId: DEMO_MACHINE,
      sessionId: DEMO.reviewer,
      title: "Reviewer",
    })

    const delivered: Transcript.Delivered[] = [
      { messageId: 7, text: "Fix it." },
      { messageId: 8, text: "Also the docs.", sender: reviewer },
      { messageId: 9, text: "The run ended", sender: { type: "plugin", plugin: "automation" } },
    ]

    const [first] = turnsOf([message("m", "user", [text("<wrapped>")], { delivered })], false)

    expect(first!.items).toMatchObject([
      { id: "message-7", from: { type: "person" }, text: "Fix it." },
      { id: "message-8", from: { type: "session", title: "Reviewer" } },
      { id: "message-9", from: { type: "system", name: "automation" } },
    ])
  })

  it("goes on with a turn vibest does not know while the agent works, and calls a step by its tool", () => {
    const messages = [message("a", "user", [text("One")]), message("b", "assistant", [tool("s", "other", "", "input")])]

    const stateOf = (works: boolean) => turnsOf(messages, works)[0]!.items[1]

    expect(stateOf(true)).toMatchObject({ state: "running", title: "mcp__github__create_issue" })
    expect(stateOf(false)).toMatchObject({ state: "stopped" })
  })

  it("puts files that follow each other together, and names an agent a step started", () => {
    const [first] = turnsOf(
      [
        message("m", "user", [text("Look"), picture("f1"), picture("f2")]),
        message("n", "assistant", [
          tool("s", "command", "vibest run"),
          { type: "data-vibest-session", data: { sessionId: "s2", environmentId: null, title: "Check the retry" } },
        ]),
      ],
      false,
    )

    expect(first!.items).toMatchObject([
      { type: "message" },
      { type: "files", mine: true, files: [{ place: { messageId: "m", part: "f1" } }, { place: { part: "f2" } }] },
      { type: "step", kind: "agent", title: "Check the retry", agent: { sessionId: "s2" } },
    ])
  })

  it("keeps a picture with the step that read it", () => {
    const [first] = turnsOf([message("n", "assistant", [tool("s", "read", "logo.png"), picture("f1")])], false)

    expect(first!.items).toMatchObject([{ type: "step", kind: "read", files: [{ place: { part: "f1" } }] }])
  })
})

describe("what the agent does now", () => {
  it("works, asks here, or waits in its terminal once it is known that it asks nothing here", () => {
    const turns = turnsOf([message("m", "user", [text("Go")], { time: 9 })], true)

    expect(doingOf("working", turns, undefined)).toEqual({ type: "works", since: 9, work: { type: "any" } })
    expect(doingOf("blocked", turns, undefined)).toBeNull()
    expect(doingOf("blocked", turns, [])).toEqual({ type: "terminal" })
    expect(doingOf("blocked", turns, ["asked"])).toEqual({ type: "asks" })
    expect(doingOf("idle", turns, [])).toBeNull()

    const runningStepTurns = turnsOf(
      [
        message("m", "user", [text("Go")], { executionId: 1, time: 9 }),
        message("a", "assistant", [tool("s1", "command", "git grep -n UIMessage\nmore", "input-available")], {
          executionId: 1,
          time: 10,
        }),
      ],
      true,
    )

    expect(doingOf("working", runningStepTurns, undefined)).toEqual({
      type: "works",
      since: 9,
      work: { type: "step", title: "git grep -n UIMessage" },
    })

    const decodeEvent = Schema.decodeUnknownSync(EventStream.Item)

    const thinking = written(
      [],
      decodeEvent({
        eventId: "evt_000000000002TestTestTestTe",
        createdAt: 1,
        environmentId: DEMO_MACHINE,
        type: "session.reasoning.started",
        data: { sessionId: DEMO.runner, ordinal: 0 },
      }),
    )

    expect(doingOf("working", runningStepTurns, undefined, thinking)).toEqual({
      type: "works",
      since: 9,
      work: { type: "thinking" },
    })

    const steered = turnsOf(
      [
        message("a", "user", [text("Write a long answer")], { executionId: 1, time: 0 }),
        message("b", "assistant", [text("Sixty lines.")], { executionId: 1, time: 10 }),
        message("c", "user", [text("Then change a file")], { executionId: 1, time: 58_000 }),
        message("d", "assistant", [tool("s1", "edit", "notes.md", "input-available")], {
          executionId: 1,
          time: 58_010,
        }),
      ],
      true,
    )

    expect(doingOf("working", steered, undefined)).toEqual({
      type: "works",
      since: 0,
      work: { type: "step", title: "notes.md" },
    })

    const finishedOnly = [turn([], ended(20_000))]

    expect(doingOf("working", finishedOnly, undefined)).toEqual({
      type: "works",
      since: null,
      work: { type: "any" },
    })
  })

  it("writes a duration in at most two units", () => {
    expect([12_400, 252_000, 3_780_000].map(duration)).toEqual(["12s", "4m 12s", "1h 3m"])
  })

  it("shows a refused step's reason on the folded line and keeps it denied when expanded or interrupted", () => {
    const withWords = turn(
      [tool("s1", "command", "Make the build folder", "output-denied", "Skip build folder for now.")],
      ended(2_000),
    )

    expect(turnRows(withWords, NONE)[1]!.line).toEqual({
      type: "worked",
      went: "2s",
      steps: "1 step",
      answers: "Skip build folder for now.",
    })
    expect(turnRows(withWords, new Set(["turn-1/worked"]))[2]!.line).toMatchObject({
      type: "item",
      item: { type: "step", state: "denied", reason: "Skip build folder for now." },
    })

    const bare = turn(
      [tool("s2", "command", "Make the build folder", "output-denied")],
      ended(2_000, { outcome: "interrupted" }),
    )

    expect(turnRows(bare, NONE)[1]!.line).toEqual({
      type: "worked",
      went: "Stopped after 2s",
      steps: "1 step",
      answers: "",
    })
    expect(turnRows(bare, new Set(["turn-1/worked"]))[2]!.line).toMatchObject({
      type: "item",
      item: { type: "step", state: "denied", reason: null },
    })
  })
})
