import { Predicate, Schema, SchemaTransformation, Struct } from "effect"

import { GuidedError } from "./error.ts"
import { ExecutionOutcome } from "./event.ts"
import { HarnessTools } from "./harness-tools.ts"
import { isJsonObject } from "./json.ts"
import { InboxActor } from "./session.ts"
import { Text } from "./text.ts"

export * as Transcript from "./transcript.ts"

const Ref = Schema.Struct({ ref: Schema.String, size: Schema.Int })

export const refAt = (key: string, offset: number) => `${key}:${offset}`

export const ToolKind = Schema.Literals(["command", "edit", "read", "search", "web", "agent", "other"]).annotate({
  identifier: "SessionStepKind",
})

export type ToolKind = typeof ToolKind.Type

const ToolFacts = Schema.Struct({
  ...Ref.fields,
  title: Schema.String,
  kind: Schema.optionalKey(ToolKind),
  startedAt: Schema.optionalKey(Schema.Int),
  endedAt: Schema.optionalKey(Schema.Int),
  exitCode: Schema.optionalKey(Schema.Int),
})

export const TextPart = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String })

export const ReasoningPart = Schema.Struct({
  type: Schema.Literal("reasoning"),
  text: Schema.String,
  providerMetadata: Schema.Struct({ vibest: Ref }),
})

const tool = {
  type: Schema.Literal("dynamic-tool"),
  toolName: Schema.String,
  toolCallId: Schema.String,
  input: Schema.Json.annotate({
    description:
      "What the harness's own tool was given, for a question, a plan and a to-do list; the schemas named after the harness and the tool say its form, by metadata.harness and toolName. Null for every other step, and for a plan in a list: experimental.session.message.get answers the message with it",
  }),
  callProviderMetadata: Schema.Struct({ vibest: ToolFacts }),
}

export const ToolPart = Schema.Union([
  Schema.Struct({ ...tool, state: Schema.Literal("input-available") }),
  Schema.Struct({
    ...tool,
    state: Schema.Literal("output-available"),
    output: Schema.Json.annotate({
      description:
        "What the harness recorded as the answer, as its own data. Null where `input` is, and where it recorded none. A text is the harness's own words where vibest did not find the answers in them; a list has null there",
    }),
  }),
  Schema.Struct({ ...tool, state: Schema.Literal("output-error"), errorText: Schema.String }),
  Schema.Struct({
    ...tool,
    state: Schema.Literal("output-denied"),
    approval: Schema.Struct({
      id: Schema.String,
      approved: Schema.Literal(false),
      reason: Schema.optionalKey(Schema.String),
    }),
  }),
])

export type ToolPart = typeof ToolPart.Type

const FileCounts = Schema.Struct({
  path: Schema.String,
  added: Schema.optionalKey(Schema.Int).annotate({
    description: "Absent, as `removed` is, when the harness does not record what the file held before",
  }),
  removed: Schema.optionalKey(Schema.Int),
})

export type FileCounts = typeof FileCounts.Type

export const Edit = Schema.Struct({
  toolCallId: Schema.optionalKey(Schema.String).annotate({ description: "The step that made the edit" }),
  ...FileCounts.fields,
})

export const EditPart = Schema.Struct({ type: Schema.Literal("data-vibest-edit"), data: Edit })

export const Launch = Schema.Struct({
  sessionId: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
})

export type Launch = typeof Launch.Type

export const LaunchPart = Schema.Struct({ type: Schema.Literal("data-vibest-session"), data: Launch })

export const NoticeKind = Schema.Literals(["compacted", "cleared", "unsupported"])

export const Notice = Schema.Struct({ kind: NoticeKind, text: Schema.String })

export const NoticePart = Schema.Struct({ type: Schema.Literal("data-vibest-notice"), data: Notice })

export const FilePart = Schema.Struct({
  type: Schema.Literal("file"),
  mediaType: Schema.String,
  filename: Schema.optionalKey(Schema.String),
  url: Schema.String.annotate({
    description: "A data: URL; empty in a list, experimental.session.message.get answers the message with it",
  }),
  providerMetadata: Schema.Struct({ vibest: Ref }),
})

export const Idle = Schema.Struct({
  outcome: ExecutionOutcome,
  error: Schema.optionalKey(Schema.Struct({ message: Schema.String })).annotate({
    description: "Why the turn failed, as the harness said it",
  }),
  allocatedAt: Schema.Int,
  endedAt: Schema.NullOr(Schema.Int).annotate({ description: "Null when vibest did not see the end" }),
  files: Schema.Array(FileCounts).annotate({ description: "What the turn's edit steps changed" }),
  commands: Schema.Struct({ total: Schema.Int, failed: Schema.Int }),
}).annotate({ identifier: "SessionIdle" })

