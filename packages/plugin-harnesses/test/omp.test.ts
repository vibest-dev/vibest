import { assert, describe, it } from "@effect/vitest"
import { Harness } from "@vibest/plugin/builtin"
import type { Schema } from "effect"

import { omp, piModels } from "../src/pi.ts"

const input: Parameters<Harness.HarnessDefinition["launchArgs"]>[0] = {
  directory: "/w/tree",
  projectDir: "/h/.vibest/projects/p",
  systemPrompt: "You are a vibest agent.",
  provider: null,
  model: null,
  harnessSessionId: "uuid-1",
  resume: false,
  pluginDir: "/opt/vibest/harnesses/x",
  env: {},
}

const message = "the task"

describe("oh-my-pi", () => {
  it("oh-my-pi starts as Pi does, and asks for no approval", () => {
    const argv = Harness.harnessArgv(omp, { ...input, resume: false }, message)

    assert.deepStrictEqual(argv.slice(argv.indexOf("omp")), [
      "omp",
      "--approval-mode",
      "yolo",
      "--session-id",
      "uuid-1",
      "--append-system-prompt",
      input.systemPrompt,
      "-e",
      "/opt/vibest/harnesses/x/extension.mjs",
      "--",
      message,
    ])
  })

  it("a model that cannot turn thinking off is offered no off", () => {
    const efforts = (thinking: Schema.JsonObject) =>
      piModels([
        JSON.stringify({ id: "vibest-state", type: "response" }),
        JSON.stringify({
          id: "vibest-models",
          type: "response",
          data: {
            models: [{ provider: "p", id: "m", name: "M", contextWindow: 1, maxTokens: 1, reasoning: true, thinking }],
          },
        }),
      ])?.[0]?.efforts

    assert.deepStrictEqual(efforts({ efforts: ["low"], requiresEffort: true }), ["low"])
    assert.deepStrictEqual(efforts({ efforts: ["low"], requiresEffort: true, suppressWhenOff: true }), ["off", "low"])
  })
})
