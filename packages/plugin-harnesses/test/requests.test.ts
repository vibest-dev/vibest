import { assert, describe, it } from "@effect/vitest"
import { textFiles } from "@vibest/core/fakes/files"
import type { Harness } from "@vibest/plugin/builtin"
import type { Form } from "@vibest/schema/form"
import type { Permission } from "@vibest/schema/permission"
import { Effect, type Schema } from "effect"

import { claudeRequest, claudeRequests } from "../src/claude-request.ts"
import { opencodeRequest } from "../src/opencode-request.ts"
import { piRequest } from "../src/pi-request.ts"
import { agyRequest, grokRequest } from "../src/typed-request.ts"

const formOf = (request: Harness.HarnessRequest | undefined) =>
  request?.asks?.type === "form" ? request.asks : assert.fail("no form")

const permissionOf = (request: Harness.HarnessRequest | undefined) =>
  request?.asks?.type === "permission" ? request.asks : assert.fail("no permission")

const claudeAsks = (tool_name: string, tool_input: Schema.JsonObject, more: Schema.JsonObject = {}) =>
  claudeRequest({ hook_event_name: "PermissionRequest", tool_name, tool_input, ...more })

const decided = (decision: Schema.JsonObject) => ({
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
})

describe("questions answered by a message", () => {
  const size = { question: "Size", options: ["Small", "Large"], is_multi_select: false }
  const toppings = { question: "Toppings", options: ["Cheese", "Olives", "Peppers"], is_multi_select: true }
  const call = "call-1\nfc_2"
  const grok = { toolName: "ask_user_question", toolUseId: call }
  const agy = { name: "ask_question", id: call }

  for (const asked of [[size], [size, toppings]]) {
    it(`Grok and agy list and answer ${asked.length} questions with their labels, not tool ids`, () => {
      const a = agyRequest({ hookEventName: "PreToolUse", toolCall: { ...agy, args: { questions: asked } } })

      const g = grokRequest({
        hook_event_name: "PreToolUse",
        ...grok,
        toolInput: {
          title: "Order",
          questions: asked.map(({ question, options, is_multi_select }) => ({
            prompt: question,
            options: options.map((label) => ({ id: label.toLowerCase(), label })),
            ...(is_multi_select && { allow_multiple: true }),
          })),
        },
      })

      assert.strictEqual(formOf(g).form.title, "Order")
      assert.strictEqual(formOf(a).form.title, "Questions")

      for (const request of [a, g]) {
        const { form, answer, cancelled } = formOf(request)
        assert.strictEqual(request?.call, call)
        assert.deepStrictEqual(
          form.fields,
          asked.map(({ question, options, is_multi_select }, n) => ({
            key: `q${n}`,
            description: question,
            required: true,
            type: is_multi_select ? "multiselect" : "string",
            options: options.map((label) => ({ value: label, label })),
            custom: true,
          })),
        )
        assert.isNull(cancelled(undefined))

        if (asked.length === 1) {
          assert.strictEqual(answer({ q0: "Large" }), "Large")
          assert.strictEqual(answer({ q0: "Medium, thin crust" }), "Medium, thin crust")
        } else {
          assert.strictEqual(
            answer({ q0: "Large", q1: ["Cheese", "Peppers"] }),
            "Size: Large. Toppings: Cheese, Peppers.",
          )
          assert.strictEqual(
            answer({ q0: "Medium", q1: ["Cheese", "Extra basil"] }),
            "Size: Medium. Toppings: Cheese, Extra basil.",
          )
        }
      }
    })
  }

  it("a post ends just its call, including a question Grok refused to show; plans are not questions", () => {
    assert.deepStrictEqual(agyRequest({ hookEventName: "PostToolUse", toolCall: agy }), { call })
    assert.deepStrictEqual(grokRequest({ hook_event_name: "PostToolUse", ...grok }), { call })
    assert.deepStrictEqual(
      grokRequest({ hook_event_name: "PostToolUseFailure", ...grok, error: "Placeholder question not shown" }),
      { call, asks: null },
    )
    assert.deepStrictEqual(
      grokRequest({ hook_event_name: "PostToolUse", ...grok, toolResult: { rejected: { reason: "declined" } } }),
      { call, asks: null },
    )
    assert.isUndefined(grokRequest({ hook_event_name: "PreToolUse", toolName: "CreatePlan", toolUseId: call }))
  })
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

    const { toolName, permission, answer } = permissionOf(
      claudeAsks(
        "Bash",
        { command: "npm test", description: "Run the tests" },
        { permission_suggestions: suggestions },
      ),
    )

    assert.strictEqual(toolName, "Bash")
    assert.deepStrictEqual(permission, {
      action: "command",
      title: "Run the tests",
      detail: "npm test",
      facts: [],
      always: "Yes, and allow Bash(npm test) in this folder",
    })

    const given = (decision: Permission.Decision, message?: string) => answer({ decision, message })

    assert.deepStrictEqual(given("once"), decided({ behavior: "allow" }))
    assert.deepStrictEqual(given("always"), decided({ behavior: "allow", updatedPermissions: suggestions }))
    assert.deepStrictEqual(given("reject"), decided({ behavior: "deny", interrupt: true }))
    assert.deepStrictEqual(given("reject", "Use bun"), decided({ behavior: "deny", message: "Use bun" }))
  })

  it("a tool without a kind of its own is named as Claude names it, and its title names it before what it is about", () => {
    const { permission } = permissionOf(claudeAsks("mcp__db__drop", { table: "users" }))
    assert.strictEqual(permission.action, "mcp__db__drop")
    assert.strictEqual(permission.title, "db: drop")
    assert.isNull(permission.always)

    const search = permissionOf(claudeAsks("mcp__github__search_issues", { query: "live text" }))
    assert.strictEqual(search.permission.title, "github: search issues · live text")
    assert.strictEqual(search.subject, "live text", "a notice names the tool itself")
  })

  it("an edit to allow shows its patch", () => {
    const { permission } = permissionOf(
      claudeAsks("Edit", { file_path: "/work/a.ts", old_string: "one", new_string: "two" }),
    )

    assert.deepInclude(permission, {
      action: "edit",
      title: "/work/a.ts",
      detail: "--- /work/a.ts\n+++ /work/a.ts\n@@ -1,1 +1,1 @@\n-one\n+two",
    })
  })

  it.effect(
    "a file to write is compared with the one on the disk; the text alone is shown when that one cannot be read",
    () =>
      Effect.gen(function* () {
        const disk = new Map([
          ["/work/old.txt", "one\ntwo\nthree\n"],
          ["/work/picture.png", "\0PNG"],
          ["/work/large.txt", "x".repeat(2 * 1024 * 1024)],
          ["/work/long.txt", "x\n".repeat(3000)],
        ])

        const ask = claudeRequests({
          ...textFiles((file) => disk.get(file)),
          readFileString: (file) => Effect.sync(() => disk.get(file) ?? ""),
        })

        const written = (file_path: string, content: string, more: Schema.JsonObject = {}) =>
          Effect.map(
            ask({
              hook_event_name: "PermissionRequest",
              tool_name: "Write",
              tool_input: { file_path, content, ...more },
            }),
            (request) => permissionOf(request).permission.detail,
          )

        assert.strictEqual(
          yield* written("/work/old.txt", "one\n2\nthree\n"),
          "--- /work/old.txt\n+++ /work/old.txt\n@@ -1,3 +1,3 @@\n one\n-two\n+2\n three",
        )
        assert.strictEqual(
          yield* written("/work/old.txt", ""),
          "--- /work/old.txt\n+++ /work/old.txt\n@@ -1,3 +0,0 @@\n-one\n-two\n-three",
        )
        assert.strictEqual(
          yield* written("/work/new.txt", "one\ntwo\n"),
          "--- /work/new.txt\n+++ /work/new.txt\n@@ -0,0 +1,2 @@\n+one\n+two",
        )

        for (const name of ["/work/picture.png", "/work/large.txt", "old.txt"])
          assert.strictEqual(yield* written(name, "one\n"), "one\n", name)
        assert.strictEqual(yield* written("/work/long.txt", "y\n".repeat(3000)), "y\n".repeat(3000))
        assert.include(yield* written("/work/old.txt", "one\n", { mode: "append" }), '"mode": "append"')
      }),
  )

  it("a card says what else a yes allows, and shows the whole input when the short form cannot say it", () => {
    const shown = (toolName: string, input: Schema.JsonObject) => {
      const { detail, facts } = permissionOf(claudeAsks(toolName, input)).permission

      return { detail, facts }
    }

    const edit = { file_path: "/work/a.ts", old_string: "one", new_string: "two" }

    assert.deepStrictEqual(shown("Bash", { command: "npm test", timeout: 1000, dangerouslyDisableSandbox: true }), {
      detail: "npm test",
      facts: ["Runs outside the sandbox"],
    })
    assert.deepStrictEqual(shown("Edit", { ...edit, replace_all: true }).facts, ["Replaces every match in the file"])
    assert.deepStrictEqual(shown("Edit", { ...edit, replace_all: false }).facts, [])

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
      const input = { plan: "## Steps", planFilePath: "/plans/a.md", ...more }
      const { description, facts } = formOf(claudeAsks("ExitPlanMode", input)).form

      return { description, facts }
    }

    assert.include(plan({ also_allows: "Bash" }).description, '"also_allows": "Bash"')
    assert.include(plan({ allowedPrompts: [{ tool: "Bash", prefix: "npm" }] }).description, '"prefix": "npm"')
    assert.deepStrictEqual(
      plan({
        allowedPrompts: [
          { tool: "Bash", prompt: "run any test command" },
          { tool: "Bash", prompt: "install packages" },
        ],
      }),
      {
        description: "## Steps",
        facts: ["Also asks to allow Bash: run any test command", "Also asks to allow Bash: install packages"],
      },
    )
  })

  it("a question is a form with a field for each, answered with the call's own input, or declined", () => {
    const input = {
      questions: [
        {
          question: "Which framework?",
          header: "Framework",
          options: [{ label: "React", description: "Components" }, { label: "Vue" }],
          multiSelect: true,
        },
        { question: "Which name?", options: [{ label: "App" }] },
      ],
    }

    const { form, answer, cancelled } = formOf(claudeAsks("AskUserQuestion", input))
    assert.deepStrictEqual(form, {
      title: "Questions",
      metadata: { kind: "question" },
      facts: [],
      fields: [
        {
          key: "q0",
          type: "multiselect",
          title: "Framework",
          description: "Which framework?",
          options: [
            { value: "React", label: "React", description: "Components" },
            { value: "Vue", label: "Vue" },
          ],
          custom: true,
        },
        {
          key: "q1",
          type: "string",
          description: "Which name?",
          options: [{ value: "App", label: "App" }],
          custom: true,
        },
      ],
    })
    assert.deepStrictEqual(
      answer({ q0: ["React", "Vue"], q1: "Shop" }),
      decided({
        behavior: "allow",
        updatedInput: { ...input, answers: { "Which framework?": "React, Vue", "Which name?": "Shop" } },
      }),
    )
    assert.deepStrictEqual(cancelled("Ask later"), decided({ behavior: "deny", message: "Ask later" }))
    assert.deepStrictEqual(cancelled(undefined), decided({ behavior: "deny", interrupt: true }))
  })

  it("a plan has three yeses, each with the mode Claude goes on in, and a no with the person's words", () => {
    const { form, answer, cancelled } = formOf(claudeAsks("ExitPlanMode", { plan: "## Steps" }))
    assert.deepStrictEqual(form, {
      title: "Plan",
      description: "## Steps",
      metadata: { kind: "plan" },
      facts: [],
      fields: [
        {
          key: "choice",
          type: "string",
          required: true,
          default: "allow",
          options: [
            { value: "allow_auto", label: "Yes, and go on in Auto" },
            { value: "allow_edits", label: "Yes, and accept edits" },
            { value: "allow", label: "Yes, and ask before each edit" },
            { value: "deny", label: "No" },
          ],
        },
        { key: "message", type: "string", when: [{ key: "choice", op: "eq", value: "deny" }] },
      ],
    })

    for (const [choice, mode] of [
      ["allow_auto", "auto"],
      ["allow_edits", "acceptEdits"],
      ["allow", "default"],
    ] as const)
      assert.deepStrictEqual(
        answer({ choice }),
        decided({
          behavior: "allow",
          updatedInput: { plan: "## Steps" },
          updatedPermissions: [{ type: "setMode", mode, destination: "session" }],
        }),
      )

    const shorter = decided({ behavior: "deny", message: "Shorter" })
    assert.deepStrictEqual(answer({ choice: "deny", message: "Shorter" }), shorter)
    assert.deepStrictEqual(cancelled("Shorter"), shorter)
  })

  it("a request of one of Claude's own agents says which one asks", () => {
    const { permission, answer } = permissionOf(
      claudeAsks("Bash", { command: "ls" }, { type: "asked", agent_id: "a1", agent_type: "Explore" }),
    )

    assert.strictEqual(permission.subagent, "Explore")
    assert.deepStrictEqual(answer({ decision: "reject" }), decided({ behavior: "deny" }))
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
  it("a form keeps its fields, and OpenCode gets the answer to them or that it was declined", () => {
    const fields = [
      {
        key: "q0",
        type: "string",
        title: "Color",
        description: "Which color?",
        options: [{ value: "red", label: "Red", description: "Warm" }],
        custom: true,
      },
      { key: "q1", type: "multiselect", title: "Size", options: [{ value: "s", label: "Small" }] },
      { key: "q2", type: "string", when: [{ key: "q0", op: "eq", value: "red" }] },
    ] as const satisfies ReadonlyArray<Form.Field>

    const request = opencodeRequest({ id: "frm_1", title: "Questions", fields })
    const { form, answer, cancelled } = formOf(request)
    assert.strictEqual(request?.call, "frm_1")
    assert.deepStrictEqual(form, { title: "Questions", metadata: { kind: "question" }, facts: [], fields })
    assert.deepStrictEqual(answer({ q0: "Teal", q1: ["s"] }), { answer: { q0: "Teal", q1: ["s"] } })
    assert.deepStrictEqual(cancelled("Ask later"), { cancelled: { message: "Ask later" } })
    assert.deepStrictEqual(cancelled(undefined), { cancelled: {} })
  })

  it("a subagent's form names it; a page to open stays in the terminal", () => {
    const asked = (field: Schema.JsonObject) =>
      opencodeRequest({ id: "frm_1", title: "Web Search", subagent: "explore", fields: [field] })

    assert.strictEqual(formOf(asked({ key: "a", type: "string" })).form.metadata.subagent, "explore")
    assert.isUndefined(asked({ key: "a", type: "external", url: "https://example.com" }))
  })
})

