import type { Harness } from "@vibest/plugin/builtin"
import type { Request } from "@vibest/schema/request"
import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

import { CLAUDE, claudeChange } from "./claude-transcript.ts"
import { patchOf } from "./patch.ts"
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

interface Form {
  readonly told: ReadonlyArray<string>
  readonly facts: Readonly<Record<string, string>>
  readonly always?: ReadonlyArray<string>
  readonly shown?: string
}

const FORMS = new Map<string, Form>([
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
  const { told, facts, always = [], shown }: Form = FORMS.get(toolName) ?? { told: [], facts: {} }
  const rest = Object.entries(input).filter(([name]) => !told.includes(name))

  return rest.every(([name, value]) => name in facts && Predicate.isBoolean(value))
    ? {
        facts: [...always, ...rest.flatMap(([name, value]) => (value === true ? (facts[name] ?? []) : []))],
        detail: shown === undefined ? undefined : T.field(input, [shown]),
      }
    : { facts: always, detail: JSON.stringify(input, null, 2) }
}

const YES: Request.Option = { optionId: "allow", label: "Yes", effect: "allow" }
const NO: Request.Option = { optionId: "deny", label: "No", effect: "deny" }

const PLAN_MODES: ReadonlyArray<{ readonly mode: string; readonly option: Request.Option }> = [
  { mode: "auto", option: { optionId: "allow_auto", label: "Yes, and go on in Auto", effect: "allow_always" } },
  { mode: "acceptEdits", option: { optionId: "allow_edits", label: "Yes, and accept edits", effect: "allow_always" } },
  { mode: "default", option: { optionId: "allow", label: "Yes, and ask before each edit", effect: "allow" } },
]

const decided = (decision: Schema.JsonObject): Schema.Json => ({
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
})

const denied = (text: string | undefined, stops = true) =>
  decided({ behavior: "deny", ...(text ? { message: text } : stops && { interrupt: true }) })

type Asks = Omit<NonNullable<Harness.HarnessRequest["asks"]>, "subagent">

const questions = (input: Schema.JsonObject): Asks | undefined => {
  const asked = Option.getOrUndefined(decodeQuestions(input.questions))

  return (
    asked && {
      asked: {
        type: "question",
        questions: asked.map(({ question, header, options, multiSelect }) => ({
          question,
          ...(header !== undefined && { header }),
          options: options.map(({ label, description }) => ({
            label,
            ...(description !== undefined && { description }),
          })),
          multiple: multiSelect === true,
        })),
      },
      answer: (answer) =>
        answer.type === "choices"
          ? decided({
              behavior: "allow",
              updatedInput: {
                ...input,
                answers: Object.fromEntries(
                  asked.map(({ question }, n) => [question, (answer.choices[n] ?? []).join(", ")]),
                ),
              },
            })
          : denied(answer.text),
    }
  )
}

const plan = (input: Schema.JsonObject): Asks => {
  const { allowedPrompts = [], ...rest } = input
  const prompts = Option.getOrUndefined(decodePrompts(allowedPrompts))
  const { detail: whole } = reachOf("ExitPlanMode", prompts === undefined ? input : rest)
  const text = T.field(input, ["plan"]) ?? ""

  return {
    asked: {
      type: "plan",
      plan: whole === undefined ? text : `${text}\n\n\`\`\`json\n${whole}\n\`\`\``,
      facts: (prompts ?? []).map(({ tool, prompt }) => `Also asks to allow ${tool}: ${prompt}`),
      options: [...PLAN_MODES.map(({ option }) => option), NO],
    },
    answer: (answer) => {
      if (answer.type !== "option") return denied(undefined)
      const chosen = PLAN_MODES.find(({ option }) => option.optionId === answer.optionId)

      return chosen === undefined
        ? denied(answer.text)
        : decided({
            behavior: "allow",
            updatedInput: input,
            updatedPermissions: [{ type: "setMode", mode: chosen.mode, destination: "session" }],
          })
    },
  }
}

const stepOf = (toolName: string, input: Schema.JsonObject) => {
  const kind = CLAUDE.kinds[toolName] ?? "other"
  const change = claudeChange({ toolName, input, detail: undefined })
  const command = kind === "command" ? T.field(input, ["command"]) : undefined

  return {
    toolName,
    kind,
    title: titleOf(CLAUDE, toolName, input),
    detail: command ?? (change === undefined ? JSON.stringify(input, null, 2) : patchOf(change)),
  }
}

const permission = (
  step: ReturnType<typeof stepOf>,
  input: Schema.JsonObject,
  suggested: Schema.Json | undefined,
  subagent: boolean,
): Asks => {
  const { facts, detail = step.detail } = reachOf(step.toolName, input)
  const suggestions = Option.getOrUndefined(decodeSuggestions(suggested))

  const always: ReadonlyArray<Request.Option> =
    suggestions === undefined
      ? []
      : [{ optionId: "allow_always", label: alwaysLabel(suggestions), effect: "allow_always" }]

  return {
    asked: { type: "permission", ...step, detail, facts, options: [YES, ...always, NO] },
    answer: (answer) => {
      if (answer.type !== "option" || answer.optionId === NO.optionId)
        return denied(answer.type === "option" ? answer.text : undefined, !subagent)

      return decided({
        behavior: "allow",
        ...(answer.optionId === "allow_always" && suggested !== undefined && { updatedPermissions: suggested }),
      })
    },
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

const callOf = (call: Schema.Struct.Type<typeof Call>) =>
  JSON.stringify([call.agent_id, call.tool_name, saidBy(call.tool_name, call.tool_input)])

const asksOf = (asked: Asked) => {
  const { tool_name: toolName, tool_input: input } = asked

  switch (toolName) {
    case "AskUserQuestion":
      return questions(input)
    case "ExitPlanMode":
      return plan(input)
    default:
      return permission(stepOf(toolName, input), input, asked.permission_suggestions, asked.agent_id !== undefined)
  }
}

export const claudeRequest: NonNullable<Harness.HarnessDefinition["request"]> = (event) => {
  const settled = Option.getOrUndefined(decodeSettled(event))

  if (settled !== undefined) return { call: callOf(settled) }
  const asked = Option.getOrUndefined(decodeAsked(event))

  if (asked === undefined || asked.permission_mode === "dontAsk") return undefined

  if (asked.agent_id !== undefined && (asked.type === undefined || asked.tool_name === "ExitPlanMode")) return undefined
  const asks = asksOf(asked)
  const subagent = asked.agent_id === undefined ? undefined : asked.agent_type

  return asks && { call: callOf(asked), asks: { ...(subagent !== undefined && { subagent }), ...asks } }
}
