import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, Option, Predicate, Schema, type FileSystem } from "effect"

import { countsOf, replacing } from "./patch.ts"
import { openLines, sizeOf } from "./transcript-file.ts"
import { type Dialect, type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const Part = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  imageUrl: Schema.optional(Schema.Struct({ url: Schema.String })),
})

type Part = typeof Part.Type

const LoopEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("content.part"), part: Part }),
  Schema.Struct({
    type: Schema.Literal("tool.call"),
    toolCallId: Schema.String,
    name: Schema.String,
    args: Schema.optional(Schema.Json),
  }),
  Schema.Struct({
    type: Schema.Literal("tool.result"),
    toolCallId: Schema.String,
    result: Schema.Struct({
      output: Schema.optional(Schema.Union([Schema.String, Schema.Array(Part)])),
      isError: Schema.optional(Schema.Boolean),
    }),
  }),
])

const Record = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("context.append_message"),
    time: Schema.Int,
    message: Schema.Struct({
      role: Schema.String,
      content: Schema.Array(Part),
      origin: Schema.optional(
        Schema.Struct({
          kind: Schema.String,
          phase: Schema.optional(Schema.String),
          isError: Schema.optional(Schema.Boolean),
        }),
      ),
    }),
  }),
  Schema.Struct({ type: Schema.Literal("context.append_loop_event"), time: Schema.Int, event: LoopEvent }),
  Schema.Struct({
    type: Schema.Literal("interaction.request"),
    time: Schema.Int,
    request: Schema.Struct({
      display: Schema.Struct({ kind: Schema.Literal("plan_review"), plan: Schema.String }),
    }),
  }),
  Schema.Struct({ type: Schema.Literal("context.apply_compaction"), time: Schema.Int }),
])

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(Record))

const KINDS = {
  Bash: "command",
  Read: "read",
  Write: "edit",
  Edit: "edit",
  Grep: "search",
  Glob: "search",
  WebSearch: "web",
  FetchURL: "web",
  Agent: "agent",
} as const

const decodeEdit = Schema.decodeUnknownOption(
  Schema.Struct({
    path: Schema.String,
    old_string: Schema.optional(Schema.String),
    new_string: Schema.optional(Schema.String),
    replace_all: Schema.optional(Schema.Boolean),
  }),
)

const EXIT_CODE = /Command failed with exit code: (\d+)\.?$/

const kimiEdits = ({ toolName, input }: Step): ReadonlyArray<T.FileCounts> => {
  if (toolName !== "Edit" && toolName !== "Write") return []

  return Option.toArray(decodeEdit(input)).map((edit) => ({
    path: edit.path,
    ...(toolName === "Edit" &&
      edit.replace_all !== true &&
      countsOf([replacing(edit.old_string ?? "", edit.new_string ?? "")])),
  }))
}

export const KIMI: Dialect = { harness: "kimi", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: kimiEdits }

const FILE = "kimi-file://"

const MEDIA_TAG = /^<\/?(image|video|audio|file)\b[^>]*>$/

const pictureOf = (part: Part): T.Attached | undefined => {
  const url = part.imageUrl?.url

  return url?.startsWith(FILE) ? { mediaType: "image/png", url, size: 0 } : undefined
}

const textOf = (parts: ReadonlyArray<Part>) => parts.map((part) => part.text ?? "").join("")

const SHELL_INPUT = /^<bash-input>\n?([\s\S]*?)\n?<\/bash-input>$/

export const kimiLine = ({ ref, text }: T.Line) => ({ ref, record: Option.getOrUndefined(decodeRecord(text)) })

