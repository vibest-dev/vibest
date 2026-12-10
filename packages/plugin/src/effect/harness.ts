import type { SubscriptionAccount, SubscriptionLimit } from "@vibest/schema/subscription"
import { type Effect, Predicate, type Schema, type Types } from "effect"

import type { Transform } from "./registration.ts"

export interface LaunchInput {
  readonly worktreeDir: string
  readonly projectDir: string
  readonly scratchpadDir?: string | undefined
  readonly systemPromptFile: string
  readonly provider: string | null
  readonly model: string | null
  readonly harnessSessionId: string | null
  readonly resume: boolean
  readonly pluginDir: string
  readonly vibestArgv: ReadonlyArray<string>
  readonly env: Readonly<Record<string, string>>
}

interface StartupPane {
  readonly screen: Effect.Effect<string>
  readonly sendKeys: (keys: ReadonlyArray<string>) => Effect.Effect<void>
}

export interface RawModel {
  readonly model: string
  readonly provider?: string | undefined
  readonly name?: string | undefined
  readonly description?: string | undefined
  readonly default: boolean
}

export interface ModelLister {
  readonly args: (provider: string | null) => ReadonlyArray<string>
  readonly request?: string
  readonly answer: (lines: ReadonlyArray<string>) => ReadonlyArray<RawModel> | undefined
}

export interface SubscriptionRead {
  readonly provider: string
  readonly account?: SubscriptionAccount
  readonly limits?: ReadonlyArray<SubscriptionLimit>
  readonly error?: string
}

type HarnessEvent = Schema.JsonObject

export interface SetupContext {
  readonly userHome: string
  readonly pluginDir: string
}

export type SetupEdit = { readonly after: string } | { readonly reason: string } | undefined

export interface Setup {
  readonly description: string
  readonly file: (context: SetupContext) => string
  readonly edit: (current: string | undefined, context: SetupContext) => SetupEdit
}

export interface HarnessVersion {
  readonly min: string
  readonly update?: ReadonlyArray<string>
}

export interface HarnessDefinition {
  readonly id: string
  readonly binary: string
  readonly integration?: string
  readonly ownHarnessSessionId: boolean
  readonly systemPromptInPrompt: boolean
  readonly interrupt: "integration" | { readonly keys: ReadonlyArray<string> }
  readonly delivery: "typed" | "pull"
  readonly ready: "integration" | "runtime"
  readonly clearKeys?: ReadonlyArray<string>
  readonly promptArgs: ReadonlyArray<string>
  readonly startup?: Effect.Effect<(pane: StartupPane) => Effect.Effect<void>>
  readonly checkProvider?: (provider: string | null) => string | undefined
  readonly launchArgs: (input: LaunchInput) => ReadonlyArray<string>
  readonly launchEnv?: (input: LaunchInput) => Readonly<Record<string, string>>
  readonly models: ModelLister
  readonly setup?: Setup
  readonly version?: HarnessVersion
  readonly subscription?: (userHome: string, binary: string) => Effect.Effect<ReadonlyArray<SubscriptionRead>>
  readonly guardAnswer?: (reason: string | undefined) => Schema.Json
  readonly guardCall?: (event: HarnessEvent) => HarnessEvent | undefined
  readonly executionEnd?: (event: HarnessEvent) =>
    | {
        readonly reply: string
        readonly failure?: string
        readonly interrupted?: boolean
        readonly harnessSessionId?: string
        readonly executionId?: number
      }
    | undefined
  readonly prompt?: (
    event: HarnessEvent,
  ) =>
    | { readonly text: string }
    | { readonly executionId: number }
    | { readonly messageIds: ReadonlyArray<number>; readonly refused?: true }
    | { readonly activity: true }
    | undefined
  readonly harnessSessionIdOf?: (event: HarnessEvent) => string | undefined
}

export interface HarnessEditor {
  add(definition: HarnessDefinition): void
  update(id: string, update: (definition: Types.Mutable<HarnessDefinition>) => void): void
}

export interface HarnessDomain {
  readonly transform: Transform<HarnessEditor>
}

