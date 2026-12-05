import type { Harness } from "@vibest/plugin/effect"
import { Predicate, type Schema } from "effect"

import { jsonLines, opt } from "./models.ts"
import { parseJson, record } from "./subscriptions/index.ts"

const MODEL_REQUEST = 2

const selected = (options: ReadonlyArray<Schema.Json>, id: string) => {
  const option = options.map(record).find((o) => o?.id === id)

  return { current: option?.currentValue, choices: Array.isArray(option?.options) ? option.options : [] }
}

export const gooseModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const answer = lines.map((line) => record(parseJson(line))).find((m) => m?.id === MODEL_REQUEST)

  if (answer === undefined) return undefined
  const options = record(answer.result)?.configOptions

  if (!Array.isArray(options)) return []
  const provider = selected(options, "provider").current
  const model = selected(options, "model")
  const at = Predicate.isString(provider) ? { provider } : {}

  const listed = model.choices.flatMap((choice) => {
    const c = record(choice)

    return Predicate.isString(c?.value)
      ? [
          {
            model: c.value,
            ...at,
            ...(Predicate.isString(c.name) && { name: c.name }),
            default: c.value === model.current,
          },
        ]
      : []
  })

  return listed.length > 0 || !Predicate.isString(model.current)
    ? listed
    : [{ model: model.current, ...at, default: true }]
}

export const goose: Harness.HarnessDefinition = {
  id: "goose",
  binary: "goose",
  integration: null,
  delivery: "typed",
  ownSessionId: true,
  systemPromptInPrompt: true,
  interruptKey: "ctrl+c",
  clearKeys: ["ctrl+j", "ctrl+c"],
  promptArgs: ["-t"],
  ready: "runtime",
  version: { min: "1.56.0", update: ["goose", "update"] },
  launchArgs: (i) => [
    "run",
    "-s",
    ...(i.sessionId === null ? [] : [...(i.resume ? ["-r"] : []), "-n", i.sessionId]),
    ...opt("--provider", i.provider),
    ...opt("--model", i.model),
  ],
  models: {
    args: () => ["acp"],
    request: jsonLines(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } },
      { jsonrpc: "2.0", id: MODEL_REQUEST, method: "session/new", params: { cwd: "/", mcpServers: [] } },
    ),
    answer: gooseModels,
  },
}
