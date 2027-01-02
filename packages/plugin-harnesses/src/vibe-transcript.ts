import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Predicate, Schema } from "effect"

import { countsOf, replacing } from "./patch.ts"
import { record } from "./subscriptions/index.ts"
import { type Dialect, type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const Part = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
  attachment: Schema.optional(
    Schema.Struct({ mimeType: Schema.String, source: Schema.Struct({ data: Schema.optional(Schema.String) }) }),
  ),
})

const Entry = Schema.Struct({
  id: Schema.String,
  type: Schema.Literals(["message", "reasoning", "effect"]),
  role: Schema.optional(Schema.String),
  createdAt: Schema.Int,
  updatedAt: Schema.Int,
  generationStatus: Schema.optional(Schema.String),
  content: Schema.optional(Schema.Array(Part)),
  toolCallId: Schema.optional(Schema.String),
  detail: Schema.optional(
    Schema.Struct({ kind: Schema.String, toolName: Schema.String, input: Schema.optional(Schema.Json) }),
  ),
  state: Schema.optional(
    Schema.Struct({
      status: Schema.optional(Schema.NullOr(Schema.String)),
      reason: Schema.optional(Schema.NullOr(Schema.String)),
      outputText: Schema.optional(Schema.NullOr(Schema.String)),
      output: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            content: Schema.optional(Schema.Array(Part)),
            structured_content: Schema.optional(Schema.Json),
            stdout: Schema.optional(Schema.String),
            stderr: Schema.optional(Schema.String),
            _meta: Schema.optional(Schema.Json),
          }),
        ),
      ),
    }),
  ),
})

type Entry = typeof Entry.Type

const decodeEntry = Schema.decodeUnknownOption(Entry)

const KINDS = { bash: "command", read_file: "read", write_file: "edit", edit: "edit", web_fetch: "web" } as const

const NAMES = new Map([
  ["vibe.todo", "todowrite"],
  ["ui.ask_user_question", "ask_question"],
])

const nameOf = (toolName: string) => NAMES.get(toolName) ?? toolName.replace(/^(file_system|vibe|ui)\./, "")

const Former = Schema.Struct({ previous_content: Schema.optional(Schema.NullOr(Schema.String)) })

const Blocks = Schema.Struct({
  blocks: Schema.NonEmptyArray(
    Schema.Struct({ old_lines: Schema.Array(Schema.String), new_lines: Schema.Array(Schema.String) }),
  ),
})

const decodeFormer = Schema.decodeUnknownOption(Former)

const decodeBlocks = Schema.decodeUnknownOption(Blocks)

const vibeEdits = ({ toolName, input, detail }: Step) => {
  const path = T.field(input, ["file_path", "path"])

  if (path === undefined) return []

  if (toolName === "edit") {
    const replaced = Option.getOrUndefined(
      decodeBlocks(record(record(detail)?._meta)?.["mistralai.vibe.sdk.search_replace"]),
    )

    const hunks = replaced?.blocks.map((block) => replacing(block.old_lines.join("\n"), block.new_lines.join("\n")))

    return [{ path, ...(hunks !== undefined && countsOf(hunks)) }]
  }

  if (toolName !== "write_file") return []
  const meta = record(record(detail)?._meta)?.["mistralai.vibe.sdk.write_file"]
  const former = Option.getOrUndefined(decodeFormer(meta))?.previous_content
  const existed = record(record(detail)?.structured_content)?.file_existed === true

  if (existed && !Predicate.isString(former)) return [{ path }]

  return [{ path, ...countsOf([replacing(former ?? "", String(record(input)?.content ?? ""))]) }]
}

export const VIBE: Dialect = { harness: "vibe", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: vibeEdits }

const picturesIn = (entry: Entry): ReadonlyArray<T.Attached> => {
  const mediaType = entry.state?.output?.content?.find((part) => part.type === "image")?.mimeType
  const result = record(entry.state?.output?.structured_content)
  const path = result?.path
  const size = result?.file_size_bytes

  return mediaType === undefined || !Predicate.isString(path)
    ? []
    : [{ mediaType, url: path, filename: path.split("/").at(-1), size: Predicate.isNumber(size) ? size : 0 }]
}

