import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { Harness } from "@vibest/plugin/effect"
import type { Schema } from "effect"

import { agy as agyWith, agyModels } from "../src/agy.ts"
import { claude, claudeMenuKey, claudeModels } from "../src/claude.ts"
import { codex, codexModels } from "../src/codex.ts"
import { grok, grokModels } from "../src/grok.ts"
import { opencode } from "../src/opencode.ts"
import { pi, piModels } from "../src/pi.ts"

const agy = agyWith((file) => fs.readFileSync(file, "utf8"))

const ADAPTERS = { pi, claude }

const launchInput: Parameters<Harness.HarnessDefinition["launchArgs"]>[0] = {
  worktreeDir: "/h/.vibest/worktrees/abcd1234-abcd-4abc-8abc-abcd1234abcd",
  projectDir: "/h/.vibest/projects/0f5a8b2c-1d3e-4f60-8a7b-9c0d1e2f3a4b",
  systemPromptFile: "/tmp/vibest/abcd1234-abcd-4abc-8abc-abcd1234abcd/system-prompt.md",
  provider: null,
  model: null,
  harnessSessionId: "uuid-1",
  resume: false,
  pluginDir: "/opt/vibest/harnesses/x",
  vibestArgv: ["/usr/bin/bun", "/src/main.ts"],
  env: {
    VIBEST_SESSION_ID: "abcd1234-abcd-4abc-8abc-abcd1234abcd",
  },
}

