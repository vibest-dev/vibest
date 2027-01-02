import { assert, describe, it } from "@effect/vitest"
import type { Harness } from "@vibest/plugin/builtin"
import { Effect, type Schema } from "effect"

import { kilo, kiloRequest } from "../src/kilo.ts"

const input: Parameters<Harness.HarnessDefinition["launchArgs"]>[0] = {
  directory: "/w/tree",
  projectDir: "/h/.vibest/projects/0f5a8b2c-1d3e-4f60-8a7b-9c0d1e2f3a4b",
  systemPrompt: "You are a vibest agent.\nFollow the rules.",
  provider: null,
  model: null,
  harnessSessionId: "uuid-1",
  resume: false,
  pluginDir: "/opt/vibest/harnesses/x",
  env: {},
}

describe("Kilo", () => {
  it("kilo's 429 ends the turn as a usage limit without a time, and another error does not", () => {
    const end = (status: number) =>
      Effect.runSync(kilo.executionEnd!({ type: "execution.end", reply: "", failure: "no", status }))

    assert.deepStrictEqual(end(429), { reply: "", failure: "no", limit: {} })
    assert.deepStrictEqual(end(400), { reply: "", failure: "no" })
  })

  it("kilo gets vibest's plugin for this start only, and resumes its own conversation", () => {
    const at = { ...input, harnessSessionId: null, provider: "p", model: "m", pluginDir: "/opt/vibest/harnesses/kilo" }

    assert.deepStrictEqual(kilo.launchArgs(at), ["--auto", "--model", "p/m", "/w/tree"])
    assert.deepStrictEqual(kilo.launchArgs({ ...at, model: null, harnessSessionId: "ses_1", resume: true }), [
      "--auto",
      "--session",
      "ses_1",
      "/w/tree",
      "--",
    ])

    const env = kilo.launchEnv!({ ...at, harnessSessionId: "ses_1", resume: true })
    assert.strictEqual(env.KILO_TUI_CONFIG, "/opt/vibest/harnesses/kilo/tui.json")
    assert.strictEqual(env.KILO_NO_DAEMON, "1")
    const content = env.KILO_CONFIG_CONTENT!
    const [[plugin, options]] = JSON.parse(content).plugin
    assert.strictEqual(plugin, "file:///opt/vibest/harnesses/kilo/server.mjs")
    assert.strictEqual(options.session, "ses_1")
    assert.strictEqual(options.model, "p/m")
    assert.isUndefined(kilo.models)
    assert.strictEqual(Buffer.from(options.systemBase64, "base64").toString("utf8"), at.systemPrompt)
  })

  it("kilo's tool guard sees every file of a patch and every other tool, and a question it asks is a form", () => {
    const call = (tool_name: string, tool_input: Schema.JsonObject) =>
      kilo.guardCall!({ cwd: "/w", tool_name, tool_input })

    assert.deepStrictEqual(call("bash", { command: "ls", workdir: "/w/a" }), {
      tool_name: "Bash",
      tool_input: { command: "ls", cwd: "/w/a" },
      cwd: "/w",
    })
    assert.lengthOf(call("apply_patch", { patchText: "*** Add File: a\n*** Update File: b\n" }) as Array<unknown>, 2)
    assert.deepInclude(call("linear_create_issue", {}), { tool_name: "linear_create_issue" })

    const asks = kiloRequest({
      id: "que_1",
      questions: [{ question: "Which colour?", header: "Colour", options: [{ label: "Blue" }] }],
    })!.asks!

    assert.strictEqual(asks.type, "form")

    if (asks.type === "form") {
      assert.deepStrictEqual(asks.answer({ q0: "Blue" }), { answers: [["Blue"]] })
      assert.deepStrictEqual(asks.cancelled(""), { rejected: true })
    }
  })
})