const rank = (entry: Entry) => (entry.type === "reasoning" ? 0 : 1)

export const vibeTranscript = (conversation: string, entries: ReadonlyArray<unknown>) => {
  const transcript = transcriptBuilder(VIBE)

  const read = entries
    .flatMap((entry) => Option.toArray(decodeEntry(entry)))
    .toSorted((a, b) => a.createdAt - b.createdAt || rank(a) - rank(b))

  for (const [n, entry] of read.entries()) {
    const ref = T.refAt(conversation, n)
    const at = entry.createdAt
    const said = (entry.content ?? []).map((part) => part.text ?? "").join("")

    if (entry.type === "reasoning") transcript.add(ref, at, T.reasoning(ref))
    else if (entry.type === "message" && entry.role === "user")
      transcript.user(
        ref,
        at,
        (entry.content ?? []).flatMap((part, i): Array<T.Part> => {
          if (part.type === "text") return part.text ? [{ type: "text", text: part.text }] : []
          const data = part.attachment?.source.data
          const mediaType = part.attachment?.mimeType

          return part.type === "image" && data && mediaType
            ? [T.file(`${ref}.${i}`, { mediaType, url: `data:${mediaType};base64,${data}`, size: T.bytesIn(data) })]
            : []
        }),
      )
    else if (entry.type === "message") {
      if (said !== "") transcript.add(ref, at, { type: "text", text: said })
    } else if (entry.detail !== undefined) {
      const { kind, toolName, input = {} } = entry.detail
      const id = entry.toolCallId === undefined ? ref : `${entry.toolCallId}:${n}`
      const { state } = entry
      const byPerson = kind === "shell"

      if (byPerson) transcript.ran(ref, at, "bash", T.field(input, ["command"]) ?? "")
      else transcript.call(ref, at, { ref, toolCallId: id, toolName: nameOf(toolName), input })

      if (entry.generationStatus === "in_progress") continue
      const result = record(state?.output?.structured_content)
      const returned = result?.returncode
      const stdout = result?.stdout ?? state?.output?.stdout
      const stderr = result?.stderr ?? state?.output?.stderr
      transcript.resolve(byPerson ? ref : id, {
        at: entry.updatedAt,
        output: () =>
          Predicate.isString(stdout)
            ? [stdout, stderr].filter(Boolean).join("\n")
            : (state?.outputText ?? JSON.stringify(state?.output?.structured_content ?? state?.reason ?? "")),
        failed: state?.status !== "completed",
        ...(Predicate.isNumber(returned) && { exitCode: returned }),
        ...(state?.status === "skipped" && { denied: { reason: state.reason ?? undefined } }),
        detail: { _meta: state?.output?._meta ?? null, structured_content: state?.output?.structured_content ?? null },
        files: picturesIn(entry),
      })
    }
  }

  return transcript.messages
}

const Stored = Schema.Record(Schema.String, Schema.Json)

const Entries = Schema.Array(Stored)

const Current = Schema.Struct({ generation: Schema.String, snapshot_sequence: Schema.Int })

const Manifest = Schema.Struct({
  projection_state: Schema.Struct({ chunks: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))) }),
})

const State = Schema.Struct({ snapshot: Schema.Struct({ history: Schema.Struct({ entries: Entries }) }) })

const Appended = Schema.Struct({
  payload: Schema.Struct({
    delta: Schema.Array(
      Schema.Struct({
        op: Schema.String,
        id: Schema.optional(Schema.String),
        entry: Schema.optional(Stored),
        entries: Schema.optional(Entries),
      }),
    ),
  }),
})

const decodeCurrent = Schema.decodeUnknownOption(Schema.fromJsonString(Current))

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(Appended))