export type Idle = typeof Idle.Type

export const IdlePart = Schema.Struct({ type: Schema.Literal("data-vibest-idle"), data: Idle })

export const Part = Schema.Union([
  TextPart,
  ReasoningPart,
  ToolPart,
  EditPart,
  LaunchPart,
  NoticePart,
  FilePart,
  IdlePart,
]).annotate({ identifier: "SessionMessagePart" })

export type Part = typeof Part.Type

export const Delivered = Schema.Struct({
  messageId: Schema.Int.annotate({ description: "Its number in the inbox, as in the session.inbox events" }),
  text: Schema.String,
  sender: Schema.optionalKey(InboxActor).annotate({ description: "Who sent it; absent for the person" }),
  files: Schema.optionalKey(Schema.Array(FilePart)).annotate({
    description: "The files the person sent with it: a list has their names only",
  }),
}).annotate({ identifier: "SessionDeliveredMessage" })

export type Delivered = typeof Delivered.Type

export const Metadata = Schema.Struct({
  harness: Schema.String,
  editable: Schema.optionalKey(Schema.Boolean).annotate({
    description: "The harness can go back to before this message, for experimental.session.message.resend",
  }),
  time: Schema.optionalKey(Schema.Number),
  executionId: Schema.optionalKey(Schema.Int).annotate({
    description: "The turn the message belongs to; absent when vibest did not see it",
  }),
  delivered: Schema.optionalKey(Schema.Array(Delivered)).annotate({
    description:
      "The messages vibest gave the harness here, whole and without its envelope: a client shows these in place of the text part",
  }),
})

export type Metadata = typeof Metadata.Type

export type DataParts = {
  readonly "vibest-edit": typeof Edit.Type
  readonly "vibest-session": Launch
  readonly "vibest-notice": typeof Notice.Type
  readonly "vibest-idle": Idle
}

export const Message = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(["user", "assistant", "system"]).annotate({
    description: "system: a turn ended here; its one part is data-vibest-idle",
  }),
  metadata: Metadata,
  parts: Schema.mutable(Schema.Array(Part)),
}).annotate({ identifier: "VibestUIMessage" })

export type Message = typeof Message.Type

export const MessagePage = Schema.Struct({
  data: Schema.Array(Message).annotate({ description: "The newest first" }),
  cursor: Schema.Struct({
    previous: Schema.optional(Schema.String).annotateKey({
      description: "Newer messages: a client keeps it and reads with it what was written since. Not on an older page",
    }),
    next: Schema.optional(Schema.String).annotateKey({
      description: "Older messages; absent when there are none",
    }),
  }).annotate({ identifier: "SessionMessageCursor" }),
}).annotate({ identifier: "SessionMessagePage" })

export type MessagePage = typeof MessagePage.Type

export const MessageAnswer = Schema.Struct({ data: Message }).annotate({ identifier: "SessionMessageAnswer" })

export type MessageAnswer = typeof MessageAnswer.Type

const isPart = Schema.is(Part)

const KnownParts = Schema.Array(Schema.Unknown).pipe(
  Schema.decodeTo(
    Message.fields.parts,
    SchemaTransformation.transform({
      decode: (parts: ReadonlyArray<unknown>) => parts.filter(isPart),
      encode: (parts: ReadonlyArray<Part>): ReadonlyArray<unknown> => parts,
    }),
  ),
)

const KnownMessage = Message.mapFields(Struct.assign({ parts: KnownParts }))

export const KnownPage = MessagePage.mapFields(Struct.assign({ data: Schema.Array(KnownMessage) }))

export const KnownAnswer = MessageAnswer.mapFields(Struct.assign({ data: KnownMessage }))

export class MessageNotFound extends GuidedError<MessageNotFound>()(
  "MessageNotFound",
  { sessionId: Schema.String, messageId: Schema.String },
  404,
  (e) => ({
    message: `no message ${e.messageId} in the conversation of ${e.sessionId}`,
    action: "List the session's messages again and use an id of that list; nothing was read.",
  }),
) {}

export const EditInput = Schema.Struct({
  text: Schema.String.check(Schema.isNonEmpty()),
}).annotate({ identifier: "SessionMessageEditInput" })

export class MessageNotEdited extends GuidedError<MessageNotEdited>()(
  "MessageNotEdited",
  { sessionId: Schema.String, message: Schema.String },
  409,
  () => ({ action: "Nothing was changed. Send the words as a new message instead.", actionBy: "user" }),
) {}

export interface Line {
  readonly ref: string
  readonly text: string
}

export interface Read extends Message {
  readonly given?: string
  readonly messageIds?: ReadonlyArray<number>
  readonly anchor?: string
}

