import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import { InvalidCursor } from "@vibest/schema/page"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer, Stream } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { InboxStore } from "../inbox/store.ts"
import { SessionStore } from "./store.ts"
import { deliveredIn, inTurns, turnOf, waitingIn } from "./transcript-turns.ts"

export * as Transcript from "./transcript-before.ts"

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

const REF = /^(.+):(\d+)(?:\.[^:]*)?$/

const parseRef = (ref: string) => {
  const match = REF.exec(ref)

  return match === null ? undefined : { key: match[1]!, offset: Number(match[2]) }
}

const offsetOf = (ref: string) => parseRef(ref)?.offset ?? 0

export const linesOf = (bytes: Uint8Array, key: string, base = 0): ReadonlyArray<T.Line> => {
  const decoder = new TextDecoder()
  const lines: Array<T.Line> = []
  let start = 0

  for (let i = 0; i < bytes.length; i++)
    if (bytes[i] === NEWLINE) {
      lines.push({ ref: refAt(key, base + start), text: decoder.decode(bytes.subarray(start, i)) })
      start = i + 1
    }

  return lines
}

const relativeTo = (directory: string) => {
  const local = (path: string) => (path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : path)

  return (part: T.Part): T.Part => {
    if (part.type === "data-vibest-edit") return { ...part, data: { ...part.data, path: local(part.data.path) } }

    if (part.type !== "dynamic-tool") return part
    const { vibest } = part.callProviderMetadata

    return { ...part, callProviderMetadata: { vibest: { ...vibest, title: local(vibest.title) } } }
  }
}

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

type Messages = ReadonlyArray<T.Read>

const lastTurnStart = (messages: ReadonlyArray<T.Message>) => {
  const last = messages.at(-1)
  const executionId = last?.metadata.executionId

  return executionId === undefined ? last : messages.find((m) => m.metadata.executionId === executionId)
}

const summarized = (message: T.Message): T.Message => ({ ...message, parts: message.parts.map(T.summary) })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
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

    const read = (
      file: { readonly key: string; readonly path: string; readonly directory: string } | undefined,
      reader: PluginHarness.TranscriptReader,
      offset: number,
    ): Effect.Effect<Messages> =>
      file === undefined
        ? Effect.succeed([])
        : fs.stream(file.path, { offset }).pipe(
            Stream.runCollect,
            Effect.map((chunks): Messages => {
              const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
              chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0)
              const local = relativeTo(file.directory)

              return reader.decode(linesOf(bytes, file.key, offset)).map((m) => ({ ...m, parts: m.parts.map(local) }))
            }),
            Effect.orElseSucceed((): Messages => []),
          )

    const pageOf = Effect.fnUntraced(function* (
      sessionId: string,
      all: Messages,
      { start, end, latest, replaced }: { start: number; end: number; latest: boolean; replaced: boolean },
    ) {
      const since = all.find((m) => m.metadata.time !== undefined)?.metadata.time
      const executions = since === undefined ? [] : yield* sessionStore.executionsSince(sessionId, since)
      const placed = inTurns(all, executions)
      const shown = new Set(placed.slice(start, end).map((m) => m.metadata.executionId))
      const turns = executions.filter(({ executionId }) => shown.has(executionId))

      const handed = yield* Effect.forEach(turns, ({ executionId }) =>
        Effect.map(inboxStore.handedIn(sessionId, executionId), (rows) => [executionId, rows] as const),
      )

      const messages = deliveredIn(placed, new Map(handed))

      return {
        messages: messages.slice(start, end).map(summarized),
        turns: turns.map((turn) => turnOf(placed, turn)),
        ...(latest && { waiting: waitingIn(yield* inboxStore.undeliveredTo(sessionId), messages) }),
        cursor: { before: (start > 0 && all[start]?.id) || null, after: lastTurnStart(placed)?.id ?? null },
        replaced,
      }
    })

    return Service.of({
      page: Effect.fn("Transcript.page")(function* (sessionId, query) {
        const given = query.before ?? query.after
        const cursor = given === undefined ? undefined : parseRef(given)

        if (given !== undefined && cursor === undefined) return yield* new InvalidCursor({ cursor: given })
        const { harness, reader, file } = yield* source(sessionId)

        if (reader === undefined) {
          const undelivered = yield* inboxStore.undeliveredTo(sessionId)
          const waiting = undelivered.filter(({ status }) => status !== "delivered")

          return { ...unsupported(harness), waiting: waitingIn(waiting, []) }
        }

        const from = cursor?.key === file?.key ? cursor?.offset : undefined

        if (from !== undefined && query.before === undefined) {
          const tail = yield* read(file, reader, from)

          if (tail[0] !== undefined && offsetOf(tail[0].id) === from && tail.length <= query.limit)
            return yield* pageOf(sessionId, tail, { start: 0, end: tail.length, latest: true, replaced: false })
        }

        const all = yield* read(file, reader, 0)
        const older = from !== undefined && query.before !== undefined
        const end = older ? all.filter((m) => offsetOf(m.id) < from).length : all.length

        return yield* pageOf(sessionId, all, {
          start: Math.max(0, end - query.limit),
          end,
          latest: !older,
          replaced: cursor !== undefined && !older,
        })
      }),
      part: Effect.fn("Transcript.part")(function* (sessionId, ref) {
        const at = parseRef(ref)
        const { reader, file } = yield* source(sessionId)

        if (at === undefined || reader === undefined || file === undefined || at.key !== file.key)
          return yield* new T.PartNotFound({ part: ref })

        const messages = yield* read(file, reader, at.offset)
        const part = messages.flatMap((m) => m.parts).find((p) => T.refOf(p) === ref)

        return part === undefined ? yield* new T.PartNotFound({ part: ref }) : { part }
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, InboxStore.node, Harnesses.node, Harness.node, PlatformNode.fileSystem],
})
