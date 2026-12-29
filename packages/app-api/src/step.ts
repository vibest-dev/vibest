import { duration, WORTH_SAYING } from "./rows.ts"
import type { Step } from "./turns.ts"

export interface StepWords {
  readonly verb: string
  readonly object: string
  readonly folder: string
  readonly code: boolean
}

const named = (path: string) => {
  const at = path.lastIndexOf("/")

  return { object: path.slice(at + 1), folder: path.slice(0, Math.max(0, at)) }
}

export const wordsOf = ({ kind, title }: Step): StepWords => {
  switch (kind) {
    case "command":
      return { verb: "", object: title, folder: "", code: true }
    case "edit":
      return { verb: "", ...named(title), code: true }
    case "read":
      return { verb: "Read", ...named(title), code: true }
    case "search":
      return { verb: "Searched", object: title, folder: "", code: true }
    case "web":
      return { verb: "Looked up", object: title, folder: "", code: false }
    case "agent":
    case "other":
      return { verb: "", object: title, folder: "", code: false }
  }
}

export const tookOf = ({ startedAt, endedAt, state }: Step, now: number): string | null => {
  if (endedAt === null && state !== "running") return null

  const took = startedAt === null ? 0 : (endedAt ?? now) - startedAt

  return took < WORTH_SAYING ? null : duration(took)
}

export const failureOf = ({ exitCode }: Step): string => (exitCode === null ? "failed" : `exit ${exitCode}`)

export const opens = ({ content, size, state }: Step): boolean => content !== null && size > 0 && state !== "running"
