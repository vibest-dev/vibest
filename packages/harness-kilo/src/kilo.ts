import type { Schema } from "effect"

export interface Part {
  readonly type: string
  readonly text?: string
  readonly synthetic?: boolean
  readonly metadata?: { readonly vibest?: Schema.Json }
}

export interface Question {
  readonly question: string
  readonly header?: string
  readonly options: ReadonlyArray<{ readonly label: string; readonly description?: string }>
  readonly multiple?: boolean
  readonly custom?: boolean
}

export type Event =
  | {
      readonly type: "message.updated"
      readonly properties: {
        readonly info: { readonly role: string; readonly sessionID: string; readonly parentID?: string }
      }
    }
  | {
      readonly type: "session.error"
      readonly properties: {
        readonly sessionID?: string
        readonly error?: {
          readonly name: string
          readonly data?: { readonly message?: string; readonly statusCode?: number }
        }
      }
    }
  | { readonly type: "session.idle"; readonly properties: { readonly sessionID: string } }
  | {
      readonly type: "question.asked"
      readonly properties: {
        readonly id: string
        readonly sessionID: string
        readonly questions: ReadonlyArray<Question>
      }
    }
  | { readonly type: "question.replied"; readonly properties: { readonly requestID: string } }
  | { readonly type: "question.rejected"; readonly properties: { readonly requestID: string } }

export interface Message {
  readonly info: {
    readonly id: string
    readonly role: string
    readonly error?: {
      readonly name: string
      readonly data?: { readonly message?: string; readonly statusCode?: number }
    }
  }
  readonly parts: ReadonlyArray<Part>
}

interface Answered<A> {
  readonly data?: A
  readonly error?: unknown
}

export interface Client {
  readonly session: {
    readonly get: (input: {
      readonly path: { readonly id: string }
    }) => Promise<Answered<{ readonly parentID?: string }>>
    readonly create: (input: { readonly body: object }) => Promise<Answered<{ readonly id: string }>>
    readonly messages: (input: {
      readonly path: { readonly id: string }
    }) => Promise<
      Answered<ReadonlyArray<{ readonly info: { readonly role: string }; readonly parts: ReadonlyArray<Part> }>>
    >
    readonly promptAsync: (input: {
      readonly path: { readonly id: string }
      readonly body: {
        readonly parts: ReadonlyArray<Part>
        readonly model?: { readonly providerID: string; readonly modelID: string }
      }
    }) => Promise<Answered<unknown>>
    readonly abort: (input: { readonly path: { readonly id: string } }) => Promise<Answered<unknown>>
  }
  readonly _client: {
    readonly post: (input: {
      readonly url: string
      readonly path?: Readonly<Record<string, string>>
      readonly body?: Schema.Json
      readonly headers: Readonly<Record<string, string>>
    }) => Promise<Answered<unknown>>
  }
}

export interface PluginInput {
  readonly client: Client
  readonly directory: string
}

export interface Options {
  readonly session?: string
  readonly model?: string
  readonly systemBase64?: string
}
