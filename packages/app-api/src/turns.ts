import type { InboxItem } from "@vibest/schema/inbox-item"
import type { Transcript as Schema } from "@vibest/schema/transcript"

import { contentOf, type StepContent } from "./step-content.ts"

export type ShownActor =
  | { readonly type: "person" }
  | {
      readonly type: "session"
      readonly environmentId: string
      readonly sessionId: string
      readonly title: string
    }
  | { readonly type: "system"; readonly name: string }

export interface Said {
  readonly type: "message"
  readonly id: string
  readonly from: ShownActor
  readonly text: string
  readonly sentAt: number | null
  readonly taken: boolean
}

export interface Place {
  readonly messageId: string
  readonly part: string
}

export interface Attached {
  readonly place: Place | null
  readonly mediaType: string
  readonly name: string
  readonly url: string | null
}

export interface Files {
  readonly type: "files"
  readonly id: string
  readonly mine: boolean
  readonly sent: boolean
  readonly files: readonly Attached[]
}

export type StepState = "running" | "done" | "failed" | "stopped"

export interface Step {
  readonly type: "step"
  readonly id: string
  readonly place: Place
  readonly harness: string
  readonly content: StepContent | null
  readonly size: number
  readonly state: StepState
  readonly kind: Schema.ToolKind
  readonly own: boolean
  readonly title: string
  readonly startedAt: number | null
  readonly endedAt: number | null
  readonly exitCode: number | null
  readonly added: number
  readonly removed: number
  readonly files: readonly Attached[]
  readonly agent: { readonly environmentId: string | null; readonly sessionId: string } | null
}

export type Item =
  | Said
  | Files
  | Step
  | { readonly type: "text"; readonly id: string; readonly text: string }
  | { readonly type: "thought"; readonly id: string }
  | { readonly type: "note"; readonly id: string; readonly text: string }

export type Outcome = "done" | "continued" | "failed" | "stopped"

export interface TurnResult {
  readonly files: number
  readonly added: number
  readonly removed: number
  readonly failed: number
}

export interface Turn {
  readonly id: string
  readonly startedAt: number
  readonly endedAt: number | null
  readonly outcome: Outcome
  readonly failure: string | null
  readonly result: TurnResult
  readonly items: readonly Item[]
}

type Draft = { -readonly [K in Exclude<keyof Turn, "items">]: Turn[K] } & { readonly items: Item[] }

const NOTHING_CHANGED: TurnResult = { files: 0, added: 0, removed: 0, failed: 0 }

const outcomeOf = (outcome: Schema.Idle["outcome"]): Outcome => {
  if (outcome === "completed") return "done"

  return outcome === "interrupted" ? "stopped" : "failed"
}

const begun = ({ id, metadata: { executionId, time = 0 } }: Schema.Message, goesOn: boolean): Draft => ({
  id: executionId === undefined ? id : `turn-${executionId}`,
  startedAt: time,
  endedAt: goesOn ? null : time,
  outcome: "done",
  failure: null,
  result: NOTHING_CHANGED,
  items: [],
})

const sumOf = (counts: ReadonlyArray<number | undefined>): number =>
  counts.includes(undefined) ? 0 : counts.reduce<number>((sum, count = 0) => sum + count, 0)

const known = (first: Schema.Message, idle: Schema.Idle): Draft => ({
  ...begun(first, false),
  startedAt: idle.allocatedAt,
  endedAt: idle.endedAt ?? idle.allocatedAt,
  outcome: outcomeOf(idle.outcome),
  failure: idle.error?.message ?? null,
  result: {
    files: idle.files.length,
    added: sumOf(idle.files.map(({ added }) => added)),
    removed: sumOf(idle.files.map(({ removed }) => removed)),
    failed: idle.commands.failed,
  },
})

const inBrackets = (text: string, from: number): readonly [string, number] | null => {
  if (text[from] !== "(") return null

  let depth = 0

  for (let i = from; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1
    else if (text[i] === ")") depth -= 1

    if (depth === 0) return [text.slice(from + 1, i), i + 1]
  }

  return null
}

const trailingHarness = (text: string, from: number): number => {
  if (text[from] !== " ") return from

  const group = inBrackets(text, from + 1)

  return group !== null && /^[a-z]+$/.test(group[0]) ? group[1] : from
}

