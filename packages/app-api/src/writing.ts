import type { EventStream } from "@vibest/schema/event-stream"
import type { Transcript as Schema } from "@vibest/schema/transcript"

import type { Row } from "./rows.ts"

export interface Block {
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

const begun = (writing: Writing, ordinal: number, type: Block["type"]): Writing => [
  ...ended(writing, isAt(ordinal, type)),
  { ordinal, type, text: "", way: "goes on" },
]

export const allEnded = (writing: Writing): Writing => ended(writing, goesOn)

export const asked = (writing: Writing): Writing =>
  writing.map((block) => (block.way === "ended" ? { ...block, way: "asked" } : block))

export const notRead = (writing: Writing): Writing => writing.filter(({ way }) => way !== "asked")

export const written = (writing: Writing, item: EventStream.Item): Writing => {
  switch (item.type) {
    case "server.connected":
      return []
    case "session.text.started":
      return begun(writing, item.data.ordinal, "text")
    case "session.reasoning.started":
      return begun(writing, item.data.ordinal, "thought")
    case "session.text.ended":
      return ended(writing, isAt(item.data.ordinal, "text"))
    case "session.reasoning.ended":
      return ended(writing, isAt(item.data.ordinal, "thought"))

    case "session.text.delta": {
      const { ordinal, delta } = item.data
      const written = isAt(ordinal, "text")

      return (writing.some(written) ? writing : begun(writing, ordinal, "text")).map((block) =>
        written(block) ? { ...block, text: block.text + delta } : block,
      )
    }

    default:
      return writing
  }
}

export const notRecorded = (writing: Writing, messages: readonly Schema.Message[]): Writing => {
  const message = messages.at(-1)
  const recorded = message?.role === "assistant" ? message.parts.at(-1) : undefined

  return recorded?.type === "text"
    ? writing.filter(({ type, text }) => type !== "text" || !recorded.text.trim().startsWith(text.trim()))
    : writing
}

const WRITING = "writing/"

export const writingRows = (writing: Writing, said: readonly Row[]): readonly Row[] => {
  const last = said.findLast(({ key }) => key.startsWith(WRITING))
  const first = last === undefined ? 0 : Number(last.key.slice(WRITING.length)) + 1

  return writing
    .filter(({ type, text }) => type === "text" && text.trim() !== "")
    .map(({ text }, n) => {
      const id = `${WRITING}${first + n}`

      return { key: id, inside: false, line: { type: "item", item: { type: "text", id, text } } }
    })
}
