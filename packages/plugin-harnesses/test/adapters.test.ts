import childProcess from "node:child_process"

import { assert, describe, it } from "@effect/vitest"
import { Harness } from "@vibest/plugin/effect"
import type { Schema } from "effect"

import { agy, agyModels } from "../src/agy.ts"
import { claude, claudeMenuKey, claudeModels } from "../src/claude.ts"
import { cursor, cursorModels } from "../src/cursor.ts"
import { goose, gooseModels } from "../src/goose.ts"
import { grok, grokModels } from "../src/grok.ts"
import { pi, piModels } from "../src/pi.ts"

const ADAPTERS = { pi, claude, cursor }

const launchInput: Parameters<Harness.HarnessDefinition["launchArgs"]>[0] = {
  worktree: "/h/.vibest/worktrees/abcd1234-abcd-4abc-8abc-abcd1234abcd",
  projectDir: "/h/.vibest/projects/0f5a8b2c-1d3e-4f60-8a7b-9c0d1e2f3a4b",
  systemPromptFile: "/tmp/vibest/abcd1234-abcd-4abc-8abc-abcd1234abcd/system-prompt.md",
  provider: null,
  model: null,
  sessionId: "uuid-1",
  resume: false,
  pluginDir: "/opt/vibest/harnesses/x",
  vibest: ["/usr/bin/bun", "/src/main.ts"],
  env: {
    VIBEST_AGENT: "general",
    VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd",
    VIBEST_PROJECT_DIR: "/h/.vibest/projects/0f5a8b2c-1d3e-4f60-8a7b-9c0d1e2f3a4b",
  },
}