export const noticeLine = (text: string): string => {
  const [first = ""] = text.split("\n")
  let out = ""
  let pos = 0

  while (pos < first.length) {
    const match = /ses_\w+ /.exec(first.slice(pos))

    if (match === null) {
      out += first.slice(pos)
      break
    }

    const start = pos + match.index
    const afterId = start + match[0].length
    const title = inBrackets(first, afterId)

    if (title === null) {
      out += first.slice(pos, afterId)
      pos = afterId
      continue
    }

    const end = trailingHarness(first, title[1])
    const next = first[end]

    if (next === undefined || next === " " || next === ":" || next === "," || next === ".") {
      out += first.slice(pos, start) + title[0]
      pos = end
    } else {
      out += first.slice(pos, afterId)
      pos = afterId
    }
  }

  return out
}

export const shownActor = (sender: InboxItem.Info["sender"] | undefined): ShownActor => {
  if (sender === undefined) return { type: "person" }

  switch (sender.type) {
    case "user":
      return { type: "person" }
    case "vibest":
      return { type: "system", name: "Vibest" }
    case "plugin":
      return { type: "system", name: sender.plugin }
    case "unresolved":
      return { type: "system", name: sender.title ?? sender.agent ?? sender.sessionId }
    case "session":
      return {
        type: "session",
        environmentId: sender.environmentId,
        sessionId: sender.sessionId,
        title: sender.title ?? sender.agent ?? "Another agent",
      }
  }
}

const stateOf = (state: Schema.ToolPart["state"], ended: boolean): StepState => {
  switch (state) {
    case "output-available":
      return "done"
    case "output-error":
      return "failed"
    case "input-available":
      return ended ? "stopped" : "running"
  }
}

const stepOf = (part: Schema.ToolPart, { id: messageId, metadata, role }: Schema.Message, ended: boolean): Step => {
  const { harness } = metadata
  const { ref, size, title, kind = "other", startedAt, endedAt, exitCode } = part.callProviderMetadata.vibest

  return {
    type: "step",
    id: part.toolCallId,
    place: { messageId, part: ref },
    harness,
    content: contentOf(harness, part),
    size,
    state: stateOf(part.state, ended),
    kind,
    own: role === "user",
    title: title === "" ? part.toolName : title,
    startedAt: startedAt ?? null,
    endedAt: endedAt ?? null,
    exitCode: exitCode ?? null,
    added: 0,
    removed: 0,
    files: [],
    agent: null,
  }
}

const changeStep = (items: Item[], toolCallId: string | undefined, change: (step: Step) => Partial<Step>) => {
  const at = items.findLastIndex((item) => item.type === "step" && (toolCallId === undefined || item.id === toolCallId))
  const step = items[at]

  if (step?.type === "step") items[at] = { ...step, ...change(step) }
}

export const looks = (item: Item | undefined): item is Step =>
  item?.type === "step" && (item.kind === "read" || item.kind === "search" || item.kind === "web")

const addFile = (items: Item[], id: string, mine: boolean, file: Attached) => {
  const last = items.at(-1)

  if (looks(last) || (last?.type === "files" && last.mine === mine))
    items[items.length - 1] = { ...last, files: [...last.files, file] }
  else items.push({ type: "files", id, mine, sent: mine, files: [file] })
}

const textOf = (parts: readonly Schema.Part[]) =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n")

export const isPicture = ({ mediaType }: Pick<Attached, "mediaType">): boolean => mediaType.startsWith("image/")

const attachedTo =
  (messageId: string) =>
  ({ mediaType, filename, providerMetadata }: Extract<Schema.Part, { readonly type: "file" }>): Attached => ({
    place: { messageId, part: providerMetadata.vibest.ref },
    mediaType,
    name: filename ?? (mediaType.startsWith("image/") ? "Image" : "File"),
    url: null,
  })

