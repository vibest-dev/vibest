import { formatDelivery, type InboxRow } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"

import { SPILLED, WAKE_LINE } from "../inbox/spill.ts"
import { detailOf } from "./replies.ts"

type Execution = Omit<T.Turn, "files" | "commands">

type Messages = ReadonlyArray<T.Message>

const TYPED_BEFORE = 10_000

export const inTurns = (messages: Messages, executions: ReadonlyArray<Execution>): Messages => {
  let executionId: number | undefined

  return messages.map((message) => {
    const { time } = message.metadata

    if (time !== undefined) {
      const open = executions.find(({ endedAt }) => endedAt === null || endedAt >= time)
      executionId = open !== undefined && open.allocatedAt - TYPED_BEFORE <= time ? open.executionId : undefined
    }

    return executionId === undefined ? message : { ...message, metadata: { ...message.metadata, executionId } }
  })
}

export const turnOf = (messages: Messages, execution: Execution): T.Turn => {
  const files = new Map<string, T.Turn["files"][number]>()
  const commands = { total: 0, failed: 0 }

  const parts = messages.flatMap((message) =>
    message.role === "assistant" && message.metadata.executionId === execution.executionId ? message.parts : [],
  )

  for (const part of parts) {
    if (part.type === "data-vibest-edit") {
      const { toolCallId: _, ...counts } = part.data
      const before = files.get(counts.path)

      files.set(counts.path, {
        ...before,
        ...counts,
        added: counts.added + (before?.added ?? 0),
        removed: counts.removed + (before?.removed ?? 0),
      })
    }

    if (part.type === "dynamic-tool" && part.callProviderMetadata.vibest.kind === "command") {
      commands.total++

      if (part.state === "output-error") commands.failed++
    }
  }

  return { ...execution, files: [...files.values()], commands }
}

export const lastTurnStart = (messages: Messages) => {
  const last = messages.at(-1)
  const executionId = last?.metadata.executionId

  return executionId === undefined ? last : messages.find((m) => m.metadata.executionId === executionId)
}

const paragraphs = (text: string) => `\n\n${text.trim()}\n\n`

const textOf = (message: T.Message) =>
  message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n")

const ANNOUNCED = [WAKE_LINE, SPILLED]

export const withSenders = (messages: Messages, handed: ReadonlyMap<number, ReadonlyArray<InboxRow>>): Messages => {
  const waiting = new Map(handed)
  const found = new Map<string, ReadonlyArray<InboxRow>>()

  const take = ({ id, metadata: { executionId = 0 } }: T.Message, placeOf: (row: InboxRow) => number) => {
    const rows = waiting.get(executionId) ?? []

    const taken = rows
      .map((row) => ({ row, place: placeOf(row) }))
      .filter(({ place }) => place >= 0)
      .sort((a, b) => a.place - b.place)
      .map(({ row }) => row)

    if (taken.length === 0) return
    found.set(id, taken)
    waiting.set(
      executionId,
      rows.filter((row) => !taken.includes(row)),
    )
  }

  const asked = messages.filter((message) => message.role === "user")

  for (const message of asked) {
    let rest = paragraphs(textOf(message))

    take(message, (row) => {
      const shown = [row.text, formatDelivery(detailOf([row]))].map(paragraphs).find((form) => rest.includes(form))

      if (shown === undefined) return -1
      const place = rest.indexOf(shown)
      const end = place + shown.length
      rest = `${rest.slice(0, place)}\n\n${" ".repeat(shown.length - 4)}\n\n${rest.slice(end)}`

      return place
    })
  }

  for (const message of asked)
    if (!found.has(message.id) && ANNOUNCED.some((line) => textOf(message).includes(line))) take(message, () => 0)

  return messages.flatMap((message) => {
    const rows = found.get(message.id)

    if (rows === undefined) return [message]

    return rows.map((row, n): T.Message => ({
      ...message,
      id: n === 0 ? message.id : `${message.id}.m${row.id}`,
      metadata: {
        ...message.metadata,
        messageId: row.id,
        ...(row.sender.type !== "user" && { sender: row.sender }),
      },
      parts: [
        ...detailOf([row]).map(({ text }) => ({ type: "text" as const, text })),
        ...(n === 0 ? message.parts.filter((part) => part.type !== "text") : []),
      ],
    }))
  })
}
