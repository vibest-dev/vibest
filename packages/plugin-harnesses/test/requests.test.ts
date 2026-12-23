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
      facts: [],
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

  it("a card says what else a yes allows, and shows the whole input when the short form cannot say it", () => {
    const shown = (toolName: string, input: Schema.JsonObject) => {
      const asked = claudeAsks(toolName, input)?.asked

      return asked?.type === "permission" ? { detail: asked.detail, facts: asked.facts } : undefined
    }

    const edit = { file_path: "/work/a.ts", old_string: "one", new_string: "two" }

    assert.deepStrictEqual(shown("Bash", { command: "npm test", timeout: 1000, dangerouslyDisableSandbox: true }), {
      detail: "npm test",
      facts: ["Runs outside the sandbox"],
    })
    assert.deepStrictEqual(shown("Edit", { ...edit, replace_all: true })?.facts, ["Replaces every match in the file"])
    assert.deepStrictEqual(shown("Edit", { ...edit, replace_all: false })?.facts, [])

    assert.deepStrictEqual(shown("Write", { file_path: "/work/a.json", content: "{\n}\n" }), {
      detail: "{\n}\n",
      facts: ["Replaces the whole file if it exists"],
    })

    for (const [toolName, input] of [
      ["NotebookEdit", { notebook_path: "/work/a.ipynb", cell_id: "c1", new_source: "", edit_mode: "delete" }],
      ["Bash", { command: "npm test", as_root: true }],
      ["mcp__db__drop", { table: "users" }],
    ] as const)
      assert.deepStrictEqual(shown(toolName, input), { detail: JSON.stringify(input, null, 2), facts: [] })

    const plan = (more: Schema.JsonObject) => {
      const asked = claudeAsks("ExitPlanMode", { plan: "## Steps", planFilePath: "/plans/a.md", ...more })?.asked

      return asked?.type === "plan" ? { plan: asked.plan, facts: asked.facts } : undefined
    }

    assert.include(plan({ also_allows: "Bash" })?.plan, '"also_allows": "Bash"')
    assert.include(plan({ allowedPrompts: [{ tool: "Bash", prefix: "npm" }] })?.plan, '"prefix": "npm"')
    assert.deepStrictEqual(
      plan({
        allowedPrompts: [
          { tool: "Bash", prompt: "run any test command" },
          { tool: "Bash", prompt: "install packages" },
        ],
      }),
      {
        plan: "## Steps",
        facts: ["Also asks to allow Bash: run any test command", "Also asks to allow Bash: install packages"],
      },
    )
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
