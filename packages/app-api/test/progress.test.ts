import type { AgentStatus } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"
import type { VibestSession } from "@vibest/state/vibest-model"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"

import { DEMO, VIBEST } from "../src/demo-data.ts"
import { storyOf } from "../src/demo-stories.ts"
import { demoSession, storyteller, tellTurn } from "../src/demo-story.ts"
import { helpersAtWork, openTodo } from "../src/progress.ts"
import { turnsOf } from "../src/turns.ts"

const recorded = Schema.decodeUnknownSync(Schema.Array(Transcript.Message))

const helper = (status: AgentStatus): VibestSession => ({
  session: demoSession(DEMO.runner, VIBEST, "Helper"),
  local: true,
  parent: DEMO.release,
  address: null,
  status,
  branch: "",
})

const lineOf = (...statuses: AgentStatus[]) => {
  const line = helpersAtWork(statuses.map(helper))

  return line === null ? null : [line.all, line.working, line.needs].filter(Boolean).join(" · ")
}

const REPORT = "A helper reports"

const NOTES = "Notes"

const FIVE = ["Read", "Run the tests", "Tell", "Write", "Publish"]

const listAt = (at: number) =>
  FIVE.map((content, n) => {
    if (n < at) return { content, status: "completed" as const }

    return { content, status: n === at ? ("in_progress" as const) : ("pending" as const) }
  })

const todoOf = (...steps: ReadonlyArray<typeof REPORT | typeof NOTES | ReturnType<typeof listAt>>) => {
  const tell = storyteller(new Map())
  const story = storyOf(demoSession(DEMO.release, VIBEST, "Ship 1.4"), "idle")

  for (const [n, step] of steps.entries())
    tellTurn(
      story,
      {
        startedAt: n,
        said: [{ messageId: n, text: "Go on", ...(step === REPORT && { sender: { type: "vibest" } }) }],
      },
      [step === NOTES || step === REPORT ? tell.use("notes", step) : tell.todos("To-dos", step)],
    )

  const todo = openTodo(turnsOf(recorded(story.messages), false))

  return todo === null ? null : [todo.words, todo.done]
}

describe("how far a main agent is", () => {
  it("says what its helpers do while one works or needs somebody", () => {
    expect(lineOf("working", "working", "blocked")).toBe("3 helpers · 2 working · 1 needs you")
    expect(helpersAtWork([helper("working"), helper("working"), helper("blocked")])?.total).toBe(3)
    expect(lineOf("working")).toBe("1 helper · 1 working")
    expect(lineOf("idle", "blocked", "done", "error")).toBe("4 helpers · 2 need you")
    expect(lineOf("idle", "done")).toBeNull()
    expect(lineOf()).toBeNull()
  })

  it("names the to-do it is at, until the list is done or left behind", () => {
    const open = listAt(1)

    expect(todoOf(listAt(0), open)).toEqual(["Run the tests", "2 of 5"])
    expect(todoOf(open, NOTES)).toEqual(["Run the tests", "2 of 5"])
    expect(todoOf(open.map((todo) => ({ ...todo, status: "pending" as const })))).toEqual(["Read", "1 of 5"])
    expect(todoOf(open, listAt(5))).toBeNull()
    expect(todoOf(open, REPORT, REPORT, REPORT)).toEqual(["Run the tests", "2 of 5"])
    expect(todoOf(open, NOTES, NOTES)).toBeNull()
  })
})
