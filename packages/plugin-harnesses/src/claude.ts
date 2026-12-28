import { Harness } from "@vibest/plugin/builtin"
import { Effect, Ref, Schema } from "effect"

import { claudeLimit, limitedEnd } from "./limit.ts"
import { findMessage, jsonLines, noProvider, opt, withConfigured } from "./models.ts"
import { claudeLimits } from "./subscriptions/claude.ts"

const CLAUDE_MENUS = [
  {
    menu: "trust",
    pattern: /trust this (folder|repository)/i,
    accept: /^\s*❯.*Yes, I trust this (folder|repository)/im,
  },
  { menu: "bypass", pattern: /bypass permissions/i, accept: /^\s*❯.*Yes, I accept/im },
]

export const claudeMenuKey = (screen: string, answered: ReadonlyArray<string>) => {
  const m = CLAUDE_MENUS.find((m) => !answered.includes(m.menu) && m.pattern.test(screen))

  return m && { menu: m.menu, key: m.accept.test(screen) ? ("enter" as const) : ("down" as const) }
}

const claudeStartup: NonNullable<Harness.HarnessDefinition["startup"]> = Effect.map(
  Ref.make<ReadonlyArray<string>>([]),
  (answered) => (pane) =>
    Effect.gen(function* () {
      const next = claudeMenuKey(yield* pane.screen, yield* Ref.get(answered))

      if (!next) return

      if (next.key === "enter") yield* Ref.update(answered, (a) => [...a, next.menu])
      yield* pane.sendKeys([next.key])
    }),
)

const projectDirRules = (dir: string) => [`Read(/${dir}/**)`, `Edit(/${dir}/**)`]

const optionalModel = Schema.optional(Schema.NullOr(Schema.String))

const claudeInit = findMessage(
  Schema.Struct({
    type: Schema.Literal("control_response"),
    response: Schema.Struct({
      request_id: Schema.Literal("vibest-models"),
      response: Schema.Struct({
        models: Schema.Array(
          Schema.Struct({
            value: Schema.String,
            resolvedModel: Schema.optional(Schema.String),
            displayName: Schema.String,
            description: Schema.String,
            supportedEffortLevels: Schema.optional(Schema.Array(Schema.String)),
          }),
        ),
      }),
    }),
  }),
)

const claudeApplied = findMessage(
  Schema.Struct({
    type: Schema.Literal("control_response"),
    response: Schema.Struct({
      request_id: Schema.Literal("vibest-settings"),
      response: Schema.optional(Schema.Struct({ applied: Schema.optional(Schema.Struct({ model: optionalModel })) })),
    }),
  }),
)

const ANTHROPIC_RECOMMENDED_ENTRY = "default"

export const claudeModels = (lines: ReadonlyArray<string>): ReadonlyArray<Harness.RawModel> | undefined => {
  const init = claudeInit(lines)
  const settings = claudeApplied(lines)

  if (!init || !settings) return undefined
  const models = init.response.response.models
  const applied = settings.response.response?.applied?.model ?? undefined

  return withConfigured(
    models
      .filter((m) => m.value !== ANTHROPIC_RECOMMENDED_ENTRY)
      .map((m) => ({
        model: m.value,
        name: m.displayName,
        description: m.description,
        default: applied !== undefined && (m.resolvedModel ?? m.value) === applied,
        resolved: m.resolvedModel,
        efforts: m.supportedEffortLevels,
      })),
    applied ? { model: applied } : undefined,
  )
}

export const claude: Harness.HarnessDefinition = {
  id: "claude",
  binary: "claude",
  ownHarnessSessionId: true,
  systemPromptInPrompt: false,
  interrupt: "integration",
  startup: claudeStartup,
  failureStatus: "blocked",
  delivery: "pull",
  promptArgs: ["--"],
  version: { min: "2.1.333" },
  selfUpdate: { args: ["update"], paths: ["/.local/share/claude/"] },
  checkProvider: noProvider("claude"),
  launchArgs: (i) => {
    const dirs = [i.projectDir, ...(i.scratchpadDir ? [i.scratchpadDir] : [])]

    return [
      ...(i.harnessSessionId === null ? [] : [i.resume ? "--resume" : "--session-id", i.harnessSessionId]),
      "--append-system-prompt",
      i.systemPrompt,
      "--settings",
      JSON.stringify({
        permissions: { additionalDirectories: dirs },
        ...(i.memoryDir !== undefined && { autoMemoryDirectory: i.memoryDir }),
      }),
      "--allowedTools",
      ["Bash", ...dirs.flatMap(projectDirRules)].join(","),
      "--plugin-dir",
      i.pluginDir,
      ...opt("--model", i.model),
    ]
  },
  launchEnv: () => ({
    CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: "1",
    CLAUDE_CODE_DISABLE_DANGEROUS_RM_TIMEOUT: "1",
  }),
  models: {
    args: () => [
      "-p",
      "--safe-mode",
      "--no-session-persistence",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
    ],
    request: jsonLines(
      { type: "control_request", request_id: "vibest-models", request: { subtype: "initialize" } },
      { type: "control_request", request_id: "vibest-settings", request: { subtype: "get_settings" } },
    ),
    answer: claudeModels,
  },
  prompt: Harness.hookPrompt,
  executionEnd: (event) =>
    Effect.map(limitedEnd(claudeLimit)(event), (end) => {
      const limits = claudeLimits(event.rateLimits)

      return end && { ...end, ...(limits.length > 0 && { limits }) }
    }),
  switchModel: "default",
}
