import { expect, it } from "vitest"

import { LOCAL, sessionOf } from "../fakes/vibest-mock.ts"
import { asked, waiting } from "../src/asked.ts"
import { emptyState } from "../src/watch-state.ts"

const planned = (description: string, facts: readonly string[] = []) => ({
  id: "r1",
  title: "Plan",
  description,
  metadata: { kind: "plan" },
  facts,
  fields: [],
})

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
    [{ environmentId: LOCAL, sessionId: "question", requestId: "r1", createdAt: 3 }],
    ({ environmentId, sessionId }) => {
      reads.push(`${environmentId}:${sessionId}`)

      return planned("# Fix")
    },
  )

  expect(reads).toEqual([LOCAL + ":question"])
  expect(rows.map((row) => row.summary)).toEqual(["Plan: Fix", "Review", "Stopped with an error"])
})

it("shows the questions in order, with their choices", () => {
  const choices = (...labels: string[]) => labels.map((label) => ({ value: label, label }))

  expect(
    asked(agent, {
      id: "r1",
      title: "Questions",
      metadata: { kind: "question" },
      facts: [],
      fields: [
        { key: "q0", type: "string", description: "Where?", options: choices("Here", "Home") },
        { key: "q1", type: "multiselect", description: "When?", options: choices("Now") },
      ],
    }),
  ).toEqual({ line: "Where?", facts: [], more: "- Here\n- Home\n\nWhen?\n\n- Now" })
})

const permission = { id: "r1", action: "edit", title: "README.md", detail: "", facts: [], always: null }

it("shows the path from the session folder and keeps the entire edit in a code block", () => {
  const patch = "--- /repo/README.md\n+++ /repo/README.md\n@@ -0,0 +1,1 @@\n+```"

  expect(asked(agent, { ...permission, title: "/repo/README.md", detail: patch + "\n" })).toEqual({
    line: "Edit a file: README.md",
    facts: [],
    more: "````diff\n" + patch + "\n````",
  })
})

it("does not repeat a command as the heading when the program used it as its title", () => {
  const detail = "git diff --stat"
  const command = { ...permission, action: "command", title: detail, detail }

  expect(asked(agent, command)).toEqual({ line: "Run a command", facts: [], more: "```\ngit diff --stat\n```" })
  expect(asked(agent, { ...command, title: "Inspect the changes" }).line).toBe("Run a command: Inspect the changes")
})

it("shows a file to write as plain text when its old text is not known", () => {
  expect(asked(agent, { ...permission, detail: "- one\n+ two\n" }).more).toBe("```\n- one\n+ two\n```")
})

it("names a tool that is not one of the known kinds once, as its title does", () => {
  const title = "github: search issues · live text"
  expect(asked(agent, { ...permission, action: "mcp__github__search_issues", title }).line).toBe(title)
})

it("shows everything a permission or plan would allow, even without a body", () => {
  const facts = ["Replaces the whole file if it exists", "Also changes the mode"]
  expect(asked(agent, { ...permission, detail: "new", facts }).facts).toEqual(facts)
  expect(asked(agent, planned("", ["Also asks to allow Bash: run tests"]))).toEqual({
    line: "Plan",
    facts: ["Also asks to allow Bash: run tests"],
    more: null,
  })
})

it("shows a plan by its first heading, or the fallback when a harness gives no question", () => {
  const plan = "# Add a toolbar\n\nSteps"
  expect(asked(agent, planned(plan))).toEqual({ line: "Plan: Add a toolbar", more: plan, facts: [] })
  expect(asked(agent)).toEqual({ line: "Waits for your answer", more: null })
  expect(asked(sessionOf({ status: "error" }))).toEqual({ line: "Stopped with an error", more: null })
})
