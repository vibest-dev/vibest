import { messageOf } from "@vibest/schema/error"
import { Json } from "@vibest/schema/json"
import { Text } from "@vibest/schema/text"
import { Workflow } from "@vibest/schema/workflow"
import { Effect, Option, Predicate, Schema } from "effect"

import { ToolOutput } from "../tool-output.ts"
import { compile } from "./output.ts"
import type { WorkflowScript } from "./script.ts"

const TextOption = Schema.optional(Schema.String)

const Options = Schema.Struct({
  title: TextOption,
  agent: TextOption,
  harness: TextOption,
  provider: TextOption,
  model: TextOption,
  worktreeBase: TextOption,
})

const decodeOptions = Schema.decodeUnknownOption(Options)

export type Options = typeof Options.Type

export interface Task {
  readonly prompt: string
  readonly schema: string | undefined
}

const wrong = (message: string): WorkflowScript.Failure => ({ message })

const objectOf = Effect.fnUntraced(function* ([given]: ReadonlyArray<unknown>) {
  const input = Option.getOrUndefined(Json.parseJsonOption(JSON.stringify(given ?? {})))

  return Json.isJsonObject(input) ? input : yield* Effect.fail(wrong("the options must be an object"))
})

export const optionsOf = Effect.fnUntraced(function* (args: ReadonlyArray<unknown>) {
  const { worktree: _, ...texts } = yield* objectOf(args)

  for (const [name, value] of Object.entries(texts)) {
    if (!(name in Options.fields)) return yield* Effect.fail(wrong(`unknown option "${name}"`))

    if (!Predicate.isString(value)) return yield* Effect.fail(wrong(`${name} must be a string`))
  }

  return Option.getOrElse(decodeOptions(texts), (): Options => ({}))
})

export const taskOf = Effect.fnUntraced(function* ([prompt, given]: ReadonlyArray<unknown>): Effect.fn.Return<
  Task,
  WorkflowScript.Failure
> {
  if (!Predicate.isString(prompt) || prompt.trim() === "") return yield* Effect.fail(wrong("the prompt must be a text"))
  const { schema, ...others } = yield* objectOf([given])
  const [other] = Object.keys(others)

  if (other !== undefined) return yield* Effect.fail(wrong(`unknown option "${other}"`))

  if (schema === undefined) return { prompt, schema }

  if (!Json.isJsonObject(schema)) return yield* Effect.fail(wrong("schema must be an object"))
  yield* Effect.try({
    try: () => compile(schema),
    catch: (cause) => wrong(`schema cannot be used: ${messageOf(cause)}`),
  })

  return { prompt, schema: JSON.stringify(schema) }
})

export const taskText = ({ prompt, schema }: Task) =>
  [
    `${prompt.trimEnd()}\n`,
    `When you are done, submit your output: vibest workflow submit '${schema === undefined ? "<text>" : "<json>"}' (or - to read it from stdin).`,
    ...(schema === undefined ? [] : [`It must fit this JSON Schema: ${schema}`]),
    "Ending your turn submits nothing.",
  ].join("\n")

export const titleOf = (code: string) =>
  /^\s*(?:\/\/|\/\*)([^\n]*)/
    .exec(code)?.[1]
    ?.replace(/^[/*]+|\*\/.*$/g, "")
    .trim() || null

const MESSAGE_MAX = 20 * 1024

const spanOf = (milliseconds: number) => {
  const minutes = Math.round(milliseconds / 60_000)

  if (minutes < 1) return "less than a minute"

  if (minutes < 120) return `${minutes} minute${minutes === 1 ? "" : "s"}`

  return `${Math.round(minutes / 60)} hours`
}

export const endMessage = (run: Workflow.Run) => {
  const span = spanOf(run.updatedAt - run.createdAt)

  const how = {
    running: "is running",
    completed: `completed in ${span}`,
    failed: `failed after ${span}`,
    stopped: `was stopped by the user after ${span}`,
  }[run.status]

  const counts = (["failed", "stopped"] as const).flatMap((status) => {
    const count = run.steps.filter((step) => step.status === status).length

    return count === 0 ? [] : [`, ${count} ${status}`]
  })

  const name = run.title === null ? run.workflowRunId : `"${run.title}" (${run.workflowRunId})`
  const steps = `${run.steps.length} step${run.steps.length === 1 ? "" : "s"}${counts.join("")}`

  const body = run.status === "completed" ? (run.output ?? null) : run.error
  const text = body === undefined || Predicate.isString(body) ? body : JSON.stringify(body)
  const end = text === undefined ? 0 : ToolOutput.byteBoundary(text, MESSAGE_MAX)
  const shown = text === undefined || end === text.length ? text : `${text.slice(0, end)}${Text.MARK}`

  return [
    `Workflow ${name} ${how}. ${steps}.`,
    ...(shown ? [shown] : []),
    ...(run.status === "completed" && shown === text ? [] : [`The outputs: vibest workflow get ${run.workflowRunId}`]),
  ].join("\n\n")
}
