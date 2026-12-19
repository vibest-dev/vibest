import { InvalidCursor } from "@vibest/schema/page"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer, Option } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { Harnesses } from "../harness/registry.ts"
import { SessionStore } from "./store.ts"

export * as Transcript from "./transcript.ts"

export interface PageQuery {
  readonly before?: string | undefined
  readonly after?: string | undefined
  readonly limit: number
}

export interface Interface {
  readonly page: (sessionId: string, query: PageQuery) => Effect.Effect<T.Page, InvalidCursor>
  readonly part: (sessionId: string, ref: string) => Effect.Effect<T.PartContent, T.PartNotFound>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Transcript") {}

const NEWLINE = 10

const refAt = (key: string, offset: number) => `${key}:${offset}`

const REF = /^(.+):(\d+)$/

const parseRef = (ref: string) => {
  const match = REF.exec(ref)

  return match === null ? undefined : { key: match[1]!, offset: Number(match[2]) }
}

const offsetOf = (ref: string) => parseRef(ref)?.offset ?? 0

export const linesOf = (bytes: Uint8Array, key: string) => {
  const decoder = new TextDecoder()
  const lines: Array<T.Line> = []
  let start = 0

  for (let i = 0; i < bytes.length; i++)
    if (bytes[i] === NEWLINE) {
      lines.push({ ref: refAt(key, start), text: decoder.decode(bytes.subarray(start, i)) })
      start = i + 1
    }

  return { lines, end: start }
}

const relativeTo =
  (directory: string) =>
  (part: T.Part): T.Part =>
    part.type === "data-vibest-edit" && part.data.path.startsWith(`${directory}/`)
      ? { ...part, data: { ...part.data, path: part.data.path.slice(directory.length + 1) } }
      : part

const unsupported = (harness: string): T.Page => ({
  messages: [
    {
      id: "unsupported",
      role: "assistant",
      metadata: { harness },
      parts: [T.notice("unsupported", `vibest cannot read ${harness} transcripts yet`)],
    },
  ],
  cursor: { before: null, after: null },
  replaced: false,
})

const EMPTY: T.Page = { messages: [], cursor: { before: null, after: null }, replaced: false }

export const pick = (
  messages: ReadonlyArray<T.Message>,
  key: string,
  end: number,
  query: PageQuery,
): Effect.Effect<T.Page, InvalidCursor> =>
  Effect.gen(function* () {
    const given = query.before ?? query.after
    const cursor = given === undefined ? undefined : parseRef(given)

    if (given !== undefined && cursor === undefined) return yield* new InvalidCursor({ cursor: given })
    const replaced = cursor !== undefined && cursor.key !== key

    const picked =
      cursor === undefined || replaced
        ? messages.slice(-query.limit)
        : query.before !== undefined
          ? messages.filter((m) => offsetOf(m.id) < cursor.offset).slice(-query.limit)
          : cursor.offset >= end
            ? []
            : messages.slice(Math.max(0, messages.findIndex((m) => offsetOf(m.id) >= cursor.offset) - 1))

    const first = picked[0]

    return {
      messages: picked.map((m) => ({ ...m, parts: m.parts.map(T.summary) })),
      cursor: { before: first !== undefined && first !== messages[0] ? first.id : null, after: refAt(key, end) },
      replaced,
    }
  })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const sessionStore = yield* SessionStore.Service
    const harnesses = yield* Harnesses.Service
    const userHome = yield* Config.String("HOME").pipe(Config.withDefault(""))

    const read = Effect.fn("Transcript.read")(function* (sessionId: string) {
      const row = yield* sessionStore.sessionIdentity(sessionId)
      const harness = row?.harness ?? ""
      const reader = harnesses.find(harness)?.transcript

      if (row === undefined || reader === undefined) return { harness, file: undefined }
      const key = row.harnessSessionId

      if (key === null) return { harness, reader, file: undefined }
      const path = reader.path({ userHome, directory: row.directory, harnessSessionId: key })
      const bytes = yield* fs.readFile(path).pipe(Effect.option)

      if (Option.isNone(bytes)) return { harness, reader, file: undefined }
      const { lines, end } = linesOf(bytes.value, key)
      const local = relativeTo(row.directory)
      const messages = reader.decode(lines).map((m) => ({ ...m, parts: m.parts.map(local) }))

      return { harness, reader, file: { key, end, messages } }
    })

    return Service.of({
      page: Effect.fn("Transcript.page")(function* (sessionId, query) {
        const { harness, reader, file } = yield* read(sessionId)

        if (reader === undefined) return unsupported(harness)

        return file === undefined ? EMPTY : yield* pick(file.messages, file.key, file.end, query)
      }),
      part: Effect.fn("Transcript.part")(function* (sessionId, ref) {
        const { file } = yield* read(sessionId)
        const part = file?.messages.flatMap((m) => m.parts).find((p) => T.refOf(p) === ref)

        return part === undefined ? yield* new T.PartNotFound({ part: ref }) : { part }
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, Harnesses.node, PlatformNode.fileSystem],
})
