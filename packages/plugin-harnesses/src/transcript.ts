import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

import { countsOf, type FileChange, patchOf } from "./patch.ts"

export interface Step {
  readonly toolName: string
  readonly input: Schema.Json
  readonly detail: Schema.Json | undefined
}

export interface Dialect {
  readonly harness: string
  readonly kinds: Readonly<Record<string, T.ToolKind>>
  readonly titleKeys: ReadonlyArray<string>
  readonly editOf: (step: Step) => FileChange | undefined
}

const RUN = /^\s*vibest\s+run\b/

const RUN_TITLE = /--title\s+(?:"([^"]+)"|'([^']+)')/

const decodeAck = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ sessionId: Schema.String, environmentId: Schema.optional(Schema.NullOr(Schema.String)) }),
  ),
)

const launchOf = (input: Schema.Json, output: string): T.Launch | undefined => {
  const command = T.field(input, ["command"])

  if (command === undefined || !RUN.test(command)) return undefined

  const ack = output
    .split("\n")
    .map((line) => Option.getOrUndefined(decodeAck(line.trim())))
    .findLast(Predicate.isNotUndefined)

  if (ack === undefined) return undefined

  const title = RUN_TITLE.exec(command)

  return { sessionId: ack.sessionId, environmentId: ack.environmentId ?? null, title: title?.[1] ?? title?.[2] ?? null }
}

export const readOnce = <A extends object>(read: (text: string) => A) => {
  const known = new WeakMap<T.Line, A>()

  return (line: T.Line) => {
    const value = known.get(line) ?? read(line.text)
    known.set(line, value)

    return value
  }
}

const timeOf = (iso: string | undefined) => {
  const time = iso === undefined ? Number.NaN : Date.parse(iso)

  return Number.isNaN(time) ? undefined : time
}

interface Call {
  readonly ref: string
  readonly toolCallId: string
  readonly toolName: string
  readonly input: Schema.Json
}

interface End {
  readonly at: string | undefined
  readonly detail?: Schema.Json | undefined
  readonly exitCode?: number | undefined
}

export const transcriptBuilder = ({ harness, kinds, titleKeys, editOf }: Dialect) => {
  const messages: Array<T.Read> = []
  const open = new Map<string, { readonly parts: Array<T.Part>; readonly part: T.ToolPart }>()
  let assistant: T.Message | undefined

  const metadataOf = (at: string | undefined) => {
    const time = timeOf(at)

    return { harness, ...(time !== undefined && { time }) }
  }

  const user = (ref: string, at: string | undefined, parts: Array<T.Part>) => {
    assistant = undefined
    messages.push({ id: ref, role: "user", metadata: metadataOf(at), parts })
  }

  const given = (text: string) => {
    const last = messages.at(-1)

    if (last?.role !== "user") return
    messages.splice(-1, 1, { ...last, given: last.given === undefined ? text : `${last.given}\n\n${text}` })
  }

  const add = (ref: string, at: string | undefined, part: T.Part) => {
    if (assistant === undefined) {
      assistant = { id: ref, role: "assistant", metadata: metadataOf(at), parts: [] }
      messages.push(assistant)
    }

    if (part.type === "dynamic-tool") open.set(part.toolCallId, { parts: assistant.parts, part })
    assistant.parts.push(part)
  }

  const stepOf = (at: string | undefined, { ref, toolCallId, toolName, input }: Call) =>
    T.toolCall({
      ref,
      toolCallId,
      toolName,
      kind: kinds[toolName] ?? "other",
      title: T.titleOf(input, titleKeys),
      input,
      startedAt: timeOf(at),
    })

  const call = (ref: string, at: string | undefined, made: Call) => add(ref, at, stepOf(at, made))

  const resolve = (toolCallId: string, result: T.Result, { at, detail, exitCode }: End) => {
    const found = open.get(toolCallId)

    if (found === undefined) return

    open.delete(toolCallId)

    const { parts, part } = found
    const { toolName, input } = part
    const ended = { endedAt: timeOf(at), exitCode }
    const failed = "error" in result
    const edit = failed ? undefined : editOf({ toolName, input, detail })
    const launch = failed ? undefined : launchOf(input, result.output)

    parts.splice(
      parts.indexOf(part),
      1,
      T.toolResult(part, edit === undefined ? result : { output: patchOf(edit) }, ended),
      ...(edit === undefined
        ? []
        : [{ type: "data-vibest-edit" as const, data: { toolCallId, path: edit.path, ...countsOf(edit) } }]),
      ...(launch === undefined ? [] : [{ type: "data-vibest-session" as const, data: launch }]),
    )
  }

  const ran = (ref: string, at: string | undefined, toolName: string, command: string) => {
    const part = stepOf(at, { ref, toolCallId: ref, toolName, input: { command } })
    const parts: Array<T.Part> = [{ type: "text", text: `!${command}` }, part]
    user(ref, at, parts)
    open.set(ref, { parts, part })
  }

  const reported = (ref: string, at: string | undefined, title: string, output: string) => {
    assistant = undefined
    const step = T.toolCall({ ref, toolCallId: ref, toolName: "Background task", kind: "other", title, input: {} })
    add(ref, at, T.toolResult(step, { output }))
  }

  return { user, given, add, call, resolve, ran, reported, messages }
}
