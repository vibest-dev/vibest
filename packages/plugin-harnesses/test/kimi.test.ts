import { assert, describe, it } from "@effect/vitest"
import type { Harness } from "@vibest/plugin/builtin"
import { Effect, type Schema } from "effect"

import { kimi, kimiTakesFirstMessage } from "../src/kimi.ts"

const run = (end: NonNullable<Harness.HarnessDefinition["executionEnd"]>) => (event: Schema.JsonObject) =>
  Effect.runSync(end(event))

const input: Parameters<typeof kimi.launchArgs>[0] = {
  directory: "/w",
  projectDir: "/p",
  systemPrompt: "rules",
  provider: null,
  model: null,
  harnessSessionId: null,
  resume: false,
  pluginDir: "/h/.vibest/harness/plugins/kimi",
  env: {},
}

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

  it("kimi refuses a tool call in Kimi Code's words", () => {
    assert.deepStrictEqual(kimi.guardAnswer!("no"), {
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "no" },
    })
  })

  it("kimi's setup turns its own entry on again, and refuses another plugin under its name", () => {
    const context = { userHome: "/h", pluginDir: "/h/.vibest/harness/plugins/kimi" }
    const setup = kimi.setup!
    assert("edit" in setup)
    const holding = (entry: Schema.JsonObject) => JSON.stringify({ version: 1, plugins: [entry] })
    const off = { id: "vibest", root: context.pluginDir, enabled: false }

    assert.deepStrictEqual(setup.edit(holding(off), context), {
      after: `${JSON.stringify({ version: 1, plugins: [{ ...off, enabled: true }] }, null, 2)}\n`,
    })
    assert.property(setup.edit(holding({ id: "vibest", root: "/theirs", enabled: true }), context), "reason")
  })

  it("kimi's setup adds one entry and keeps what stood there", () => {
    const context = { userHome: "/h", pluginDir: "/h/.vibest/harness/plugins/kimi" }
    const setup = kimi.setup!
    assert("edit" in setup)
    const theirs = { id: "somebody", root: "/s", enabled: true }
    const edit = setup.edit(JSON.stringify({ version: 1, plugins: [theirs] }), context)

    assert.isTrue(edit !== undefined && "after" in edit)
    const after = (edit as { after: string }).after
    const [first, ours] = JSON.parse(after).plugins

    assert.deepStrictEqual(first, theirs)
    assert.deepStrictEqual([ours.id, ours.root, ours.enabled], ["vibest", context.pluginDir, true])
    assert.isUndefined(setup.edit(after, context))
    assert.strictEqual(setup.file(context), "/h/.kimi-code/plugins/installed.json")
    assert.strictEqual(setup.file({ ...context, configDir: "/k" }), "/k/plugins/installed.json")
  })
})
