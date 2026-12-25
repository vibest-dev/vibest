import type { Request } from "@vibest/schema/request"
import type { AgentStatus } from "@vibest/schema/session"

import type { Item, Step, Turn, TurnResult } from "./turns.ts"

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
  | { readonly type: "now"; readonly doing: Doing }

export interface Row {
  readonly key: string
  readonly inside: boolean
  readonly line: Line
}

export const duration = (milliseconds: number): string => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]

  if (hours > 0) return `${hours}h ${minutes}m`

  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`
}

export const count = (many: number, one: string, more = `${one}s`): string => `${many} ${many === 1 ? one : more}`

export const workedKey = (turn: Turn): string => `${turn.id}/worked`

const looks = (item: Item | undefined): item is Step =>
  item?.type === "step" &&
  (item.kind === "read" || item.kind === "search" || item.kind === "web") &&
  (item.state === "done" || item.state === "running")

const groupEnd = (items: readonly Item[], from: number) => {
  let end = from
  let found = 0

  for (let at = from; at < items.length; at += 1) {
    if (looks(items[at])) {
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

const tookOf = ({ outcome }: Turn, took: string, says: boolean) => {
  if (outcome === "failed") return `Failed after ${took}`

  if (outcome === "stopped") return `Stopped after ${took}`

  return says ? took : null
}

export const turnRows = (turn: Turn, open: ReadonlySet<string>): readonly Row[] => {
  const { items, endedAt, startedAt, result } = turn
  const answerAt = items.findLastIndex(({ type }) => type === "text")
  const answer = items[answerAt]
  const steps = items.filter(({ type }) => type === "step").length
  const took = endedAt === null ? null : duration(endedAt - startedAt)
  const worked = workedKey(turn)
  const folds = took !== null && steps > 0
  const rows: Row[] = []

  const belongs = (item: Item, at: number) =>
    item.type === "step" || item.type === "thought" || (item.type === "text" && at !== answerAt)

  const firstFolded = folds ? items.findIndex(belongs) : -1

  for (let at = 0; at < items.length;) {
    const item = items[at]!

    if (at === firstFolded)
      rows.push({
        key: worked,
        inside: false,
        line: { type: "worked", title: `Worked for ${took} · ${count(steps, "step")}` },
      })

    if (folds && belongs(item, at) && !open.has(worked)) {
      at += 1
      continue
    }

    const end = groupEnd(items, at)
    const together = items.slice(at, Math.max(end, at + 1))
    const group = `${item.id}/group`

    if (end > at) {
      const looked = together.filter(looks)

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
          line: { type: "item" as const, item: each, latest: took === null && each === items.at(-1) },
        })),
      )

    at += together.length
  }

  if (turn.failure !== null)
    rows.push({ key: `${turn.id}/failed`, inside: false, line: { type: "failed", why: turn.failure } })

  if (took === null) return rows

  const says = tookOf(turn, took, steps === 0 && answer !== undefined)

  if (says !== null || answer !== undefined || result.files + result.commands > 0)
    rows.push({
      key: `${turn.id}/end`,
      inside: false,
      line: { type: "ended", took: says, result, answer: answer?.type === "text" ? answer.text : null },
    })

  return rows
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
