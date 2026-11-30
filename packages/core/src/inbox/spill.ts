import type { Sender } from "@vibest/schema/event"
import type { InboxRow } from "@vibest/schema/session"

import { noticeEnvelope, unwrapped } from "../session/replies.ts"

export const SPILL_COUNT = 3

export const SPILL_BYTES = 16_384

const INDEX_LIMIT = 20

const LINE_LIMIT = 120

export const content = (batch: ReadonlyArray<InboxRow>) => batch.map((r) => r.message).join("\n\n")

export const spills = (batch: ReadonlyArray<InboxRow>) =>
  batch.length >= 2 &&
  batch[0]!.sender.type !== "user" &&
  (batch.length >= SPILL_COUNT || new TextEncoder().encode(content(batch)).length > SPILL_BYTES)

const senderLabel = (sender: Sender) => {
  switch (sender.type) {
    case "agent":
      return sender.machine === undefined ? sender.session : `${sender.session} on ${sender.machine}`
    case "plugin":
      return `plugin ${sender.plugin}`
    default:
      return sender.type
  }
}

const headline = (message: string) => {
  const line = unwrapped(message)
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part !== "")

  return line === undefined || line.length <= LINE_LIMIT ? (line ?? "") : `${line.slice(0, LINE_LIMIT - 1)}…`
}

export const spillFile = (batch: ReadonlyArray<InboxRow>) =>
  `${batch
    .map((row, index) => `## ${index + 1}. From ${senderLabel(row.sender)} (inbox #${row.id})\n\n${row.message}`)
    .join("\n\n---\n\n")}\n`

export const spillNotice = (batch: ReadonlyArray<InboxRow>, file: string) =>
  noticeEnvelope(
    [
      `${batch.length} queued messages were written to ${file} so you can review them in one turn and decide which still matter:`,
      ...batch
        .slice(0, INDEX_LIMIT)
        .map((row, index) => `- #${index + 1} [${senderLabel(row.sender)}] ${headline(row.message)}`),
      ...(batch.length > INDEX_LIMIT ? [`... and ${batch.length - INDEX_LIMIT} more in the file`] : []),
      `Read ${file} for the full text of any message you want to act on.`,
    ].join("\n"),
  )
