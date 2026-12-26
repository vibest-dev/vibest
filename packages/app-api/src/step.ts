import type { Transcript } from "@vibest/schema/transcript"
import { Predicate, Schema } from "effect"

import { todoLines, type TodoLine } from "./progress.ts"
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

const KEPT = /^(To-dos|Plan|Question)(?: · |$)/

export const opens = ({ kind, title, size, state }: Step): boolean =>
  size > 0 && kind === "other" && state !== "running" && KEPT.test(title)

export interface Answered {
  readonly question: string
  readonly answer: string
}

export type StepContent =
  | { readonly type: "todos"; readonly todos: readonly TodoLine[] }
  | { readonly type: "plan"; readonly text: string }
  | { readonly type: "answers"; readonly answers: readonly Answered[] }

const hasPlan = Schema.is(Schema.Struct({ plan: Schema.String }))

const isQuestions = Schema.is(Schema.Struct({ questions: Schema.Array(Schema.Struct({ question: Schema.String })) }))

const QUOTED = /"([^"]+)"="([^"]*)"/g

const NO_ANSWER = new Set(["", "Unanswered", "User Skipped"])

const answerTo = (output: string, question: string, number: number): string => {
  const [, rest] = output.split(`"${question}"="`)

  const given =
    rest === undefined ? new RegExp(`^\\s*A${number}: (.*)$`, "m").exec(output)?.[1] : rest.slice(0, rest.indexOf('"'))

  return (given ?? "").trim().replace(/\s+/g, " ")
}

const answeredIn = (part: Transcript.ToolPart): readonly Answered[] => {
  const output = outputOf(part)

  const answered = isQuestions(part.input)
    ? part.input.questions.map(({ question }, n) => ({ question, answer: answerTo(output, question, n + 1) }))
    : [...output.matchAll(QUOTED)].map(([, question = "", answer = ""]) => ({ question, answer }))

  return answered.map((each) => (NO_ANSWER.has(each.answer) ? { ...each, answer: "" } : each))
}

export const contentOf = (part: Transcript.Part): StepContent | null => {
  if (part.type !== "dynamic-tool") return null

  switch (KEPT.exec(part.callProviderMetadata.vibest.title)?.[1]) {
    case "To-dos":
      return { type: "todos", todos: todoLines(outputOf(part)) }
    case "Plan":
      return { type: "plan", text: hasPlan(part.input) ? part.input.plan : outputOf(part) }
    case "Question":
      return { type: "answers", answers: answeredIn(part) }
    default:
      return null
  }
}

export const answersOf = (part: Transcript.Part): readonly string[] => {
  const content = contentOf(part)

  return content?.type === "answers" ? content.answers.flatMap(({ answer }) => (answer === "" ? [] : [answer])) : []
}
