import type { Schema } from "effect"

export interface Registration {
  readonly dispose: () => Promise<void>
}

export interface PromptEvent {
  readonly sessionID: string
  readonly messageID?: string
  readonly prompt: { readonly text: string }
  readonly metadata?: { readonly vibest?: Schema.Json }
}

export interface ModelRef {
  readonly providerID: string
  readonly id: string
  readonly variant?: string
}

export interface ModelInfo extends ModelRef {
  readonly name: string
  readonly variants: ReadonlyArray<{ readonly id: string }>
  readonly limit: { readonly context: number }
}

export interface Tokens {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cache: { readonly read: number; readonly write: number }
}

export interface ModelEvent {
  readonly type: "session.model.selected"
  readonly data: { readonly sessionID: string }
}

export interface CompactionEvent {
  readonly type: "session.compaction.ended" | "session.compaction.failed"
  readonly data: {
    readonly sessionID: string
    readonly reason: "auto" | "manual"
    readonly error?: { readonly message: string }
  } & Step
}

interface Located {
  readonly location: { readonly directory: string }
}

export interface Shown {
  readonly session?: string
  readonly model?: ModelRef
}

export interface ScreenDefinition {
  readonly id: string
  readonly methods: Readonly<
    Record<"shown" | "rewound", { readonly input: Schema.JsonObject; readonly output: Schema.JsonObject }>
  >
  readonly events: Readonly<Record<string, { readonly schema: Schema.JsonObject }>>
}

export interface RewindOrder {
  readonly sessionID: string
  readonly messageID: string
  readonly rewindId: string
}

export interface Rewound {
  readonly rewindId: string
  readonly failure: string | null
}

export interface ToolEvent {
  readonly tool: string
  readonly sessionID: string
  readonly input?: Schema.JsonObject
}

export interface ExecutionEvent {
  readonly type: string
  readonly data: {
    readonly sessionID: string
    readonly error?: { readonly type: string; readonly message: string; readonly retryAfterMs?: number }
    readonly reason?: string
  }
}

export type InboxEvent =
  | {
      readonly type: "session.inbox.enqueued"
      readonly data: {
        readonly sessionID: string
        readonly inboxID: string
        readonly item: { readonly payload?: { readonly metadata?: { readonly vibest?: Schema.Json } } }
      }
    }
  | {
      readonly type: "session.inbox.delivered" | "session.inbox.cancelled"
      readonly data: { readonly sessionID: string; readonly inboxID: string }
    }

export interface Step {
  readonly tokens?: Tokens
  readonly cost?: number
}

export type WritingEvent =
  | {
      readonly type: "session.text.delta"
      readonly data: { readonly sessionID: string; readonly ordinal: number; readonly delta: string }
    }
  | {
      readonly type: "session.reasoning.started"
      readonly data: { readonly sessionID: string; readonly ordinal: number }
    }
  | { readonly type: "session.step.ended"; readonly data: { readonly sessionID: string } & Step }

export interface AskedForm {
  readonly id: string
  readonly sessionID: string
  readonly title: string
  readonly fields: ReadonlyArray<Schema.JsonObject>
}

export type FormEvent =
  | { readonly type: "form.created"; readonly data: { readonly form: AskedForm } }
  | { readonly type: "form.replied" | "form.cancelled"; readonly data: { readonly id: string } }

export type FormAnswer = Readonly<Record<string, string | ReadonlyArray<string>>>

export interface Message {
  readonly id: string
  readonly type: string
  readonly metadata?: { readonly vibest?: Schema.Json }
  readonly status?: string
  readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string }>
  readonly tokens?: Tokens
}

export interface SystemPart {
  readonly type: "text"
  readonly text: string
}

export interface ContextEvent {
  readonly system: Array<SystemPart>
}

