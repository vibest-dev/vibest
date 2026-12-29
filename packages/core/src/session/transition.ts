import type { Actor, Event } from "@vibest/schema/event"
import { SessionEvent } from "@vibest/schema/session-event"

import type { ExecutionEnd } from "../database/rows.ts"

export const EXECUTION_ENDED = [
  SessionEvent.ExecutionCompleted,
  SessionEvent.ExecutionFailed,
  SessionEvent.ExecutionInterrupted,
  SessionEvent.ExecutionUnresolved,
] as const

export type ExecutionRow = {
  readonly id: number
  readonly process: number | null
  readonly outcome: string | null
  readonly open: boolean
  readonly started: boolean
  readonly typed: string | null
  readonly reply: string | null
  readonly allocatedAt: number
}

export type ProcessRow = {
  readonly id: number
  readonly harness: string
  readonly readyAt: number | null
}

export type Interruption = { readonly execution: number; readonly actor: Actor } | undefined

export type Input =
  | {
      readonly type: "typed"
      readonly text: string | undefined
      readonly at: number
      readonly reporter?: number | undefined
      readonly newTurn?: boolean | undefined
      readonly reopen?: boolean | undefined
    }
  | {
      readonly type: "ended"
      readonly harness: string
      readonly end: ExecutionEnd
      readonly at: number
      readonly execution?: number | undefined
      readonly needsReady: boolean
      readonly reporter?: number | undefined
      readonly interruption: Interruption
    }
  | {
      readonly type: "closed"
      readonly execution: number
      readonly end: ExecutionEnd
      readonly at?: number | undefined
      readonly interruption: Interruption
    }
  | {
      readonly type: "observed"
      readonly needsReady: boolean
      readonly at: number
      readonly confirmWithin: number
      readonly blockedAt: number
    }

type FactOf<D extends Event.Definition> = {
  readonly event: D
  readonly data: Event.Data<D>
  readonly at: number | undefined
}

export type Fact =
  | FactOf<typeof SessionEvent.ExecutionAllocated>
  | FactOf<typeof SessionEvent.ExecutionInputTyped>
  | FactOf<typeof SessionEvent.ExecutionStarted>
  | FactOf<typeof SessionEvent.ExecutionCompleted>
  | FactOf<typeof SessionEvent.ExecutionFailed>
  | FactOf<typeof SessionEvent.ExecutionInterrupted>
  | FactOf<typeof SessionEvent.ExecutionUnresolved>

export type Verdict =
  | { readonly kind: "ignored" }
  | { readonly kind: "unaccepted" }
  | { readonly kind: "unmatched" }
  | { readonly kind: "duplicate"; readonly active: boolean }
  | { readonly kind: "typed"; readonly execution: number }
  | { readonly kind: "ended"; readonly execution: number; readonly current: boolean }
  | {
      readonly kind: "watching"
      readonly due?: { readonly after: number }
    }
  | {
      readonly kind: "expired"
      readonly execution: number
    }

export type Transition = { readonly facts: ReadonlyArray<Fact>; readonly verdict: Verdict }

const nothing = (verdict: Verdict): Transition => ({ facts: [], verdict })

const IGNORED = nothing({ kind: "ignored" })

const confirmed = (outcome: string | null) =>
  outcome === "completed" || outcome === "failed" || outcome === "interrupted"

const finishable = (outcome: string | null) => outcome === null || outcome === "lost" || outcome === "not_started"

const NEW_TURN: ExecutionEnd = { outcome: "interrupted", failure: { message: "a new prompt started before it ended" } }

