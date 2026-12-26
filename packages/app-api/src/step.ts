import type { Transcript } from "@vibest/schema/transcript"
import { Predicate, Schema } from "effect"

import { diffOf, type DiffFile } from "./diff.ts"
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

export type StepBody =
  | { readonly type: "words"; readonly text: string }
  | {
      readonly type: "output"
      readonly command: string | null
      readonly text: string
      readonly earlier: number
    }
  | { readonly type: "diff"; readonly files: readonly DiffFile[] }

const OUTPUT_LINES = 200

export const lastLines = (text: string, lines: number) => {
  const all = text.trimEnd().split("\n")
  const earlier = Math.max(0, all.length - lines)

  return { text: all.slice(earlier).join("\n"), earlier }
}

const jsonText = (value: Schema.Json): string => {
  if (value === null) return ""

  return Predicate.isString(value) ? value : JSON.stringify(value, null, 2)
}

const isCommand = Schema.is(Schema.Struct({ command: Schema.String }))

const said = (part: Transcript.ToolPart) => {
  switch (part.state) {
    case "input-available":
      return ""
    case "output-available":
      return jsonText(part.output)
    case "output-error":
      return part.errorText.replace(new RegExp(`^Exit code ${part.callProviderMetadata.vibest.exitCode}\\n*`), "")
  }
}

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
  const output = said(part)

  return part.input.questions
    .map(({ question }, n) => answerTo(output, question, n + 1))
    .filter((answer) => !NO_ANSWER.has(answer))
}

export const bodyOf = (part: Transcript.Part): StepBody | null => {
  if (part.type === "reasoning") return { type: "words", text: part.text }

  if (part.type !== "dynamic-tool") return null
  const output = said(part)
  const files = part.callProviderMetadata.vibest.kind === "edit" ? diffOf(output) : []

  if (files.length > 0) return { type: "diff", files }
  const command = isCommand(part.input) ? part.input.command : null

  return {
    type: "output",
    command,
    ...lastLines(output === "" && command === null ? jsonText(part.input) : output, OUTPUT_LINES),
  }
}
