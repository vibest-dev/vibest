import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import { InvalidCursor } from "@vibest/schema/page"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer, Option, Stream } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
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

export class Service extends Context.Service<Service, Interface>()("@vibest/Transcript") {}

const NEWLINE = 10

const refAt = (key: string, offset: number) => `${key}:${offset}`

const PART_REF = /^(.+):(\d+)(?:\.[^:]*)?$/

const AFTER = /^(.+):(\d+):(\d+)$/

const parseRef = (ref: string) => {
  const match = PART_REF.exec(ref)

  return match === null ? undefined : { key: match[1]!, offset: Number(match[2]) }
}

const parseAfter = (cursor: string) => {
  const match = AFTER.exec(cursor)

  return match === null ? undefined : { key: match[1]!, start: Number(match[2]), end: Number(match[3]) }
}

const offsetOf = (ref: string) => parseRef(ref)?.offset ?? 0

export const linesOf = (bytes: Uint8Array, key: string, base = 0) => {
  const decoder = new TextDecoder()
  const lines: Array<T.Line> = []
  let start = 0

  for (let i = 0; i < bytes.length; i++)
    if (bytes[i] === NEWLINE) {
      lines.push({ ref: refAt(key, base + start), text: decoder.decode(bytes.subarray(start, i)) })
      start = i + 1
    }

  return { lines, end: base + start }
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

interface Decoded {
  readonly key: string
  readonly end: number
  readonly messages: ReadonlyArray<T.Message>
}

const afterOf = (decoded: Decoded, fallback: number) => {
  const last = decoded.messages.at(-1)

  return `${decoded.key}:${last === undefined ? fallback : offsetOf(last.id)}:${decoded.end}`
}

const pageOf = (decoded: Decoded, picked: ReadonlyArray<T.Message>, before: string | null, replaced: boolean) => ({
  messages: picked.map((m) => ({ ...m, parts: m.parts.map(T.summary) })),
  cursor: { before, after: afterOf(decoded, decoded.end) },
  replaced,
})

export const latest = (decoded: Decoded, limit: number, replaced = false): T.Page => {
  const picked = decoded.messages.slice(-limit)
  const first = picked[0]

  return pageOf(decoded, picked, first !== undefined && first !== decoded.messages[0] ? first.id : null, replaced)
}

export const older = (decoded: Decoded, offset: number, limit: number): T.Page => {
  const earlier = decoded.messages.filter((m) => offsetOf(m.id) < offset)
  const picked = earlier.slice(-limit)
  const first = picked[0]

  return pageOf(decoded, picked, first !== undefined && first !== earlier[0] ? first.id : null, false)
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const sessionStore = yield* SessionStore.Service
    const harnesses = yield* Harnesses.Service
    const harnessHost = yield* Harness.Service
    const userHome = yield* Config.String("HOME").pipe(Config.withDefault(""))

    const source = Effect.fn("Transcript.source")(function* (sessionId: string) {
      const row = yield* sessionStore.sessionIdentity(sessionId)
      const harness = row?.harness ?? ""
      const reader = harnesses.find(harness)?.transcript

      if (row === undefined || reader === undefined) return { harness, file: undefined }
      const key = row.harnessSessionId

      if (key === null) return { harness, reader, file: undefined }
      const at = { userHome, directory: row.directory, harnessSessionId: key }

      const configDir = reader.configDirEnv === undefined ? undefined : yield* harnessHost.loginEnv(reader.configDirEnv)

      const configured = reader.path({ ...at, configDir })
      const written = yield* fs.exists(configured).pipe(Effect.orElseSucceed(() => false))
      const path = written ? configured : reader.path(at)

      return { harness, reader, file: { key, path, directory: row.directory } }
    })

    const decodeFrom = (
      file: { readonly key: string; readonly path: string; readonly directory: string },
      reader: PluginHarness.TranscriptReader,
      offset: number,
    ) =>
      fs.stream(file.path, { offset }).pipe(
        Stream.runCollect,
        Effect.map((chunks): Decoded => {
          const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
          chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0)
          const { lines, end } = linesOf(bytes, file.key, offset)
          const local = relativeTo(file.directory)

          return {
            key: file.key,
            end,
            messages: reader.decode(lines).map((m) => ({ ...m, parts: m.parts.map(local) })),
          }
        }),
        Effect.option,
      )

    return Service.of({
      page: Effect.fn("Transcript.page")(function* (sessionId, query) {
        const given = query.before ?? query.after
        const before = query.before === undefined ? undefined : parseRef(query.before)
        const after = query.after === undefined ? undefined : parseAfter(query.after)

        if (given !== undefined && before === undefined && after === undefined)
          return yield* new InvalidCursor({ cursor: given })
        const { harness, reader, file } = yield* source(sessionId)

        if (reader === undefined) return unsupported(harness)

        if (file === undefined) return EMPTY
        const cursorKey = before?.key ?? after?.key
        const replaced = cursorKey !== undefined && cursorKey !== file.key

        if (after !== undefined && !replaced) {
          const tail = yield* decodeFrom(file, reader, after.start)

          if (Option.isNone(tail)) return EMPTY

          if (tail.value.end <= after.end)
            return { messages: [], cursor: { before: null, after: query.after ?? null }, replaced: false }

          const anchored = tail.value.messages[0]?.id === refAt(file.key, after.start)

          if (anchored && tail.value.messages.length <= query.limit)
            return pageOf(tail.value, tail.value.messages, null, false)
        }

        const whole = yield* decodeFrom(file, reader, 0)

        if (Option.isNone(whole)) return EMPTY

        return before !== undefined && !replaced
          ? older(whole.value, before.offset, query.limit)
          : latest(whole.value, query.limit, replaced || after !== undefined)
      }),
      part: Effect.fn("Transcript.part")(function* (sessionId, ref) {
        const at = parseRef(ref)
        const { reader, file } = yield* source(sessionId)

        if (at === undefined || reader === undefined || file === undefined || at.key !== file.key)
          return yield* new T.PartNotFound({ part: ref })

        const tail = yield* decodeFrom(file, reader, at.offset)

        const part = Option.getOrUndefined(tail)
          ?.messages.flatMap((m) => m.parts)
          .find((p) => T.refOf(p) === ref)

        return part === undefined ? yield* new T.PartNotFound({ part: ref }) : { part }
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, Harnesses.node, Harness.node, PlatformNode.fileSystem],
})