const endFacts = (
  sessionId: string,
  row: ExecutionRow,
  end: ExecutionEnd,
  at: number | undefined,
  interruption: Interruption,
): ReadonlyArray<Fact> => {
  if (!finishable(row.outcome)) return []
  const executionId = row.id
  const reply = end.reply === undefined ? {} : { reply: end.reply }

  switch (end.outcome) {
    case "completed":
      return [{ event: SessionEvent.ExecutionCompleted, data: { sessionId, executionId, ...reply }, at }]
    case "failed":
      return [
        {
          event: SessionEvent.ExecutionFailed,
          data: { sessionId, executionId, failure: end.failure ?? { message: "failed" }, ...reply },
          at,
        },
      ]
    case "interrupted": {
      const actor = interruption?.execution === executionId ? interruption.actor : undefined

      return [
        {
          event: SessionEvent.ExecutionInterrupted,
          data: {
            sessionId,
            executionId,
            ...(end.failure !== undefined && { reason: end.failure.message }),
            ...reply,
            ...(actor !== undefined && { actor }),
          },
          at,
        },
      ]
    }

    default:
      return [
        {
          event: SessionEvent.ExecutionUnresolved,
          data: {
            sessionId,
            executionId,
            observation: end.outcome,
            ...(end.failure !== undefined && { failure: end.failure }),
            ...reply,
          },
          at,
        },
      ]
  }
}

const typed = (
  sessionId: string,
  rows: ReadonlyArray<ExecutionRow>,
  process: ProcessRow | undefined,
  input: Extract<Input, { type: "typed" }>,
): Transition => {
  if (input.reporter !== undefined && input.reporter !== process?.id) return IGNORED

  if (input.text === "") return IGNORED
  const open = rows.find((row) => row.open)

  if (input.newTurn === true && open?.started === true) {
    const ended = endFacts(sessionId, open, NEW_TURN, input.at, undefined)
    const closed = rows.map((row) => (row.id === open.id ? { ...row, open: false } : row))
    const next = typed(sessionId, closed, process, { ...input, newTurn: false })

    return { ...next, facts: [...ended, ...next.facts] }
  }

  if (input.text === undefined) return personTurn(sessionId, rows, open, process, input.at, input.reopen === true)

  if (open !== undefined)
    return {
      facts: [
        {
          event: SessionEvent.ExecutionInputTyped,
          data: { sessionId, executionId: open.id, typed: input.text },
          at: undefined,
        },
      ],
      verdict: { kind: "typed", execution: open.id },
    }
  const executionId = rows.reduce((max, row) => Math.max(max, row.id), 0) + 1

  return {
    facts: [
      {
        event: SessionEvent.ExecutionAllocated,
        data: {
          sessionId,
          executionId,
          ...(process !== undefined && { processId: process.id }),
          typed: input.text,
        },
        at: input.at,
      },
    ],
    verdict: { kind: "typed", execution: executionId },
  }
}

const personTurn = (
  sessionId: string,
  rows: ReadonlyArray<ExecutionRow>,
  open: ExecutionRow | undefined,
  process: ProcessRow | undefined,
  at: number,
  reopen: boolean,
): Transition => {
  const processId = process === undefined ? {} : { processId: process.id }

  if (open !== undefined)
    return open.started
      ? nothing({ kind: "typed", execution: open.id })
      : {
          facts: [
            { event: SessionEvent.ExecutionStarted, data: { sessionId, executionId: open.id, ...processId }, at },
          ],
          verdict: { kind: "typed", execution: open.id },
        }

  const missed = reopen ? rows.at(-1) : undefined

  if (
    missed !== undefined &&
    process !== undefined &&
    missed.process === process.id &&
    missed.outcome === "not_started" &&
    !missed.started &&
    missed.typed === null
  )
    return {
      facts: [{ event: SessionEvent.ExecutionStarted, data: { sessionId, executionId: missed.id, ...processId }, at }],
      verdict: { kind: "typed", execution: missed.id },
    }

  const executionId = rows.reduce((max, row) => Math.max(max, row.id), 0) + 1
  const data = { sessionId, executionId, ...processId }

  return {
    facts: [
      { event: SessionEvent.ExecutionAllocated, data, at },
      { event: SessionEvent.ExecutionStarted, data, at },
    ],
    verdict: { kind: "typed", execution: executionId },
  }
}