const replayed = (stored: typeof Entries.Type, journal: string) => {
  let entries = [...stored]

  const changes = journal
    .split("\n")
    .flatMap((line) => Option.toArray(decodeRecord(line)))
    .flatMap(({ payload }) => payload.delta)

  for (const { op, id, entry, entries: all } of changes) {
    if (op === "set_history_entries") entries = [...(all ?? [])]
    else if (op === "remove_entry") entries = entries.filter((kept) => kept.id !== id)
    else if (op === "append_entry" && entry !== undefined) entries.push(entry)
    else if (op === "replace_entry" && entry !== undefined) {
      const found = entries.findIndex((kept) => kept.id === id)

      if (found >= 0) entries[found] = entry
    }
  }

  return entries
}

const currentIn = (fs: FileSystem.FileSystem, file: string) =>
  Effect.map(fs.readFileString(file), (text) => Option.getOrUndefined(decodeCurrent(text)))

const journalOf = (folder: string, sequence: number) =>
  `${folder}/journal/${String(sequence + 1).padStart(16, "0")}.jsonl`

const folderOf = (file: string) => file.slice(0, file.lastIndexOf("/"))

const entriesIn = (fs: FileSystem.FileSystem, file: string) =>
  Effect.gen(function* () {
    const current = yield* currentIn(fs, file)

    if (current === undefined) return []
    const folder = folderOf(file)
    const generation = `${folder}/generations/${current.generation}`

    const json = <S extends Schema.Top & { readonly DecodingServices: never }>(path: string, schema: S) =>
      Effect.flatMap(fs.readFileString(path), Schema.decodeUnknownEffect(Schema.fromJsonString(schema)))

    const { projection_state } = yield* json(`${generation}/manifest.json`, Manifest)
    const { snapshot } = yield* json(`${generation}/projection-state.json`, State)

    const chunks = yield* Effect.forEach(projection_state.chunks ?? [], (chunk) =>
      json(`${folder}/chunks/${chunk}.json`, Entries),
    )

    const journal = yield* fs
      .readFileString(journalOf(folder, current.snapshot_sequence))
      .pipe(Effect.orElseSucceed(() => ""))

    return replayed([...chunks.flat(), ...snapshot.history.entries], journal)
  }).pipe(Effect.orElseSucceed(() => []))

const openStore =
  (fs: FileSystem.FileSystem): Harness.TranscriptReader["open"] =>
  (file, conversation, at = Number.MAX_SAFE_INTEGER) =>
    Effect.map(entriesIn(fs, file), (entries) => {
      const messages = vibeTranscript(conversation, entries)
      const placeOf = (id: string) => Number(id.slice(id.lastIndexOf(":") + 1))

      const stretch = (from: number, to: number): Harness.TranscriptStretch => ({
        from,
        ended: to === Number.MAX_SAFE_INTEGER,
        messages: messages.filter(({ id }) => placeOf(id) >= from && placeOf(id) < to),
        earlier: (floor) => Effect.sync(() => stretch(Math.min(floor, from), to)),
        later: Effect.sync(() => stretch(from, Number.MAX_SAFE_INTEGER)),
      })

      return stretch(at, at)
    })

const version =
  (fs: FileSystem.FileSystem): Harness.TranscriptReader["version"] =>
  (file) =>
    Effect.gen(function* () {
      const current = yield* currentIn(fs, file)

      if (current === undefined) return undefined

      const size = yield* fs.stat(journalOf(folderOf(file), current.snapshot_sequence)).pipe(
        Effect.map((info) => Number(info.size)),
        Effect.orElseSucceed(() => 0),
      )

      return `${current.generation}.${size}`
    }).pipe(Effect.orElseSucceed(() => undefined))

export const vibeReader = (fs: FileSystem.FileSystem): Harness.TranscriptReader => ({
  configDirEnv: "VIBE_HOME",
  file: ({ userHome, configDir, harnessSessionId }) => {
    const file = `${configDir ?? `${userHome}/.vibe`}/logs/session/unified/${harnessSessionId}/CURRENT`

    return fs.exists(file).pipe(
      Effect.map((found) => (found ? file : undefined)),
      Effect.orElseSucceed(() => undefined),
    )
  },
  version: version(fs),
  open: openStore(fs),
  attachment: (_file, url) => fs.readFile(url).pipe(Effect.orElseSucceed(() => undefined)),
})
