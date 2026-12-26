import type { Schema } from "effect"

import type { InvalidRequest } from "./error.ts"
import type { ModelNotFound, ModelUnsupported, ProviderRequestFailed, ServiceUnavailable } from "./provider-error.ts"

export type DecisionPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "json"; readonly value: Schema.Json }
  | { readonly type: "file"; readonly data: string; readonly mime: string; readonly name?: string }

export type DecisionQuestion =
  | {
      readonly type: "predicate"
      readonly name: string
      readonly instructions: string
      readonly criteria?: { readonly true?: string; readonly false?: string }
    }
  | {
      readonly type: "choice"
      readonly name: string
      readonly instructions: string
      readonly choices: ReadonlyArray<{ readonly value: string | boolean; readonly description?: string }>
    }
  | {
      readonly type: "score"
      readonly name: string
      readonly instructions: string
      readonly levels: ReadonlyArray<{ readonly label: string; readonly description?: string }>
    }

export interface DecisionRequest {
  // oxlint-disable-next-line vibest/id-suffix -- OpenCode's Model.Ref keeps its own casing (http-api-and-naming.md)
  readonly model: { readonly providerID: string; readonly id: string; readonly variant?: string }
  readonly input: ReadonlyArray<DecisionPart>
  readonly questions: ReadonlyArray<DecisionQuestion>
}

export type DecisionAnswer =
  | { readonly type: "predicate"; readonly name: string; readonly probability: number }
  | {
      readonly type: "choice"
      readonly name: string
      readonly choice: string | boolean
      readonly probabilities: ReadonlyArray<{ readonly value: string | boolean; readonly probability: number }>
      readonly confidence: number
    }
  | {
      readonly type: "score"
      readonly name: string
      readonly score: number
      readonly probabilities: ReadonlyArray<{
        readonly value: number
        readonly label: string
        readonly probability: number
      }>
      readonly confidence: number
    }
  | { readonly type: "error"; readonly name: string; readonly reason: string; readonly message?: string | undefined }

export interface DecisionResult {
  readonly answers: ReadonlyArray<DecisionAnswer>
  readonly cost?: number | undefined
  readonly tokens?: { readonly input?: number | undefined; readonly output?: number | undefined } | undefined
  readonly native?: unknown
}

export type DecisionError =
  | InvalidRequest
  | ModelNotFound
  | ModelUnsupported
  | ProviderRequestFailed
  | ServiceUnavailable
