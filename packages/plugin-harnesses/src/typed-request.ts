import type { Harness } from "@vibest/plugin/builtin"
import { Option, Schema } from "effect"

import { record, text } from "./subscriptions/index.ts"

const grokQuestions = Schema.decodeUnknownOption(
  Schema.NonEmptyArray(
    Schema.Struct({
      prompt: Schema.String,
      options: Schema.NonEmptyArray(Schema.Struct({ label: Schema.String })),
      allow_multiple: Schema.optional(Schema.Boolean),
    }),
  ),
)

const agyQuestions = Schema.decodeUnknownOption(
  Schema.NonEmptyArray(
    Schema.Struct({
      question: Schema.String,
      options: Schema.NonEmptyArray(Schema.String),
      is_multi_select: Schema.optional(Schema.Boolean),
    }),
  ),
)

interface Question {
  readonly question: string
  readonly options: ReadonlyArray<string>
  readonly multiple: boolean
}

const questions = (call: string, asked: ReadonlyArray<Question>, title = "Questions"): Harness.HarnessRequest => ({
  call,
  asks: {
    type: "form",
    form: {
      title,
      metadata: { kind: "question" },
      facts: [],
      fields: asked.map(({ question, options, multiple }, n) => ({
        key: `q${n}`,
        description: question,
        type: multiple ? "multiselect" : "string",
        required: true,
        options: options.map((label) => ({ value: label, label })),
        custom: true,
      })),
    },
    answer: (answer) =>
      asked
        .map(({ question }, n) => {
          const chosen = [answer[`q${n}`]].flat().join(", ")

          if (asked.length === 1) return chosen

          return `${question}${/[?:？：]$/.test(question) ? "" : ":"} ${chosen}.`
        })
        .join(" "),
    cancelled: () => null,
  },
})

export const grokRequest = (event: Harness.HarnessEvent): Harness.HarnessRequest | undefined => {
  const call = text(event.toolUseId)

  if (event.toolName !== "ask_user_question" || !call) return undefined

  if (event.hook_event_name === "PostToolUseFailure") return { call, asks: null }

  if (event.hook_event_name === "PostToolUse")
    return record(event.toolResult)?.rejected ? { call, asks: null } : { call }

  if (event.hook_event_name !== "PreToolUse") return undefined
  const input = record(event.toolInput)
  const asked = Option.getOrUndefined(grokQuestions(input?.questions))

  return (
    asked &&
    questions(
      call,
      asked.map(({ prompt, options, allow_multiple }) => ({
        question: prompt,
        options: options.map(({ label }) => label),
        multiple: allow_multiple === true,
      })),
      text(input?.title),
    )
  )
}

const qwenQuestions = Schema.decodeUnknownOption(
  Schema.NonEmptyArray(
    Schema.Struct({
      question: Schema.String,
      options: Schema.NonEmptyArray(Schema.Struct({ label: Schema.String })),
      multiSelect: Schema.optional(Schema.Boolean),
    }),
  ),
)

export const qwenRequest = (event: Harness.HarnessEvent): Harness.HarnessRequest | undefined => {
  const call = text(event.tool_use_id)

  if (event.tool_name !== "ask_user_question" || !call) return undefined

  if (event.hook_event_name === "PostToolUse") return { call }

  if (event.hook_event_name === "PostToolUseFailure") return { call, asks: null }

  if (event.hook_event_name !== "PreToolUse") return undefined
  const asked = Option.getOrUndefined(qwenQuestions(record(event.tool_input)?.questions))

  return (
    asked &&
    questions(
      call,
      asked.map(({ question, options, multiSelect }) => ({
        question,
        options: options.map(({ label }) => label),
        multiple: multiSelect === true,
      })),
    )
  )
}

const vibeQuestions = Schema.decodeUnknownOption(
  Schema.NonEmptyArray(
    Schema.Struct({
      question: Schema.String,
      options: Schema.NonEmptyArray(Schema.Struct({ label: Schema.String })),
      multi_select: Schema.optional(Schema.Boolean),
    }),
  ),
)

export const vibeRequest = (event: Harness.HarnessEvent): Harness.HarnessRequest | undefined => {
  const call = text(event.tool_call_id)

  if (event.tool_name !== "ui.ask_user_question" || !call || event.parent_session_id !== null) return undefined

  if (event.hook_event_name === "post_tool")
    return event.tool_status === "success" && record(event.tool_output)?.cancelled !== true
      ? { call }
      : { call, asks: null }

  if (event.hook_event_name !== "pre_tool") return undefined
  const asked = Option.getOrUndefined(vibeQuestions(record(event.tool_input)?.questions))

  return (
    asked &&
    questions(
      call,
      asked.map(({ question, options, multi_select }) => ({
        question,
        options: options.map(({ label }) => label),
        multiple: multi_select === true,
      })),
    )
  )
}

export const agyRequest = (event: Harness.HarnessEvent): Harness.HarnessRequest | undefined => {
  const tool = record(event.toolCall)
  const call = text(tool?.id)

  if (tool?.name !== "ask_question" || !call) return undefined

  if (event.hookEventName === "PostToolUse") return { call }

  if (event.hookEventName !== "PreToolUse") return undefined
  const asked = Option.getOrUndefined(agyQuestions(record(tool.args)?.questions))

  return (
    asked &&
    questions(
      call,
      asked.map(({ question, options, is_multi_select }) => ({
        question,
        options,
        multiple: is_multi_select === true,
      })),
    )
  )
}

const Choice = Schema.Struct({ const: Schema.String })

const decodeElicitation = Schema.decodeUnknownOption(
  Schema.Struct({
    message: Schema.String,
    requestedSchema: Schema.Struct({
      properties: Schema.Record(
        Schema.String,
        Schema.Struct({
          type: Schema.String,
          title: Schema.optional(Schema.String),
          enum: Schema.optional(Schema.Array(Schema.String)),
          oneOf: Schema.optional(Schema.Array(Choice)),
          items: Schema.optional(
            Schema.Struct({
              enum: Schema.optional(Schema.Array(Schema.String)),
              anyOf: Schema.optional(Schema.Array(Choice)),
            }),
          ),
        }),
      ),
    }),
  }),
)

export const copilotRequest = (event: Harness.HarnessEvent): Harness.HarnessRequest | undefined => {
  const call = text(event.toolCallId)

  if (event.toolName !== "ask_user" || !call) return undefined

  if (event.error !== undefined) return { call, asks: null }

  if (event.toolResult !== undefined) return { call }
  const asked = Option.getOrUndefined(decodeElicitation(event.toolArgs))

  if (asked === undefined) return undefined
  const fields = Object.entries(asked.requestedSchema.properties)

  return questions(
    call,
    fields.map(([key, { type, title, enum: values, oneOf, items }]) => ({
      question: fields.length === 1 ? asked.message : (title ?? key),
      options:
        values ??
        oneOf?.map((choice) => choice.const) ??
        items?.enum ??
        items?.anyOf?.map((choice) => choice.const) ??
        (type === "boolean" ? ["Yes", "No"] : []),
      multiple: type === "array",
    })),
    asked.message,
  )
}
