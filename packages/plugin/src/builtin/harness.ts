import type { Form } from "@vibest/schema/form"
import type { Permission } from "@vibest/schema/permission"
import type { SwitchModel } from "@vibest/schema/session"
import type { SubscriptionAccount, SubscriptionLimit } from "@vibest/schema/subscription"
import type { Transcript } from "@vibest/schema/transcript"
import { Effect, Predicate, type Schema, type Types } from "effect"

import type { Transform } from "./registration.ts"

export interface LaunchInput {
  readonly directory: string
  readonly projectDir: string
  readonly scratchpadDir?: string | undefined
  readonly systemPrompt: string
  readonly provider: string | null
  readonly model: string | null
  readonly harnessSessionId: string | null
  readonly resume: boolean
  readonly pluginDir: string
  readonly env: Readonly<Record<string, string>>
  readonly logFile?: string | undefined
}

interface StartupPane {
  readonly screen: Effect.Effect<string>
  readonly logFile: string
  readonly sendKeys: (keys: ReadonlyArray<string>) => Effect.Effect<void>
}

export interface RawModel {
  readonly model: string
  readonly provider?: string | undefined
  readonly name?: string | undefined
  readonly description?: string | undefined
  readonly default: boolean
  readonly resolved?: string | undefined
  readonly efforts?: ReadonlyArray<string> | undefined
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

export type HarnessEvent = Schema.JsonObject

export interface SetupContext {
  readonly userHome: string
  readonly pluginDir: string
  readonly configDir?: string | undefined
}

export type SetupEdit = { readonly after: string } | { readonly reason: string } | undefined

export type Setup = {
  readonly description: string
  readonly configDirEnv?: string
  readonly file: (context: SetupContext) => string
} & ({ readonly edit: (current: string | undefined, context: SetupContext) => SetupEdit } | { readonly link: true })

export interface HarnessVersion {
  readonly min: string
  readonly node?: string
  readonly beforeUpdate?: string
}

export interface SelfUpdate {
  readonly args: ReadonlyArray<string>
  readonly paths: ReadonlyArray<string>
}

export interface TranscriptSource {
  readonly userHome: string
  readonly configDir?: string | undefined
  readonly directory: string
  readonly harnessSessionId: string
}

export interface TranscriptStretch {
  readonly from: number
  readonly ended: boolean
  readonly background?: ReadonlyArray<string>
  readonly messages: ReadonlyArray<Transcript.Read>
  readonly earlier: (floor: number) => Effect.Effect<TranscriptStretch>
  readonly later: Effect.Effect<TranscriptStretch>
}

export interface TranscriptReader {
  readonly configDirEnv?: string
  readonly file: (source: TranscriptSource) => Effect.Effect<string | undefined>
  readonly version: (file: string, conversation: string) => Effect.Effect<string | number | undefined>
  readonly open: (
    file: string,
    conversation: string,
    at?: number,
    isWhole?: boolean,
  ) => Effect.Effect<TranscriptStretch>
  readonly attachment?: (file: string, url: string) => Effect.Effect<Uint8Array | undefined>
}

export const NOBODY_HERE =
  "Nobody is here to answer: this run was scheduled.\nGo on without it, and say in your result what you left out."

export type HarnessAsks =
  | {
      readonly type: "permission"
      readonly toolName: string
      readonly subject: string
      readonly permission: Omit<Permission.Info, "id">
      readonly answer: (reply: Permission.Reply) => Schema.Json
    }
  | {
      readonly type: "form"
      readonly form: Omit<Form.Info, "id">
      readonly answer: (answer: Form.Answer) => Schema.Json
      readonly cancelled: (message: string | undefined) => Schema.Json | undefined
    }

export interface HarnessRequest {
  readonly call: string
  readonly asks?: HarnessAsks | null
}

export interface HarnessDefinition {
  readonly asksForPlan?: (event: Schema.JsonObject) => boolean
  readonly id: string
  readonly binary: string
  readonly integration?: string
  readonly ownHarnessSessionId: boolean
  readonly systemPromptInPrompt: boolean
  readonly interrupt:
    | "integration"
    | {
        readonly keys: ReadonlyArray<string>
        readonly stopped?: (screen: string) => boolean
        readonly questionKeys?: (remaining: number) => ReadonlyArray<string>
        readonly questionPage?: (screen: string, count: number) => number | undefined
      }
  readonly planWaits?: (screen: string) => boolean
  readonly delivery: "typed" | "pull"
  readonly promptStartsTurn?: boolean
  readonly blockedByFailure?: (screen: string) => boolean
  readonly failureStatus?: "blocked" | "idle"
  readonly unreported?: ReadonlyArray<string>
  readonly clearKeys?: ReadonlyArray<string>
  readonly restoredPromptKeys?: ReadonlyArray<string>
  readonly promptArgs: ReadonlyArray<string>
  readonly startup?: Effect.Effect<(pane: StartupPane) => Effect.Effect<void>>
  readonly takesFirstMessage?: Effect.Effect<(pane: StartupPane) => Effect.Effect<boolean>>
  readonly checkProvider?: (provider: string | null) => string | undefined
  readonly launchArgs: (input: LaunchInput) => ReadonlyArray<string>
  readonly launchEnv?: (input: LaunchInput) => Readonly<Record<string, string>>
  readonly models?: ModelLister
  readonly setup?: Setup
  readonly version?: HarnessVersion
  readonly selfUpdate?: SelfUpdate
  readonly subscription?: (userHome: string, binary: string) => Effect.Effect<ReadonlyArray<SubscriptionRead>>
  readonly guardAnswer?: (reason: string | undefined) => Schema.Json
  readonly guardCall?: (event: HarnessEvent) => HarnessEvent | ReadonlyArray<HarnessEvent> | undefined
  readonly executionEnd?: (event: HarnessEvent) => Effect.Effect<
    | {
        readonly reply: string
        readonly failure?: string
        readonly interrupted?: boolean
        readonly harnessSessionId?: string
        readonly executionId?: number
        readonly own?: boolean
        readonly limits?: ReadonlyArray<SubscriptionLimit>
        readonly limit?: { readonly resetAt?: number | null }
      }
    | undefined
  >
  readonly prompt?: (
    event: HarnessEvent,
  ) =>
    | { readonly executionId: number }
    | { readonly own: true }
    | { readonly compacting: boolean }
    | { readonly messageIds: ReadonlyArray<number>; readonly refused?: true; readonly draft?: true }
    | { readonly text?: string }
    | undefined
  readonly request?: (event: HarnessEvent) => Effect.Effect<HarnessRequest | undefined>
  readonly harnessSessionIdOf?: (event: HarnessEvent) => string | undefined
  readonly transcript?: TranscriptReader
  readonly switchModel?: SwitchModel
  readonly switchWithoutModel?: boolean
  readonly editMessages?: boolean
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
) => {
  const launchEnv = definition.launchEnv?.(input) ?? {}

  return { launchEnv, env: { ...launchEnv, ...caller, ...input.env } }
}

export const hookPrompt: NonNullable<HarnessDefinition["prompt"]> = (event) => {
  if (event.type === "accepted") {
    const messageIds = Array.isArray(event.messageIds) ? event.messageIds.filter(Predicate.isNumber) : []

    if (messageIds.length > 0)
      return {
        messageIds,
        ...(event.refused === true && { refused: true as const }),
        ...(event.draft === true && { draft: true as const }),
      }

    return Predicate.isNumber(event.executionId) ? { executionId: event.executionId } : undefined
  }

  if (event.type === "started") return { own: true }

  if (event.type === "compaction") return { compacting: event.running === true }

  if (event.type !== "input" || !Predicate.isString(event.text) || event.text.trim() === "") return undefined

  return { text: event.text }
}

export const hookExecutionEnd: NonNullable<HarnessDefinition["executionEnd"]> = (event) =>
  Effect.succeed(
    event.type !== "execution.end"
      ? undefined
      : {
          reply: Predicate.isString(event.reply) ? event.reply : "",
          ...(event.interrupted === true
            ? { interrupted: true }
            : Predicate.isString(event.failure) && event.failure !== "" && { failure: event.failure }),
          ...(Predicate.isNumber(event.executionId) && { executionId: event.executionId }),
          ...(event.own === true && { own: true }),
        },
  )