const CLI_FIRST_ON_PATH = 'PATH=${VIBEST_CLI_PATH%/*}:$PATH exec "$@"'

export const harnessArgv = (definition: HarnessDefinition, input: LaunchInput, message?: string) => {
  const argv = [
    definition.binary,
    ...definition.launchArgs(input),
    ...(message === undefined ? [] : [...definition.promptArgs, message]),
  ]

  return input.env.VIBEST_CLI_PATH === undefined ? argv : ["sh", "-c", CLI_FIRST_ON_PATH, "sh", ...argv]
}

export const harnessEnv = (
  definition: HarnessDefinition,
  input: LaunchInput,
  caller?: Readonly<Record<string, string>>,
) => ({ ...definition.launchEnv?.(input), ...caller, ...input.env })

const executionOf = (execution: Schema.Json | undefined) =>
  Predicate.isNumber(execution) ? { executionId: execution } : {}

const refusalOf = (refusal: Schema.Json | undefined) => {
  const why = Predicate.isObject(refusal) && !Array.isArray(refusal) ? [refusal.category, refusal.explanation] : []

  return why.filter((part) => Predicate.isString(part) && part !== "").join(": ") || "the model refused to answer"
}

const previousHookBody = (event: Schema.JsonObject): Schema.JsonObject => {
  if (event.type === "agent_settled")
    return {
      type: "execution.end",
      reply: event.text ?? "",
      ...(event.aborted === true ? { interrupted: true } : { failure: event.error ?? "" }),
      ...executionOf(event.execution),
    }

  if (event.type === "execution_end")
    return {
      type: "execution.end",
      reply: event.text ?? "",
      ...(event.interrupted === true ? { interrupted: true } : { failure: event.error ?? "" }),
      ...executionOf(event.execution),
    }

  if (event.hook_event_name === "ExecutionComplete") {
    const ended = { type: "execution.end", reply: event.last_assistant_message ?? "", ...executionOf(event.execution) }

    if (event.reason === "answer") return ended

    if (event.reason === "aborted") return { ...ended, interrupted: true }

    if (event.reason === "refusal") return { ...ended, failure: `refusal: ${refusalOf(event.refusal)}` }

    return { ...ended, failure: "error: the execution ended on an API error" }
  }

  if (event.hook_event_name === "PromptSubmit") {
    if (event.origin === "vibest")
      return {
        type: "accepted",
        messageIds: event.ids ?? [],
        ...(event.refused === true && { refused: true }),
        ...executionOf(event.execution),
      }

    return event.origin === "composer" || event.origin === "bridge" ? { type: "input", text: event.text ?? "" } : {}
  }

  if (event.type === "accepted" && (event.ids !== undefined || event.execution !== undefined))
    return { type: "accepted", messageIds: event.ids ?? [], ...executionOf(event.execution) }

  return event.type === "input" && event.source === "extension" ? {} : event
}

export const hookPrompt: NonNullable<HarnessDefinition["prompt"]> = (body) => {
  const event = previousHookBody(body)

  if (event.type === "accepted") {
    const messageIds = Array.isArray(event.messageIds) ? event.messageIds.filter(Predicate.isNumber) : []

    if (messageIds.length > 0) return { messageIds, ...(event.refused === true && { refused: true as const }) }

    return Predicate.isNumber(event.executionId) ? { executionId: event.executionId } : undefined
  }

  if (event.type !== "input" || !Predicate.isString(event.text) || event.text.trim() === "") return undefined

  return { text: event.text }
}

export const hookExecutionEnd: NonNullable<HarnessDefinition["executionEnd"]> = (body) => {
  const event = previousHookBody(body)

  if (event.type !== "execution.end") return undefined

  return {
    reply: Predicate.isString(event.reply) ? event.reply : "",
    ...(event.interrupted === true
      ? { interrupted: true }
      : Predicate.isString(event.failure) && event.failure !== "" && { failure: event.failure }),
    ...(Predicate.isNumber(event.executionId) && { executionId: event.executionId }),
  }
}