export interface Context {
  readonly options: {
    readonly session?: string
    readonly model?: string
    readonly resume?: boolean
    readonly systemBase64?: string
  }
  readonly location: { readonly directory: string }
  readonly session: {
    readonly hook: {
      (name: "prompt", callback: (event: PromptEvent) => Promise<void>): Promise<Registration>
      (name: "context", callback: (event: ContextEvent) => void): Promise<Registration>
    }
    readonly switchModel: (input: { readonly sessionID: string; readonly model: ModelRef }) => Promise<void>
    readonly interrupt: (input: { readonly sessionID: string; readonly resume?: boolean }) => Promise<object>
    readonly prompt: (input: {
      readonly sessionID: string
      readonly text: string
      readonly metadata?: { readonly vibest: Schema.JsonObject }
      readonly skills?: ReadonlyArray<{ readonly id: string }>
      readonly delivery: "queue" | "steer"
    }) => Promise<void>
    readonly synthetic: (input: {
      readonly sessionID: string
      readonly text: string
      readonly description: string
      readonly metadata: { readonly vibest: Schema.JsonObject }
      readonly delivery: "queue" | "steer"
    }) => Promise<object>
    readonly context: (input: { readonly sessionID: string }) => Promise<ReadonlyArray<Message>>
    readonly get: (input: { readonly sessionID: string }) => Promise<{
      readonly parentID?: string
      readonly agent?: string
      readonly model?: ModelRef
      readonly revert?: { readonly messageID: string }
    }>
    readonly form: {
      readonly reply: (input: {
        readonly sessionID: string
        readonly formID: string
        readonly answer: FormAnswer
      }) => Promise<void>
      readonly cancel: (input: {
        readonly sessionID: string
        readonly formID: string
        readonly message?: string
      }) => Promise<void>
    }
    readonly command: (input: {
      readonly sessionID: string
      readonly name: string
      readonly text: string
      readonly delivery: "queue"
    }) => Promise<void>
    readonly compact: (input: { readonly sessionID: string; readonly delivery: "queue" }) => Promise<object>
    readonly create: (input: {
      readonly location: { readonly directory: string }
      readonly model?: ModelRef
      readonly metadata: { readonly vibest: Schema.JsonObject }
    }) => Promise<{ readonly id: string }>
  }
  readonly rpc: {
    readonly register: (
      definition: ScreenDefinition,
      handlers: {
        readonly shown: (input: Shown) => Promise<Schema.JsonObject>
        readonly rewound: (input: Rewound) => Promise<Schema.JsonObject>
      },
    ) => Promise<
      Registration & { readonly events: { readonly emit: (name: "rewind", data: RewindOrder) => Promise<void> } }
    >
  }
  readonly model: {
    readonly default: (input: Located) => Promise<{ readonly data?: ModelRef }>
    readonly list: (input: Located) => Promise<{ readonly data: ReadonlyArray<ModelInfo> }>
  }
  readonly command: {
    readonly list: (input: Located) => Promise<{
      readonly data: ReadonlyArray<{ readonly name: string; readonly description?: string }>
    }>
  }
  readonly skill: {
    readonly list: (input: Located) => Promise<{
      readonly data: ReadonlyArray<{ readonly id: string; readonly description?: string }>
    }>
  }
  readonly tool: {
    readonly hook: (name: "execute.before", callback: (event: ToolEvent) => Promise<void>) => Promise<Registration>
  }
  readonly event: {
    readonly subscribe: (options: {
      readonly types: ReadonlyArray<string>
      readonly signal: AbortSignal
    }) => AsyncIterable<ExecutionEvent | InboxEvent | WritingEvent | FormEvent | ModelEvent | CompactionEvent>
  }
}

export interface Editor {
  readonly plainText: string
  readonly focused: boolean
  readonly traits?: { readonly owner?: string; readonly role?: string; readonly status?: unknown }
}

export interface Location {
  readonly directory: string
  readonly workspaceID?: string
}

export interface SessionCreated {
  readonly data: { readonly sessionID: string; readonly metadata?: { readonly vibest?: Schema.Json } }
}

export interface TuiContext {
  readonly location: Location | undefined
  readonly renderer: {
    readonly currentFocusedEditor: Editor | null | undefined
    readonly keyInput: {
      readonly on: (event: "keypress" | "paste", listener: () => void) => void
      readonly off: (event: "keypress" | "paste", listener: () => void) => void
    }
  }
  readonly keymap: { readonly dispatch: (command: "prompt.submit") => void }
  readonly client: {
    readonly rpc: (definition: ScreenDefinition) => {
      readonly shown: (input: Shown) => Promise<Schema.JsonObject>
      readonly rewound: (input: Rewound) => Promise<Schema.JsonObject>
      readonly events: {
        readonly on: (name: "rewind", handler: (event: { readonly data: RewindOrder }) => Promise<void>) => () => void
      }
    }
    readonly session: {
      readonly get: (input: { readonly sessionID: string }) => Promise<{
        readonly revert?: { readonly files?: ReadonlyArray<object> }
      }>
      readonly revert: {
        readonly stage: (input: {
          readonly sessionID: string
          readonly messageID: string
          readonly files: boolean
        }) => Promise<object>
      }
    }
  }
  readonly data: {
    readonly on: (type: "session.created", handler: (event: SessionCreated) => void) => () => void
    readonly location: {
      readonly sync: (location: Location) => Promise<void>
      readonly agent: { readonly list: (location: Location) => ReadonlyArray<object> | undefined }
      readonly model: { readonly list: (location: Location) => ReadonlyArray<object> | undefined }
      readonly config: { readonly list: (location: Location) => ReadonlyArray<object> | undefined }
    }
  }
  readonly ui: {
    readonly router: {
      readonly current: () => { readonly type: string; readonly sessionID?: string }
      readonly navigate: (to: { readonly type: "session"; readonly sessionID: string }) => void
    }
    readonly model: {
      readonly current: () =>
        | { readonly providerID: string; readonly modelID: string; readonly variant?: string }
        | undefined
    }
  }
}
