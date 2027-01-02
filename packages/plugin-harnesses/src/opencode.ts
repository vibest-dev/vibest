import { Harness } from "@vibest/plugin/builtin"
import { Effect } from "effect"
import { Base64 } from "effect/encoding"

import { limitedEnd, opencodeLimit } from "./limit.ts"
import { opencodeRequest } from "./opencode-request.ts"

const MODEL_LINE = /^([^\s/]+)\/(\S+)$/

export const openCodeSession = (id: string) => `ses_${id}`

export const opencodeModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const models = lines.flatMap((line) => {
    const match = MODEL_LINE.exec(line.trim())

    return match ? [{ provider: match[1]!, model: match[2]!, default: false }] : []
  })

  return models.length > 0 ? models : undefined
}

const namedModel = (i: Harness.LaunchInput) =>
  i.model === null ? undefined : i.provider === null ? i.model : `${i.provider}/${i.model}`

const pluginOptions = (i: Harness.LaunchInput) => ({
  ...(i.harnessSessionId !== null && { session: openCodeSession(i.harnessSessionId) }),
  ...(namedModel(i) !== undefined && { model: namedModel(i) }),
  ...(i.resume && { resume: true }),
  systemBase64: Base64.encode(i.systemPrompt),
})

const config = (i: Harness.LaunchInput) => ({
  plugins: [{ package: i.pluginDir, options: pluginOptions(i) }],
  skills: [`${i.pluginDir}/skills`],
  ...(namedModel(i) !== undefined && { model: namedModel(i) }),
})

export const opencode: Harness.HarnessDefinition = {
  id: "opencode",
  binary: "opencode",
  ownHarnessSessionId: true,
  promptStartsTurn: true,
  systemPromptInPrompt: false,
  interrupt: "integration",
  failureStatus: "idle",
  delivery: "pull",
  promptArgs: ["--prompt"],
  version: { min: "2.4.5" },
  selfUpdate: { args: ["upgrade", "--method", "curl"], paths: ["/.opencode/bin/"] },
  checkProvider: () => undefined,
  launchArgs: (i) => [
    "--standalone",
    "--auto",
    ...(i.harnessSessionId === null ? [] : ["--session", openCodeSession(i.harnessSessionId)]),
  ],
  launchEnv: (i) => ({ OPENCODE_CONFIG_CONTENT: JSON.stringify(config(i)) }),
  models: { args: () => ["models", "--standalone"], answer: opencodeModels },
  prompt: Harness.hookPrompt,
  executionEnd: limitedEnd(opencodeLimit),
  request: (event) => Effect.succeed(opencodeRequest(event)),
  switchModel: "session",
  editMessages: true,
}
