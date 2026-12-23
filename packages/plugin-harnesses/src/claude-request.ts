import type { Harness } from "@vibest/plugin/builtin"
import type { Request } from "@vibest/schema/request"
import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

import { CLAUDE_STEPS } from "./claude-transcript.ts"
import { askedStep } from "./transcript.ts"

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

const Call = { tool_name: Schema.String, tool_input: Schema.Record(Schema.String, Schema.Json) }

const decodeAsked = Schema.decodeUnknownOption(
  Schema.Struct({
    hook_event_name: Schema.Literal("PermissionRequest"),
    agent_id: Schema.optional(Schema.String),
    permission_mode: Schema.optional(Schema.String),
    permission_suggestions: Schema.optional(Schema.Json),
    ...Call,
  }),
)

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

const decided = (decision: Schema.JsonObject): Schema.Json => ({
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
})

const denied = (text: string | undefined) =>
  decided({ behavior: "deny", ...(text ? { message: text } : { interrupt: true }) })

type Asks = NonNullable<Harness.HarnessRequest["asks"]>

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
      options: [YES, NO],
    },
    answer: (answer) =>
      answer.type === "option" && answer.optionId === YES.optionId
        ? decided({ behavior: "allow", updatedInput: input })
        : denied(answer.type === "option" ? answer.text : undefined),
  }
}

const permission = (
  step: ReturnType<typeof askedStep>,
  input: Schema.JsonObject,
  suggested: Schema.Json | undefined,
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
        return denied(answer.type === "option" ? answer.text : undefined)

      return decided({
        behavior: "allow",
        ...(answer.optionId === "allow_always" && suggested !== undefined && { updatedPermissions: suggested }),
      })
    },
  }
}

const requestOf = (toolName: string, input: Schema.JsonObject, suggested?: Schema.Json) => {
  switch (toolName) {
    case "AskUserQuestion":
      return { toolName, detail: "", asks: questions(input) }
    case "ExitPlanMode":
      return { toolName, detail: "", asks: plan(input) }
    default: {
      const step = askedStep(CLAUDE_STEPS, toolName, input)

      return { toolName, detail: step.detail, asks: permission(step, input, suggested) }
    }
  }
}

export const claudeRequest: NonNullable<Harness.HarnessDefinition["request"]> = (event) => {
  const settled = Option.getOrUndefined(decodeSettled(event))

  if (settled !== undefined) {
    const { toolName, detail } = requestOf(settled.tool_name, settled.tool_input)

    return { toolName, detail }
  }

  const asked = Option.getOrUndefined(decodeAsked(event))

  if (asked === undefined || asked.agent_id !== undefined || asked.permission_mode === "dontAsk") return undefined
  const { asks, ...call } = requestOf(asked.tool_name, asked.tool_input, asked.permission_suggestions)

  return asks && { ...call, asks }
}