const SUMMARY_TEXT = 200

const cut = (text: string) => Text.cut(text, SUMMARY_TEXT)

const lengthOf = (value: Schema.Json | undefined) => (value === undefined ? 0 : JSON.stringify(value).length)

export const reasoning = (ref: string): Part => ({
  type: "reasoning",
  text: "",
  providerMetadata: { vibest: { ref, size: 0 } },
})

export interface Attached {
  readonly mediaType: string
  readonly url: string
  readonly filename?: string | undefined
  readonly size?: number | undefined
}

const MEDIA_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["svg", "image/svg+xml"],
  ["pdf", "application/pdf"],
])

export const mediaTypeOf = (name: string) =>
  MEDIA_TYPES.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase()) ?? "application/octet-stream"

export const bytesIn = (base64: string) => Math.floor((base64.replace(/=+$/, "").length * 3) / 4)

const bytesOf = (dataUrl: string) => bytesIn(dataUrl.slice(dataUrl.indexOf(",") + 1))

export const file = (ref: string, { mediaType, url, filename, size = bytesOf(url) }: Attached): Part => ({
  type: "file",
  mediaType,
  ...(filename !== undefined && { filename }),
  url,
  providerMetadata: { vibest: { ref, size } },
})

export interface ToolCall {
  readonly ref: string
  readonly toolCallId: string
  readonly toolName: string
  readonly kind: ToolKind
  readonly title: string
  readonly input?: Schema.Json | undefined
  readonly startedAt?: number | undefined
}

export const toolCall = (call: ToolCall): ToolPart => ({
  type: "dynamic-tool",
  toolName: call.toolName,
  toolCallId: call.toolCallId,
  input: call.input ?? null,
  state: "input-available",
  callProviderMetadata: {
    vibest: {
      ref: call.ref,
      size: lengthOf(call.input),
      title: call.title,
      kind: call.kind,
      ...(call.startedAt !== undefined && { startedAt: call.startedAt }),
    },
  },
})

export interface ToolEnd {
  readonly failed: boolean
  readonly denied?: { readonly reason?: string | undefined } | undefined
  readonly output?: Schema.Json | undefined
  readonly errorText?: string | undefined
  readonly endedAt?: number | undefined
  readonly exitCode?: number | undefined
  readonly title?: string | undefined
}

export const toolResult = (
  part: ToolPart,
  { failed, denied, output, errorText = "failed", endedAt, exitCode, title }: ToolEnd,
): ToolPart => {
  const { type, toolName, toolCallId, input, callProviderMetadata } = part
  const base = { type, toolName, toolCallId, input }

  const vibest = {
    ...callProviderMetadata.vibest,
    size: callProviderMetadata.vibest.size + lengthOf(output),
    ...(endedAt !== undefined && { endedAt }),
    ...(denied === undefined && exitCode !== undefined && { exitCode }),
    ...(title !== undefined && { title }),
  }

  if (denied !== undefined)
    return {
      ...base,
      state: "output-denied",
      approval: {
        id: toolCallId,
        approved: false,
        ...(denied.reason !== undefined && { reason: denied.reason }),
      },
      callProviderMetadata: { vibest },
    }

  return failed
    ? { ...base, state: "output-error", errorText, callProviderMetadata: { vibest } }
    : { ...base, state: "output-available", output: output ?? null, callProviderMetadata: { vibest } }
}

export const notice = (kind: typeof NoticeKind.Type, text: string): Part => ({
  type: "data-vibest-notice",
  data: { kind, text },
})

export const field = (input: Schema.Json | undefined, keys: ReadonlyArray<string>) => {
  const record = isJsonObject(input) ? input : {}

  return keys.map((key) => record[key]).find(Predicate.isString)
}

export const titleOf = (input: Schema.Json, keys: ReadonlyArray<string>) => {
  const value = keys.map((key) => field(input, [key])).find((v) => v !== undefined && v !== "")

  return value === undefined ? "" : cut(Text.firstLine(value, ""))
}

const PATH_KEYS = ["file_path", "notebook_path", "path", "TargetFile", "Path", "AbsolutePath", "File"]

export const pathIn = (input: Schema.Json) => field(input, PATH_KEYS)

export const summary = (part: Part): Part => {
  switch (part.type) {
    case "file":
      return { ...part, url: "" }
    case "dynamic-tool": {
      const input = HarnessTools.PLANS.has(part.toolName) ? null : part.input

      switch (part.state) {
        case "input-available":
        case "output-denied":
          return { ...part, input }
        case "output-available":
          return { ...part, input, output: input === null || Predicate.isString(part.output) ? null : part.output }
        case "output-error":
          return { ...part, input, errorText: "failed" }
      }
    }
  }

  return part
}
