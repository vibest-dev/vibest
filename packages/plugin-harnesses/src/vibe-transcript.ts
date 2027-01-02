import type { Harness } from "@vibest/plugin/builtin"
import { Transcript as T } from "@vibest/schema/transcript"
import { Effect, type FileSystem, Option, Schema } from "effect"

import { countsOf, replacing } from "./patch.ts"
import { parseJson, record } from "./subscriptions/index.ts"
import { type Dialect, type Step, TITLE_KEYS, transcriptBuilder } from "./transcript.ts"

const Part = Schema.Struct({
  type: Schema.String,
  text: Schema.optional(Schema.String),
  data: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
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
      decision: Schema.optional(Schema.NullOr(Schema.String)),
      reason: Schema.optional(Schema.NullOr(Schema.String)),
      outputText: Schema.optional(Schema.NullOr(Schema.String)),
      output: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            content: Schema.optional(Schema.Array(Part)),
            structured_content: Schema.optional(Schema.Json),
          }),
        ),
      ),
    }),
  ),
})

type Entry = typeof Entry.Type

const decodeEntry = Schema.decodeUnknownOption(Entry)

const KINDS = { bash: "command", read_file: "read", write_file: "edit", edit: "edit", web_fetch: "web" } as const

// The names the shared transcript knows as its to-do list and its question.
const NAMES = new Map([
  ["vibe.todo", "todowrite"],
  ["ui.ask_user_question", "ask_question"],
])

const nameOf = (toolName: string) => NAMES.get(toolName) ?? toolName.replace(/^(file_system|vibe|ui)\./, "")

const vibeEdits = ({ toolName, input }: Step) => {
  const path = T.field(input, ["file_path", "path"])

  if (path === undefined || (toolName !== "edit" && toolName !== "write_file")) return []
  const given = record(input)
  const [before, after] = toolName === "edit" ? [given?.old_string, given?.new_string] : ["", given?.content]

  return [{ path, ...countsOf([replacing(String(before ?? ""), String(after ?? ""))]) }]
}

export const VIBE: Dialect = { harness: "vibe", kinds: KINDS, titleKeys: TITLE_KEYS, editsOf: vibeEdits }

// A tool's picture is stored without its bytes, so it is shown from the file that was read.
const picturesIn = (entry: Entry): ReadonlyArray<T.Attached> => {
  const mediaType = entry.state?.output?.content?.find((part) => part.type === "image")?.mimeType
  const path = T.field(entry.detail?.input ?? {}, ["path", "file_path"])
  const size = record(entry.state?.output?.structured_content)?.file_size_bytes

  return mediaType === undefined || path === undefined
    ? []
    : [{ mediaType, url: path, filename: path.split("/").at(-1), size: typeof size === "number" ? size : 0 }]
}

// The store names a thought after the answer it led to; it is shown before it.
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
          const { data, mimeType: mediaType } = part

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
      transcript.resolve(byPerson ? ref : id, {
        at: entry.updatedAt,
        output: () => state?.outputText ?? JSON.stringify(state?.output?.structured_content ?? state?.reason ?? ""),
        failed: state?.status !== "completed",
        ...(state?.decision === "skip" && { denied: { reason: state.reason ?? undefined } }),
        files: picturesIn(entry),
      })
    }
  }

  return transcript.messages
}

const Current = Schema.Struct({ generation: Schema.String, snapshot_sequence: Schema.Int })

const decodeCurrent = Schema.decodeUnknownOption(Schema.fromJsonString(Current))

interface Change {
  readonly op: string
  readonly id?: string
  readonly entry?: { readonly id?: unknown }
  readonly entries?: ReadonlyArray<{ readonly id?: unknown }>
}

// The history is the generation's chunks, then what the journal has written since.
export const replayed = (stored: ReadonlyArray<{ readonly id?: unknown }>, journal: string) => {
  let entries = [...stored]

  for (const line of journal.split("\n"))
    for (const change of (record(record(parseJson(line))?.payload)?.delta ?? []) as ReadonlyArray<Change>) {
      if (change.op === "append_entry") entries.push(change.entry!)
      else if (change.op === "remove_entry") entries = entries.filter((entry) => entry.id !== change.id)
      else if (change.op === "set_history_entries") entries = [...change.entries!]
      else if (change.op === "replace_entry") {
        const found = entries.findIndex((entry) => entry.id === change.id)

        if (found >= 0) entries[found] = change.entry!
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
    const json = (path: string) => Effect.map(fs.readFileString(path), parseJson)
    const manifest = record(record(yield* json(`${generation}/manifest.json`))?.projection_state)
    const state = record(yield* json(`${generation}/projection-state.json`))
    const inline = record(record(state?.snapshot)?.history)?.entries

    const chunks = yield* Effect.forEach((manifest?.chunks ?? []) as ReadonlyArray<string>, (chunk) =>
      json(`${folder}/chunks/${chunk}.json`),
    )

    const journal = yield* fs
      .readFileString(journalOf(folder, current.snapshot_sequence))
      .pipe(Effect.orElseSucceed(() => ""))

    return replayed([...chunks.flat(), ...((inline ?? []) as [])] as Array<{ id?: unknown }>, journal)
  }).pipe(Effect.orElseSucceed(() => []))

// The whole store is read each time; positions are the entries' places in it.
const openStore =
  (fs: FileSystem.FileSystem): Harness.TranscriptReader["open"] =>
  (file, conversation, at) =>
    Effect.gen(function* () {
      const messages = vibeTranscript(conversation, yield* entriesIn(fs, file))
      const placeOf = (id: string) => Number(id.slice(id.lastIndexOf(":") + 1))
      const end = at ?? Number.MAX_SAFE_INTEGER

      const stretch = (from: number, to: number): Harness.TranscriptStretch => ({
        from,
        ended: to === Number.MAX_SAFE_INTEGER,
        messages: messages.filter(({ id }) => placeOf(id) >= from && placeOf(id) < to),
        earlier: (floor) => Effect.succeed(stretch(Math.min(floor, from), to)),
        later: Effect.succeed(stretch(from, Number.MAX_SAFE_INTEGER)),
      })

      return stretch(end, end)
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
