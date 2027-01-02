import { Harness } from "@vibest/plugin/builtin"
import { Effect, Schema } from "effect"

import { limitedEnd, piLimit } from "./limit.ts"
import { findMessage, jsonLines, opt } from "./models.ts"
import { piRequest } from "./pi-request.ts"

const piState = findMessage(
  Schema.Struct({
    id: Schema.Literal("vibest-state"),
    type: Schema.Literal("response"),
    data: Schema.optional(
      Schema.Struct({
        model: Schema.optional(Schema.NullOr(Schema.Struct({ provider: Schema.String, id: Schema.String }))),
      }),
    ),
  }),
)

const PiModel = Schema.Struct({
  provider: Schema.String,
  id: Schema.String,
  name: Schema.String,
  contextWindow: Schema.NullOr(Schema.Number),
  maxTokens: Schema.NullOr(Schema.Number),
  reasoning: Schema.optional(Schema.Boolean),
  thinking: Schema.optional(
    Schema.Struct({
      efforts: Schema.Array(Schema.String),
      requiresEffort: Schema.optional(Schema.Boolean),
      suppressWhenOff: Schema.optional(Schema.Boolean),
    }),
  ),
  thinkingLevelMap: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
})

const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"]

const ONLY_WHEN_MAPPED = new Set(["xhigh", "max"])

const effortsOf = ({ reasoning, thinking, thinkingLevelMap: mapped }: (typeof PiModel)["Type"]) =>
  thinking
    ? [...(thinking.requiresEffort && !thinking.suppressWhenOff ? [] : ["off"]), ...thinking.efforts]
    : reasoning
      ? LEVELS.filter(
          (level) => mapped?.[level] !== null && (mapped?.[level] !== undefined || !ONLY_WHEN_MAPPED.has(level)),
        )
      : []

const piList = findMessage(
  Schema.Struct({
    id: Schema.Literal("vibest-models"),
    type: Schema.Literal("response"),
    data: Schema.Struct({ models: Schema.Array(PiModel) }),
  }),
)

export const piModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const state = piState(lines)
  const list = piList(lines)

  if (!state || !list) return undefined
  const current = state.data?.model

  return list.data.models.map((m) => ({
    provider: m.provider,
    model: m.id,
    name: m.name,
    description: `${m.contextWindow} context, ${m.maxTokens} max output tokens`,
    default: m.provider === current?.provider && m.id === current.id,
    ...(m.reasoning !== undefined && { efforts: effortsOf(m) }),
  }))
}

const providerModel = (provider: string | null, model: string | null) =>
  model ? [...opt("--provider", provider), "--model", model] : []

export const pi: Harness.HarnessDefinition = {
  id: "pi",
  binary: "pi",
  ownHarnessSessionId: true,
  systemPromptInPrompt: false,
  interrupt: "integration",
  delivery: "pull",
  promptArgs: ["--"],
  version: {
    min: "0.84.3",
    node: "22.19.0",
    beforeUpdate: "If node -v is below 22.19, update Node.js first: https://nodejs.org.",
  },
  checkProvider: () => undefined,
  launchArgs: (i) => [
    ...opt("--session-id", i.harnessSessionId),
    "--append-system-prompt",
    i.systemPrompt,
    "-e",
    `${i.pluginDir}/extension.mjs`,
    ...providerModel(i.provider, i.model),
  ],
  models: {
    args: () => ["--mode", "rpc", "--no-session"],
    request: jsonLines(
      { id: "vibest-state", type: "get_state" },
      { id: "vibest-models", type: "get_available_models" },
    ),
    answer: piModels,
  },
  prompt: Harness.hookPrompt,
  executionEnd: limitedEnd(piLimit),
  request: (event) => Effect.succeed(piRequest(event)),
  switchModel: "session",
  switchWithoutModel: true,
  editMessages: true,
}

export const omp: Harness.HarnessDefinition = {
  ...pi,
  id: "omp",
  editMessages: false,
  binary: "omp",
  version: { min: "19.9.2" },
  launchArgs: (i) => ["--approval-mode", "yolo", ...pi.launchArgs(i)],
}
