import type { Harness } from "@vibest/plugin/effect"
import { Predicate } from "effect"

const MODEL_LINE = /^([^\s/]+)\/(\S+)$/

const openCodeSession = (id: string) => `ses_${id}`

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
})

const config = (i: Harness.LaunchInput) => ({
  plugins: [{ package: i.pluginDir, options: pluginOptions(i) }],
  instructions: [i.systemPromptFile],
  skills: [`${i.pluginDir}/skills`],
  ...(namedModel(i) !== undefined && { model: namedModel(i) }),
})

export const opencode: Harness.HarnessDefinition = {
  id: "opencode",
  binary: "opencode",
  ownHarnessSessionId: true,
  systemPromptInPrompt: false,
  interrupt: "integration",
  delivery: "pull",
  promptArgs: ["--prompt"],
  ready: "integration",
  version: { min: "2.4.5", update: ["opencode", "upgrade"] },
  checkProvider: () => undefined,
  launchArgs: (i) => [
    "--standalone",
    "--auto",
    ...(i.harnessSessionId === null ? [] : ["--session", openCodeSession(i.harnessSessionId)]),
  ],
  launchEnv: (i) => ({ OPENCODE_CONFIG_CONTENT: JSON.stringify(config(i)) }),
  models: { args: () => ["models", "--standalone"], answer: opencodeModels },
  userPrompt: (event) => {
    if (event.type === "accepted") {
      const ids = Array.isArray(event.ids) ? event.ids.filter(Predicate.isNumber) : []

      if (ids.length > 0) return { ids }

      return Predicate.isNumber(event.execution) ? { executionId: event.execution } : undefined
    }

    if (event.type !== "input" || !Predicate.isString(event.text) || event.text.trim() === "") return undefined

    return { text: event.text }
  },
  executionEnd: (event) => {
    if (event.type !== "execution_end") return undefined
    const error = Predicate.isString(event.error) ? event.error : ""

    return {
      reply: Predicate.isString(event.text) ? event.text : "",
      ...(event.interrupted === true ? { interrupted: true } : error !== "" ? { failure: error } : {}),
      ...(Predicate.isNumber(event.execution) && { executionId: event.execution }),
    }
  },
  guardAnswer: (reason) => (reason ? { deny: reason } : {}),
}
