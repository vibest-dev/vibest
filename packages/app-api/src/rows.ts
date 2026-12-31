import type { AgentStatus } from "@vibest/schema/session"

import { type Attached, isPicture, type Item, looks, type Step, type Turn, type TurnResult } from "./turns.ts"
import type { Writing } from "./writing.ts"

export type Work =
  | { readonly type: "any" }
  | { readonly type: "thinking" }
  | { readonly type: "step"; readonly title: string }

export type Doing =
  | { readonly type: "works"; readonly since: number | null; readonly work: Work }
  | { readonly type: "asks" }
  | { readonly type: "terminal" }

export type Line =
  | { readonly type: "item"; readonly item: Item }
  | { readonly type: "group"; readonly title: string; readonly looks: boolean }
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
  | { readonly type: "now"; readonly since: number | null; readonly work: Work }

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

const waits = ({ state, content }: Step): boolean =>
  state === "running" && (content?.type === "answers" || content?.type === "plan")

const runningStep = (item: Item | undefined): item is Step => item?.type === "step" && !item.own && !waits(item)

const stepRun = (items: readonly Item[], from: number, min: number, matches: (item: Item | undefined) => boolean) => {
  let end = from
  let found = 0

  for (let at = from; at < items.length; at += 1) {
    if (matches(items[at])) {
      found += 1
      end = at + 1
    } else if (at === from || items[at]?.type !== "thought") break
  }

  return found >= min ? end : from
}

const stepsTitle = (items: readonly Item[]) => {
  const steps = items.filter(runningStep)
  const failed = steps.filter(({ state }) => state === "failed").length
  const words = count(steps.length, "step")

  return failed === 0 ? words : `${words}, ${failed} failed`
}

const firstLine = (words: string): string =>
  words
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "") ?? ""

export const runningWork = (turn: Turn): Work => {
  if (turn.endedAt !== null) return { type: "any" }

  const step = turn.items.findLast((item): item is Step => runningStep(item) && item.state === "running")

  if (step !== undefined) {
    const title = firstLine(step.title)

    return title === "" ? { type: "any" } : { type: "step", title }
  }

  const last = turn.items.findLast((item) => !(item.type === "message" && !item.taken))

  return last?.type === "thought" ? { type: "thinking" } : { type: "any" }
}

const lookedWell = (item: Item | undefined): item is Step =>
  looks(item) && (item.state === "done" || item.state === "running")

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

export const carriedOpen = (
  turns: readonly Turn[],
  endedIds: readonly string[],
  runningGroups: ReadonlyMap<string, ReadonlyMap<string, string>>,
  open: ReadonlySet<string>,
): ReadonlySet<string> | null => {
  let next: Set<string> | null = null

  for (const turnId of endedIds) {
    const prev = runningGroups.get(turnId)

    if (prev === undefined) continue
    const openedSteps = new Set<string>()

    for (const [stepId, group] of prev) if (open.has(group)) openedSteps.add(stepId)

    if (openedSteps.size === 0) continue

    const turn = turns.find(({ id }) => id === turnId)

    if (turn === undefined) continue
    next ??= new Set(open)
    next.add(workedKey(turn))

    for (let at = 0; at < turn.items.length;) {
      const end = stepRun(turn.items, at, 2, lookedWell)

      if (end > at && openedSteps.has(turn.items[at]!.id)) next.add(groupKey(turn.items[at]!))
      at = Math.max(end, at + 1)
    }
  }

  return next
}

export const turnRows = (
  turn: Turn,
  open: ReadonlySet<string>,
  sessionId?: string,
  onGroup?: (stepId: string, groupKey: string) => void,
): readonly Row[] => {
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

    if (!over && item.type === "thought") {
      at += 1
      continue
    }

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

    const end = over ? stepRun(items, at, 2, lookedWell) : stepRun(items, at, 1, runningStep)
    const together = items.slice(at, Math.max(end, at + 1))
    const group = groupKey(item)

    if (end > at) {
      if (onGroup !== undefined) for (const each of together) if (each.type === "step") onGroup(each.id, group)

      const title = over ? groupTitle(together.filter(lookedWell)) : stepsTitle(together)

      rows.push({
        key: group,
        inside: false,
        line: {
          type: "group",
          title,
          looks: over,
        },
      })

      if (!open.has(group)) rows.push(...picturesUnder(group, together, sent, sessionId))
    }

    if (end === at || open.has(group))
      rows.push(
        ...together
          .filter((each) => over || each.type !== "thought")
          .map((each) => ({
            key: each.id,
            inside: end > at,
            line: { type: "item" as const, item: each },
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

const workOf = (turns: readonly Turn[], writing: Writing): Work => {
  const active = writing.findLast(({ way }) => way === "goes on")

  if (active !== undefined) return active.type === "thought" ? { type: "thinking" } : { type: "any" }

  const running = turns.findLast(({ endedAt }) => endedAt === null)

  return running === undefined ? { type: "any" } : runningWork(running)
}

export const doingOf = (
  status: AgentStatus,
  turns: readonly Turn[],
  asks: readonly unknown[] | undefined,
  writing: Writing = [],
): Doing | null => {
  if (status === "working") {
    const running = turns.findLast(({ endedAt }) => endedAt === null)

    return { type: "works", since: (running ?? turns.at(-1))?.startedAt ?? null, work: workOf(turns, writing) }
  }

  if (status !== "blocked" || asks === undefined) return null

  return { type: asks.length > 0 ? "asks" : "terminal" }
}