export const kimiTranscript = (lines: ReadonlyArray<ReturnType<typeof kimiLine>>) => {
  const transcript = transcriptBuilder(KIMI)
  let shell: string | undefined

  for (const { ref, record } of lines) {
    if (record === undefined) continue
    const { time } = record

    switch (record.type) {
      case "context.append_message": {
        const { role, content, origin } = record.message

        if (role !== "user") break

        if (origin?.kind === "user") {
          transcript.user(
            ref,
            time,
            content.flatMap((part, n): Array<T.Part> => {
              const picture = pictureOf(part)

              if (picture !== undefined) return [T.file(`${ref}.${n}`, picture)]

              return part.text && !MEDIA_TAG.test(part.text) ? [{ type: "text", text: part.text }] : []
            }),
          )
        } else if (origin?.kind === "shell_command" && origin.phase === "input") {
          shell = ref
          transcript.ran(ref, time, "Bash", SHELL_INPUT.exec(textOf(content))?.[1] ?? textOf(content))
        } else if (origin?.kind === "shell_command" && shell !== undefined) {
          transcript.resolve(shell, { at: time, output: () => textOf(content), failed: origin.isError === true })
        }

        break
      }

      case "context.append_loop_event": {
        const { event } = record

        if (event.type === "content.part") {
          if (event.part.type === "think") transcript.add(ref, time, T.reasoning(ref))
          else if (event.part.text) transcript.add(ref, time, { type: "text", text: event.part.text })
        } else if (event.type === "tool.call") {
          const { toolCallId, name, args = {} } = event
          transcript.call(ref, time, { ref, toolCallId, toolName: name, input: args })
        } else {
          const { output = "", isError } = event.result

          const said = Predicate.isString(output) ? output : textOf(output)
          const exit = isError === true ? EXIT_CODE.exec(said) : null

          transcript.resolve(event.toolCallId, {
            at: time,
            ...(exit !== null && { exitCode: Number(exit[1]) }),
            output: () => said,
            failed: isError === true,
            files: Predicate.isString(output) ? [] : output.flatMap((part) => pictureOf(part) ?? []),
          })
        }

        break
      }

      case "interaction.request":
        transcript.add(ref, time, { type: "text", text: record.request.display.plan })
        break
      case "context.apply_compaction":
        transcript.add(ref, time, T.notice("compacted", "The conversation was compacted"))
        break
    }
  }

  return transcript.messages
}

const Media = Schema.Struct({ key: Schema.String, name: Schema.String, mediaType: Schema.String })

const decodeMedia = Schema.decodeUnknownOption(Schema.fromJsonString(Media))

const withMedia = (fs: FileSystem.FileSystem, wire: string) => {
  const media = `${wire.split("/").slice(0, -3).join("/")}/media`

  const stored = (part: T.Part) =>
    Effect.gen(function* () {
      if (part.type !== "file" || !part.url.startsWith(FILE)) return [part]
      const id = part.url.slice(FILE.length).split("?")[0]
      const meta = Option.getOrUndefined(decodeMedia(yield* fs.readFileString(`${media}/meta/${id}.json`)))

      if (meta === undefined) return []
      const url = `${media}/${meta.key}`
      const { size } = yield* fs.stat(url)

      return [
        T.file(part.providerMetadata.vibest.ref, {
          mediaType: meta.mediaType,
          url,
          filename: part.filename ?? meta.name,
          size: Number(size),
        }),
      ]
    }).pipe(Effect.orElseSucceed((): Array<T.Part> => []))

  return (message: T.Read) =>
    Effect.map(Effect.forEach(message.parts, stored), (parts) => ({ ...message, parts: parts.flat() }))
}

export const kimiReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => ({
  configDirEnv: "KIMI_CODE_HOME",
  file: ({ userHome, configDir, harnessSessionId }) => {
    const sessions = `${configDir ?? `${userHome}/.kimi-code`}/sessions`
    const wireIn = (folder: string) => `${sessions}/${folder}/${harnessSessionId}/agents/main/wire.jsonl`

    return fs.readDirectory(sessions).pipe(
      Effect.flatMap((folders) => Effect.findFirst(folders.map(wireIn), (wire) => fs.exists(wire))),
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    )
  },
  version: sizeOf(fs),
  open: (file, ...at) =>
    openLines(fs, kimiLine, (lines) =>
      Effect.map(Effect.forEach(kimiTranscript(lines), withMedia(fs, file)), (messages) => ({ messages })),
    )(file, ...at),
  attachment: (_file, url) => fs.readFile(url).pipe(Effect.orElseSucceed(() => undefined)),
})
