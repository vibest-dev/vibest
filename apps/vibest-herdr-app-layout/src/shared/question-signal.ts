import { run, setShared, shared } from "herdr"

import { findNode, QUESTION_CARD } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { SIGNAL } from "./view-state-slots.ts"

export interface QuestionSignal {
  readonly open: Readonly<Record<string, string | null>>
  readonly closed: Readonly<Record<string, string | null>>
}

const EMPTY_SIGNAL: QuestionSignal = { open: {}, closed: {} }

export const readQuestionSignal = (): QuestionSignal => {
  const raw = shared(SIGNAL.questionState)

  if (!raw || Array.isArray(raw)) return EMPTY_SIGNAL

  try {
    const parsed: Partial<QuestionSignal> = JSON.parse(String(raw))

    return {
      open: parsed.open ?? {},
      closed: parsed.closed ?? {},
    }
  } catch {
    return EMPTY_SIGNAL
  }
}

const writeQuestionSignal = (next: QuestionSignal): void => {
  const serialized = JSON.stringify(next)

  if (shared(SIGNAL.questionState) === serialized) return

  setShared(SIGNAL.questionState, serialized)
}

export const projectQuestionKey = (projectKey: string): string | null => readQuestionSignal().open[projectKey] ?? null

export const projectClosedKey = (projectKey: string): string | null => readQuestionSignal().closed[projectKey] ?? null

export const selectProjectQuestion = (projectKey: string, key: string): void => {
  const current = readQuestionSignal()

  if (current.open[projectKey] !== key) {
    writeQuestionSignal({
      open: { ...current.open, [projectKey]: key },
      closed: current.closed,
    })
  }

  syncQuestionCardVisible(true)
}

export const toggleProjectQuestion = (projectKey: string, key: string): void => {
  const current = readQuestionSignal()
  const nextKey = current.open[projectKey] === key ? null : key

  writeQuestionSignal({
    open: { ...current.open, [projectKey]: nextKey },
    closed: nextKey === null ? { ...current.closed, [projectKey]: null } : current.closed,
  })
  syncQuestionCardVisible(nextKey !== null)
}

export const putAwayProjectQuestion = (projectKey: string): void => {
  const current = readQuestionSignal()

  if ((current.open[projectKey] ?? null) !== null || (current.closed[projectKey] ?? null) !== null) {
    writeQuestionSignal({
      open: { ...current.open, [projectKey]: null },
      closed: { ...current.closed, [projectKey]: null },
    })
  }

  syncQuestionCardVisible(false)
}

export const setProjectClosedKey = (projectKey: string, key: string | null): void => {
  const current = readQuestionSignal()

  if ((current.closed[projectKey] ?? null) === key) return

  writeQuestionSignal({
    open: current.open,
    closed: { ...current.closed, [projectKey]: key },
  })
}

export const syncQuestionCardVisible = (visible: boolean): void => {
  const node = findNode(liveLayout(), QUESTION_CARD)

  if (!node) return

  if (Boolean(node.hidden) === visible) run(visible ? "layout.show" : "layout.hide", { id: QUESTION_CARD })
}

export const resizeQuestionCard = (weight: number): void => {
  run("layout.resize", { id: QUESTION_CARD, weight })
}
