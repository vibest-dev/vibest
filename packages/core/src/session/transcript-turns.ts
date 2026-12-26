import type { ExecutionOutcome } from "@vibest/schema/event"
import { type Delivery, formatDelivery, type InboxRow } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"

import { paragraphs, SPILLED, WAKE_LINE } from "../inbox/spill.ts"
import { detailOf } from "./replies.ts"
import { ROOT_FIRST_INPUT, withTask } from "./system-prompt.ts"

interface Execution {
  readonly executionId: number
  readonly allocatedAt: number
  readonly endedAt: number | null
  readonly outcome: ExecutionOutcome | null
  readonly failure: string | null
}

export type Turn = Execution & Pick<T.Idle, "files" | "commands">

export type Waiting = T.Delivered & { readonly delivery?: Delivery; readonly failed?: string }

type Messages = ReadonlyArray<T.Read>

export type Row = InboxRow & {
  readonly shown: string
  readonly files: ReadonlyArray<typeof T.FilePart.Type>
}

const TYPED_BEFORE = 10_000

export const ROUNDED_UP = 999

const ranByPerson = ({ role, parts }: T.Read) => role === "user" && parts.some(({ type }) => type === "dynamic-tool")

export const inTurns = (messages: Messages, executions: ReadonlyArray<Execution>): Messages => {
  let executionId: number | undefined

  const placed = messages.map((message) => {
    if (ranByPerson(message)) return message
    const { time } = message.metadata

    if (time !== undefined) {
      const early = message.role === "user" ? TYPED_BEFORE : 0
      const begun = executions.filter(({ allocatedAt }) => allocatedAt - early <= time)

      const turn =
        begun.find(({ endedAt }) => (endedAt ?? time) >= time) ??
        begun.findLast(({ endedAt }) => (endedAt ?? time) >= time - ROUNDED_UP)

      executionId = turn?.executionId
    }

    return executionId === undefined ? message : { ...message, metadata: { ...message.metadata, executionId } }
  })

  return placed.map((message, n) => {
    const answer = placed[n + 1]
    const answered = answer?.role === "assistant" ? answer.metadata.executionId : undefined

    if (message.role !== "user" || ranByPerson(message) || answered === undefined) return message

    return { ...message, metadata: { ...message.metadata, executionId: answered } }
  })
}

export const turnOf = (messages: Messages, execution: Execution): Turn => {
  const files = new Map<string, Turn["files"][number]>()
  const commands = { total: 0, failed: 0 }

  const parts = messages.flatMap((message) =>
    message.role === "assistant" && message.metadata.executionId === execution.executionId ? message.parts : [],
  )

  for (const part of parts) {
    if (part.type === "data-vibest-edit") {
      const { path, added, removed } = part.data
      const before = files.get(path) ?? { added: 0, removed: 0 }
      files.set(path, { path, added: added + before.added, removed: removed + before.removed })
    }

    if (part.type === "dynamic-tool" && part.callProviderMetadata.vibest.kind === "command") {
      const { exitCode } = part.callProviderMetadata.vibest
      const stopped = execution.outcome === "interrupted" && exitCode === undefined
      commands.total++

      if (part.state === "output-error" && !stopped) commands.failed++
    }
  }

  return { ...execution, files: [...files.values()], commands }
}

const idleOf = (harness: string, turn: Turn): T.Message | undefined => {
  const { executionId, outcome, failure, allocatedAt, endedAt, files, commands } = turn

  if (outcome === null) return undefined

  return {
    id: `idle:${executionId}`,
    role: "system",
    metadata: { harness, executionId, ...(endedAt !== null && { time: endedAt }) },
    parts: [
      {
        type: "data-vibest-idle",
        data: {
          outcome,
          ...(failure !== null && { error: { message: failure } }),
          allocatedAt,
          endedAt,
          files,
          commands,
        },
      },
    ],
  }
}

export const withIdles = (messages: ReadonlyArray<T.Message>, turns: ReadonlyArray<Turn>, after: ReadonlySet<string>) =>
  messages.flatMap((message) => {
    const turn = turns.find(({ executionId }) => executionId === message.metadata.executionId)
    const idle = turn === undefined || !after.has(message.id) ? undefined : idleOf(message.metadata.harness, turn)

    return idle === undefined ? [message] : [message, idle]
  })

const messageOf = (row: Row): T.Delivered => ({
  messageId: row.id,
  text: row.shown,
  ...(row.sender.type !== "user" && { sender: row.sender }),
  ...(row.files.length > 0 && { files: row.files }),
})

const textOf = (message: T.Read) =>
  message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n")

export const isRootFirstInput = (message: T.Message) =>
  message.role === "user" && textOf(message).endsWith(withTask("", ROOT_FIRST_INPUT))

type Recognise = (message: T.Read, rows: ReadonlyArray<Row>) => ReadonlyArray<Row>

const byText =
  (shownIn: (message: T.Read) => string, formOf: (row: Row) => string): Recognise =>
  (message, rows) => {
    let rest = paragraphs(shownIn(message))

    return rows.filter((row) => {
      const form = paragraphs(formOf(row))
      const place = rest.indexOf(form)

      if (place === -1) return false
      rest = `${rest.slice(0, place)}\n\n\0\n\n${rest.slice(place + form.length)}`

      return true
    })
  }

const RECOGNISED: ReadonlyArray<Recognise> = [
  byText(
    (message) => message.given ?? textOf(message),
    (row) => row.text,
  ),
  byText(textOf, (row) => formatDelivery(detailOf([row]))),
  (message, rows) =>
    [WAKE_LINE, SPILLED].some((line) => `${textOf(message)}\n${message.given ?? ""}`.includes(line)) ? rows : [],
]

export const deliveredIn = (
  messages: Messages,
  handed: ReadonlyMap<number, ReadonlyArray<Row>>,
): ReadonlyArray<T.Message> => {
  const found = new Map<string, ReadonlyArray<Row>>()
  const placed = new Set<Row>()

  for (const recognise of RECOGNISED)
    for (const message of messages) {
      const { executionId } = message.metadata

      if (message.role !== "user" || executionId === undefined || found.has(message.id)) continue
      const steers = handed.get(executionId - 1)?.filter(({ delivery }) => delivery === "steer") ?? []
      const rows = [...steers, ...(handed.get(executionId) ?? [])].filter((row) => !placed.has(row))
      const taken = recognise(message, rows)

      if (taken.length === 0) continue
      found.set(message.id, taken)
      taken.forEach((row) => placed.add(row))
    }

  return messages.map(({ id, role, metadata, parts }) => {
    const delivered = found.get(id)?.map(messageOf)

    return { id, role, metadata: delivered === undefined ? metadata : { ...metadata, delivered }, parts }
  })
}

export const waitingIn = (
  undelivered: ReadonlyArray<Row & { readonly failed: string | null }>,
  messages: ReadonlyArray<T.Message>,
): ReadonlyArray<Waiting> => {
  const shown = new Set(messages.flatMap(({ metadata }) => metadata.delivered?.map(({ messageId }) => messageId) ?? []))

  return undelivered.flatMap((row) =>
    shown.has(row.id) || row.text === ROOT_FIRST_INPUT
      ? []
      : [
          {
            ...messageOf(row),
            ...(row.sender.type === "user" && row.status !== "delivering" && { delivery: row.delivery }),
            ...(row.failed && { failed: row.failed }),
          },
        ],
  )
}