describe("Pi's requests", () => {
  it("a choice, a yes or no and an input of an extension, answered or dismissed", () => {
    const fieldOf = (dialog: Schema.JsonObject) => formOf(piRequest(dialog)).form.fields[0]

    assert.deepStrictEqual(fieldOf({ title: "Which color?", options: ["Red", "Blue"] }), {
      key: "q0",
      type: "string",
      description: "Which color?",
      options: [
        { value: "Red", label: "Red" },
        { value: "Blue", label: "Blue" },
      ],
    })
    assert.deepStrictEqual(fieldOf({ title: "Delete?", message: "The file goes.", options: ["Yes", "No"] }), {
      key: "q0",
      type: "string",
      title: "Delete?",
      description: "The file goes.",
      options: [
        { value: "Yes", label: "Yes" },
        { value: "No", label: "No" },
      ],
    })
    assert.deepStrictEqual(fieldOf({ title: "Which name?", options: [] }), {
      key: "q0",
      type: "string",
      description: "Which name?",
    })

    const { answer, cancelled } = formOf(piRequest({ title: "Which name?", options: [] }))
    assert.deepStrictEqual(answer({ q0: "Ada" }), { chosen: "Ada" })
    assert.deepStrictEqual(answer({}), { chosen: null })
    assert.deepStrictEqual(cancelled(undefined), { chosen: null })
  })
})
