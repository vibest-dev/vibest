import childProcess from "node:child_process"
import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import type { SessionRow } from "@vibest/core/database/rows"
import { type ReadRange, textFiles } from "@vibest/core/fakes/files"
import { SessionLive } from "@vibest/core/session/live"
import { Harness } from "@vibest/plugin/builtin"
import { ProjectId, SessionId } from "@vibest/schema/id"
import { Effect, type Schema } from "effect"

import { agy as agyWith, agyModels, agyPlanWaits, agyStopped } from "../src/agy.ts"
import { claude, claudeMenuKey, claudeModels } from "../src/claude.ts"
import { codex as codexWith } from "../src/codex.ts"
import { copilot as copilotWith } from "../src/copilot.ts"
import { grok, grokBoxIsEmpty, grokModels } from "../src/grok.ts"
import { kimi, kimiTakesFirstMessage } from "../src/kimi.ts"
import { codexLimit } from "../src/limit.ts"
import { opencode } from "../src/opencode.ts"
import { pi, piModels } from "../src/pi.ts"

const transcripts = new Map<string, string>()
const reads: Array<ReadRange> = []

const agy = agyWith(textFiles((file) => transcripts.get(file), reads))

const codex = codexWith(textFiles((file) => transcripts.get(file), reads))

const copilot = copilotWith(
  textFiles(
    () =>
      `${JSON.stringify({ type: "user.message", data: { content: "hi" } })}\n${JSON.stringify({ type: "assistant.message", data: { content: "hello-start" } })}\n`,
    [],
  ),
)

const run = (end: NonNullable<Harness.HarnessDefinition["executionEnd"]>) => (event: Schema.JsonObject) =>
  Effect.runSync(end(event))

describe("kimi", () => {
  const event = { session_id: "session_1", agent_id: "main" }

  it("kimi starts without asking, and resumes its own conversation", () => {
    assert.deepStrictEqual(kimi.launchArgs({ ...input, harnessSessionId: null }).slice(0, 1), ["--auto"])

    assert.deepStrictEqual(kimi.launchArgs({ ...input, harnessSessionId: "session_1", resume: true }).slice(0, 3), [
      "-S",
      "session_1",
      "--auto",
    ])
    assert.isTrue(kimiTakesFirstMessage(" │ >                  │"))
    assert.isFalse(kimiTakesFirstMessage(" ⠋ Preparing Kimi Code…\n │ >                  │"))
  })

  it("kimi's turn ends with its reply, as stopped, or with its error, a limit when rate limited", () => {
    const end = run(kimi.executionEnd!)
    const at = { harnessSessionId: "session_1" }

    assert.deepStrictEqual(end({ ...event, hook_event_name: "Stop", response_text: "done" }), { reply: "done", ...at })
    assert.deepStrictEqual(end({ ...event, hook_event_name: "Interrupt" }), { reply: "", interrupted: true, ...at })
    assert.deepStrictEqual(
      end({
        ...event,
        hook_event_name: "StopFailure",
        error_type: "APIProviderRateLimitError",
        error_message: "usage limit reached",
      }),
      { reply: "", failure: "usage limit reached", limit: {}, ...at },
    )
    assert.isUndefined(end({ ...event, agent_id: "agent-1", hook_event_name: "Stop" }))
  })

  it("kimi's tool guard sees every tool", () => {
    const call = (tool_name: string, tool_input: Schema.JsonObject) =>
      kimi.guardCall!({ cwd: "/w", tool_name, tool_input })

    assert.deepStrictEqual(call("Bash", { command: "ls", timeout: 5 }), {
      cwd: "/w",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    })
    assert.deepStrictEqual(call("mcp__a__b", { x: 1 }), { cwd: "/w", tool_name: "mcp__a__b", tool_input: { x: 1 } })
  })

  it("kimi's setup adds one entry and keeps what stood there", () => {
    const context = { userHome: "/h", pluginDir: "/h/.vibest/harnesses/kimi" }
    const theirs = { id: "somebody", root: "/s", enabled: true }
    const edit = kimi.setup!.edit(JSON.stringify({ version: 1, plugins: [theirs] }), context)

    assert.isTrue(edit !== undefined && "after" in edit)
    const after = (edit as { after: string }).after
    const [first, ours] = JSON.parse(after).plugins

    assert.deepStrictEqual(first, theirs)
    assert.deepStrictEqual([ours.id, ours.root, ours.enabled], ["vibest", context.pluginDir, true])
    assert.isUndefined(kimi.setup!.edit(after, context))
  })
})

