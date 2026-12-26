import type { Harness } from "@vibest/plugin/builtin"
import type { Form } from "@vibest/schema/form"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { CLAUDE, claudeChange } from "./claude-transcript.ts"
import { patchOf, replacing } from "./patch.ts"
import { titleOf } from "./transcript.ts"

const Place = { destination: Schema.String }

const Suggestion = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("addRules"),
    behavior: Schema.Literal("allow"),
    rules: Schema.Array(Schema.Struct({ toolName: Schema.String, ruleContent: Schema.optionalKey(Schema.String) })),
    ...Place,
  }),
  Schema.Struct({ type: Schema.Literal("setMode"), mode: Schema.String, ...Place }),
  Schema.Struct({ type: Schema.Literal("addDirectories"), directories: Schema.Array(Schema.String), ...Place }),
])

type Suggestion = typeof Suggestion.Type

const Call = {
  tool_name: Schema.String,
  tool_input: Schema.Record(Schema.String, Schema.Json),
  agent_id: Schema.optional(Schema.String),
}

const Asked = Schema.Struct({
  type: Schema.optional(Schema.Literal("asked")),
  hook_event_name: Schema.Literal("PermissionRequest"),
  agent_type: Schema.optional(Schema.String),
  permission_mode: Schema.optional(Schema.String),
  permission_suggestions: Schema.optional(Schema.Json),
  ...Call,
})

type Asked = typeof Asked.Type

const decodeAsked = Schema.decodeUnknownOption(Asked)

const decodeSettled = Schema.decodeUnknownOption(Schema.Struct({ type: Schema.Literal("settled"), ...Call }))

const decodeSuggestions = Schema.decodeUnknownOption(Schema.NonEmptyArray(Suggestion))

const decodeQuestions = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({
      question: Schema.String,
      header: Schema.optional(Schema.String),
      options: Schema.Array(Schema.Struct({ label: Schema.String, description: Schema.optional(Schema.String) })),
      multiSelect: Schema.optional(Schema.Boolean),
    }),
  ),
)

const decodePrompts = Schema.decodeUnknownOption(
  Schema.Array(Schema.Struct({ tool: Schema.String, prompt: Schema.String })),
  { onExcessProperty: "error" },
)

const PLACES = new Map([
  ["session", " in this session"],
  ["localSettings", " in this folder"],
  ["projectSettings", " in this folder, for everyone"],
])

const allowed = (suggestion: Suggestion) => {
  switch (suggestion.type) {
    case "addRules":
      return `allow ${suggestion.rules.map((rule) => (rule.ruleContent === undefined ? rule.toolName : `${rule.toolName}(${rule.ruleContent})`)).join(", ")}`
    case "setMode":
      return suggestion.mode === "acceptEdits" ? "accept all edits" : `switch to ${suggestion.mode} mode`
    case "addDirectories":
      return `allow ${suggestion.directories.join(", ")}`
  }
}

const alwaysLabel = (suggestions: ReadonlyArray<Suggestion>) =>
  `Yes, and ${suggestions.map((each) => `${allowed(each)}${PLACES.get(each.destination) ?? " everywhere"}`).join(" and ")}`

interface Reach {
  readonly told: ReadonlyArray<string>
  readonly facts: Readonly<Record<string, string>>
  readonly always?: ReadonlyArray<string>
  readonly shown?: string
}

const REACHES = new Map<string, Reach>([
  [
    "Bash",
    {
      told: ["command", "description", "timeout"],
      facts: {
        run_in_background: "Keeps running in the background",
        dangerouslyDisableSandbox: "Runs outside the sandbox",
      },
    },
  ],
  [
    "Edit",
    { told: ["file_path", "old_string", "new_string"], facts: { replace_all: "Replaces every match in the file" } },
  ],
  [
    "Write",
    {
      told: ["file_path", "content"],
      facts: {},
      always: ["Replaces the whole file if it exists"],
      shown: "content",
    },
  ],
  ["ExitPlanMode", { told: ["plan", "planFilePath"], facts: {} }],
])

