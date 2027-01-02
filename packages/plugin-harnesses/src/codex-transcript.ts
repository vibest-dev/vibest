import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Schema } from "effect"

import { countsIn, countsOf, replacing } from "./patch.ts"
import { openLines, sizeOf } from "./transcript-file.ts"
import { type Dialect, type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const Change = Schema.Struct({
  type: Schema.Literals(["add", "delete", "update"]),
  content: Schema.optionalKey(Schema.String),
  unified_diff: Schema.optionalKey(Schema.String),
  move_path: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const Item = Schema.Struct({
  type: Schema.String,
  id: Schema.String,
  content: Schema.optional(
    Schema.Array(
      Schema.Struct({
        type: Schema.String,
        text: Schema.optional(Schema.String),
        image_url: Schema.optional(Schema.String),
        path: Schema.optional(Schema.String),
      }),
    ),
  ),
  summary_text: Schema.optional(Schema.Array(Schema.String)),
  raw_content: Schema.optional(Schema.Array(Schema.String)),
  command: Schema.optional(Schema.Array(Schema.String)),
  aggregated_output: Schema.optional(Schema.NullOr(Schema.String)),
  exit_code: Schema.optional(Schema.NullOr(Schema.Int)),
  status: Schema.optional(Schema.NullOr(Schema.String)),
  changes: Schema.optional(Schema.Record(Schema.String, Change)),
  server: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.String),
  arguments: Schema.optional(Schema.Json),
  result: Schema.optional(Schema.Json),
  error: Schema.optional(Schema.Json),
  query: Schema.optional(Schema.String),
  path: Schema.optional(Schema.String),
})

type Item = typeof Item.Type

const Record = Schema.Struct({
  timestamp: Schema.String,
  type: Schema.Literal("event_msg"),
  payload: Schema.Struct({ type: Schema.Literal("item_completed"), item: Item }),
})

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(Record))

const KINDS = { Bash: "command", apply_patch: "edit", view_image: "read", web_search: "web" } as const

const decodeEdits = Schema.decodeUnknownOption(Schema.Record(Schema.String, Change))

const codexEdits = ({ detail }: Step): ReadonlyArray<T.FileCounts> =>
  Object.entries(Option.getOrElse(decodeEdits(detail), () => ({}))).map(([path, change]) => ({
    path: change.move_path ?? path,
    ...(change.type === "update"
      ? countsIn(change.unified_diff ?? "")
      : countsOf([change.type === "add" ? replacing("", change.content ?? "") : replacing(change.content ?? "", "")])),
  }))

export const CODEX: Dialect = { harness: "codex", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: codexEdits }

const commandOf = (argv: ReadonlyArray<string>) => (argv[1] === "-lc" ? (argv[2] ?? "") : argv.join(" "))

export const codexLine = ({ ref, text }: T.Line) => ({ ref, record: Option.getOrUndefined(decodeRecord(text)) })

export const codexTranscript = (lines: ReadonlyArray<ReturnType<typeof codexLine>>) => {
  const transcript = transcriptBuilder(CODEX)

  for (const { ref, record } of lines) {
    if (record === undefined) continue
    const { timestamp: at, payload } = record
    const { item } = payload

    const step = (toolName: string, input: Schema.Json, end: Omit<Parameters<typeof transcript.resolve>[1], "at">) => {
      transcript.call(ref, at, { ref, toolCallId: item.id, toolName, input })
      transcript.resolve(item.id, { at, ...end })
    }

    switch (item.type) {
      case "UserMessage":
        transcript.user(
          ref,
          at,
          (item.content ?? []).flatMap((part, n): Array<T.Part> => {
            if (part.type === "text") return part.text ? [{ type: "text", text: part.text }] : []
            const url = part.image_url ?? part.path

            if (url === undefined) return []
            const mediaType = url.startsWith("data:") ? url.slice(5, url.indexOf(";")) : T.mediaTypeOf(url)
            const size = url.startsWith("data:") ? undefined : 0

            return [T.file(`${ref}.${n}`, { mediaType, url, size })]
          }),
        )
        break
      case "AgentMessage": {
        const said = (item.content ?? []).map((part) => part.text ?? "").join("")

        if (said !== "") transcript.add(ref, at, { type: "text", text: said })
        break
      }

      case "Reasoning":
        if (item.summary_text?.length || item.raw_content?.length) transcript.add(ref, at, T.reasoning(ref))
        break
      case "CommandExecution":
        step(
          "Bash",
          { command: commandOf(item.command ?? []) },
          {
            output: () => item.aggregated_output ?? "",
            failed: item.status === "failed",
            ...(item.status === "declined" && { denied: {} }),
            exitCode: item.exit_code ?? 0,
          },
        )
        break
      case "FileChange":
        step(
          "apply_patch",
          { path: Object.keys(item.changes ?? {})[0] ?? "" },
          {
            output: () => "",
            failed: item.status === "failed",
            ...(item.status === "declined" && { denied: {} }),
            detail: item.changes,
          },
        )
        break
      case "McpToolCall":
        step(`mcp__${item.server}__${item.tool}`, item.arguments ?? {}, {
          output: () => JSON.stringify(item.result ?? item.error ?? ""),
          failed: item.status === "failed",
        })
        break
      case "WebSearch":
        step("web_search", { query: item.query ?? "" }, { output: () => "" })
        break
      case "ImageView":
        step("view_image", { path: item.path ?? "" }, { output: () => "" })
        break
      case "ContextCompaction":
        transcript.add(ref, at, T.notice("compacted", "The conversation was compacted"))
        break
    }
  }

  return transcript.messages
}

const folderOf = ({ userHome, configDir, harnessSessionId }: Harness.TranscriptSource) => {
  const made = new Date(Number.parseInt(harnessSessionId.replaceAll("-", "").slice(0, 12), 16))
  const day = [made.getFullYear(), made.getMonth() + 1, made.getDate()].map((n) => String(n).padStart(2, "0"))

  return `${configDir ?? `${userHome}/.codex`}/sessions/${day.join("/")}`
}

export const codexReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => ({
  configDirEnv: "CODEX_HOME",
  file: (source) => {
    const folder = folderOf(source)

    return fs.readDirectory(folder).pipe(
      Effect.map((names) => names.find((name) => name.endsWith(`-${source.harnessSessionId}.jsonl`))),
      Effect.map((name) => name && `${folder}/${name}`),
      Effect.orElseSucceed(() => undefined),
    )
  },
  version: sizeOf(fs),
  open: openLines(fs, codexLine, (lines) => Effect.sync(() => ({ messages: codexTranscript(lines) }))),
  attachment: (_file, url) => fs.readFile(url).pipe(Effect.orElseSucceed(() => undefined)),
})