const ended = (
  sessionId: string,
  rows: ReadonlyArray<ExecutionRow>,
  process: ProcessRow | undefined,
  input: Extract<Input, { type: "ended" }>,
): Transition => {
  if (process === undefined || process.harness !== input.harness) return IGNORED

  if (input.needsReady && process.readyAt === null && input.reporter !== process.id) return IGNORED

  if (input.execution === undefined && input.reporter !== undefined && input.reporter !== process.id) return IGNORED

  const settle = (row: ExecutionRow, current: boolean): Transition => ({
    facts: endFacts(sessionId, row, input.end, input.at, input.interruption),
    verdict: { kind: "ended", execution: row.id, current },
  })

  if (input.execution !== undefined) {
    const named = rows.find((row) => row.id === input.execution)

    if (named === undefined) return nothing({ kind: "unaccepted" })

    if (confirmed(named.outcome)) return nothing({ kind: "duplicate", active: rows.some((row) => row.open) })

    return settle(named, named.open)
  }

  const mine = rows.filter((row) => row.process === process.id)
  const active = mine.find((row) => row.open)

  if (active === undefined) {
    const last = mine.at(-1)
    const reply = input.end.reply ?? ""

    if (
      !input.needsReady &&
      last !== undefined &&
      last.outcome === "not_started" &&
      !last.started &&
      last.typed === null &&
      !mine.some((row) => row.id !== last.id && !confirmed(row.outcome) && row.outcome !== "not_started")
    )
      return settle(last, false)

    return last !== undefined &&
      confirmed(last.outcome) &&
      last.outcome === input.end.outcome &&
      reply !== "" &&
      last.reply === reply
      ? nothing({ kind: "duplicate", active: false })
      : nothing({ kind: "unmatched" })
  }

  const reported = active.started || active.typed !== null

  const unresolved = (row: ExecutionRow) =>
    row.id !== active.id && !confirmed(row.outcome) && !(reported && row.outcome === "not_started")

  if (mine.some(unresolved)) return nothing({ kind: "unmatched" })

  if (!reported && input.needsReady) return nothing({ kind: "unaccepted" })

  return settle(active, true)
}

const closed = (
  sessionId: string,
  rows: ReadonlyArray<ExecutionRow>,
  input: Extract<Input, { type: "closed" }>,
): Transition => {
  const open = rows.find((row) => row.open)

  if (open === undefined || open.id !== input.execution) return IGNORED
  const facts = endFacts(sessionId, open, input.end, input.at, input.interruption)

  return facts.length === 0 ? IGNORED : { facts, verdict: { kind: "ended", execution: open.id, current: true } }
}

const observed = (
  rows: ReadonlyArray<ExecutionRow>,
  process: ProcessRow | undefined,
  input: Extract<Input, { type: "observed" }>,
): Transition => {
  const open = rows.find((row) => row.open)
  const readyAt = process?.readyAt ?? null

  if (open === undefined || open.started || open.typed !== null || (input.needsReady && readyAt === null))
    return nothing({ kind: "watching" })
  const left = input.confirmWithin - (input.at - Math.max(open.allocatedAt, readyAt ?? 0, input.blockedAt))

  return nothing(left <= 0 ? { kind: "expired", execution: open.id } : { kind: "watching", due: { after: left } })
}

export const transition = (
  sessionId: string,
  rows: ReadonlyArray<ExecutionRow>,
  process: ProcessRow | undefined,
  input: Input,
): Transition => {
  switch (input.type) {
    case "typed":
      return typed(sessionId, rows, process, input)
    case "ended":
      return ended(sessionId, rows, process, input)
    case "closed":
      return closed(sessionId, rows, input)
    case "observed":
      return observed(rows, process, input)
  }
}