describe("HarnessAdapter", () => {
  const input = launchInput
  const message = "the task\non two lines"

  it("cursor's launch ends with -- and the message after every option, so no option that takes several values swallows it", () => {
    for (const resume of [false, true])
      assert.deepStrictEqual(Harness.harnessArgv(cursor, { ...input, model: "m", resume }, message).slice(-2), [
        "--",
        message,
      ])
  })

  it("claude's and pi's launch end with -- and the message, so --allowedTools or --add-dir never takes it, new or resumed", () => {
    for (const harness of [claude, pi])
      for (const resume of [false, true])
        assert.deepStrictEqual(Harness.harnessArgv(harness, { ...input, model: "m", resume }, message).slice(-2), [
          "--",
          message,
        ])
  })

  it("run directly by a runtime, with no shell of its own, a launch finds the vibest that started it first on PATH", () => {
    const argv = Harness.harnessArgv(pi, { ...input, env: { ...input.env, VIBEST_CLI: "/opt/vibest/bin/vibest" } })
    const [file, ...args] = [...argv.slice(0, argv.indexOf(pi.binary)), "sh", "-c", 'echo "$PATH"']

    const run = childProcess.spawnSync(file!, args, {
      env: { PATH: "/usr/bin:/bin", VIBEST_CLI: "/opt/vibest/bin/vibest" },
    })

    assert.strictEqual(run.stdout.toString().trim(), "/opt/vibest/bin:/usr/bin:/bin")
  })

  it("claude gets its project folder through --settings additionalDirectories and Read/Edit rules, never --add-dir", () => {
    const argv = Harness.harnessArgv(claude, input, message)
    assert.notInclude(argv, "--add-dir")
    assert.deepStrictEqual(JSON.parse(argv[argv.indexOf("--settings") + 1]!), {
      permissions: { additionalDirectories: [input.projectDir] },
    })
    assert.strictEqual(
      argv[argv.indexOf("--allowedTools") + 1],
      `Bash,Read(/${input.projectDir}/**),Edit(/${input.projectDir}/**)`,
    )
  })

  it("scratchpadDir is granted to claude via --settings and --allowedTools, to cursor via --add-dir, and to agy by allowing non-workspace access", () => {
    const scratchpadDir = "/tmp/vibest-501/0f5a8b2c-1d3e-4f60-8a7b-9c0d1e2f3a4b/scratchpad"
    const withScratchpad = { ...input, scratchpadDir }

    const claudeArgv = Harness.harnessArgv(claude, withScratchpad, message)
    assert.notInclude(claudeArgv, "--add-dir")
    assert.deepStrictEqual(JSON.parse(claudeArgv[claudeArgv.indexOf("--settings") + 1]!), {
      permissions: { additionalDirectories: [input.projectDir, scratchpadDir] },
    })
    assert.strictEqual(
      claudeArgv[claudeArgv.indexOf("--allowedTools") + 1],
      `Bash,Read(/${input.projectDir}/**),Edit(/${input.projectDir}/**),Read(/${scratchpadDir}/**),Edit(/${scratchpadDir}/**)`,
    )

    const cursorArgv = Harness.harnessArgv(cursor, withScratchpad, message)
    assert.include(
      cursorArgv.flatMap((arg, i) => (arg === "--add-dir" ? [cursorArgv[i + 1]] : [])),
      scratchpadDir,
    )

    const agyArgv = Harness.harnessArgv(agy, withScratchpad, message)
    assert.notInclude(agyArgv, "--add-dir")
    assert.deepStrictEqual(JSON.parse(agyArgv[agyArgv.indexOf("--settings") + 1]!), { allowNonWorkspaceAccess: true })
  })

  describe("agy's setup registers vibest's plugin in agy's plugins.json", () => {
    const context = { home: "/h", pluginDir: "/h/.vibest/harnesses/agy" }
    const entry = { path: "/h/.vibest/harnesses/agy" }
    const legacy = { path: "/h/.vibest/harnesses/agy/.agents/plugins" }
    const setup = agy.setup!

    const after = (current: string | undefined) => {
      const edit = setup.edit(current, context)

      return edit !== undefined && "after" in edit ? JSON.parse(edit.after) : edit
    }

    it("targets ~/.gemini/config/plugins.json", () => {
      assert.strictEqual(setup.file(context), "/h/.gemini/config/plugins.json")
    })

    it("creates the file when it is missing", () => {
      assert.deepStrictEqual(after(undefined), { entries: [entry] })
    })

    it("keeps the user's other entries and keys", () => {
      const current = JSON.stringify({ inherits: [{ path: "/shared.json" }], entries: [{ path: "~/mine" }], other: 1 })
      assert.deepStrictEqual(after(current), {
        inherits: [{ path: "/shared.json" }],
        entries: [{ path: "~/mine" }, entry],
        other: 1,
      })
    })

    it("has nothing to do once the entry is there", () => {
      const done = setup.edit(undefined, context)
      assert.isUndefined(setup.edit(done !== undefined && "after" in done ? done.after : "", context))
    })

    it("replaces the old .agents/plugins entry in place, keeping the user's other entries and keys", () => {
      const current = JSON.stringify({ inherits: [{ path: "/shared.json" }], entries: [legacy, { path: "~/mine" }] })
      assert.deepStrictEqual(after(current), {
        inherits: [{ path: "/shared.json" }],
        entries: [entry, { path: "~/mine" }],
      })
    })

    it("drops the old .agents/plugins entry when the flat entry is already there", () => {
      const current = JSON.stringify({ entries: [{ path: "~/mine" }, legacy, entry] })
      assert.deepStrictEqual(after(current), { entries: [{ path: "~/mine" }, entry] })
    })

    it("refuses a file that is not a JSON object, or whose entries is not a list", () => {
      for (const current of ["{ not json", "[]", "", JSON.stringify({ entries: {} })])
        assert.property(setup.edit(current, context), "problem", current)
    })
  })

  it("agy's launch ends with --prompt-interactive and the message, after every option, new or resumed", () => {
    for (const resume of [false, true])
      assert.deepStrictEqual(Harness.harnessArgv(agy, { ...input, model: "m", resume }, message).slice(-2), [
        "--prompt-interactive",
        message,
      ])
  })

  it("agy's execution ends at the Stop of a turn that does not continue, failed when agy names an error", () => {
    const stop = { hookEventName: "Stop", conversationId: "c1", continuationActive: false, error: "" }
    assert.deepStrictEqual(agy.executionEnd!(stop), { reply: "", conversation: "c1" })
    assert.deepStrictEqual(agy.executionEnd!({ ...stop, error: "quota" }), {
      reply: "",
      conversation: "c1",
      failure: "quota",
    })
    assert.isUndefined(agy.executionEnd!({ ...stop, continuationActive: true }))
    assert.isUndefined(agy.executionEnd!({ hookEventName: "PreInvocation", conversationId: "c1" }))
  })

  it("agy's tool calls reach the guard in the shape it reads; a tool it has no rule for is not asked", () => {
    const call = (name: string, args: Schema.JsonObject) => agy.guardCall!({ cwd: "/w", toolCall: { name, args } })

    assert.deepStrictEqual(call("run_command", { CommandLine: "ls", Cwd: "/w/sub" }), {
      cwd: "/w",
      tool_name: "Bash",
      tool_input: { command: "ls", cwd: "/w/sub" },
    })
    assert.deepStrictEqual(call("read_file", { Path: "/w/a.txt" }), {
      cwd: "/w",
      tool_name: "Read",
      tool_input: { path: "/w/a.txt" },
    })
    assert.deepStrictEqual(call("edit_file", { Path: "/w/b.txt", Target: "hi", Replacement: "bye" })?.tool_name, "Edit")
    assert.isUndefined(call("invoke_subagent", { Prompt: "x" }))
  })

  it("agy lists models from the JSON the CLI prints after its progress line", () => {
    const json = JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "models",
        data: { models: [{ id: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash (High)" }] },
      },
    })

    assert.deepStrictEqual(agyModels(["Fetching available models...", json]), [
      { model: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)", default: false },
    ])
    assert.isUndefined(agyModels(["Fetching available models...", "Error: Please sign in to view available models."]))
  })

  it("grok starts with its own session id, resumes with -r, never both, and loads vibest's plugin outside its background service", () => {
    const at = { ...input, scratchpadDir: "/tmp/scratch" }
    const fresh = grok.launchArgs(at)
    assert.deepStrictEqual(fresh.slice(0, 3), ["--no-leader", "-s", "uuid-1"])
    assert.notInclude(fresh, "-r")
    assert.deepStrictEqual(fresh.slice(fresh.indexOf("--plugin-dir"), fresh.indexOf("--plugin-dir") + 2), [
      "--plugin-dir",
      input.pluginDir,
    ])
    assert.include(fresh, "--always-approve")
    assert.include(fresh, "--trust")
    assert.notInclude(fresh, "--add-dir")
    assert.notInclude(fresh, "--model")

    const resumed = grok.launchArgs({ ...at, resume: true, model: "grok-4.7-build-fast" })
    assert.deepStrictEqual(resumed.slice(0, 3), ["--no-leader", "-r", "uuid-1"])
    assert.notInclude(resumed, "-s")
    assert.deepStrictEqual(resumed.slice(-2), ["--model", "grok-4.7-build-fast"])
    assert.notInclude(grok.launchArgs({ ...input, sessionId: null }), "-s")

    for (const resume of [false, true])
      assert.deepStrictEqual(Harness.harnessArgv(grok, { ...input, model: "m", resume }, message).slice(-2), [
        "--",
        message,
      ])
  })

  it("grok's execution ends at its own Stop, StopFailure or StopCancelled; a subagent's or a session-end Stop is none", () => {
    const end = grok.executionEnd!
    const stop = { hook_event_name: "Stop", sessionId: "s1", reason: "end_turn", lastAssistantMessage: "done" }
    assert.deepStrictEqual(end(stop), { reply: "done", conversation: "s1" })
    assert.deepStrictEqual(end({ hook_event_name: "Stop", reason: "end_turn" }), { reply: "" })

    for (const reason of ["channel_closed", "shutdown"]) assert.isUndefined(end({ ...stop, reason }), reason)

    const failure = { hook_event_name: "StopFailure", sessionId: "s1", error: "rate_limit", lastAssistantMessage: "x" }
    assert.deepStrictEqual(end(failure), { reply: "", failure: "rate_limit", conversation: "s1" })
    assert.deepStrictEqual(end({ ...failure, errorDetails: "slow down" }), {
      reply: "",
      failure: "rate_limit: slow down",
      conversation: "s1",
    })

    const cancelled = {
      hook_event_name: "StopCancelled",
      sessionId: "s1",
      reason: "user_interrupt",
      cancelledBy: "user",
    }

    assert.deepStrictEqual(end({ ...cancelled, lastAssistantMessage: "half" }), {
      reply: "half",
      interrupted: true,
      conversation: "s1",
    })
    assert.deepStrictEqual(end({ ...cancelled, reason: "max_turns", cancelledBy: "runtime", reasonDetails: "50" }), {
      reply: "",
      failure: "max_turns: 50",
      conversation: "s1",
    })

    for (const event of [stop, failure, cancelled])
      assert.isUndefined(end({ ...event, subagentType: "explore" }), event.hook_event_name)
    assert.isUndefined(end({ hook_event_name: "SubagentStop", sessionId: "s2", lastAssistantMessage: "sub" }))
    assert.isUndefined(end({ hook_event_name: "UserPromptSubmit", sessionId: "s1", prompt: "hi" }))
  })

  it("grok reads a typed prompt from UserPromptSubmit and its conversation from sessionId", () => {
    assert.deepStrictEqual(grok.userPrompt!({ hook_event_name: "UserPromptSubmit", prompt: "look here" }), {
      text: "look here",
    })
    assert.isUndefined(grok.userPrompt!({ hook_event_name: "UserPromptSubmit", prompt: "  " }))
    assert.isUndefined(grok.userPrompt!({ hook_event_name: "Stop", prompt: "look here" }))
    assert.strictEqual(grok.conversationOf!({ sessionId: "s1" }), "s1")
    assert.isUndefined(grok.conversationOf!({ sessionId: "" }))
  })

  it("grok's tool calls reach the guard in the shape it reads; a tool it has no rule for is not asked", () => {
    const call = (toolName: string, toolInput: Schema.JsonObject) => grok.guardCall!({ cwd: "/w", toolName, toolInput })

    assert.deepStrictEqual(call("run_terminal_command", { command: "ls", cwd: "/w/sub" }), {
      cwd: "/w",
      tool_name: "Bash",
      tool_input: { command: "ls", cwd: "/w/sub" },
    })
    assert.deepStrictEqual(call("read_file", { file_path: "/w/a.txt" }), {
      cwd: "/w",
      tool_name: "Read",
      tool_input: { path: "/w/a.txt" },
    })
    assert.isUndefined(call("web_fetch", {}))
  })

  it("goose runs its interactive session named with the id vibest gives, resumes it by that name, the message after -t", () => {
    assert.deepStrictEqual(Harness.harnessArgv(goose, { ...input, provider: "anthropic", model: "m" }, message), [
      "goose",
      "run",
      "-s",
      "-n",
      "uuid-1",
      "--provider",
      "anthropic",
      "--model",
      "m",
      "-t",
      message,
    ])
    assert.deepStrictEqual(goose.launchArgs({ ...input, resume: true }), ["run", "-s", "-r", "-n", "uuid-1"])
    assert.deepStrictEqual(goose.launchArgs({ ...input, sessionId: null }), ["run", "-s"])
  })

  it("goose's models are the model choices of a new ACP session on its configured provider; a refused session lists none", () => {
    const session = (result: Schema.Json) => [
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }),
      JSON.stringify({ jsonrpc: "2.0", id: 2, result }),
    ]

    const options = (model: Schema.JsonObject) => ({
      configOptions: [
        { id: "provider", currentValue: "openai", options: [{ value: "anthropic" }, { value: "openai" }] },
        { id: "model", ...model },
      ],
    })

    assert.isUndefined(gooseModels(session({}).slice(0, 1)))
    assert.deepStrictEqual(
      gooseModels(session(options({ currentValue: "b", options: [{ value: "a", name: "A" }, { value: "b" }] }))),
      [
        { model: "a", provider: "openai", name: "A", default: false },
        { model: "b", provider: "openai", default: true },
      ],
    )
    assert.deepStrictEqual(gooseModels(session(options({ currentValue: "m", options: [] }))), [
      { model: "m", provider: "openai", default: true },
    ])
    assert.deepStrictEqual(
      gooseModels([JSON.stringify({ jsonrpc: "2.0", id: 2, error: { message: "no GOOSE_PROVIDER" } })]),
      [],
    )
  })

  it("grok's guard answer allows, or denies with the reason", () => {
    assert.deepStrictEqual(grok.guardAnswer!(undefined), { decision: "allow" })
    assert.deepStrictEqual(grok.guardAnswer!("no"), { decision: "deny", reason: "no" })
  })

  it("cursor resumes a dash-leading session id as one --resume= argument", () => {
    const dashLeadingArgs = ADAPTERS.cursor.launchArgs({
      ...input,
      resume: true,
      sessionId: "--yolo",
    })

    assert.strictEqual(dashLeadingArgs[0], "--resume=--yolo")
    assert.notInclude(dashLeadingArgs, "--yolo")
  })

  it("cursor sessions start with --force, so Cursor's own approval dialog never holds a vibest session", () => {
    assert.include(ADAPTERS.cursor.launchArgs(input), "--force")
  })

  it("cursor reports its execution end at its response; its stop hook is not one", () => {
    const executionEnd = ADAPTERS.cursor.executionEnd!
    const reply = { hook_event_name: "afterAgentResponse", text: "done" }
    assert.deepStrictEqual(executionEnd(reply), { reply: "done" })

    for (const status of ["completed", "aborted", "error"])
      assert.isUndefined(executionEnd({ hook_event_name: "stop", status }))
  })

  it("claude reports every reason of the plugin's ExecutionComplete: answer as it is, aborted, refusal and error failed", () => {
    const executionEnd = ADAPTERS.claude.executionEnd!

    const answer = {
      hook_event_name: "ExecutionComplete",
      session_id: "c1",
      reason: "answer",
      last_assistant_message: "done",
    }

    assert.deepStrictEqual(executionEnd(answer), { reply: "done" })
    const aborted = { ...answer, reason: "aborted", last_assistant_message: "" }
    assert.deepStrictEqual(executionEnd(aborted), { reply: "", interrupted: true })
    const error = { ...answer, reason: "error", last_assistant_message: "" }
    assert.deepStrictEqual(executionEnd(error), {
      reply: "",
      failure: "error: the execution ended on an API error",
    })
    assert.deepStrictEqual(executionEnd({ ...error, last_assistant_message: " API Error: 500 " }), {
      reply: " API Error: 500 ",
      failure: "error: the execution ended on an API error",
    })
    const refusal = { ...answer, reason: "refusal", refusal: { category: "cyber", explanation: "not that" } }
    assert.deepStrictEqual(executionEnd(refusal), { reply: "done", failure: "refusal: cyber: not that" })
    assert.deepStrictEqual(executionEnd({ ...refusal, refusal: { category: null, explanation: null } }), {
      reply: "done",
      failure: "refusal: the model refused to answer",
    })

    for (const name of ["Stop", "StopFailure", "SubagentStop"])
      assert.isUndefined(executionEnd({ ...answer, hook_event_name: name }), name)
  })

  it("claude reads a user prompt from the plugin's prompt.submit only when the person submitted it", () => {
    const userPrompt = ADAPTERS.claude.userPrompt!
    const typed = { hook_event_name: "PromptSubmit", text: "look here", origin: "composer" }
    assert.deepStrictEqual(userPrompt(typed), { text: "look here" })
    assert.deepStrictEqual(userPrompt({ ...typed, origin: "bridge" }), { text: "look here" })
    assert.isUndefined(userPrompt({ ...typed, text: "  " }))

    for (const origin of ["task-notification", "scheduled-trigger", "peer", "plugin", "sdk", "unclassified"])
      assert.isUndefined(userPrompt({ ...typed, origin }), origin)
    assert.isUndefined(userPrompt({ hook_event_name: typed.hook_event_name, text: typed.text }), "no origin")
    assert.isUndefined(userPrompt({ hook_event_name: "UserPromptSubmit", prompt: "look here", source: "user" }))
  })

  it("claude and pi read the report of a taken batch as the execution it started, not as a typed prompt", () => {
    assert.deepStrictEqual(
      ADAPTERS.claude.userPrompt!({ hook_event_name: "PromptSubmit", origin: "vibest", execution: 7 }),
      { execution: 7 },
    )
    assert.isUndefined(ADAPTERS.claude.userPrompt!({ hook_event_name: "PromptSubmit", origin: "vibest" }))
    assert.deepStrictEqual(ADAPTERS.pi.userPrompt!({ type: "accepted", execution: 7 }), { execution: 7 })
    assert.isUndefined(ADAPTERS.pi.userPrompt!({ type: "accepted" }))
  })

  it("cursor reads a user prompt from beforeSubmitPrompt, and a thought or tool result as an execution at work", () => {
    const userPrompt = ADAPTERS.cursor.userPrompt!
    const event = { hook_event_name: "beforeSubmitPrompt", prompt: "look here" }
    assert.deepStrictEqual(userPrompt(event), { text: "look here" })
    assert.isUndefined(userPrompt({ hook_event_name: "beforeSubmitPrompt", prompt: "  " }))
    assert.isUndefined(userPrompt({ hook_event_name: "afterAgentResponse", prompt: "look here" }))

    for (const hook_event_name of ["afterAgentThought", "postToolUse"]) {
      assert.deepStrictEqual(userPrompt({ hook_event_name }), { activity: true })
    }
  })

  it("an entry session with no conversation yet starts without a session id or resume flag", () => {
    for (const id of ["claude", "pi"] as const)
      assert.notInclude(ADAPTERS[id].launchArgs({ ...input, sessionId: null }).join(" "), "session")
  })
})

