import type { Transcript } from "@vibest/schema/transcript"
import { Predicate, Schema } from "effect"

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

export const outputOf = (part: Transcript.Part): string =>
  part.type === "dynamic-tool" && part.state === "output-available" && Predicate.isString(part.output)
    ? part.output
    : ""

const isQuestions = Schema.is(Schema.Struct({ questions: Schema.Array(Schema.Struct({ question: Schema.String })) }))

const NO_ANSWER = new Set(["", "Unanswered", "User Skipped"])

const answerTo = (output: string, question: string, number: number): string => {
  const [, rest] = output.split(`"${question}"="`)

  const given =
    rest === undefined ? new RegExp(`^\\s*A${number}: (.*)$`, "m").exec(output)?.[1] : rest.slice(0, rest.indexOf('"'))

  return (given ?? "").trim().replace(/\s+/g, " ")
}

export const answersOf = (part: Transcript.Part): readonly string[] => {
  if (part.type !== "dynamic-tool" || !isQuestions(part.input)) return []
  const output = outputOf(part)

  return part.input.questions
    .map(({ question }, n) => answerTo(output, question, n + 1))
    .filter((answer) => !NO_ANSWER.has(answer))
}
