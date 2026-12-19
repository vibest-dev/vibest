import { Transcript as T } from "@vibest/schema/transcript"
import type { Schema } from "effect"

export type EditOf = (
  toolName: string,
  input: Schema.Json,
  detail: Schema.Json | undefined,
) => typeof T.Edit.Type | undefined

const timeOf = (iso: string | undefined) => {
  const time = iso === undefined ? Number.NaN : Date.parse(iso)

  return Number.isNaN(time) ? {} : { time }
}

export const transcriptBuilder = (harness: string, editOf: EditOf) => {
  const messages: Array<T.Message> = []
  const tools = new Map<string, { readonly parts: Array<T.Part>; readonly index: number }>()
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

    if (part.type === "dynamic-tool")
      tools.set(part.toolCallId, { parts: assistant.parts, index: assistant.parts.length })
    assistant.parts.push(part)
  }

  const resolve = (
    toolCallId: string,
    result: { readonly output: Schema.Json } | { readonly error: string },
    detail?: Schema.Json,
  ) => {
    const at = tools.get(toolCallId)
    const call = at?.parts[at.index]

    if (at === undefined || call?.type !== "dynamic-tool") return

    tools.delete(toolCallId)
    const edit = "output" in result ? editOf(call.toolName, call.input, detail) : undefined
    at.parts[at.index] = edit === undefined ? T.toolResult(call, result) : { type: "data-vibest-edit", data: edit }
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
