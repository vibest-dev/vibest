import { expect, it } from "vitest"

import { LOCAL, sessionOf } from "../fakes/vibest-mock.ts"
import { asked, waiting } from "../src/asked.ts"
import { emptyState } from "../src/watch-state.ts"

const agent = sessionOf({ status: "blocked", directory: "/repo" })

it("orders items and terminal questions together and only reads agents with questions", () => {
  const failure = sessionOf({ sessionId: "failed", status: "error", activeAt: 1 })
  const question = sessionOf({ sessionId: "question", status: "blocked", activeAt: 3 })
  const state = { ...emptyState(""), sessions: [failure, question] }
  const reads: string[] = []

  const rows = waiting(
    state,
    [
      {
        environmentId: LOCAL,
        projectId: "p",
        attentionId: "a",
        issueId: null,
        sessionId: null,
        createdAt: 2,
        updatedAt: 2,
        resolvedAt: null,
        summary: "Review",
        ui: null,
      },
    ],
    (key) => {
      reads.push(key)

      return { type: "plan", plan: "# Fix", facts: [], options: [] }
    },
  )

  expect(reads).toEqual([LOCAL + ":question"])
  expect(rows.map((row) => row.summary)).toEqual(["Plan: Fix", "Review", "Stopped with an error"])
})

it("shows the questions in order, with their choices", () => {
  expect(
    asked(agent, {
      type: "question",
      questions: [
        { question: "Where?", multiple: false, options: [{ label: "Here" }, { label: "Home" }] },
        { question: "When?", multiple: false, options: [{ label: "Now" }] },
      ],
    }),
  ).toEqual({ line: "Where?", more: "- Here\n- Home\n\nWhen?\n\n- Now" })
})

it("shows the path from the session folder and keeps the entire edit in a code block", () => {
  expect(
    asked(agent, {
      type: "permission",
      toolName: "Edit",
      kind: "edit",
      title: "/repo/README.md",
      detail: "+```\n",
      facts: [],
      options: [],
    }),
  ).toEqual({ line: "README.md", facts: [], more: "````diff\n+```\n````" })
})

it("shows everything a permission or plan would allow, even without a body", () => {
  const facts = ["Replaces the whole file if it exists", "Also changes the mode"]

  const write = asked(agent, {
    type: "permission",
    kind: "edit",
    title: "README.md",
    toolName: "Write",
    detail: "new",
    facts,
    options: [],
  })

  const plan = asked(agent, { type: "plan", plan: "", facts: ["Also asks to allow Bash: run tests"], options: [] })

  expect(write.facts).toEqual(facts)
  expect(plan.facts).toEqual(["Also asks to allow Bash: run tests"])
})

it("shows a plan by its first heading, or the fallback when a harness gives no question", () => {
  const plan = "# Add a toolbar\n\nSteps"

  expect(asked(agent, { type: "plan", plan, facts: [], options: [] })).toEqual({
    line: "Plan: Add a toolbar",
    more: plan,
    facts: [],
  })
  expect(asked(agent)).toEqual({ line: "Waits for your answer", more: null })
  expect(asked(sessionOf({ status: "error" }))).toEqual({ line: "Stopped with an error", more: null })
})
