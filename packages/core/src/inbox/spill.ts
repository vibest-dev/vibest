import type { Environment } from "@vibest/schema/environment"
import type { InboxRow } from "@vibest/schema/session"
import { Text } from "@vibest/schema/text"

import { noticeEnvelope, unwrapped } from "../session/replies.ts"
import { actorLabel } from "../session/sql-reads.ts"

export const SPILL_BYTES = 16_384

const INDEX_LIMIT = 20

const LINE_LIMIT = 120

export const WAKE_LINE = "vibest: you have new messages"

export const SPILLED = "queued messages were written to"

export type Arrival = "plain" | "turn"

const ARRIVAL_HEADER = {
  plain: undefined,
  turn: "Steer: arrived while you worked.",
} satisfies Record<Arrival, string | undefined>

export const headed = (arrival: Arrival, text: string, remaining: number) => {
  const header = ARRIVAL_HEADER[arrival]
  const body = header === undefined ? text : `${header}\n\n${text}`

  if (remaining === 0) return body

  return `${body}\n\n${remaining} more ${remaining === 1 ? "message waits" : "messages wait"} for your next turn.`
}

export const content = (batch: ReadonlyArray<InboxRow>) => batch.map((r) => r.text).join("\n\n")

export const spills = (batch: ReadonlyArray<InboxRow>) =>
  batch.length >= 2 && new TextEncoder().encode(content(batch)).length > SPILL_BYTES

export const paragraphs = (text: string) => `\n\n${text.trim()}\n\n`

export const holds = (prompt: string, batch: ReadonlyArray<InboxRow>) =>
  (spills(batch) && prompt.includes(SPILLED)) || batch.every((row) => paragraphs(prompt).includes(paragraphs(row.text)))

const headline = (message: string) => {
  const line = unwrapped(message)
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part !== "")

  return Text.cut(line ?? "", LINE_LIMIT)
}

export const spillFile = (batch: ReadonlyArray<InboxRow>, local: Environment.Id) =>
  `${batch
    .map((row, index) => `## ${index + 1}. From ${actorLabel(row.sender, local)} (inbox #${row.id})\n\n${row.text}`)
    .join("\n\n---\n\n")}\n`

export const spillNotice = (batch: ReadonlyArray<InboxRow>, file: string, local: Environment.Id) => {
  const { shown, more } = Text.cap(batch, INDEX_LIMIT)

  return noticeEnvelope(
    [
      `${batch.length} ${SPILLED} ${file} so you can review them in one turn and decide which still matter:`,
      ...shown.map((row, index) => `- #${index + 1} [${actorLabel(row.sender, local)}] ${headline(row.text)}`),
      ...(more > 0 ? [`... and ${more} more in the file`] : []),
      `Read ${file} for the full text of any message you want to act on.`,
    ].join("\n"),
  )
}
