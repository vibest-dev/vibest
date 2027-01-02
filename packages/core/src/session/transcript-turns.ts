import type { ExecutionOutcome } from "@vibest/schema/event"
import { formatDelivery, type InboxRow, senderHead } from "@vibest/schema/session"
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
  readonly resent?: number
}

type Messages = ReadonlyArray<T.Read>

export type Row = InboxRow & {
  readonly enqueuedAt: number
  readonly shown: string
  readonly files: ReadonlyArray<typeof T.FilePart.Type>
}

const TYPED_BEFORE = 10_000

export const ROUNDED_UP = 999

const ranByPerson = ({ role, parts }: T.Read) => role === "user" && parts.some(({ type }) => type === "dynamic-tool")

export const inTurns = (
  messages: Messages,
  executions: ReadonlyArray<Execution>,
  handed: ReadonlyMap<number, number> = new Map(),
): Messages => {
  let executionId: number | undefined
  let pinned: number | undefined

  const placed = messages.map((message) => {
    if (ranByPerson(message)) return message
    const { time } = message.metadata

    const turn =
      time === undefined
        ? undefined
        : (() => {
            const early = message.role === "user" ? TYPED_BEFORE : 0
            const begun = executions.filter(({ allocatedAt }) => allocatedAt - early <= time)

            return (
              begun.find(({ endedAt }) => (endedAt ?? time) >= time) ??
              begun.findLast(({ endedAt }) => (endedAt ?? time) >= time - ROUNDED_UP)
            )
          })()

    const delivered = message.messageIds?.map((id) => handed.get(id)).find((id) => id !== undefined)

    if (delivered !== undefined && (turn === undefined || delivered > turn.executionId)) {
      executionId = delivered
      pinned = delivered
    } else if (time !== undefined) {
      if (turn === undefined) {
        executionId = undefined
        pinned = undefined
      } else if (pinned !== undefined && turn.executionId < pinned) {
        executionId = pinned
      } else {
        executionId = turn.executionId
        pinned = undefined
      }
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

const withLines = (sum: T.FileCounts, { added, removed }: T.FileCounts): T.FileCounts =>
  sum.added === undefined || sum.removed === undefined || added === undefined || removed === undefined
    ? { path: sum.path }
    : { path: sum.path, added: sum.added + added, removed: sum.removed + removed }

const factsOf = (messages: Messages, execution: Execution): Pick<T.Idle, "files" | "commands"> => {
  const files = new Map<string, T.FileCounts>()
  const commands = { total: 0, failed: 0 }

  const parts = messages.flatMap((message) =>
    message.role === "assistant" && message.metadata.executionId === execution.executionId ? message.parts : [],
  )

  for (const part of parts) {
    if (part.type === "data-vibest-edit") {
      const { path } = part.data
      files.set(path, withLines(files.get(path) ?? { path, added: 0, removed: 0 }, part.data))
    }

    if (part.type === "dynamic-tool" && part.callProviderMetadata.vibest.kind === "command") {
      if (part.state === "output-denied") continue
      const { exitCode } = part.callProviderMetadata.vibest
      const stopped = execution.outcome === "interrupted" && exitCode === undefined
      commands.total++

      if (part.state === "output-error" && !stopped) commands.failed++
    }
  }

  return { files: [...files.values()], commands }
}

export const withIdles = (
  shown: ReadonlyArray<T.Message>,
  messages: Messages,
  executions: ReadonlyArray<Execution>,
): ReadonlyArray<T.Message> => {
  const lastBy = (execution: Execution) =>
    messages.findLast(({ metadata: { executionId = Infinity } }) => executionId <= execution.executionId)?.id

  const idles = executions.flatMap((execution) => {
    const { executionId, outcome, failure, allocatedAt, endedAt } = execution

    if (outcome === null) return []

    const written = (id: number) => messages.some(({ metadata }) => metadata.executionId === id)
    const next = executions.find((later) => later.executionId > executionId && written(later.executionId))

    const gone =
      !written(executionId) &&
      messages.some(({ metadata }) => (metadata.executionId ?? 0) > executionId) &&
      (outcome !== "failed" || Boolean(next?.resent))

    if (gone) return []

    const data: T.Idle = {
      outcome,
      ...(failure !== null && { error: { message: failure } }),
      allocatedAt,
      endedAt,
      ...factsOf(messages, execution),
    }

    return [{ executionId, data, after: lastBy(execution) }]
  })

  const endOf = (message: T.Message, { executionId, data }: (typeof idles)[number]): T.Message => ({
    id: `idle:${executionId}`,
    role: "system",
    metadata: {
      harness: message.metadata.harness,
      executionId,
      ...(data.endedAt !== null && { time: data.endedAt }),
    },
    parts: [{ type: "data-vibest-idle", data }],
  })

  return shown.flatMap((message) => [
    message,
    ...idles.flatMap((idle) => (idle.after === message.id ? [endOf(message, idle)] : [])),
  ])
}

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

const mask = (text: string, place: number, length: number) =>
  `${text.slice(0, place)}\n\n${"\0".repeat(Math.max(1, length - 4))}\n\n${text.slice(place + length)}`

const locate = (haystack: string, rows: ReadonlyArray<Row>, formOf: (row: Row) => string) => {
  let rest = paragraphs(haystack)
  const found: Array<{ readonly row: Row; readonly place: number }> = []

  for (const row of rows) {
    const form = paragraphs(formOf(row))
    const place = rest.indexOf(form)

    if (place === -1) continue
    found.push({ row, place })
    rest = mask(rest, place, form.length)
  }

  return found.toSorted((a, b) => a.place - b.place)
}

const shownForm = (row: Row) => formatDelivery(detailOf([row]))

const isShortUser = (row: Row) =>
  row.sender.type === "user" &&
  row.text.trim() !== "" &&
  shownForm(row) === `${senderHead(row.sender)}\n${row.text.trim()}`

const byDelivered: Recognise = (message, rows) => {
  const shown = textOf(message)

  if (message.given === undefined) {
    const direct = locate(shown, rows, (row) => row.text)

    return (direct.length > 0 ? direct : locate(shown, rows, shownForm)).map(({ row }) => row)
  }

  if ([WAKE_LINE, SPILLED].some((line) => message.given!.includes(line))) return []

  const fromContext = locate(message.given, rows, (row) => row.text)
  const matched = new Set(fromContext.map(({ row }) => row))
  const shortUsers = rows.filter((row) => !matched.has(row) && isShortUser(row))

  if (shortUsers.length === 0) return fromContext.map(({ row }) => row)

  let rest = paragraphs(shown)
  const fallbackPlace = rest.length
  const placed: Array<{ readonly row: Row; readonly place: number }> = []

  for (const { row } of fromContext) {
    const form = paragraphs(shownForm(row))
    const place = rest.indexOf(form)

    placed.push({ row, place: place === -1 ? fallbackPlace : place })

    if (place !== -1) rest = mask(rest, place, form.length)
  }

  for (const row of shortUsers) {
    const form = paragraphs(shownForm(row))
    const place = rest.indexOf(form)

    if (place === -1) continue
    placed.push({ row, place })
    rest = mask(rest, place, form.length)
  }

  return placed.toSorted((a, b) => a.place - b.place).map(({ row }) => row)
}

const byId: Recognise = ({ messageIds = [] }, rows) => messageIds.flatMap((id) => rows.filter((row) => row.id === id))

const RECOGNISED: ReadonlyArray<Recognise> = [
  byDelivered,
  (message, rows) =>
    [WAKE_LINE, SPILLED].some((line) => `${textOf(message)}\n${message.given ?? ""}`.includes(line)) ? rows : [],
  (_message, rows) => rows.filter(({ sender, text }) => sender.type === "user" && text.startsWith("/")).slice(0, 1),
]

export const deliveredIn = (
  messages: Messages,
  handed: ReadonlyMap<number, ReadonlyArray<Row>>,
): ReadonlyArray<T.Message> => {
  const found = new Map<string, ReadonlyArray<Row>>()
  const placed = new Set<Row>()

  const place = (recognise: Recognise, handedTo: (executionId: number) => ReadonlyArray<Row>) => {
    for (const message of messages) {
      const { executionId, time = Infinity } = message.metadata

      if (message.role !== "user" || executionId === undefined || found.has(message.id)) continue

      const waiting = handedTo(executionId).filter((row) => !placed.has(row) && row.enqueuedAt <= time + ROUNDED_UP)

      const taken = recognise(message, waiting)

      if (taken.length === 0) continue
      found.set(message.id, taken)
      taken.forEach((row) => placed.add(row))
    }
  }

  const handedIn = (executionId: number) => handed.get(executionId) ?? []

  place(byId, (executionId) => [...handedIn(executionId - 1), ...handedIn(executionId)])
  RECOGNISED.forEach((recognise) => place(recognise, handedIn))

  return messages.map(({ id, role, metadata, parts }) => {
    const delivered = found.get(id)?.map(messageOf)

    return { id, role, metadata: delivered === undefined ? metadata : { ...metadata, delivered }, parts }
  })
}
