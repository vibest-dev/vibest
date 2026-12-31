import type { Harness } from "@vibest/plugin/builtin"
import type { Transcript as T } from "@vibest/schema/transcript"
import { Effect } from "effect"

import { agyLine, agyTranscript } from "../src/agy-transcript.ts"
import { claudeLine, claudeTranscript } from "../src/claude-transcript.ts"
import { piLine, piTranscript } from "../src/pi-transcript.ts"

type Lines = ReadonlyArray<T.Line>

export const claudeMessages = (lines: Lines, isWhole = true) =>
  claudeTranscript(lines.map((line) => claudeLine(line, isWhole)))

export const piMessages = (lines: Lines, isWhole = true) => piTranscript(lines.map((line) => piLine(line, isWhole)))

export const agyMessages = (lines: Lines, isWhole = true, isFull = false) =>
  agyTranscript(
    lines.map((line) => agyLine(line, isWhole)),
    isFull,
  ).messages

const resultOf = (part: T.ToolPart) => {
  switch (part.state) {
    case "output-available":
      return part.output === null ? "" : JSON.stringify(part.output)
    case "output-error":
      return part.errorText
    case "output-denied":
      return part.approval.reason ?? ""
    case "input-available":
      return ""
  }
}

export const countsOf = ({ added, removed }: T.FileCounts) => (added === undefined ? "" : `+${added}-${removed}`)

const shown = (part: T.Part) => {
  switch (part.type) {
    case "text":
      return `text:${part.text}`
    case "reasoning":
      return `reasoning:${part.text}`
    case "file":
      return `file:${part.mediaType}:${part.url}`
    case "dynamic-tool":
      return ["tool", part.toolName, part.state, resultOf(part), part.callProviderMetadata.vibest.title].join(":")
    case "data-vibest-edit":
      return `edit:${part.data.path}:${countsOf(part.data)}`
    case "data-vibest-notice":
      return `notice:${part.data.kind}:${part.data.text}`
  }
}

export const conversation = (messages: ReadonlyArray<T.Message>) => messages.map((m) => [m.role, m.parts.map(shown)])

export const readFrom = Effect.fnUntraced(function* (
  reader: Harness.TranscriptReader,
  file: string,
  conversation: string,
  from: number,
) {
  let stretch = yield* reader.open(file, conversation, from)

  do stretch = yield* stretch.later
  while (!stretch.ended)

  return stretch.messages
})

export const readBack = Effect.fnUntraced(function* (reader: Harness.TranscriptReader, conversation: string) {
  const stretches: Array<Harness.TranscriptStretch> = []
  let stretch = yield* reader.open("", conversation)

  do {
    stretch = yield* stretch.earlier(0)
    stretches.push(stretch)
  } while (stretch.from > 0)

  return stretches
})
