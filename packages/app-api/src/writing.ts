import type { EventStream } from "@vibest/schema/event-stream"
import type { Transcript as Schema } from "@vibest/schema/transcript"

import type { Row } from "./rows.ts"

export interface Block {
  readonly id: number
  readonly ordinal: number
  readonly type: "text" | "thought"
  readonly text: string
  readonly way: "goes on" | "ended" | "asked"
}

export type Writing = readonly Block[]

const goesOn = (block: Block) => block.way === "goes on"

const isAt = (ordinal: number, type: Block["type"]) => (block: Block) =>
  goesOn(block) && block.ordinal === ordinal && block.type === type

const ended = (writing: Writing, over: (block: Block) => boolean): Writing =>
  writing.map((block) => (over(block) ? { ...block, way: "ended" } : block))

const begun = (writing: Writing, ordinal: number, type: Block["type"], nextId: () => number): Writing => [
  ...ended(writing, isAt(ordinal, type)),
  { id: nextId(), ordinal, type, text: "", way: "goes on" },
]

export const allEnded = (writing: Writing): Writing => ended(writing, goesOn)

export const asked = (writing: Writing): Writing =>
  writing.map((block) => (block.way === "ended" ? { ...block, way: "asked" } : block))

export const notRead = (writing: Writing): Writing => writing.filter(({ way }) => way !== "asked")

export const written = (
  writing: Writing,
  item: EventStream.Item,
  nextId: () => number = () => (writing.at(-1)?.id ?? -1) + 1,
): Writing => {
  switch (item.type) {
    case "server.connected":
      return []
    case "session.text.started":
      return begun(writing, item.data.ordinal, "text", nextId)
    case "session.reasoning.started":
      return begun(writing, item.data.ordinal, "thought", nextId)
    case "session.text.ended":
      return ended(writing, isAt(item.data.ordinal, "text"))
    case "session.reasoning.ended":
      return ended(writing, isAt(item.data.ordinal, "thought"))

    case "session.text.delta": {
      const { ordinal, delta } = item.data
      const written = isAt(ordinal, "text")

      return (writing.some(written) ? writing : begun(writing, ordinal, "text", nextId)).map((block) =>
        written(block) ? { ...block, text: block.text + delta } : block,
      )
    }

    default:
      return writing
  }
}

export const notRecorded = (writing: Writing, messages: readonly Schema.Message[]): Writing => {
  const from = messages.findLastIndex(({ role }) => role === "user") + 1

  const recorded = messages
    .slice(from)
    .flatMap((message) => (message.role === "assistant" ? message.parts : []))
    .flatMap((part) => (part.type === "text" ? [part.text.trim()] : []))

  const upto = writing.findLastIndex(
    ({ type, text }) => type === "text" && text.trim() !== "" && recorded.some((said) => said.startsWith(text.trim())),
  )

  return upto === -1 ? writing : writing.slice(upto + 1)
}

const WRITING = "writing/"

export const writingKey = ({ id }: Block): string => `${WRITING}${id}`

export const writingRows = (writing: Writing, said: readonly Row[]): readonly Row[] => {
  const matched = new Set(said.map(({ key }) => key))

  return writing
    .filter((block) => block.type === "text" && block.text.trim() !== "" && !matched.has(writingKey(block)))
    .map((block) => {
      const id = writingKey(block)

      return { key: id, inside: false, line: { type: "item", item: { type: "text", id, text: block.text } } }
    })
}
