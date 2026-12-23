import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

import { countsOf } from "./patch.ts"

export interface Step {
  readonly toolName: string
  readonly input: Schema.Json
  readonly detail: Schema.Json | undefined
}

export interface FileChange {
  readonly path: string
  readonly patch: string
}

export interface Dialect {
  readonly harness: string
  readonly kinds: Readonly<Record<string, T.ToolKind>>
  readonly edits?: (step: Step) => ReadonlyArray<FileChange>
  readonly todos?: (step: Step) => ReadonlyArray<T.Todo> | undefined
}

const decodeWritten = Schema.decodeUnknownOption(
  Schema.Struct({ todos: Schema.Array(Schema.Struct({ content: Schema.String, status: T.Todo.fields.status })) }),
)

export const writtenTodos = (input: Schema.Json) =>
  Option.getOrUndefined(decodeWritten(input))?.todos.map(({ content, status }) => ({ text: content, status }))

const RUN = /^\s*vibest\s+run\b/

const RUN_TITLE = /--title\s+(?:"([^"]+)"|'([^']+)')/

const decodeAck = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ sessionId: Schema.String, environmentId: Schema.optional(Schema.NullOr(Schema.String)) }),
  ),
)

const launchOf = (input: Schema.Json, output: Schema.Json) => {
  const command = T.field(input, ["command"])

  if (command === undefined || !RUN.test(command) || !Predicate.isString(output)) return undefined

  const ack = output
    .split("\n")
    .map((line) => Option.getOrUndefined(decodeAck(line.trim())))
    .findLast(Predicate.isNotUndefined)

  if (ack === undefined) return undefined

  const title = RUN_TITLE.exec(command)

  return { sessionId: ack.sessionId, environmentId: ack.environmentId ?? null, title: title?.[1] ?? title?.[2] ?? null }
}

type At = string | number | undefined

type Result = { readonly output: string } | { readonly error: string }

export interface Attached {
  readonly mediaType: string
  readonly url: string
  readonly filename?: string | undefined
}

const timeOf = (at: At) => {
  const time = Predicate.isString(at) ? Date.parse(at) : at

  return time === undefined || Number.isNaN(time) ? {} : { time }
}

export const activeBranch = (records: ReadonlyArray<{ readonly id: string; readonly parent: string | undefined }>) => {
  const parents = new Map(records.map((record) => [record.id, record.parent]))
  const active = new Set<string>()

  for (let id = records.at(-1)?.id; id !== undefined && !active.has(id); id = parents.get(id)) active.add(id)

  return active
}

const TITLE_KEYS = [
  "command",
  "pattern",
  "Pattern",
  "query",
  "Query",
  "url",
  "Url",
  "file_path",
  "notebook_path",
  "path",
  "TargetFile",
  "Path",
  "AbsolutePath",
  "File",
  "SearchPath",
  "DirectoryPath",
  "description",
  "toolSummary",
  "subject",
  "skill",
  "name",
  "title",
  "Message",
  "prompt",
  "Prompt",
  "tool",
  "code",
]

const FOLDER_KEYS = ["cwd", "Cwd", "workdir", "working_directory"]

const commandInput = (input: Schema.Json): Schema.Json => {
  const folder = T.field(input, FOLDER_KEYS)

  return { command: T.field(input, ["command", "CommandLine"]) ?? "", ...(folder && { folder }) }
}

const factsOf = ({ kinds }: Pick<Dialect, "kinds">, toolName: string, given: Schema.Json) => {
  const kind = kinds[toolName] ?? "other"
  const input = kind === "command" ? commandInput(given) : given

  return { kind, input, title: T.titleOf(input, TITLE_KEYS) }
}

const patchText = (edits: ReadonlyArray<FileChange>) => edits.map((edit) => edit.patch.replace(/\n$/, "")).join("\n")

export const askedStep = (dialect: Pick<Dialect, "kinds" | "edits">, toolName: string, given: Schema.Json) => {
  const { kind, input, title } = factsOf(dialect, toolName, given)
  const patch = patchText(dialect.edits?.({ toolName, input, detail: undefined }) ?? [])
  const command = kind === "command" ? T.field(input, ["command"]) : undefined

  return { toolName, kind, title, detail: command ?? (patch || JSON.stringify(input, null, 2)) }
}

interface Call {
  readonly ref: string
  readonly toolCallId: string
  readonly toolName: string
  readonly input: Schema.Json
}

interface End {
  readonly at?: At
  readonly detail?: Schema.Json | undefined
  readonly exitCode?: number | undefined
  readonly files?: ReadonlyArray<Attached>
}

export const transcriptBuilder = (dialect: Dialect) => {
  const { harness } = dialect
  const messages: Array<T.Message> = []
  const open = new Map<string, { readonly parts: Array<T.Part>; readonly part: T.ToolPart }>()
  let assistant: T.Message | undefined

  const user = (ref: string, at: At, parts: Array<T.Part>) => {
    assistant = undefined
    messages.push({ id: ref, role: "user", metadata: { harness, ...timeOf(at) }, parts })
  }

  const add = (ref: string, at: At, part: T.Part) => {
    if (assistant === undefined || part.type === "data-vibest-background") {
      assistant = { id: ref, role: "assistant", metadata: { harness, ...timeOf(at) }, parts: [] }
      messages.push(assistant)
    }

    if (part.type === "dynamic-tool") open.set(part.toolCallId, { parts: assistant.parts, part })
    assistant.parts.push(part)
  }

  const stepOf = ({ ref, toolCallId, toolName, input }: Call, at: At) =>
    T.toolCall({ ref, toolCallId, toolName, ...factsOf(dialect, toolName, input), startedAt: timeOf(at).time })

  const call = (ref: string, at: At, made: Call) => add(ref, at, stepOf(made, at))

  const resolve = (toolCallId: string, result: Result, { at, detail, exitCode, files = [] }: End = {}) => {
    const found = open.get(toolCallId)

    if (found === undefined) return

    open.delete(toolCallId)

    const { parts, part } = found
    const { toolName, input } = part
    const ended = { endedAt: timeOf(at).time, exitCode }
    const place = parts.indexOf(part)

    if (!("output" in result) || (exitCode ?? 0) !== 0) {
      const error = "output" in result ? result.output : result.error
      parts.splice(place, 1, T.toolResult(part, { error }, ended))

      return
    }

    const step = { toolName, input, detail }
    const edits = dialect.edits?.(step) ?? []
    const todos = dialect.todos?.(step)
    const launch = launchOf(input, result.output)

    const after: Array<T.Part> = [
      ...edits.map((edit): T.Part => ({
        type: "data-vibest-edit",
        data: { toolCallId, path: edit.path, ...countsOf(edit.patch) },
      })),
      ...(todos === undefined ? [] : [{ type: "data-vibest-todos" as const, data: { toolCallId, items: todos } }]),
      ...(launch === undefined ? [] : [{ type: "data-vibest-session" as const, data: { toolCallId, ...launch } }]),
      ...files.map((file, n) => T.file(`${T.refOf(part)}.file${n}`, file.mediaType, file.url, file.filename)),
    ]

    parts.splice(
      place,
      1,
      T.toolResult(part, edits.length === 0 ? result : { output: patchText(edits) }, ended),
      ...after,
    )
  }

  const ran = (ref: string, at: At, toolName: string, command: string) => {
    const part = stepOf({ ref, toolCallId: ref, toolName, input: { command } }, at)
    const parts: Array<T.Part> = [{ type: "text", text: `!${command}` }, part]
    user(ref, at, parts)
    open.set(ref, { parts, part })
  }

  return { user, add, call, resolve, ran, messages }
}
