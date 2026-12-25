import type { Request } from "@vibest/schema/request"
import type { AgentStatus } from "@vibest/schema/session"

import { type Item, looks, type Step, type Turn, type TurnResult } from "./turns.ts"

export type Doing =
  | { readonly type: "works"; readonly since: number | null }
  | { readonly type: "asks" }
  | { readonly type: "terminal" }

export type Line =
  | { readonly type: "item"; readonly item: Item; readonly latest: boolean }
  | { readonly type: "group"; readonly title: string; readonly running: boolean }
  | { readonly type: "worked"; readonly title: string }
  | { readonly type: "failed"; readonly why: string }
  | {
      readonly type: "ended"
      readonly took: string | null
      readonly result: TurnResult
      readonly answer: string | null
    }
  | { readonly type: "publish" }
  | { readonly type: "now"; readonly doing: Doing }

export interface Row {
  readonly key: string
  readonly inside: boolean
  readonly line: Line
}

export const WORTH_SAYING = 1000

export const duration = (milliseconds: number): string => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]

  if (hours > 0) return `${hours}h ${minutes}m`

  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`
}

export const count = (many: number, one: string, more = `${one}s`): string => `${many} ${many === 1 ? one : more}`

export const workedKey = (turn: Turn): string => `${turn.id}/worked`

const lookedWell = (item: Item | undefined): item is Step =>
  looks(item) && (item.state === "done" || item.state === "running")

const groupEnd = (items: readonly Item[], from: number) => {
  let end = from
  let found = 0

  for (let at = from; at < items.length; at += 1) {
    if (lookedWell(items[at])) {
      found += 1
      end = at + 1
    } else if (at === from || items[at]?.type !== "thought") break
  }

  return found > 1 ? end : from
}

const groupTitle = (steps: readonly Step[]) => {
  const files = new Set(steps.flatMap(({ kind, title }) => (kind === "read" ? [title] : []))).size
  const searches = steps.filter(({ kind }) => kind === "search").length
  const pages = steps.filter(({ kind }) => kind === "web").length

  const title = [
    files > 0 && `read ${count(files, "file")}`,
    searches > 0 && `searched ${count(searches, "time")}`,
    pages > 0 && `opened ${count(pages, "page")}`,
  ]
    .filter(Boolean)
    .join(", ")

  return title.charAt(0).toUpperCase() + title.slice(1)
}

const WENT: Readonly<Record<Turn["outcome"], readonly [string, string]>> = {
  done: ["Worked", "for"],
  continued: ["Worked", "for"],
  failed: ["Failed", "after"],
  stopped: ["Stopped", "after"],
}

const wentOf = ({ outcome }: Turn, took: string | null) => {
  const [word, link] = WENT[outcome]

  return took === null ? word : `${word} ${link} ${took}`
}

const isWork = (item: Item) => item.type === "step" && !item.own

const isNote = ({ line }: Row) => line.type === "item" && line.item.type === "note"

export const turnRows = (turn: Turn, open: ReadonlySet<string>): readonly Row[] => {
  const { items, endedAt, startedAt, result, outcome } = turn
  const over = endedAt !== null
  const steps = items.filter(isWork).length
  const lastText = items.findLastIndex(({ type }) => type === "text")
  const answerAt = outcome === "done" || lastText > items.findLastIndex(isWork) ? lastText : -1
  const answer = items[answerAt]
  const filesAt = items.findLastIndex((item) => item.type === "files" && !item.sent)
  const took = over && endedAt - startedAt >= WORTH_SAYING ? duration(endedAt - startedAt) : null
  const worked = workedKey(turn)
  const folds = over && steps > 0
  const rows: Row[] = []

  const belongs = (item: Item, at: number) => {
    switch (item.type) {
      case "step":
        return !item.own
      case "thought":
        return true
      case "text":
        return at !== answerAt
      case "files":
        return !item.sent && at !== filesAt
      case "message":
      case "note":
        return false
    }
  }

  const firstFolded = folds ? items.findIndex(belongs) : -1

  for (let at = 0; at < items.length;) {
    const item = items[at]!

    if (at === firstFolded)
      rows.push({
        key: worked,
        inside: false,
        line: { type: "worked", title: `${wentOf(turn, took)} · ${count(steps, "step")}` },
      })

    if (folds && belongs(item, at) && !open.has(worked)) {
      at += 1
      continue
    }

    const end = groupEnd(items, at)
    const together = items.slice(at, Math.max(end, at + 1))
    const group = `${item.id}/group`

    if (end > at) {
      const looked = together.filter(lookedWell)

      rows.push({
        key: group,
        inside: false,
        line: {
          type: "group",
          title: groupTitle(looked),
          running: looked.some(({ state }) => state === "running"),
        },
      })
    }

    if (end === at || open.has(group))
      rows.push(
        ...together.map((each) => ({
          key: each.id,
          inside: end > at,
          line: { type: "item" as const, item: each, latest: !over && each === items.at(-1) },
        })),
      )

    at += together.length
  }

  const notes = rows.splice(rows.findLastIndex((row) => !isNote(row)) + 1)

  if (turn.failure !== null)
    rows.push({ key: `${turn.id}/failed`, inside: false, line: { type: "failed", why: turn.failure } })

  const well = outcome === "done" || outcome === "continued"
  const alone = well ? took : wentOf(turn, took)
  const says = folds || (well && answer === undefined) ? null : alone

  if (over && (says !== null || answer !== undefined || result.files > 0))
    rows.push({
      key: `${turn.id}/end`,
      inside: false,
      line: { type: "ended", took: says, result, answer: answer?.type === "text" ? answer.text : null },
    })

  return [...rows, ...notes]
}

export const doingOf = (
  status: AgentStatus,
  turns: readonly Turn[],
  requests: readonly Request.Info[] | undefined,
): Doing | null => {
  if (status === "working") return { type: "works", since: turns.at(-1)?.startedAt ?? null }

  if (status !== "blocked" || requests === undefined) return null

  return { type: requests.length > 0 ? "asks" : "terminal" }
}
