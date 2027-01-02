import { Harness } from "@vibest/plugin/builtin"
import { Effect, Option, Predicate, Schema } from "effect"
import { Base64 } from "effect/encoding"

import { PATCH_FILE } from "./codex.ts"
import { kiloLimit, limitedEnd } from "./limit.ts"
import { opt } from "./models.ts"
import { opencodeModels } from "./opencode.ts"
import { record, text } from "./subscriptions/index.ts"
import { claudeToolCall } from "./tool-call.ts"

const Question = Schema.Struct({
  question: Schema.String,
  header: Schema.optional(Schema.String),
  options: Schema.Array(Schema.Struct({ label: Schema.String, description: Schema.optional(Schema.String) })),
  multiple: Schema.optional(Schema.Boolean),
  custom: Schema.optional(Schema.Boolean),
})

const decodeAsked = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    subagent: Schema.optional(Schema.String),
    questions: Schema.NonEmptyArray(Question),
  }),
)

export const kiloRequest = (event: Harness.HarnessEvent): Harness.HarnessRequest | undefined => {
  const asked = Option.getOrUndefined(decodeAsked(event))

  if (asked === undefined) return undefined
  const { id, subagent, questions } = asked

  return {
    call: id,
    asks: {
      type: "form",
      form: {
        title: questions[0].header ?? "Question",
        metadata: { kind: "question", ...(subagent !== undefined && { subagent }) },
        facts: [],
        fields: questions.map(({ question, options, multiple, custom }, n) => ({
          key: `q${n}`,
          description: question,
          type: multiple ? ("multiselect" as const) : ("string" as const),
          required: true,
          options: options.map(({ label, description }) => ({
            value: label,
            label,
            ...(description !== undefined && { description }),
          })),
          custom: custom !== false,
        })),
      },
      answer: (answer) => ({ answers: questions.map((_, n) => [answer[`q${n}`] ?? []].flat().map(String)) }),
      cancelled: () => ({ rejected: true }),
    },
  }
}

const kiloToolCall = claudeToolCall({
  shell: new Set(["bash"]),
  command: "command",
  cwd: "workdir",
  files: new Map([
    ["edit", "Edit"],
    ["write", "Write"],
    ["apply_patch", "Edit"],
    ["read", "Read"],
  ]),
  paths: ["filePath"],
})

export const kiloGuardCall = (event: Harness.HarnessEvent) => {
  if (event.tool_name !== "apply_patch") return kiloToolCall(event.cwd, event.tool_name, event.tool_input) ?? event
  const patch = text(record(event.tool_input)?.patchText) ?? ""
  const paths = [...patch.matchAll(PATCH_FILE)].map(([, path]) => ({ filePath: path! }))

  return (paths.length > 0 ? paths : [{}]).flatMap((input) => kiloToolCall(event.cwd, event.tool_name, input) ?? [])
}

const namedModel = ({ provider, model }: Harness.LaunchInput) =>
  model === null || provider === null ? model : `${provider}/${model}`

const config = (i: Harness.LaunchInput) => ({
  plugin: [
    [
      `file://${i.pluginDir}/server.mjs`,
      {
        ...(i.resume && i.harnessSessionId !== null && { session: i.harnessSessionId }),
        systemBase64: Base64.encode(i.systemPrompt),
      },
    ],
  ],
  skills: { paths: [`${i.pluginDir}/skills`] },
})

export const kilo: Harness.HarnessDefinition = {
  id: "kilo",
  binary: "kilo",
  ownHarnessSessionId: false,
  promptStartsTurn: true,
  systemPromptInPrompt: false,
  interrupt: "integration",
  failureStatus: "idle",
  delivery: "pull",
  promptArgs: ["--prompt"],
  version: { min: "7.11.3" },
  checkProvider: () => undefined,
  launchArgs: (i) => [
    "--auto",
    ...(i.resume && i.harnessSessionId !== null ? ["--session", i.harnessSessionId] : []),
    ...opt("--model", namedModel(i)),
    i.directory,
  ],
  launchEnv: (i) => ({
    KILO_CONFIG_CONTENT: JSON.stringify(config(i)),
    KILO_TUI_CONFIG: `${i.pluginDir}/tui.json`,
  }),
  models: { args: () => ["models"], answer: opencodeModels },
  harnessSessionIdOf: (event) => (Predicate.isString(event.harnessSessionId) ? event.harnessSessionId : undefined),
  prompt: Harness.hookPrompt,
  executionEnd: limitedEnd(kiloLimit),
  request: (event) => Effect.succeed(kiloRequest(event)),
  guardCall: kiloGuardCall,
}