describe("harness output", () => {
  it("claude startup menus: Down until the accept option is under ❯, then Enter, once", () => {
    const trustDialog = "Do you trust the files in this folder?\n\n ❯ 1. No, exit\n   2. Yes, I trust this folder\n"
    const moved = "Do you trust the files in this folder?\n\n   1. No, exit\n ❯ 2. Yes, I trust this folder\n"
    assert.deepStrictEqual(claudeMenuKey(trustDialog, []), { menu: "trust", key: "down" })
    assert.deepStrictEqual(claudeMenuKey(moved, []), { menu: "trust", key: "enter" })
    assert.strictEqual(claudeMenuKey(moved, ["trust"]), undefined)
    assert.strictEqual(claudeMenuKey("❯ ready", []), undefined)
  })

  it("model lists: each harness's own output, its run-without-model choice marked default", () => {
    const j = (v: Schema.Json) => JSON.stringify(v)

    const claudeList = j({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: "vibest-models",
        response: {
          models: [
            {
              value: "default",
              resolvedModel: "claude-opus-5-5",
              displayName: "Default (recommended)",
              description: "Opus 5.5",
            },
            { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", description: "complex work" },
            { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5", description: "routine" },
          ],
        },
      },
    })

    const claudeApplied = (model: string) =>
      j({
        type: "control_response",
        response: { subtype: "success", request_id: "vibest-settings", response: { applied: { model } } },
      })

    const hook = j({ type: "system", subtype: "hook_started" })
    assert.deepStrictEqual(claudeModels([hook, claudeList, claudeApplied("claude-sonnet-5-5")]), [
      { model: "opus", name: "Opus 5.5", description: "complex work", default: false },
      { model: "sonnet", name: "Sonnet 5.5", description: "routine", default: true },
    ])
    assert.deepStrictEqual(claudeModels([claudeList, claudeApplied("grok-4.6")])?.at(-1), {
      model: "grok-4.6",
      default: true,
    })
    assert.isUndefined(claudeModels([hook, claudeList]))

    const piList = j({
      id: "vibest-models",
      type: "response",
      command: "get_available_models",
      success: true,
      data: {
        models: [
          { provider: "xai", id: "grok-4.3", name: "Grok 4.3", contextWindow: 1000000, maxTokens: 30000, cost: {} },
          { provider: "zai", id: "glm-5.3", name: "GLM 5.3", contextWindow: 272000, maxTokens: 16384 },
        ],
      },
    })

    const piState = j({
      id: "vibest-state",
      type: "response",
      command: "get_state",
      success: true,
      data: { model: { provider: "zai", id: "glm-5.3", name: "GLM 5.3" } },
    })

    assert.deepStrictEqual(piModels([j({ type: "extension_ui_request" }), piState, piList]), [
      {
        provider: "xai",
        model: "grok-4.3",
        name: "Grok 4.3",
        description: "1000000 context, 30000 max output tokens",
        default: false,
      },
      {
        provider: "zai",
        model: "glm-5.3",
        name: "GLM 5.3",
        description: "272000 context, 16384 max output tokens",
        default: true,
      },
    ])
    assert.isUndefined(piModels([piList]))

    const cursor = [
      "Available models",
      "",
      "auto - Auto (default)",
      "composer-2.5 - Composer 2.5 (current)",
      "glm-5.2-max - GLM 5.2 Max",
      "",
      "Tip: use --model <id> (or /model <id> in interactive mode) to switch.",
    ]

    assert.deepStrictEqual(cursorModels(cursor), [
      { model: "auto", name: "Auto", default: false },
      { model: "composer-2.5", name: "Composer 2.5", default: true },
      { model: "glm-5.2-max", name: "GLM 5.2 Max", default: false },
    ])
    assert.isUndefined(cursorModels(["Not logged in"]))

    const grokList = [
      "You are not authenticated.",
      "",
      "Default model: grok-4.7-build-fast",
      "",
      "Available models:",
      "  * grok-4.7-build-fast (default)",
      "    grok-4.7-build",
    ]

    assert.deepStrictEqual(grokModels(grokList), [
      { model: "grok-4.7-build-fast", default: true },
      { model: "grok-4.7-build", default: false },
    ])
    assert.isUndefined(grokModels(["Error: Not signed in"]))
  })
})
