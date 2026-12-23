import { assert, describe, it } from "@effect/vitest"
import type { Schema } from "effect"

import { claudeRequest } from "../src/claude-request.ts"
import { opencodeRequest } from "../src/opencode-request.ts"

const claudeAsks = (tool_name: string, tool_input: Schema.JsonObject, more: Schema.JsonObject = {}) =>
  claudeRequest({ hook_event_name: "PermissionRequest", tool_name, tool_input, ...more })?.asks

const decided = (decision: Schema.JsonObject) => ({
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
})

describe("Claude's requests", () => {
  it("a permission: what would run, Claude's own suggestion as a choice, and each answer as the hook takes it", () => {
    const suggestions = [
      {
        type: "addRules",
        rules: [{ toolName: "Bash", ruleContent: "npm test" }],
        behavior: "allow",
        destination: "localSettings",
      },
    ]

    const asks = claudeAsks(
      "Bash",
      { command: "npm test", description: "Run the tests" },
      { permission_suggestions: suggestions },
    )

    assert.deepStrictEqual(asks?.asked, {
      type: "permission",
      toolName: "Bash",
      kind: "command",
      title: "npm test",
      detail: "npm test",
      options: [
        { optionId: "allow", label: "Yes", effect: "allow" },
        {
          optionId: "allow_always",
          label: "Yes, and allow Bash(npm test) in this folder",
          effect: "allow_always",
        },
        { optionId: "deny", label: "No", effect: "deny" },
      ],
    })

    const answer = (optionId: string, text?: string) =>
      asks?.answer({ type: "option", optionId, ...(text !== undefined && { text }) })

    assert.deepStrictEqual(answer("allow"), decided({ behavior: "allow" }))
    assert.deepStrictEqual(answer("allow_always"), decided({ behavior: "allow", updatedPermissions: suggestions }))
    assert.deepStrictEqual(answer("deny"), decided({ behavior: "deny", interrupt: true }))
    assert.deepStrictEqual(answer("deny", "Use bun"), decided({ behavior: "deny", message: "Use bun" }))
  })

  it("an edit to allow shows its patch", () => {
    const asked = claudeAsks("Edit", { file_path: "/work/a.ts", old_string: "one", new_string: "two" })?.asked

    assert.deepInclude(asked, {
      kind: "edit",
      title: "/work/a.ts",
      detail: "--- /work/a.ts\n+++ /work/a.ts\n@@ -1,1 +1,1 @@\n-one\n+two",
    })
  })

  it("a question and a plan are answered with the call's own input", () => {
    const input = {
      questions: [
        {
          question: "Which framework?",
          header: "Framework",
          options: [{ label: "React", description: "Components" }, { label: "Vue" }],
          multiSelect: true,
        },
      ],
    }

    const question = claudeAsks("AskUserQuestion", input)
    assert.deepStrictEqual(question?.asked, {
      type: "question",
      questions: [
        {
          question: "Which framework?",
          header: "Framework",
          options: [{ label: "React", description: "Components" }, { label: "Vue" }],
          multiple: true,
        },
      ],
    })
    assert.deepStrictEqual(
      question?.answer({ type: "choices", choices: [["React", "Vue"]] }),
      decided({ behavior: "allow", updatedInput: { ...input, answers: { "Which framework?": "React, Vue" } } }),
    )

    const plan = claudeAsks("ExitPlanMode", { plan: "## Steps" })
    assert.deepInclude(plan?.asked, { type: "plan", plan: "## Steps" })
    assert.deepStrictEqual(
      plan?.answer({ type: "option", optionId: "allow" }),
      decided({ behavior: "allow", updatedInput: { plan: "## Steps" } }),
    )
  })

  it("a call of one of Claude's own agents is left to the terminal", () => {
    assert.isUndefined(claudeAsks("Bash", { command: "ls" }, { agent_id: "a1" }))
  })

  it("a call the terminal answered names the same tool and content, and asks nothing", () => {
    assert.deepStrictEqual(claudeRequest({ type: "settled", tool_name: "Bash", tool_input: { command: "npm test" } }), {
      toolName: "Bash",
      detail: "npm test",
    })
  })
})

describe("OpenCode's questions", () => {
  it("a form of the question tool, answered with one value for each field", () => {
    const asks = opencodeRequest({
      type: "form",
      fields: [
        {
          key: "q0",
          type: "string",
          title: "Color",
          description: "Which color?",
          options: [{ value: "Red", label: "Red", description: "Warm" }],
          custom: true,
        },
        { key: "q1", type: "multiselect", title: "Sizes", description: "Which sizes?", options: [], custom: true },
      ],
    })?.asks

    assert.deepStrictEqual(asks?.asked, {
      type: "question",
      questions: [
        {
          question: "Which color?",
          header: "Color",
          options: [{ label: "Red", description: "Warm" }],
          multiple: false,
        },
        { question: "Which sizes?", header: "Sizes", options: [], multiple: true },
      ],
    })
    assert.deepStrictEqual(asks?.answer({ type: "choices", choices: [["Red"], ["S", "M"]] }), {
      q0: "Red",
      q1: ["S", "M"],
    })
  })
})