const ADAPTERS = { pi, claude }

const launchInput: Parameters<Harness.HarnessDefinition["launchArgs"]>[0] = {
  directory: "/w/tree",
  projectDir: "/h/.vibest/projects/0f5a8b2c-1d3e-4f60-8a7b-9c0d1e2f3a4b",
  systemPrompt: "You are a vibest agent.\nFollow the rules.",
  provider: null,
  model: null,
  harnessSessionId: "uuid-1",
  resume: false,
  pluginDir: "/opt/vibest/harnesses/x",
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

  it("claude starts with the variables that return it to its start directory after each command and keep a dangerous removal's question open, new or resumed", () => {
    for (const resume of [false, true])
      assert.deepStrictEqual(Harness.harnessEnv(claude, { ...input, resume }).launchEnv, {
        CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: "1",
        CLAUDE_CODE_DISABLE_DANGEROUS_RM_TIMEOUT: "1",
      })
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
    const transcript = "/agy/stop/transcript.jsonl"

    transcripts.set(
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
      assert.deepStrictEqual(run(agy.executionEnd!)(stop), { reply: "stop-marker", harnessSessionId: "c1" })
      assert.deepStrictEqual(run(agy.executionEnd!)({ ...stop, transcriptPath: "transcript.jsonl" }), {
        reply: "",
        harnessSessionId: "c1",
      })
      assert.deepStrictEqual(run(agy.executionEnd!)({ ...stop, transcriptPath: "/agy/stop/missing.jsonl" }), {
        reply: "",
        harnessSessionId: "c1",
      })
      assert.deepStrictEqual(run(agy.executionEnd!)({ ...stop, error: "quota" }), {
        reply: "stop-marker",
        harnessSessionId: "c1",
        failure: "quota",
      })
      assert.isUndefined(run(agy.executionEnd!)({ ...stop, continuationActive: true }))
      assert.isUndefined(run(agy.executionEnd!)({ hookEventName: "PreInvocation", conversationId: "c1" }))
    } finally {
      transcripts.delete(transcript)
    }
  })

  it("agy's reply is read from the end of its record back to the last user input, not the whole record", () => {
    const transcript = "/agy/long/transcript_full.jsonl"

    const recorded = (turns: number, answer: string) =>
      Array.from({ length: turns }, (_, n) => [
        JSON.stringify({ source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", content: `ask ${n}` }),
        JSON.stringify({ source: "MODEL", type: "GENERIC", status: "DONE", content: "x".repeat(10_000) }),
        JSON.stringify({ source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", content: answer }),
      ])
        .flat()
        .join("\n")
        .concat("\n")

    const reply = (text: string) => {
      transcripts.set(transcript, text)
      reads.length = 0

      return run(agy.executionEnd!)({ hookEventName: "Stop", conversationId: "c1", transcriptPath: transcript })?.reply
    }

    const long = "every price is right. ".repeat(20_000)

    try {
      assert.strictEqual(reply(recorded(1000, "short")), "short")
      assert.deepStrictEqual(
        reads.map(({ from, to }) => to - from),
        [256 * 1024],
      )
      assert.strictEqual(reply(recorded(3, long)), long)
    } finally {
      transcripts.delete(transcript)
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
    assert.deepStrictEqual(
      [call("edit_file", { Path: "/w/b.txt", Target: "hi", Replacement: "bye" })].flat()[0]?.tool_name,
      "Edit",
    )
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

  it("claude and pi get vibest's system prompt as text after --append-system-prompt, new or resumed", () => {
    for (const harness of [claude, pi])
      for (const resume of [false, true]) {
        const args = harness.launchArgs({ ...input, resume })
        const at = args.indexOf("--append-system-prompt")
        assert.deepStrictEqual(args.slice(at, at + 2), ["--append-system-prompt", input.systemPrompt])
        assert.notInclude(args, "--append-system-prompt-file")
      }
  })

  it("claude's prompt starts a turn, so a stale working status clears once a turn ends while a background shell still runs", () => {
    assert.isTrue(claude.promptStartsTurn)

    const base: SessionRow = {
      id: SessionId.make("ses_aaaaaaaaaaaa0000000000000A"),
      projectId: ProjectId.make("prj_aaaaaaaaaaaa0000000000000A"),
      agent: "general",
      title: "Shop",
      status: "working",
      createdAt: 1,
      lastActiveAt: 1,
      endedAt: null,
      parentSessionId: null,
      remoteParent: null,
      choice: { harness: "claude", provider: null, model: null, runtime: "hc" },
      process: null,
      openExecution: null,
      lastExecution: {
        id: 1,
        process: 1,
        outcome: "completed",
        startedAt: 1,
        endedAt: 2,
        reply: "Done.",
        failure: null,
      },
      needsLook: true,
      asks: false,
    }

    assert.strictEqual(SessionLive.afterTurn(claude, base, "working"), "idle")
    assert.strictEqual(SessionLive.afterTurn(claude, base, "blocked"), "blocked")
    assert.strictEqual(
      SessionLive.afterTurn(
        claude,
        { ...base, openExecution: { id: 2, process: 1, allocatedAt: 3, startedAt: 3 } },
        "working",
      ),
      "working",
    )
  })

  it("opencode gets vibest's system prompt base64-encoded in its plugin's options, so OpenCode expands no {env:} or {file:} in it", () => {
    assert.isTrue(opencode.promptStartsTurn)
    const systemPrompt = "Facts: {env:HOME} and {file:/etc/hosts} stay literal."
    const content = opencode.launchEnv!({ ...input, systemPrompt }).OPENCODE_CONFIG_CONTENT!
    assert.notInclude(content, "{env:")
    assert.notInclude(content, "{file:")
    const config = JSON.parse(content)
    assert.strictEqual(Buffer.from(config.plugins[0].options.systemBase64, "base64").toString("utf8"), systemPrompt)
    assert.notProperty(config, "instructions")
  })

  it("copilot's tool guard sees every tool, and every file of a patch", () => {
    const call = (toolName: string, toolArgs: Schema.Json) => copilot.guardCall!({ cwd: "/w", toolName, toolArgs })

    assert.deepStrictEqual(call("mcp__memory__create_entities", { entities: [] }), {
      cwd: "/w",
      tool_name: "mcp__memory__create_entities",
      tool_input: { entities: [] },
    })
    assert.deepStrictEqual(
      call("apply_patch", "*** Begin Patch\n*** Update File: a.js\n*** Add File: c.md\n*** End Patch\n"),
      ["a.js", "c.md"].map((path) => ({ cwd: "/w", tool_name: "Edit", tool_input: { path } })),
    )
  })

  it("copilot's turn ends at agentStop with the reply from its events, and at an abort or a session.error line", async () => {
    const end = (event: Schema.JsonObject) => Effect.runPromise(copilot.executionEnd!(event))
    const stop = { sessionId: "s1", transcriptPath: "/events.jsonl", stopReason: "end_turn" }

    assert.deepStrictEqual(await end(stop), { reply: "hello-start", harnessSessionId: "s1" })
    assert.deepStrictEqual(await end({ sessionId: "s1", line: { type: "abort", data: { reason: "user_abort" } } }), {
      reply: "",
      interrupted: true,
      harnessSessionId: "s1",
    })

    const message = "Failed to get response from the AI model; retried 5 times Last error: 429 rate limit."

    assert.deepStrictEqual(
      await end({
        sessionId: "s1",
        line: { type: "session.error", data: { errorType: "rate_limit", message } },
        lastError: { error: { message: JSON.stringify({ resets_at: "2027-06-01T00:00:00Z" }) } },
      }),
      { reply: "", failure: message, limit: { resetAt: Date.UTC(2027, 5, 1) }, harnessSessionId: "s1" },
    )
  })

  it("codex loads vibest's hooks for this start only, outside its daemon, and resumes its own conversation", () => {
    const at = { ...input, harnessSessionId: null, pluginDir: "/opt/vibest/harnesses/codex" }
    const fresh = codex.launchArgs(at)

    assert.include(fresh, "--no-daemon")
    assert.notInclude(fresh, "--add-dir")
    assert.include(fresh, 'projects={"/w/tree"={trust_level="trusted"}}')
    assert.include(
      fresh,
      `hooks.PreToolUse=[{matcher="*",hooks=[{type="command",command="sh '/opt/vibest/harnesses/codex/hooks/vibest.sh' guard",timeout=30,onFailure="block"}]}]`,
    )
    assert.deepStrictEqual(codex.launchArgs({ ...at, harnessSessionId: "s1", resume: true }).slice(0, 2), [
      "resume",
      "s1",
    ])
  })

  it("codex's turn ends with what its conversation file says of that turn, once it says it", async () => {
    const file = "/codex/rollout.jsonl"
    const recorded = fs.readFileSync(new URL("fixtures/codex-rollout.jsonl", import.meta.url), "utf8")
    const completed = "01a2d57f-a90b-74f1-9e18-0f329608f04b"
    const aborted = "01a2d57f-f7f9-7a30-8072-23c21ee0fdbe"
    const failed = "01a2d580-3f7f-7701-afb9-49342eef6828"
    transcripts.set(file, recorded)

    const end = (name: string, turn: string, more: Schema.JsonObject = {}) =>
      Effect.runPromise(
        codex.executionEnd!({
          hook_event_name: name,
          session_id: "s1",
          turn_id: turn,
          transcript_path: file,
          ...more,
        }),
      )

    assert.deepStrictEqual(await end("Stop", completed), { reply: "The tools are done.", harnessSessionId: "s1" })
    assert.deepStrictEqual(await end("PostModelRequest", failed, { status: "failed" }), {
      reply: "",
      failure: '{"error":{"message":"the scripted model is broken","type":"invalid_request_error"}}',
      harnessSessionId: "s1",
    })
    assert.isUndefined(await end("PostModelRequest", completed, { status: "failed" }))

    transcripts.set(file, "")
    let ended: unknown
    const waiting = end("Interrupt", aborted).then((value) => (ended = value))
    await Effect.runPromise(Effect.sleep("300 millis"))
    assert.isUndefined(ended)
    transcripts.set(file, recorded)
    assert.deepStrictEqual(await waiting, { reply: "", interrupted: true, harnessSessionId: "s1" })
  })

  it("codex's tool guard sees every file of a patch, and every other tool", () => {
    const call = (tool_name: string, tool_input: Schema.JsonObject) =>
      codex.guardCall!({ cwd: "/w", tool_name, tool_input })

    const patch =
      "*** Begin Patch\n*** Update File: a.js\n*** Move to: b.js\n@@\n-1\n+2\n*** Add File: c.md\n+3\n*** End Patch\n"

    assert.deepStrictEqual(
      call("apply_patch", { command: patch }),
      ["a.js", "b.js", "c.md"].map((path) => ({ cwd: "/w", tool_name: "Edit", tool_input: { path } })),
    )
    assert.deepStrictEqual(call("view_image", { path: "dot.png" }), {
      cwd: "/w",
      tool_name: "Read",
      tool_input: { path: "dot.png" },
    })
    assert.deepStrictEqual(call("mcp__memory__create_entities", { entities: [] }), {
      cwd: "/w",
      tool_name: "mcp__memory__create_entities",
      tool_input: { entities: [] },
    })
  })

  it("codex's usage limit ends with the time its text names", () => {
    const now = new Date(2027, 0, 2, 9, 0).getTime()

    const limit = (when: string) =>
      codexLimit(`You’ve hit your usage limit. Upgrade to Pro or try again at ${when}.`, now)

    assert.deepStrictEqual(limit("3:14 PM"), { resetAt: new Date(2027, 0, 2, 15, 14).getTime() })
    assert.deepStrictEqual(limit("Jan 3rd, 2027 3:14 PM"), { resetAt: new Date(2027, 0, 3, 15, 14).getTime() })
    assert.isUndefined(codexLimit("unexpected status 400 Bad Request: the model is broken", now))
  })

  it("grok gets vibest's system prompt as its own appended rules on every start, so no first prompt has to carry it", () => {
    assert.isFalse(grok.systemPromptInPrompt)

    for (const resume of [false, true]) {
      const args = grok.launchArgs({ ...input, resume })
      assert.deepStrictEqual(args.slice(args.indexOf("--rules"), args.indexOf("--rules") + 2), [
        "--rules",
        input.systemPrompt,
      ])
    }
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
    const end = run(grok.executionEnd!)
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

  it("agy's prompt hook reports only the first model call of a turn, and every turn it reports is a new one", () => {
    assert.isTrue(agy.promptStartsTurn)
    assert.deepStrictEqual(agy.prompt!({ hookEventName: "PreInvocation", invocationNum: 0 }), {})
    assert.isUndefined(agy.prompt!({ hookEventName: "PreInvocation", invocationNum: 1 }))
    assert.isUndefined(agy.prompt!({ hookEventName: "SessionStart", conversationId: "c1" }))
  })

  it("agy's screen shows a stopped turn; a running one, an earlier turn's stop, or an answer with the same words, is not one", () => {
    const rule = "─".repeat(60)
    const box = [rule, ">", rule, "? for shortcuts"]

    const stop = [
      "● Ran (sleep 120) (ctrl+o to expand)",
      "",
      "  ⎿  Interrupted · What should Antigravity CLI do instead?",
    ]

    const turn = (prompt: string, ...rest: ReadonlyArray<string>) => [rule, `> ${prompt}`, ...rest]
    const stopped = (...lines: ReadonlyArray<string>) => agyStopped([...lines, ...box].join("\n"))
    const first = turn("Watch the server.", ...stop)

    assert.isTrue(stopped(...first))
    assert.isTrue(stopped(...first, ...turn("Watch it again.", ...stop)))
    assert.isTrue(
      agyStopped([...first, ...box.slice(0, 3), "  ● [19:27:36] npm run dev running", ...box.slice(2)].join("\n")),
    )
    assert.isFalse(stopped(...turn("Watch the server.", "● Running (sleep 120)")))
    assert.isFalse(stopped(...first, ...turn("Watch it again.", "● Running (sleep 120)")))
    assert.isFalse(stopped(...turn("What does it show?", '  "Interrupted · What should Antigravity CLI do instead?".')))
  })

  it("agy's screen shows a plan that waits; not while the plan is open for review, nor without one", () => {
    const rule = "─".repeat(60)
    const box = [rule, ">", rule, "? for shortcuts                    Gemini 4 Neon · high"]
    const plan = "                                    1 artifact · /artifact to review"

    assert.isTrue(agyPlanWaits(["  Here is the plan.", plan, ...box].join("\n")))
    assert.isFalse(agyPlanWaits(["  Here is the plan.", ...box].join("\n")))
    assert.isFalse(
      agyPlanWaits(["  Here is the plan.", plan, rule, "Action required (1 left)", "y/n Approve/reject"].join("\n")),
    )
  })

  it("of grok's screens only the open, empty input box counts as one, at any width", () => {
    const screens: Record<string, ReadonlyArray<string>> = JSON.parse(
      fs.readFileSync(new URL("fixtures/grok-screens.json", import.meta.url), "utf8"),
    )

    const names = Object.keys(screens)

    assert.deepStrictEqual(
      names.filter((name) => grokBoxIsEmpty(screens[name]!.join("\n"))),
      names.filter((name) => name.startsWith("empty box")),
    )
    assert.lengthOf(names, 17)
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

  it("claude and pi read the execution end vibest's integrations write: reply, interrupted over a failure, the execution", () => {
    for (const end of [ADAPTERS.claude.executionEnd!, ADAPTERS.pi.executionEnd!].map(run)) {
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

  it("claude's execution end gives the usage windows Claude Code reports", () => {
    assert.deepStrictEqual(
      run(claude.executionEnd!)({
        type: "execution.end",
        reply: "done",
        rateLimits: [
          { kind: "five_hour", percentUsed: 100, resetsAt: "2026-12-24T03:00:00Z" },
          { kind: "seven_day", percentUsed: 12.5 },
        ],
      }),
      {
        reply: "done",
        limits: [
          { window: "5h", percent: 100, status: "limited", resetAt: Date.parse("2026-12-24T03:00:00Z") },
          { window: "7d", percent: 12.5, status: "available", resetAt: null },
        ],
      },
    )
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
      assert.deepStrictEqual(prompt({ type: "accepted", messageIds: [3], refused: true, draft: true }), {
        messageIds: [3],
        refused: true,
        draft: true,
      })
      assert.isUndefined(prompt({ type: "accepted" }))
    }
  })

  it("a root session with no conversation yet starts without a session id or resume flag", () => {
    for (const id of ["claude", "pi"] as const)
      assert.notInclude(ADAPTERS[id].launchArgs({ ...input, harnessSessionId: null }).join(" "), "session")
  })
})

describe("harness output", () => {
  it("claude startup menus: Down until the accept option is under ❯, then Enter, once", () => {
    for (const [question, place] of [
      ["Accessing workspace:\n\n /r\n\n Quick safety check: Is this a project you created or one you trust?", "folder"],
      ["Trust this folder?\n\n /r\n\n Files here can run code without asking.", "folder"],
      [
        "Trust this repository?\n\n /r\n Opened from /worktrees/r\n\n Files here can run code without asking.",
        "repository",
      ],
    ] as const) {
      const trustDialog = ` ${question}\n\n ❯ No, exit\n   Yes, I trust this ${place}\n`
      const moved = ` ${question}\n\n   No, exit\n ❯ Yes, I trust this ${place}\n`
      assert.deepStrictEqual(claudeMenuKey(trustDialog, []), { menu: "trust", key: "down" })
      assert.deepStrictEqual(claudeMenuKey(moved, []), { menu: "trust", key: "enter" })
      assert.strictEqual(claudeMenuKey(moved, ["trust"]), undefined)
    }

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
            {
              value: "opus",
              resolvedModel: "claude-opus-5-5",
              displayName: "Opus 5.5",
              description: "complex work",
              supportedEffortLevels: ["low", "high"],
            },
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

    for (const applied of ["claude-sonnet-5-5", "sonnet"])
      assert.deepStrictEqual(claudeModels([hook, claudeList, claudeApplied(applied)]), [
        {
          model: "opus",
          name: "Opus 5.5",
          description: "complex work",
          default: false,
          resolved: "claude-opus-5-5",
          efforts: ["low", "high"],
        },
        {
          model: "sonnet",
          name: "Sonnet 5.5",
          description: "routine",
          default: true,
          resolved: "claude-sonnet-5-5",
          efforts: undefined,
        },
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
          {
            provider: "zai",
            id: "glm-5.3",
            name: "GLM 5.3",
            contextWindow: 272000,
            maxTokens: 16384,
            reasoning: true,
            thinkingLevelMap: { minimal: null, xhigh: "max" },
          },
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
        efforts: ["off", "low", "medium", "high", "xhigh"],
      },
    ])
    assert.isUndefined(piModels([piList]))

    const piUnlisted = j({
      id: "vibest-state",
      type: "response",
      command: "get_state",
      success: true,
      data: { model: { provider: "zai", id: "glm-5.3-custom", name: "glm-5.3-custom" } },
    })

    assert.deepStrictEqual(
      piModels([piUnlisted, piList])?.map((m) => [m.provider, m.model, m.default]),
      [
        ["xai", "grok-4.3", false],
        ["zai", "glm-5.3", false],
      ],
    )

    const piAnswers = JSON.parse(
      fs.readFileSync(new URL("fixtures/pi-models.json", import.meta.url), "utf8"),
    ) as Record<string, ReadonlyArray<Schema.Json>>

    const listed = (answers: ReadonlyArray<Schema.Json>) =>
      piModels(answers.map(j))?.map((m) => `${m.provider}/${m.model}${m.default ? " (default)" : ""}`)

    assert.deepStrictEqual(
      Object.fromEntries(Object.entries(piAnswers).map(([of, answers]) => [of, listed(answers)])),
      {
        "a saved default": ["local/glm-5.4", "local/glm-5.4-air (default)"],
        "no saved default": ["local/glm-5.4 (default)", "local/glm-5.4-air"],
        "a saved default without a key": ["local/glm-5.4 (default)", "local/glm-5.4-air"],
        "no model at its start": ["local/glm-5.4"],
        "no models available": [],
      },
    )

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

    const marked = [
      "You are logged in with cursor.com.",
      "",
      "Default model: default",
      "",
      "Available models:",
      "  * default (default)",
      "  - grok-4.7",
      "  - grok-4.6",
      "  - composer-2.5",
      "  - claude-opus-5-6",
    ]

    assert.deepStrictEqual(grokModels(marked), [
      { model: "default", default: true },
      { model: "grok-4.7", default: false },
      { model: "grok-4.6", default: false },
      { model: "composer-2.5", default: false },
      { model: "claude-opus-5-6", default: false },
    ])

    assert.deepStrictEqual(grokModels(["Available models:", "  * grok-4.7 (default)"]), [
      { model: "grok-4.7", default: true },
    ])
    assert.isUndefined(grokModels(["Error: Not signed in"]))
  })
})

const posted = (raw: string): Schema.JsonObject => JSON.parse(raw) as Schema.JsonObject

describe("a 0.0.2-beta.17 execution end", () => {
  it("keeps the reply from the body that release posted", () => {
    const kept = { reply: "kept" }

    for (const end of [ADAPTERS.claude.executionEnd!, ADAPTERS.pi.executionEnd!, opencode.executionEnd!].map(run)) {
      assert.deepStrictEqual(end(posted('{"type":"execution.end","reply":"kept"}')), kept)
      assert.deepStrictEqual(end(posted('{"type":"execution.end","reply":"kept","interrupted":true}')), {
        reply: "kept",
        interrupted: true,
      })
      assert.deepStrictEqual(end(posted('{"type":"execution.end","reply":"","failure":"refusal: cyber"}')), {
        reply: "",
        failure: "refusal: cyber",
      })
      assert.deepStrictEqual(end(posted('{"type":"execution.end","reply":"kept","executionId":3}')), {
        reply: "kept",
        executionId: 3,
      })
    }

    assert.deepStrictEqual(
      run(grok.executionEnd!)(
        posted('{"hook_event_name":"Stop","reason":"end_turn","sessionId":"s1","lastAssistantMessage":"kept"}'),
      ),
      { reply: "kept", harnessSessionId: "s1" },
    )

    const transcript = "/agy/beta17/t.jsonl"
    transcripts.set(
      transcript,
      [
        JSON.stringify({ source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", content: "ask" }),
        JSON.stringify({ source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", content: "kept" }),
        "",
      ].join("\n"),
    )

    try {
      assert.deepStrictEqual(
        run(agy.executionEnd!)(
          posted(
            JSON.stringify({
              hookEventName: "Stop",
              conversationId: "c1",
              rootConversationId: "c1",
              continuationActive: false,
              error: "",
              transcriptPath: transcript,
            }),
          ),
        ),
        { reply: "kept", harnessSessionId: "c1" },
      )
    } finally {
      transcripts.delete(transcript)
    }
  })
})

describe("a Grok Build call that asks to leave plan mode", () => {
  it("is exit_plan_mode, or SwitchMode while in plan mode", () => {
    const asks = (toolName: string, permissionMode: string) => grok.asksForPlan?.({ toolName, permissionMode })

    assert.isTrue(asks("exit_plan_mode", "plan"))
    assert.isTrue(asks("SwitchMode", "plan"))
    assert.isFalse(asks("SwitchMode", "bypassPermissions"))
    assert.isFalse(asks("read_file", "plan"))
  })
})