const addMessage = ({ items, endedAt }: Draft, message: Schema.Message) => {
  const { delivered, time } = message.metadata
  const mine = message.role === "user"
  const attached = attachedTo(message.id)
  const sentAt = time ?? null
  const own = mine && delivered === undefined ? textOf(message.parts) : ""

  if (own !== "")
    items.push({ type: "message", id: message.id, from: { type: "person" }, text: own, sentAt, taken: true })

  for (const { messageId, sender, text, files = [] } of delivered ?? []) {
    const id = `message-${messageId}`
    const from = shownActor(sender)

    if (text !== "") items.push({ type: "message", id, from, text, sentAt, taken: true })

    if (files.length > 0)
      items.push({
        type: "files",
        id: `${id}/files`,
        mine: from.type === "person",
        sent: true,
        files: files.map(attached),
      })
  }

  for (const [n, part] of message.parts.entries()) {
    const id = `${message.id}/${n}`

    switch (part.type) {
      case "text":
        if (!mine) items.push({ type: "text", id, text: part.text })

        break
      case "reasoning":
        items.push({ type: "thought", id })

        break

      case "dynamic-tool":
        items.push(stepOf(part, message, endedAt !== null))

        break
      case "file":
        addFile(items, id, mine, attached(part))

        break
      case "data-vibest-notice":
        items.push({ type: "note", id, text: part.data.text })

        break
      case "data-vibest-edit": {
        const { toolCallId, added = 0, removed = 0 } = part.data

        changeStep(items, toolCallId, (step) => ({ added: step.added + added, removed: step.removed + removed }))

        break
      }

      case "data-vibest-session": {
        const { environmentId, sessionId, title } = part.data

        changeStep(items, undefined, (step) => ({
          kind: "agent",
          title: title ?? step.title,
          agent: { environmentId, sessionId },
        }))
      }
    }
  }
}

const stoppedStep = (items: Item[]) => {
  const at = items.findLastIndex((item) => item.type === "step" && !item.own)
  const step = items[at]

  if (step?.type === "step" && step.state === "failed" && step.exitCode === null)
    items[at] = { ...step, state: "stopped" }
}

const byAgent = (item: Item) => item.type !== "message" && !(item.type === "files" && item.sent)

const partsOf = (turn: Turn): readonly Turn[] => {
  const parts = [{ id: turn.id, startedAt: turn.startedAt, items: new Array<Item>() }]

  for (const item of turn.items) {
    const { startedAt, items } = parts.at(-1)!

    if (item.type === "message" && item.from.type === "person" && items.some(byAgent))
      parts.push({ id: `${turn.id}/${item.id}`, startedAt: item.sentAt ?? startedAt, items: [item] })
    else items.push(item)
  }

  const last = turn.endedAt === null ? parts.length - 1 : parts.findLastIndex(({ items }) => items.some(byAgent))

  return parts.map((part, at) =>
    at === last || parts.length === 1
      ? { ...turn, ...part }
      : {
          ...part,
          endedAt: parts[at + 1]?.startedAt ?? turn.endedAt,
          outcome: "continued",
          failure: null,
          result: NOTHING_CHANGED,
        },
  )
}

const idlesIn = (messages: readonly Schema.Message[]) =>
  new Map(
    messages.flatMap(({ metadata: { executionId }, parts }) =>
      parts.flatMap((part) => (part.type === "data-vibest-idle" ? [[executionId, part.data] as const] : [])),
    ),
  )

export const turnsOf = (messages: readonly Schema.Message[], works: boolean): readonly Turn[] => {
  const idles = idlesIn(messages)
  const newest = messages.at(-1)?.metadata.executionId
  const turns: Draft[] = []
  let current: number | undefined

  for (const message of messages) {
    const { executionId, time = 0 } = message.metadata
    const last = turns.at(-1)
    const goesOn = executionId === current && (executionId !== undefined || message.role === "assistant")
    const idle = idles.get(executionId)
    const first = () => begun(message, executionId !== undefined && executionId === newest)
    const turn = last !== undefined && goesOn ? last : idle === undefined ? first() : known(message, idle)

    if (turn !== last) turns.push(turn)

    if (turn.endedAt !== null && !idle?.endedAt) turn.endedAt = Math.max(turn.endedAt, time)
    addMessage(turn, message)
    current = executionId
  }

  for (const { outcome, items } of turns) if (outcome === "stopped") stoppedStep(items)

  const last = turns.at(-1)

  if (last === undefined || !works || newest !== undefined) return turns.flatMap(partsOf)

  return [
    ...turns.slice(0, -1).flatMap(partsOf),
    ...partsOf({
      ...last,
      endedAt: null,
      items: last.items.map((item) =>
        item.type === "step" && item.state === "stopped" ? { ...item, state: "running" } : item,
      ),
    }),
  ]
}
