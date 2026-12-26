import { Predicate, Schema, SchemaTransformation, Struct } from "effect"

import { GuidedError } from "./error.ts"
import { ExecutionOutcome } from "./event.ts"
import { isJsonObject } from "./json.ts"
import { Delivery, InboxActor } from "./session.ts"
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
  input: Schema.Json,
  callProviderMetadata: Schema.Struct({ vibest: ToolFacts }),
}

export const ToolPart = Schema.Union([
  Schema.Struct({ ...tool, state: Schema.Literal("input-available") }),
  Schema.Struct({ ...tool, state: Schema.Literal("output-available"), output: Schema.Json }),
  Schema.Struct({ ...tool, state: Schema.Literal("output-error"), errorText: Schema.String }),
])

export type ToolPart = typeof ToolPart.Type

const FileCounts = Schema.Struct({ path: Schema.String, added: Schema.Int, removed: Schema.Int })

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
  url: Schema.String.annotate({ description: "A data: URL; empty on a page, its part answers it" }),
  providerMetadata: Schema.Struct({ vibest: Ref }),
})

export const Part = Schema.Union([
  TextPart,
  ReasoningPart,
  ToolPart,
  EditPart,
  LaunchPart,
  NoticePart,
  FilePart,
]).annotate({ identifier: "SessionTranscriptPart" })

export type Part = typeof Part.Type

export const InboxMessage = Schema.Struct({
  messageId: Schema.Int.annotate({ description: "Its number, as in the session.inbox events" }),
  text: Schema.String,
  sender: Schema.optionalKey(InboxActor.annotate({ identifier: "SessionTranscriptActor" })).annotate({
    description: "Who sent it; absent for the person",
  }),
  files: Schema.optionalKey(Schema.Array(FilePart)).annotate({
    description: "The files the person sent with it, by name: the content is empty here, part answers it",
  }),
  delivery: Schema.optionalKey(Delivery).annotate({
    description:
      "Only while the person can take it back (experimental.session.takeBack), also when it failed: queue waits for the end of the turn, steer for the next step",
  }),
  failed: Schema.optionalKey(Schema.String).annotate({ description: "Why it was not delivered" }),
}).annotate({ identifier: "SessionInboxMessage" })

export type InboxMessage = typeof InboxMessage.Type

export const Metadata = Schema.Struct({
  harness: Schema.String,
  time: Schema.optionalKey(Schema.Number),
  executionId: Schema.optionalKey(Schema.Int).annotate({
    description: "The turn the message belongs to; absent when vibest did not see it",
  }),
  delivered: Schema.optionalKey(Schema.Array(InboxMessage)).annotate({
    description:
      "The messages vibest gave the harness here, whole and without its envelope: a client shows these in place of the text part",
  }),
})

export type Metadata = typeof Metadata.Type

export type DataParts = {
  readonly "vibest-edit": typeof Edit.Type
  readonly "vibest-session": Launch
  readonly "vibest-notice": typeof Notice.Type
}

export const Message = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(["user", "assistant"]),
  metadata: Metadata,
  parts: Schema.mutable(Schema.Array(Part)),
}).annotate({ identifier: "VibestUIMessage" })

export type Message = typeof Message.Type

export const Turn = Schema.Struct({
  executionId: Schema.Int,
  allocatedAt: Schema.Int,
  endedAt: Schema.NullOr(Schema.Int),
  outcome: Schema.NullOr(ExecutionOutcome),
  failure: Schema.NullOr(Schema.String).annotate({ description: "Why the turn failed, as the harness said it" }),
  files: Schema.Array(FileCounts).annotate({ description: "What the turn's edit steps changed" }),
  commands: Schema.Struct({ total: Schema.Int, failed: Schema.Int }),
}).annotate({ identifier: "SessionTranscriptTurn" })

export type Turn = typeof Turn.Type

export const Page = Schema.Struct({
  messages: Schema.Array(Message),
  turns: Schema.optionalKey(Schema.Array(Turn)).annotate({ description: "One for each executionId on the page" }),
  waiting: Schema.optionalKey(Schema.Array(InboxMessage)).annotate({
    description:
      "Messages that are not in the conversation yet, in their order; one that failed stays until the harness takes another. Not on older pages",
  }),
  cursor: Schema.Struct({
    before: Schema.NullOr(Schema.String),
    after: Schema.NullOr(Schema.String),
  }),
  replaced: Schema.Boolean,
}).annotate({ identifier: "SessionTranscript" })

