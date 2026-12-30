import type { AgentStatus } from "@vibest/schema/session"

import { type Attached, isPicture, type Item, looks, type Step, type Turn, type TurnResult } from "./turns.ts"

export type Doing =
  | { readonly type: "works"; readonly since: number | null }
  | { readonly type: "asks" }
  | { readonly type: "terminal" }

export type Line =
  | { readonly type: "item"; readonly item: Item; readonly latest: boolean }
  | { readonly type: "group"; readonly title: string; readonly running: boolean }
  | {
      readonly type: "worked"
      readonly went: string | null
      readonly steps: string
      readonly answers: string
    }
  | { readonly type: "pictures"; readonly folds: readonly string[]; readonly files: readonly Attached[] }
  | { readonly type: "failed"; readonly why: string }
  | {
      readonly type: "ended"
      readonly took: string | null
      readonly result: TurnResult
      readonly answer: string | null
    }
  | { readonly type: "publish" }
  | { readonly type: "now"; readonly since: number | null }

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

const BROKE_OFF: Readonly<Record<Turn["outcome"], string | null>> = {
  done: null,
  continued: null,
  failed: "Failed",
  stopped: "Stopped",
}

const wentOf = ({ outcome }: Turn, took: string | null) =>
  [BROKE_OFF[outcome], took].filter((part) => part !== null).join(" after ") || null

const isWork = (item: Item): item is Step => item.type === "step" && !item.own

const answersOf = ({ state, content }: Step): readonly string[] =>
  state === "done" && content?.type === "answers"
    ? content.answers.flatMap(({ answer }) => (answer === "" ? [] : [answer]))
    : []

const groupKey = ({ id }: Item) => `${id}/group`

const SENT_REF = /^file:(\d+\/[^/]+)$/

const SENT_READ = /(?:^|\/)projects\/[^/]+\/sessions\/([^/]+)\/files\/(\d+\/[^/]+)$/

const sentPicturesIn = (items: readonly Item[]): ReadonlySet<string> =>
  new Set(
    items.flatMap((item) =>
      item.type === "files" && item.mine && item.sent
        ? item.files.flatMap((file) => {
            const ref = isPicture(file) ? SENT_REF.exec(file.place?.part ?? "")?.[1] : undefined

            return ref === undefined ? [] : [ref]
          })
        : [],
    ),
  )

const readsSentPicture = (item: Item, sent: ReadonlySet<string>, sessionId?: string): boolean => {
  if (item.type !== "step" || item.kind !== "read" || sent.size === 0) return false
  const match = SENT_READ.exec(item.title.replaceAll("\\", "/"))

  return match !== null && (sessionId === undefined || match[1] === sessionId) && sent.has(match[2]!)
}

const picturesUnder = (
  fold: string,
  items: readonly Item[],
  sent: ReadonlySet<string>,
  sessionId?: string,
): readonly Row[] => {
  const files = items.flatMap((item) => {
    if (readsSentPicture(item, sent, sessionId)) return []

    return item.type === "step" || item.type === "files" ? item.files.filter(isPicture) : []
  })

  const folds = [fold, ...items.map(groupKey)]

  return files.length === 0
    ? []
    : [{ key: `${fold}/pictures`, inside: false, line: { type: "pictures", folds, files } }]
}

const isNote = ({ line }: Row) => line.type === "item" && line.item.type === "note"

export const turnRows = (turn: Turn, open: ReadonlySet<string>, sessionId?: string): readonly Row[] => {
  const { items, endedAt, startedAt, result, outcome } = turn
  const sent = sentPicturesIn(items)
  const over = endedAt !== null
  const steps = items.filter(isWork)
  const lastText = items.findLastIndex(({ type }) => type === "text")
  const afterWork = items.findLastIndex(isWork) + 1
  const lastWords = outcome === "done" ? lastText : items.length
  const answerFrom = lastText >= afterWork ? afterWork : lastWords

  const answer = items
    .slice(Math.max(answerFrom, 0))
    .flatMap((item) => (item.type === "text" ? [item.text] : []))
    .join("\n\n")

  const filesAt = items.findLastIndex((item) => item.type === "files" && !item.sent)
  const took = over && endedAt - startedAt >= WORTH_SAYING ? duration(endedAt - startedAt) : null
  const worked = workedKey(turn)
  const folds = over && steps.length > 0
  const rows: Row[] = []

  const belongs = (item: Item, at: number) => {
    switch (item.type) {
      case "step":
        return !item.own
      case "thought":
        return true
      case "text":
        return at < answerFrom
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
        line: {
          type: "worked",
          went: wentOf(turn, took),
          steps: count(steps.length, "step"),
          answers: steps.flatMap(answersOf).join(", "),
        },
      })

    if (at === firstFolded && !open.has(worked))
      rows.push(...picturesUnder(worked, items.filter(belongs), sent, sessionId))

    if (folds && belongs(item, at) && !open.has(worked)) {
      at += 1
      continue
    }

    const end = groupEnd(items, at)
    const together = items.slice(at, Math.max(end, at + 1))
    const group = groupKey(item)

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

      if (!open.has(group)) rows.push(...picturesUnder(group, together, sent, sessionId))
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
  const nothingToSay = well ? answer === "" : turn.failure !== null && took === null
  const says = folds || nothingToSay ? null : wentOf(turn, took)

  if (over && (says !== null || answer !== "" || result.files > 0))
    rows.push({
      key: `${turn.id}/end`,
      inside: false,
      line: { type: "ended", took: says, result, answer: answer === "" ? null : answer },
    })

  return [...rows, ...notes]
}

export const doingOf = (
  status: AgentStatus,
  turns: readonly Turn[],
  asks: readonly unknown[] | undefined,
): Doing | null => {
  if (status === "working") return { type: "works", since: turns.at(-1)?.startedAt ?? null }

  if (status !== "blocked" || asks === undefined) return null

  return { type: asks.length > 0 ? "asks" : "terminal" }
}
