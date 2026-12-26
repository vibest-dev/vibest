import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import { InvalidCursor } from "@vibest/schema/page"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { InboxStore } from "../inbox/store.ts"
import { SessionStore } from "./store.ts"
import { earlier, endOf, later, refAt, type Stretch, stretchAt } from "./transcript-file.ts"
import { deliveredIn, inTurns, turnOf, waitingIn } from "./transcript-turns.ts"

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

const FIRST_READ = 256 * 1024

const LARGEST_READ = 8 * 1024 * 1024

const nextRead = (read: number) => Math.min(LARGEST_READ, Math.max(FIRST_READ, read))

const REF = /^(.+):(\d+)(?:\.[^:]*)?$/

const parseRef = (ref: string) => {
  const match = REF.exec(ref)

  return match === null ? undefined : { key: match[1]!, offset: Number(match[2]) }
}

const offsetOf = (ref: string) => parseRef(ref)?.offset ?? 0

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

const isWithinOneTurn = (a: T.Message | undefined, b: T.Message | undefined) =>
  a?.metadata.executionId !== undefined && a.metadata.executionId === b?.metadata.executionId

const answered = (part: T.Part) => part.type !== "dynamic-tool" || part.state !== "input-available"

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

      return { harness, reader, file: { key, path, directory: row.directory, skipped: reader.skipped } }
    })

    type Source = Effect.Success<ReturnType<typeof source>>

    type File = NonNullable<Source["file"]>

    const readIn = (
      file: File,
      reader: PluginHarness.TranscriptReader,
      { lines }: Stretch,
      shown?: number,
    ): Messages => {
      const local = relativeTo(file.directory)

      const messages = reader.decode(lines, shown === undefined ? undefined : refAt(file.key, shown))

      return messages.map((m) => ({ ...m, parts: m.parts.map(local) }))
    }

    const inTheirTurns = Effect.fnUntraced(function* (sessionId: string, messages: Messages) {
      const since = messages.find((m) => m.metadata.time !== undefined)?.metadata.time
      const executions = since === undefined ? [] : yield* sessionStore.executionsSince(sessionId, since)

      return { executions, placed: inTurns(messages, executions) }
    })

    const pageIn = Effect.fnUntraced(function* (
      sessionId: string,
      file: File,
      reader: PluginHarness.TranscriptReader,
      { before, after, limit }: { before?: number; after?: number; limit: number },
    ) {
      let stretch =
        before === undefined ? yield* endOf(fs, file) : yield* later(fs, file, stretchAt(before), FIRST_READ)

      const middle = before ?? stretch.to
      let isRefresh = after !== undefined && after < middle
      let goes: "earlier" | "later" = "earlier"

      while (true) {
        stretch =
          goes === "earlier"
            ? yield* earlier(fs, file, stretch, nextRead(middle - stretch.from), (isRefresh && after) || 0)
            : yield* later(fs, file, stretch, nextRead(stretch.to - middle))

        const read = readIn(file, reader, stretch, before)

        if (isRefresh && stretch.from === after) {
          if (read[0] !== undefined && offsetOf(read[0].id) === after && read.length <= limit)
            return { ...(yield* inTheirTurns(sessionId, read)), start: 0, end: read.length, replaced: false }

          isRefresh = false
        }

        const begun = read.findIndex(({ role }) => role === "user")
        const messages = stretch.from === 0 ? read : begun === -1 ? [] : read.slice(begun)
        const end = before === undefined ? messages.length : messages.filter((m) => offsetOf(m.id) < before).length
        const start = Math.max(0, end - limit)
        goes = "earlier"

        if (stretch.from > 0 && start === 0) continue
        const { executions, placed } = yield* inTheirTurns(sessionId, messages)

        if (stretch.from > 0 && isWithinOneTurn(placed[0], placed[start])) continue
        goes = "later"

        if (!stretch.ended && isWithinOneTurn(placed[end - 1], placed.at(-1))) continue

        return { executions, placed, start, end, replaced: true }
      }
    })

    const pageOf = Effect.fnUntraced(function* (
      sessionId: string,
      { executions, placed, start, end }: Omit<Effect.Success<ReturnType<typeof pageIn>>, "replaced">,
    ) {
      const shown = new Set(placed.slice(start, end).map((m) => m.metadata.executionId))
      const turns = executions.filter(({ executionId }) => shown.has(executionId))

      const handed = yield* Effect.forEach(turns, ({ executionId }) =>
        Effect.map(inboxStore.handedIn(sessionId, executionId), (rows) => [executionId, rows] as const),
      )

      const messages = deliveredIn(placed, new Map(handed))

      return {
        messages,
        shown: messages.slice(start, end).map(summarized),
        turns: turns.map((turn) => turnOf(placed, turn)),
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

        const { limit } = query
        const from = cursor?.key === file?.key ? cursor?.offset : undefined
        const older = from !== undefined && query.before !== undefined
        const nothing = { executions: [], placed: [], start: 0, end: 0, replaced: true }

        const read = (range: Parameters<typeof pageIn>[3]) =>
          file === undefined ? Effect.succeed(nothing) : pageIn(sessionId, file, reader, range)

        const page = yield* read(
          older ? { before: from, limit } : { ...(from !== undefined && { after: from }), limit },
        )

        const { messages, shown, turns } = yield* pageOf(sessionId, page)
        const newest = older ? yield* read({ limit: 1 }) : page

        return {
          messages: shown,
          turns,
          ...(!older && { waiting: waitingIn(yield* inboxStore.undeliveredTo(sessionId), messages) }),
          cursor: {
            before: (page.start > 0 && page.placed[page.start]?.id) || null,
            after: lastTurnStart(newest.placed)?.id ?? null,
          },
          replaced: page.replaced && cursor !== undefined && !older,
        }
      }),
      part: Effect.fn("Transcript.part")(function* (sessionId, ref) {
        const at = parseRef(ref)
        const { reader, file } = yield* source(sessionId)

        if (at === undefined || reader === undefined || file === undefined || at.key !== file.key)
          return yield* new T.PartNotFound({ part: ref })

        let stretch = stretchAt(at.offset)

        while (true) {
          stretch = yield* later(fs, file, stretch, nextRead(stretch.to - stretch.from))
          const messages = readIn(file, reader, stretch, at.offset)
          const holder = messages.findIndex(({ parts }) => parts.some((part) => T.refOf(part) === ref))
          const part = messages[holder]?.parts.find((p) => T.refOf(p) === ref)

          if (part === undefined) return yield* new T.PartNotFound({ part: ref })

          if (stretch.ended || answered(part) || holder < messages.length - 1) return { part }
        }
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, InboxStore.node, Harnesses.node, Harness.node, PlatformNode.fileSystem],
})
