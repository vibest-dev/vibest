import type { Harness } from "@vibest/plugin/effect"

const MODEL_LINE = /^([^\s/]+)\/(\S+)$/

export const opencodeModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const models = lines.flatMap((line) => {
    const m = MODEL_LINE.exec(line.trim())

    return m ? [{ provider: m[1]!, model: m[2]!, default: false }] : []
  })

  return models.length === 0 ? undefined : models
}

export const opencodeSessionId = (id: string) => `ses_${id}`

export const opencode: Harness.HarnessDefinition = {
  id: "opencode",
  binary: "opencode",
  integration: null,
  delivery: "typed",
  ownSessionId: true,
  systemPromptInPrompt: true,
  interruptKey: "esc",
  clearKeys: ["ctrl+j", "ctrl+c"],
  promptArgs: ["--prompt"],
  ready: "runtime",
  version: { min: "2.1.0", update: ["opencode", "upgrade"] },
  checkProvider: (provider) =>
    provider
      ? "opencode takes its provider and model from its own config; pass one for a session with --env OPENCODE_CONFIG_CONTENT=<json>"
      : undefined,
  launchArgs: (i) => [
    "--standalone",
    "--auto",
    ...(i.sessionId === null ? [] : ["-s", opencodeSessionId(i.sessionId)]),
  ],
  models: { args: () => ["models", "--standalone"], answer: opencodeModels },
}