describe("HarnessAdapter", () => {
  const input = launchInput
  const message = "the task\non two lines"

  it("claude's and pi's launch end with -- and the message, so --allowedTools or --add-dir never takes it, new or resumed", () => {
    for (const harness of [claude, pi])
      for (const resume of [false, true])
        assert.deepStrictEqual(Harness.harnessArgv(harness, { ...input, model: "m", resume }, message).slice(-2), [
          "--",
          message,
        ])
  })

  it("run directly by a runtime, with no shell of its own, a launch finds the vibest that started it first on PATH", () => {
    const argv = Harness.harnessArgv(pi, { ...input, env: { ...input.env, VIBEST_CLI_PATH: "/opt/vibest/bin/vibest" } })
    const [file, ...args] = [...argv.slice(0, argv.indexOf(pi.binary)), "sh", "-c", 'echo "$PATH"']

    const run = childProcess.spawnSync(file!, args, {
      env: { PATH: "/usr/bin:/bin", VIBEST_CLI_PATH: "/opt/vibest/bin/vibest" },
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

  it("scratchpadDir is granted to claude via --settings and --allowedTools, and to agy by allowing non-workspace access", () => {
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

    const agyArgv = Harness.harnessArgv(agy, withScratchpad, message)
    assert.notInclude(agyArgv, "--add-dir")
    assert.deepStrictEqual(JSON.parse(agyArgv[agyArgv.indexOf("--settings") + 1]!), { allowNonWorkspaceAccess: true })
  })

  describe("agy's setup registers vibest's plugin in agy's plugins.json", () => {
    const context = { userHome: "/h", pluginDir: "/h/.vibest/harnesses/agy" }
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
        assert.property(setup.edit(current, context), "reason", current)
    })
  })

  it("agy's launch ends with --prompt-interactive and the message, after every option, new or resumed", () => {
    for (const resume of [false, true])
      assert.deepStrictEqual(Harness.harnessArgv(agy, { ...input, model: "m", resume }, message).slice(-2), [
        "--prompt-interactive",
        message,
      ])
  })

  it("agy's execution ends at the Stop of a turn that does not continue, failed when agy names an error, with the reply from the transcript that Stop names", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-agy-stop-"))
    const transcript = path.join(dir, "transcript.jsonl")

    fs.writeFileSync(
      transcript,
      [
        JSON.stringify({ source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", content: "ask" }),
        JSON.stringify({ source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", content: "stop-marker" }),
        "",
      ].join("\n"),
    )

    const stop = {
      hookEventName: "Stop",
      conversationId: "c1",
      rootConversationId: "c1",
      continuationActive: false,
      error: "",
      transcriptPath: transcript,
    }

    try {
      assert.deepStrictEqual(agy.executionEnd!(stop), { reply: "stop-marker", harnessSessionId: "c1" })
      assert.deepStrictEqual(agy.executionEnd!({ ...stop, transcriptPath: "transcript.jsonl" }), {
        reply: "",
        harnessSessionId: "c1",
      })
      assert.deepStrictEqual(agy.executionEnd!({ ...stop, transcriptPath: path.join(dir, "missing.jsonl") }), {
        reply: "",
        harnessSessionId: "c1",
      })
      assert.deepStrictEqual(agy.executionEnd!({ ...stop, error: "quota" }), {
        reply: "stop-marker",
        harnessSessionId: "c1",
        failure: "quota",
      })
      assert.isUndefined(agy.executionEnd!({ ...stop, continuationActive: true }))
      assert.isUndefined(agy.executionEnd!({ hookEventName: "PreInvocation", conversationId: "c1" }))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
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
    assert.notInclude(grok.launchArgs({ ...input, harnessSessionId: null }), "-s")

    for (const resume of [false, true])
      assert.deepStrictEqual(Harness.harnessArgv(grok, { ...input, model: "m", resume }, message).slice(-2), [
        "--",
        message,
      ])
  })

  it("grok's execution ends at its own Stop, StopFailure or StopCancelled; a subagent's or a session-end Stop is none", () => {
    const end = grok.executionEnd!
    const stop = { hook_event_name: "Stop", sessionId: "s1", reason: "end_turn", lastAssistantMessage: "done" }
    assert.deepStrictEqual(end(stop), { reply: "done", harnessSessionId: "s1" })
    assert.deepStrictEqual(end({ hook_event_name: "Stop", reason: "end_turn" }), { reply: "" })

    for (const reason of ["channel_closed", "shutdown"]) assert.isUndefined(end({ ...stop, reason }), reason)

    const failure = { hook_event_name: "StopFailure", sessionId: "s1", error: "rate_limit", lastAssistantMessage: "x" }
    assert.deepStrictEqual(end(failure), { reply: "", failure: "rate_limit", harnessSessionId: "s1" })
    assert.deepStrictEqual(end({ ...failure, errorDetails: "slow down" }), {
      reply: "",
      failure: "rate_limit: slow down",
      harnessSessionId: "s1",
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
      harnessSessionId: "s1",
    })
    assert.deepStrictEqual(end({ ...cancelled, reason: "max_turns", cancelledBy: "runtime", reasonDetails: "50" }), {
      reply: "",
      failure: "max_turns: 50",
      harnessSessionId: "s1",
    })

    for (const event of [stop, failure, cancelled])
      assert.isUndefined(end({ ...event, subagentType: "explore" }), event.hook_event_name)
    assert.isUndefined(end({ hook_event_name: "SubagentStop", sessionId: "s2", lastAssistantMessage: "sub" }))
    assert.isUndefined(end({ hook_event_name: "UserPromptSubmit", sessionId: "s1", prompt: "hi" }))
  })

  it("grok reads a typed prompt from UserPromptSubmit and its conversation from sessionId", () => {
    assert.deepStrictEqual(grok.prompt!({ hook_event_name: "UserPromptSubmit", prompt: "look here" }), {
      text: "look here",
    })
    assert.isUndefined(grok.prompt!({ hook_event_name: "UserPromptSubmit", prompt: "  " }))
    assert.isUndefined(grok.prompt!({ hook_event_name: "Stop", prompt: "look here" }))
    assert.strictEqual(grok.harnessSessionIdOf!({ sessionId: "s1" }), "s1")
    assert.isUndefined(grok.harnessSessionIdOf!({ sessionId: "" }))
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

  it("grok's guard answer allows, or denies with the reason", () => {
    assert.deepStrictEqual(grok.guardAnswer!(undefined), { decision: "allow" })
    assert.deepStrictEqual(grok.guardAnswer!("no"), { decision: "deny", reason: "no" })
  })

  it("codex loads vibest's hooks for this launch only, outside its daemon, and resumes its own session id", () => {
    const at = { ...input, scratchpadDir: "/tmp/scratch" }
    const fresh = codex.launchArgs(at)
    assert.notInclude(fresh, "resume")
    assert.includeMembers([...fresh], ["--no-daemon", "--dangerously-bypass-hook-trust"])
    assert.deepStrictEqual(
      fresh.filter((arg) => arg.startsWith("hooks.")).map((arg) => arg.slice(0, arg.indexOf("="))),
      ["hooks.SessionStart", "hooks.UserPromptSubmit", "hooks.PreToolUse", "hooks.Stop", "hooks.Interrupt"],
    )
    assert.include(
      fresh.find((arg) => arg.startsWith("hooks.Stop=")),
      `"sh '${input.pluginDir}/hooks/vibest.sh' stop"`,
    )
    assert.include(
      fresh.find((arg) => arg.startsWith("hooks.PreToolUse=")),
      'onFailure="block"',
    )
    assert.include(fresh, `projects={"${input.worktreeDir}"={trust_level="trusted"}}`)
    assert.deepStrictEqual(fresh.slice(-4), ["--add-dir", input.projectDir, "--add-dir", "/tmp/scratch"])

    const resumed = codex.launchArgs({ ...at, resume: true, model: "gpt-6.2-sol" })
    assert.deepStrictEqual(resumed.slice(0, 2), ["resume", "uuid-1"])
    assert.deepStrictEqual(resumed.slice(-2), ["-m", "gpt-6.2-sol"])
    assert.deepStrictEqual(Harness.harnessArgv(codex, { ...input, resume: true }, message).slice(-2), ["--", message])
  })

  it("codex's execution ends at its own Stop with the last reply or at Interrupt; a subagent's is none", () => {
    const end = codex.executionEnd!
    const stop = { hook_event_name: "Stop", session_id: "s1", last_assistant_message: "done" }
    assert.deepStrictEqual(end(stop), { reply: "done", harnessSessionId: "s1" })
    assert.deepStrictEqual(end({ ...stop, last_assistant_message: null }), { reply: "", harnessSessionId: "s1" })
    assert.deepStrictEqual(end({ hook_event_name: "Interrupt", session_id: "s1" }), {
      reply: "",
      interrupted: true,
      harnessSessionId: "s1",
    })
    assert.deepStrictEqual(end({ ...stop, executionId: 6 }), { reply: "done", harnessSessionId: "s1", executionId: 6 })
    assert.isUndefined(end({ ...stop, agent_id: "a1" }))
    assert.isUndefined(end({ hook_event_name: "PostModelRequest", session_id: "s1", status: "failed" }))
    assert.deepStrictEqual(codex.prompt!({ hook_event_name: "UserPromptSubmit", session_id: "s1", prompt: "go" }), {
      text: "go",
    })
    assert.isUndefined(codex.prompt!({ hook_event_name: "UserPromptSubmit", prompt: "go", agent_id: "a1" }))
    assert.isUndefined(codex.prompt!({ hook_event_name: "SessionStart", session_id: "s1" }))
    assert.strictEqual(codex.harnessSessionIdOf!({ hook_event_name: "SessionStart", session_id: "s1" }), "s1")
  })

  it("codex's shell and apply_patch calls reach the guard in the shape it reads, and a refusal denies in PreToolUse's shape", () => {
    assert.deepStrictEqual(codex.guardCall!({ cwd: "/w", tool_name: "Bash", tool_input: { command: "ls" } }), {
      cwd: "/w",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    })
    const patch = "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-a\n+b\n*** End Patch"
    assert.deepStrictEqual(codex.guardCall!({ cwd: "/w", tool_name: "apply_patch", tool_input: { command: patch } }), {
      cwd: "/w",
      tool_name: "Edit",
      tool_input: { path: "src/a.ts" },
    })
    assert.isUndefined(codex.guardCall!({ cwd: "/w", tool_name: "mcp__x__y", tool_input: {} }))
    assert.deepStrictEqual(codex.guardAnswer!(undefined), {})
    assert.deepStrictEqual(codex.guardAnswer!("no"), {
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "no" },
    })
  })

  it("codex lists the models its catalog shows, read from codex debug models", () => {
    const json = JSON.stringify({
      models: [
        { slug: "gpt-6.2-sol", display_name: "GPT-6.2-Sol", description: "Fast", visibility: "list" },
        { slug: "hidden", visibility: "hide" },
      ],
    })

    assert.deepStrictEqual(codexModels([json]), [
      { model: "gpt-6.2-sol", name: "GPT-6.2-Sol", description: "Fast", default: false },
    ])
    assert.isUndefined(codexModels(["error: not signed in"]))
  })

  it("claude and pi read the execution end vibest's integrations write: reply, interrupted over a failure, the execution", () => {
    for (const end of [ADAPTERS.claude.executionEnd!, ADAPTERS.pi.executionEnd!]) {
      assert.deepStrictEqual(end({ type: "execution.end", reply: "done", executionId: 7 }), {
        reply: "done",
        executionId: 7,
      })
      assert.deepStrictEqual(end({ type: "execution.end", reply: "", interrupted: true, failure: "aborted" }), {
        reply: "",
        interrupted: true,
      })
      assert.deepStrictEqual(end({ type: "execution.end", reply: "", failure: "refusal: cyber" }), {
        reply: "",
        failure: "refusal: cyber",
      })
      assert.isUndefined(end({ hook_event_name: "Stop", reply: "done" }))
    }
  })

  it("claude and pi read a typed prompt and a taken batch's report as the execution it started", () => {
    for (const prompt of [ADAPTERS.claude.prompt!, ADAPTERS.pi.prompt!]) {
      assert.deepStrictEqual(prompt({ type: "input", text: "look here" }), { text: "look here" })
      assert.isUndefined(prompt({ type: "input", text: "  " }))
      assert.deepStrictEqual(prompt({ type: "accepted", executionId: 7 }), { executionId: 7 })
      assert.deepStrictEqual(prompt({ type: "accepted", messageIds: [3, 4], refused: true }), {
        messageIds: [3, 4],
        refused: true,
      })
      assert.isUndefined(prompt({ type: "accepted" }))
    }
  })

  it("the bodies the integrations of the release before still post across an update are read as before", () => {
    assert.deepStrictEqual(
      ADAPTERS.pi.executionEnd!({ type: "agent_settled", text: "done", error: "", aborted: false, execution: 7 }),
      { reply: "done", executionId: 7 },
    )
    assert.deepStrictEqual(
      ADAPTERS.pi.executionEnd!({ type: "agent_settled", text: "", error: "aborted", aborted: true }),
      {
        reply: "",
        interrupted: true,
      },
    )
    assert.deepStrictEqual(ADAPTERS.pi.prompt!({ type: "accepted", ids: [3] }), { messageIds: [3] })
    assert.deepStrictEqual(ADAPTERS.pi.prompt!({ type: "accepted", execution: 7 }), { executionId: 7 })
    assert.isUndefined(ADAPTERS.pi.prompt!({ type: "input", text: "line", source: "extension" }))
    const complete = { hook_event_name: "ExecutionComplete", session_id: "c1", last_assistant_message: "done" }
    assert.deepStrictEqual(ADAPTERS.claude.executionEnd!({ ...complete, reason: "answer", execution: 7 }), {
      reply: "done",
      executionId: 7,
    })
    assert.deepStrictEqual(ADAPTERS.claude.executionEnd!({ ...complete, reason: "aborted" }), {
      reply: "done",
      interrupted: true,
    })
    assert.deepStrictEqual(
      ADAPTERS.claude.executionEnd!({
        ...complete,
        reason: "refusal",
        refusal: { category: "cyber", explanation: null },
      }),
      { reply: "done", failure: "refusal: cyber" },
    )
    assert.deepStrictEqual(ADAPTERS.claude.executionEnd!({ ...complete, reason: "error" }), {
      reply: "done",
      failure: "error: the execution ended on an API error",
    })
    const submit = { hook_event_name: "PromptSubmit" }
    assert.deepStrictEqual(ADAPTERS.claude.prompt!({ ...submit, origin: "vibest", ids: [1], refused: true }), {
      messageIds: [1],
      refused: true,
    })
    assert.deepStrictEqual(ADAPTERS.claude.prompt!({ ...submit, origin: "composer", text: "hi" }), { text: "hi" })
    assert.isUndefined(ADAPTERS.claude.prompt!({ ...submit, origin: "peer", text: "hi" }))
    assert.deepStrictEqual(
      opencode.executionEnd!({ type: "execution_end", text: "done", error: "", interrupted: false, execution: 7 }),
      { reply: "done", executionId: 7 },
    )
    assert.deepStrictEqual(opencode.executionEnd!({ type: "execution_end", text: "", error: "boom" }), {
      reply: "",
      failure: "boom",
    })
    assert.deepStrictEqual(opencode.executionEnd!({ type: "execution_end", text: "", interrupted: true }), {
      reply: "",
      interrupted: true,
    })
    assert.deepStrictEqual(opencode.prompt!({ type: "accepted", ids: [2] }), { messageIds: [2] })
  })

  it("an entry session with no conversation yet starts without a session id or resume flag", () => {
    for (const id of ["claude", "pi"] as const)
      assert.notInclude(ADAPTERS[id].launchArgs({ ...input, harnessSessionId: null }).join(" "), "session")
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