const reachOf = (toolName: string, input: Schema.JsonObject) => {
  const { told, facts, always = [], shown }: Reach = REACHES.get(toolName) ?? { told: [], facts: {} }
  const rest = Object.entries(input).filter(([name]) => !told.includes(name))

  return rest.every(([name, value]) => name in facts && Predicate.isBoolean(value))
    ? {
        facts: [...always, ...rest.flatMap(([name, value]) => (value === true ? (facts[name] ?? []) : []))],
        detail: shown === undefined ? undefined : T.field(input, [shown]),
      }
    : { facts: always, detail: JSON.stringify(input, null, 2) }
}

const PLAN_MODES = [
  { mode: "auto", value: "allow_auto", label: "Yes, and go on in Auto" },
  { mode: "acceptEdits", value: "allow_edits", label: "Yes, and accept edits" },
  { mode: "default", value: "allow", label: "Yes, and ask before each edit" },
]

const PLAN_FIELDS: ReadonlyArray<Form.Field> = [
  {
    key: "choice",
    type: "string",
    required: true,
    default: "allow",
    options: [...PLAN_MODES.map(({ value, label }) => ({ value, label })), { value: "deny", label: "No" }],
  },
  { key: "message", type: "string", when: [{ key: "choice", op: "eq", value: "deny" }] },
]

const decided = (decision: Schema.JsonObject): Schema.Json => ({
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
})

const denied = (text: string | undefined, stops = true) =>
  decided({ behavior: "deny", ...(text ? { message: text } : stops && { interrupt: true }) })

const questions = (input: Schema.JsonObject, subagent: string | undefined): Harness.HarnessAsks | undefined => {
  const asked = Option.getOrUndefined(decodeQuestions(input.questions))

  return (
    asked && {
      type: "form",
      form: {
        title: "Questions",
        metadata: { kind: "question", ...(subagent !== undefined && { subagent }) },
        facts: [],
        fields: asked.map(({ question, header, options, multiSelect }, n) => ({
          key: `q${n}`,
          type: multiSelect === true ? "multiselect" : "string",
          ...(header !== undefined && { title: header }),
          description: question,
          options: options.map(({ label, description }) => ({
            value: label,
            label,
            ...(description !== undefined && { description }),
          })),
          custom: true,
        })),
      },
      answer: (answer) =>
        decided({
          behavior: "allow",
          updatedInput: {
            ...input,
            answers: Object.fromEntries(
              asked.map(({ question }, n) => [question, [answer[`q${n}`] ?? []].flat().join(", ")]),
            ),
          },
        }),
      cancelled: (message) => denied(message),
    }
  )
}

const plan = (input: Schema.JsonObject): Harness.HarnessAsks => {
  const { allowedPrompts = [], ...rest } = input
  const prompts = Option.getOrUndefined(decodePrompts(allowedPrompts))
  const { detail: whole } = reachOf("ExitPlanMode", prompts === undefined ? input : rest)
  const text = T.field(input, ["plan"]) ?? ""

  return {
    type: "form",
    form: {
      title: "Plan",
      description: whole === undefined ? text : `${text}\n\n\`\`\`json\n${whole}\n\`\`\``,
      metadata: { kind: "plan" },
      facts: (prompts ?? []).map(({ tool, prompt }) => `Also asks to allow ${tool}: ${prompt}`),
      fields: PLAN_FIELDS,
    },
    answer: ({ choice, message }) => {
      const chosen = PLAN_MODES.find(({ value }) => value === choice)

      return chosen === undefined
        ? denied(Predicate.isString(message) ? message : undefined)
        : decided({
            behavior: "allow",
            updatedInput: input,
            updatedPermissions: [{ type: "setMode", mode: chosen.mode, destination: "session" }],
          })
    },
    cancelled: (message) => denied(message),
  }
}

const stepOf = (toolName: string, input: Schema.JsonObject) => {
  const kind = CLAUDE.kinds[toolName] ?? "other"
  const change = claudeChange({ toolName, input, detail: undefined })
  const command = kind === "command" ? T.field(input, ["command"]) : undefined

  return {
    toolName,
    kind,
    subject: T.titleOf(input, CLAUDE.titleKeys),
    title: titleOf(CLAUDE, toolName, input),
    detail: command ?? (change === undefined ? JSON.stringify(input, null, 2) : patchOf(change)),
  }
}

