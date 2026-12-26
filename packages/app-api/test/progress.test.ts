import type { AgentStatus } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"
import type { VibestSession } from "@vibest/state/vibest-model"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"

import { DEMO, VIBEST } from "../src/demo-data.ts"
import { storyOf } from "../src/demo-stories.ts"
import { demoSession, storyteller, tellTurn } from "../src/demo-story.ts"
import { helpersAtWork, openTodo, todoLines } from "../src/progress.ts"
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

const todoOf = (...titles: string[]) => {
  const tell = storyteller(new Map())
  const story = storyOf(demoSession(DEMO.release, VIBEST, "Ship 1.4"), "idle")

  for (const [n, title] of titles.entries())
    tellTurn(
      story,
      {
        startedAt: n,
        said: [{ messageId: n, text: "Go on", ...(title === REPORT && { sender: { type: "vibest" } }) }],
      },
      [tell.use("TodoWrite", title, "")],
    )

  const todo = openTodo(turnsOf(recorded(story.messages), story.turns, false))

  return todo === null ? null : [todo.words, todo.done]
}

describe("how far a main agent is", () => {
  it("says what its helpers do while one works or needs somebody", () => {
    expect(lineOf("working", "working", "blocked")).toBe("3 helpers · 2 working · 1 needs you")
    expect(lineOf("working")).toBe("1 helper · 1 working")
    expect(lineOf("idle", "blocked", "done", "error")).toBe("4 helpers · 2 need you")
    expect(lineOf("idle", "done")).toBeNull()
    expect(lineOf()).toBeNull()
  })

  it("names the to-do it is at, until the list is done or left behind", () => {
    const open = "To-dos · Run the tests · 2 of 5"

    expect(todoOf("To-dos · Read · 1 of 5", open)).toEqual(["Run the tests", "2 of 5"])
    expect(todoOf(open, "Notes")).toEqual(["Run the tests", "2 of 5"])
    expect(todoOf(open, "To-dos")).toBeNull()
    expect(todoOf(open, REPORT, REPORT, REPORT)).toEqual(["Run the tests", "2 of 5"])
    expect(todoOf(open, "Notes", "Notes")).toBeNull()
  })

  it("reads the list", () => {
    expect(todoLines("✓ Read\n→ Run the tests\n○ Tell\n✕ Publish")).toEqual([
      { state: "done", text: "Read" },
      { state: "current", text: "Run the tests" },
      { state: "open", text: "Tell" },
      { state: "canceled", text: "Publish" },
    ])
  })
})
