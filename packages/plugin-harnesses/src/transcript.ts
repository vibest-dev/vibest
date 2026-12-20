import { Transcript as T } from "@vibest/schema/transcript"
import { Option, Predicate, Schema } from "effect"

export type EditOf = (
  toolName: string,
  input: Schema.Json,
  detail: Schema.Json | undefined,
) => typeof T.Edit.Type | undefined

const RUN = /^\s*vibest\s+run\b/

const RUN_TITLE = /--title\s+(?:"([^"]+)"|'([^']+)')/

const decodeAck = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ sessionId: Schema.String, environmentId: Schema.optional(Schema.NullOr(Schema.String)) }),
  ),
)

export const launchOf = (input: Schema.Json, output: Schema.Json): T.Launch | undefined => {
  const command = T.field(input, ["command", "CommandLine"])

  if (command === undefined || !RUN.test(command) || !Predicate.isString(output)) return undefined

  const ack = output
    .split("\n")
    .map((line) => Option.getOrUndefined(decodeAck(line.trim())))
    .findLast(Predicate.isNotUndefined)

  if (ack === undefined) return undefined

  const title = RUN_TITLE.exec(command)

  return { sessionId: ack.sessionId, environmentId: ack.environmentId ?? null, title: title?.[1] ?? title?.[2] ?? null }
}

const timeOf = (iso: string | undefined) => {
  const time = iso === undefined ? Number.NaN : Date.parse(iso)

  return Number.isNaN(time) ? {} : { time }
}

export const transcriptBuilder = (harness: string, editOf: EditOf) => {
  const messages: Array<T.Message> = []
  const tools = new Map<string, { readonly parts: Array<T.Part>; readonly part: T.ToolPart }>()
  let assistant: T.Message | undefined

  const user = (ref: string, at: string | undefined, parts: Array<T.Part>) => {
    assistant = undefined
    messages.push({ id: ref, role: "user", metadata: { harness, ...timeOf(at) }, parts })
  }

  const add = (ref: string, at: string | undefined, part: T.Part) => {
    if (assistant === undefined) {
      assistant = { id: ref, role: "assistant", metadata: { harness, ...timeOf(at) }, parts: [] }
      messages.push(assistant)
    }

    if (part.type === "dynamic-tool") tools.set(part.toolCallId, { parts: assistant.parts, part })
    assistant.parts.push(part)
  }

  const resolve = (
    toolCallId: string,
    result: { readonly output: Schema.Json } | { readonly error: string },
    detail?: Schema.Json,
  ) => {
    const at = tools.get(toolCallId)

    if (at === undefined) return

    tools.delete(toolCallId)

    const call = at.part
    const index = at.parts.indexOf(call)

    if (!("output" in result)) {
      at.parts[index] = T.toolResult(call, result)

      return
    }

    const edit = editOf(call.toolName, call.input, detail)
    const launch = launchOf(call.input, result.output)
    const done: T.Part = edit === undefined ? T.toolResult(call, result) : { type: "data-vibest-edit", data: edit }

    const started: Array<T.Part> = launch === undefined ? [] : [{ type: "data-vibest-session", data: launch }]

    at.parts.splice(index, 1, done, ...started)
  }

  return { user, add, resolve, messages }
}

const linesOf = (text: string) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"))

export const lineDiff = (before: string, after: string) => {
  const a = linesOf(before)
  const b = linesOf(after)
  let previous = Array.from({ length: b.length + 1 }, () => 0)

  for (const line of a) {
    const row = [0]

    b.forEach((other, j) => row.push(line === other ? previous[j]! + 1 : Math.max(previous[j + 1]!, row[j]!)))
    previous = row
  }

  const same = previous[b.length]!

  return { added: b.length - same, removed: a.length - same }
}