const permission = (
  { toolName, kind, subject, title, ...step }: ReturnType<typeof stepOf>,
  input: Schema.JsonObject,
  suggested: Schema.Json | undefined,
  subagent: string | undefined,
): Harness.HarnessAsks => {
  const { facts, detail = step.detail } = reachOf(toolName, input)
  const suggestions = Option.getOrUndefined(decodeSuggestions(suggested))

  return {
    type: "permission",
    toolName,
    subject,
    permission: {
      action: kind === "other" ? toolName : kind,
      title,
      detail,
      facts,
      always: suggestions === undefined ? null : alwaysLabel(suggestions),
      ...(subagent !== undefined && { subagent }),
    },
    answer: ({ decision, message }) =>
      decision === "reject"
        ? denied(message, subagent === undefined)
        : decided({
            behavior: "allow",
            ...(decision === "always" && suggested !== undefined && { updatedPermissions: suggested }),
          }),
  }
}

const saidBy = (toolName: string, input: Schema.JsonObject) => {
  switch (toolName) {
    case "AskUserQuestion":
      return JSON.stringify(input.questions)
    case "ExitPlanMode":
      return T.field(input, ["plan"])
    default:
      return stepOf(toolName, input).detail
  }
}

const LARGEST_COMPARED = 1024 * 1024

const MOST_LINES_COMPARED = 2000 * 2000

const heldIn = (fs: FileSystem.FileSystem, file: string) =>
  Effect.gen(function* () {
    const { type, size } = yield* fs.stat(file)

    if (type !== "File" || Number(size) > LARGEST_COMPARED) return undefined
    const text = yield* fs.readFileString(file)

    return /[\0\uFFFD]/.test(text) ? undefined : text
  }).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("")),
    Effect.orElseSucceed(() => undefined),
  )

const callOf = (call: Schema.Struct.Type<typeof Call>) =>
  JSON.stringify([call.agent_id, call.tool_name, saidBy(call.tool_name, call.tool_input)])

const asksOf = (asked: Asked) => {
  const { tool_name: toolName, tool_input: input } = asked
  const subagent = asked.agent_id === undefined ? undefined : (asked.agent_type ?? "subagent")

  switch (toolName) {
    case "AskUserQuestion":
      return questions(input, subagent)
    case "ExitPlanMode":
      return plan(input)
    default:
      return permission(stepOf(toolName, input), input, asked.permission_suggestions, subagent)
  }
}

export const claudeRequest = (event: Harness.HarnessEvent): Harness.HarnessRequest | undefined => {
  const settled = Option.getOrUndefined(decodeSettled(event))

  if (settled !== undefined) return { call: callOf(settled) }
  const asked = Option.getOrUndefined(decodeAsked(event))

  if (asked === undefined || asked.permission_mode === "dontAsk") return undefined

  if (asked.agent_id !== undefined && (asked.type === undefined || asked.tool_name === "ExitPlanMode")) return undefined
  const asks = asksOf(asked)

  return asks && { call: callOf(asked), asks }
}

export const claudeRequests = (fs: FileSystem.FileSystem): NonNullable<Harness.HarnessDefinition["request"]> =>
  Effect.fnUntraced(function* (event: Harness.HarnessEvent) {
    const request = claudeRequest(event)
    const asks = request?.asks
    const path = T.field(event.tool_input, ["file_path"])
    const content = T.field(event.tool_input, ["content"])

    if (
      request === undefined ||
      asks?.type !== "permission" ||
      asks.toolName !== "Write" ||
      asks.permission.detail !== content ||
      path?.startsWith("/") !== true
    )
      return request
    const held = yield* heldIn(fs, path)

    if (held === undefined || held.split("\n").length * content.split("\n").length > MOST_LINES_COMPARED) return request
    const detail = patchOf({ path, hunks: [replacing(held, content)] })

    return { ...request, asks: { ...asks, permission: { ...asks.permission, detail } } }
  })
