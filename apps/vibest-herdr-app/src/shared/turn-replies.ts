import type { StoredEvent } from "@vibest/protocol/schemas"
import type { SessionEvent } from "@vibest/schema/session-event"

import { target } from "./vibest-api.ts"

export interface TurnReply {
  readonly id: string
  readonly created: number
  readonly reply: string
}

type TurnEndedEvent =
  | SessionEvent.ExecutionSucceeded
  | SessionEvent.ExecutionFailed
  | SessionEvent.ExecutionInterrupted
  | SessionEvent.ExecutionUnresolved

type TurnEnded = StoredEvent & { readonly data: TurnEndedEvent["data"] }

const TURN_ENDED: ReadonlySet<string> = new Set<TurnEndedEvent["type"]>([
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.execution.unresolved",
])

const isTurnEnded = (event: StoredEvent): event is TurnEnded => TURN_ENDED.has(event.type)

export const turnReplyOf = (event: StoredEvent): TurnReply | null => {
  const reply = isTurnEnded(event) ? (event.data.reply ?? "") : ""

  return reply.trim() === "" ? null : { id: event.eventId, created: event.createdAt, reply }
}

export const repliesPath = (sessionId: string, after: number): string =>
  target("event.subscribe", { query: { sessionId, follow: "true", after: after > 0 ? String(after) : undefined } })

export const addTurnReply = (replies: readonly TurnReply[], next: TurnReply): TurnReply[] =>
  replies.some((r) => r.id === next.id) ? [...replies] : [...replies, next].sort((a, b) => a.created - b.created)

export interface ReplyRun {
  readonly sessionId: string
  readonly run: number
}

export class FollowedReplies {
  replies: readonly TurnReply[] = []
  following: string | null = null
  failed = false
  seq = 0
  run = 0

  follow(sessionId: string | null): ReplyRun | null {
    if (sessionId === this.following) return null

    this.run += 1
    this.following = sessionId
    this.replies = []
    this.failed = false
    this.seq = 0

    return sessionId === null ? null : { sessionId, run: this.run }
  }

  isLive(run: ReplyRun): boolean {
    return run.run === this.run
  }

  take(run: ReplyRun, events: readonly StoredEvent[]): boolean {
    if (!this.isLive(run)) return false

    const found = events.flatMap((event): TurnReply[] => {
      const reply = turnReplyOf(event)

      return reply === null ? [] : [reply]
    })

    const changed = this.failed || found.length > 0

    this.failed = false
    this.seq = events.reduce((seq, event) => Math.max(seq, event.durable.seq), this.seq)
    this.replies = found.reduce(addTurnReply, this.replies)

    return changed
  }

  fail(run: ReplyRun): boolean {
    if (!this.isLive(run) || this.failed) return false

    this.failed = true

    return true
  }
}

export const markRead = (read: readonly string[], ids: readonly string[], loaded: readonly string[]): string[] => {
  const marked = new Set([...read, ...ids])

  return loaded.filter((id) => marked.has(id))
}

export const liveSessionKeys = (
  keys: readonly string[],
  live: ReadonlySet<string>,
  loadedMachines: ReadonlySet<string>,
): string[] => keys.filter((key) => live.has(key) || !loadedMachines.has(key.slice(0, key.lastIndexOf(":"))))

export type FeedRow =
  | { readonly kind: "reply"; readonly reply: TurnReply; readonly read: boolean }
  | { readonly kind: "read"; readonly key: string; readonly replies: readonly TurnReply[]; readonly open: boolean }

export const searchReplies = (replies: readonly TurnReply[], query: string): TurnReply[] => {
  const wanted = query.trim().toLowerCase()

  return wanted === "" ? [...replies] : replies.filter((reply) => reply.reply.toLowerCase().includes(wanted))
}

export const replyLine = (reply: string, query: string): string => {
  const wanted = query.trim().toLowerCase()
  const lines = reply.split("\n").filter((line) => line.trim() !== "")
  const line = (wanted === "" ? undefined : lines.find((each) => each.toLowerCase().includes(wanted))) ?? lines[0] ?? ""

  return line.replaceAll(/[*`#>_]/g, "").trim()
}

const DAY = 24 * 60 * 60_000
const two = (value: number): string => String(value).padStart(2, "0")

export const replyTime = (created: number, now: number): string => {
  const minutes = Math.floor(Math.max(0, now - created) / 60_000)

  if (now - created >= DAY) {
    const at = new Date(created)
    const year = at.getFullYear() === new Date(now).getFullYear() ? "" : `${at.getFullYear()}-`

    return `${year}${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`
  }

  if (minutes < 1) return "now"

  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`
}

export const feedRows = (
  replies: readonly TurnReply[],
  read: ReadonlySet<string>,
  openRuns: ReadonlySet<string>,
): FeedRow[] => {
  const rows: FeedRow[] = []
  let run: TurnReply[] = []

  const flush = (): void => {
    const [first] = run

    if (first !== undefined && run.length === 1) rows.push({ kind: "reply", reply: first, read: true })
    else if (first !== undefined) rows.push({ kind: "read", key: first.id, replies: run, open: openRuns.has(first.id) })

    run = []
  }

  for (const reply of replies) {
    if (read.has(reply.id)) {
      run.push(reply)
    } else {
      flush()
      rows.push({ kind: "reply", reply, read: false })
    }
  }

  flush()

  return rows
}