export type Page = typeof Page.Type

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

export const KnownPage = Page.mapFields(
  Struct.assign({ messages: Schema.Array(Message.mapFields(Struct.assign({ parts: KnownParts }))) }),
)

export const Live = Schema.Struct({
  parts: Schema.Array(Schema.Struct({ type: Schema.Literals(["text", "reasoning"]), text: Schema.String })),
}).annotate({ identifier: "SessionTranscriptLive" })

export type Live = typeof Live.Type

export const PartContent = Schema.Struct({ part: Part }).annotate({ identifier: "SessionTranscriptPartContent" })

export type PartContent = typeof PartContent.Type

export const Answer = Schema.Union([Page, PartContent]).annotate({ identifier: "SessionTranscriptAnswer" })

export class PartNotFound extends GuidedError<PartNotFound>()(
  "TranscriptPartNotFound",
  { part: Schema.String },
  404,
  (e) => ({
    message: `no part ${e.part} in this session's transcript`,
    action: "Read the transcript again and expand a part it lists; nothing was read.",
  }),
) {}

export interface Line {
  readonly ref: string
  readonly text: string
}

export interface Read extends Message {
  readonly given?: string
}

export type Decode = (lines: ReadonlyArray<Line>) => ReadonlyArray<Read>

const SUMMARY_TEXT = 200

const cut = (text: string) => Text.cut(text, SUMMARY_TEXT)

const lengthOf = (value: Schema.Json) => (Predicate.isString(value) ? value.length : JSON.stringify(value).length)

export const reasoning = (ref: string, text: string): Part => ({
  type: "reasoning",
  text,
  providerMetadata: { vibest: { ref, size: text.length } },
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

const bytesOf = (dataUrl: string) =>
  Math.floor((dataUrl.slice(dataUrl.indexOf(",") + 1).replace(/=+$/, "").length * 3) / 4)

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
  readonly input: Schema.Json
  readonly startedAt?: number | undefined
}

export const toolCall = (call: ToolCall): ToolPart => ({
  type: "dynamic-tool",
  toolName: call.toolName,
  toolCallId: call.toolCallId,
  input: call.input,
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

export type Result = { readonly output: string } | { readonly error: string }

export interface ToolEnd {
  readonly endedAt?: number | undefined
  readonly exitCode?: number | undefined
  readonly title?: string | undefined
}

export const toolResult = (part: ToolPart, result: Result, { endedAt, exitCode, title }: ToolEnd = {}): ToolPart => {
  const { type, toolName, toolCallId, input, callProviderMetadata } = part
  const base = { type, toolName, toolCallId, input }
  const size = lengthOf(input) + ("output" in result ? result.output : result.error).length

  const vibest = {
    ...callProviderMetadata.vibest,
    size,
    ...(endedAt !== undefined && { endedAt }),
    ...(exitCode !== undefined && { exitCode }),
    ...(title !== undefined && { title }),
  }

  return "output" in result
    ? { ...base, state: "output-available", output: result.output, callProviderMetadata: { vibest } }
    : { ...base, state: "output-error", errorText: result.error, callProviderMetadata: { vibest } }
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

const summaryInput = (input: Schema.Json): Schema.Json => {
  const path = pathIn(input)

  return path === undefined ? null : { path: cut(path) }
}

export const summary = (part: Part): Part => {
  switch (part.type) {
    case "reasoning":
      return { ...part, text: "" }
    case "file":
      return { ...part, url: "" }
    case "dynamic-tool": {
      const input = summaryInput(part.input)

      switch (part.state) {
        case "input-available":
          return { ...part, input }
        case "output-available":
          return { ...part, input, output: null }
        case "output-error":
          return { ...part, input, errorText: "failed" }
      }
    }
  }

  return part
}

export const refOf = (part: Part) => {
  switch (part.type) {
    case "reasoning":
    case "file":
      return part.providerMetadata.vibest.ref
    case "dynamic-tool":
      return part.callProviderMetadata.vibest.ref
  }

  return undefined
}
