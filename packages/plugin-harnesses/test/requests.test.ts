import { assert, describe, it } from "@effect/vitest"
import type { Schema } from "effect"

import { claudeRequest } from "../src/claude-request.ts"
import { opencodeRequest } from "../src/opencode-request.ts"
import { piRequest } from "../src/pi-request.ts"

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
      title: "Run the tests",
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
  })

  it("a plan has three yeses, each with the mode Claude goes on in, and a no with the person's words", () => {
    const plan = claudeAsks("ExitPlanMode", { plan: "## Steps" })
    assert.deepInclude(plan?.asked, {
      type: "plan",
      plan: "## Steps",
      options: [
        { optionId: "allow_auto", label: "Yes, and go on in Auto", effect: "allow_always" },
        { optionId: "allow_edits", label: "Yes, and accept edits", effect: "allow_always" },
        { optionId: "allow", label: "Yes, and ask before each edit", effect: "allow" },
        { optionId: "deny", label: "No", effect: "deny" },
      ],
    })

    for (const [optionId, mode] of [
      ["allow_auto", "auto"],
      ["allow_edits", "acceptEdits"],
      ["allow", "default"],
    ] as const)
      assert.deepStrictEqual(
        plan?.answer({ type: "option", optionId }),
        decided({
          behavior: "allow",
          updatedInput: { plan: "## Steps" },
          updatedPermissions: [{ type: "setMode", mode, destination: "session" }],
        }),
      )

    assert.deepStrictEqual(
      plan?.answer({ type: "option", optionId: "deny", text: "Shorter" }),
      decided({ behavior: "deny", message: "Shorter" }),
    )
  })

  it("a request of one of Claude's own agents says which one asks", () => {
    const asks = claudeAsks("Bash", { command: "ls" }, { type: "asked", agent_id: "a1", agent_type: "Explore" })
    assert.strictEqual(asks?.subagent, "Explore")
    assert.strictEqual(asks?.asked.type, "permission")
    assert.deepStrictEqual(asks?.answer({ type: "option", optionId: "deny" }), decided({ behavior: "deny" }))
  })

  it("the command hook never waits for one of Claude's own agents, since Claude shows no dialog until it ends", () => {
    const agent = { agent_id: "a1", agent_type: "Plan" }
    assert.isUndefined(claudeAsks("Bash", { command: "ls" }, agent))
    assert.isUndefined(claudeAsks("ExitPlanMode", { plan: "## One" }, { type: "asked", ...agent }))
  })

  it("what the terminal answered is recognised by the agent that asked and by what it asked", () => {
    const callOf = (event: Schema.JsonObject) => claudeRequest(event)?.call

    const questionOf = (question: string) => ({ questions: [{ question, options: [{ label: "A" }, { label: "B" }] }] })

    const events: ReadonlyArray<Schema.JsonObject> = [
      { tool_name: "Bash", tool_input: { command: "npm test" } },
      { tool_name: "Bash", tool_input: { command: "npm test" }, agent_id: "a1" },
      { tool_name: "AskUserQuestion", tool_input: questionOf("Which one?") },
      { tool_name: "AskUserQuestion", tool_input: questionOf("And then?") },
      { tool_name: "ExitPlanMode", tool_input: { plan: "## One" } },
      { tool_name: "ExitPlanMode", tool_input: { plan: "## Two" } },
    ]

    const asked = events.map((event) => callOf({ type: "asked", hook_event_name: "PermissionRequest", ...event }))
    assert.deepStrictEqual(
      events.map((event) => callOf({ type: "settled", ...event })),
      asked,
    )
    assert.strictEqual(new Set(asked).size, events.length)
    assert.isUndefined(claudeRequest({ type: "settled", ...events[0]! })?.asks)
  })
})

describe("OpenCode's requests", () => {
  it("a form with several questions is answered by its fields' values; one that takes only its options says so", () => {
    const asks = opencodeRequest({
      id: "frm_1",
      title: "Questions",
      fields: [
        {
          key: "q0",
          type: "string",
          title: "Color",
          description: "Which color?",
          options: [{ value: "red", label: "Red", description: "Warm" }],
          custom: true,
        },
        { key: "q1", type: "multiselect", title: "Size", options: [{ value: "s", label: "Small" }] },
        { key: "q2", type: "string" },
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
        { question: "Size", header: "Size", options: [{ label: "Small" }], multiple: true, ownWords: false },
        { question: "Questions", header: "Questions", options: [], multiple: false },
      ],
    })
    assert.deepStrictEqual(asks?.answer({ type: "choices", choices: [["Red"], ["Small"], ["a word"]] }), {
      q0: "red",
      q1: ["s"],
      q2: "a word",
    })
    assert.deepStrictEqual(asks?.answer({ type: "choices", choices: [["Teal"], [], []] }), { q0: "Teal" })
  })

  it("a subagent's form names it; a page to open or a field that depends on another stays in the terminal", () => {
    const form = (field: Schema.JsonObject) =>
      opencodeRequest({ id: "frm_1", title: "Web Search", subagent: "explore", fields: [field] })

    assert.strictEqual(form({ key: "a", type: "string" })?.asks?.subagent, "explore")
    assert.isUndefined(form({ key: "a", type: "external", url: "https://example.com" }))
    assert.isUndefined(form({ key: "a", type: "string", when: [{ key: "b", op: "eq", value: "x" }] }))
  })
})

describe("Pi's requests", () => {
  it("a choice, a yes or no and an input of an extension", () => {
    const asked = (dialog: Schema.JsonObject) => {
      const request = piRequest(dialog)?.asks?.asked

      return request?.type === "question" ? request.questions : undefined
    }

    assert.deepStrictEqual(asked({ title: "Which color?", options: ["Red", "Blue"] }), [
      { question: "Which color?", options: [{ label: "Red" }, { label: "Blue" }], multiple: false, ownWords: false },
    ])
    assert.deepStrictEqual(asked({ title: "Delete?", message: "The file goes.", options: ["Yes", "No"] }), [
      {
        question: "The file goes.",
        header: "Delete?",
        options: [{ label: "Yes" }, { label: "No" }],
        multiple: false,
        ownWords: false,
      },
    ])
    assert.deepStrictEqual(asked({ title: "Which name?", options: [] }), [
      { question: "Which name?", options: [], multiple: false },
    ])

    const answer = piRequest({ title: "Which name?", options: [] })?.asks?.answer
    assert.deepStrictEqual(answer?.({ type: "choices", choices: [["Ada"]] }), { chosen: "Ada" })
    assert.deepStrictEqual(answer?.({ type: "choices", choices: [[]] }), { chosen: null })
  })
})
