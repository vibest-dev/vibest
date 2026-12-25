import type { Transcript as Schema } from "@vibest/schema/transcript"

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

export interface Attached {
  readonly ref: string | null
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
  readonly ref: string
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
  | { readonly type: "thought"; readonly id: string; readonly ref: string | null }
  | { readonly type: "note"; readonly id: string; readonly text: string }

export type Outcome = "done" | "continued" | "failed" | "stopped"

export interface TurnResult {
  readonly files: number
  readonly added: number
  readonly removed: number
  readonly commands: number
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

const NOTHING_CHANGED: TurnResult = { files: 0, added: 0, removed: 0, commands: 0, failed: 0 }

const outcomeOf = (outcome: Schema.Turn["outcome"]): Outcome => {
  if (outcome === null || outcome === "completed") return "done"

  return outcome === "interrupted" ? "stopped" : "failed"
}

const known = (turn: Schema.Turn): Draft => ({
  id: `turn-${turn.executionId}`,
  startedAt: turn.allocatedAt,
  endedAt: turn.endedAt,
  outcome: outcomeOf(turn.outcome),
  failure: turn.failure,
  result: {
    files: turn.files.length,
    added: turn.files.reduce((sum, file) => sum + file.added, 0),
    removed: turn.files.reduce((sum, file) => sum + file.removed, 0),
    commands: turn.commands.total,
    failed: turn.commands.failed,
  },
  items: [],
})

const unknown = ({ id, metadata: { time = 0 } }: Schema.Message): Draft => ({
  id,
  startedAt: time,
  endedAt: time,
  outcome: "done",
  failure: null,
  result: NOTHING_CHANGED,
  items: [],
})

export const shownActor = (sender: Schema.InboxMessage["sender"]): ShownActor => {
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

const TOOL_NAMES = new Map([
  ["AskUserQuestion", "Question"],
  ["ExitPlanMode", "Plan"],
])

export const toolLabel = (tool: string): string => {
  const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? []

  return TOOL_NAMES.get(tool) ?? (server === undefined ? tool : `${server}: ${name}`.replaceAll("_", " "))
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

const stepOf = (part: Schema.ToolPart, ended: boolean, own: boolean): Step => {
  const { ref, size, title, kind = "other", startedAt, endedAt, exitCode } = part.callProviderMetadata.vibest

  return {
    type: "step",
    id: part.toolCallId,
    ref,
    size,
    state: stateOf(part.state, ended),
    kind,
    own,
    title: title === "" ? toolLabel(part.toolName) : title,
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

export const attachedOf = ({
  mediaType,
  filename,
  providerMetadata,
}: Extract<Schema.Part, { readonly type: "file" }>): Attached => ({
  ref: providerMetadata.vibest.ref,
  mediaType,
  name: filename ?? (mediaType.startsWith("image/") ? "Picture" : "File"),
  url: null,
})

const addMessage = ({ items, endedAt }: Draft, message: Schema.Message) => {
  const { delivered, time } = message.metadata
  const mine = message.role === "user"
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
        files: files.map(attachedOf),
      })
  }

  for (const [n, part] of message.parts.entries()) {
    const id = `${message.id}/${n}`

    switch (part.type) {
      case "text":
        if (!mine) items.push({ type: "text", id, text: part.text })

        break
      case "reasoning": {
        const { ref, size } = part.providerMetadata.vibest

        items.push({ type: "thought", id, ref: size === 0 ? null : ref })

        break
      }

      case "dynamic-tool":
        items.push(stepOf(part, endedAt !== null, mine))

        break
      case "file":
        addFile(items, id, mine, attachedOf(part))

        break
      case "data-vibest-notice":
        items.push({ type: "note", id, text: part.data.text })

        break
      case "data-vibest-edit": {
        const { toolCallId, added, removed } = part.data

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

export const turnsOf = (
  messages: readonly Schema.Message[],
  facts: readonly Schema.Turn[],
  works: boolean,
): readonly Turn[] => {
  const byExecution = new Map(facts.map((turn) => [turn.executionId, turn]))
  const turns: Draft[] = []
  let current: number | undefined

  for (const message of messages) {
    const { executionId, time = 0 } = message.metadata
    const last = turns.at(-1)
    const goesOn = executionId === current && (executionId !== undefined || message.role === "assistant")
    const fact = executionId === undefined ? undefined : byExecution.get(executionId)
    const turn = last !== undefined && goesOn ? last : fact === undefined ? unknown(message) : known(fact)

    if (turn !== last) turns.push(turn)

    if (executionId === undefined && turn.endedAt !== null) turn.endedAt = Math.max(turn.endedAt, time)
    addMessage(turn, message)
    current = executionId
  }

  for (const { outcome, items } of turns) if (outcome === "stopped") stoppedStep(items)

  const last = turns.at(-1)

  if (last === undefined || !works || (current !== undefined && byExecution.has(current))) return turns.flatMap(partsOf)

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
