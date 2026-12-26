import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import { InvalidCursor } from "@vibest/schema/page"
import { ProcessEvent } from "@vibest/schema/process-event"
import type { InboxRow } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer } from "effect"
import { Base64 } from "effect/encoding"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { InboxStore } from "../inbox/store.ts"
import { Attachments, saidIn } from "./attachments.ts"
import { SessionStore } from "./store.ts"
import {
  deliveredIn,
  inTurns,
  isRootFirstInput,
  ROUNDED_UP,
  type Turn,
  turnOf,
  type Waiting,
  waitingIn,
  withIdles,
} from "./transcript-turns.ts"

export * as Transcript from "./transcript.ts"

export interface PageQuery {
  readonly before?: string | undefined
  readonly after?: string | undefined
  readonly limit: number
}

export interface Page {
  readonly messages: ReadonlyArray<T.Message>
  readonly turns?: ReadonlyArray<Turn>
  readonly ends?: ReadonlySet<string>
  readonly waiting?: ReadonlyArray<Waiting>
  readonly cursor: { readonly before: string | null; readonly after: string | null }
  readonly replaced: boolean
}

export interface Interface {
  readonly page: (sessionId: string, query: PageQuery) => Effect.Effect<Page, InvalidCursor>
  readonly list: (
    sessionId: string,
    query: { readonly limit: number; readonly cursor?: string | undefined },
  ) => Effect.Effect<T.MessagePage, InvalidCursor>
  readonly part: (sessionId: string, ref: string) => Effect.Effect<{ readonly part: T.Part }, T.MessageNotFound>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Transcript") {}

const REF = /^(.+):(\d+)(?:[.@][^:]*)?$/

const parseRef = (ref: string) => {
  const match = REF.exec(ref)

  return match === null ? undefined : { key: match[1]!, offset: Number(match[2]) }
}

const FILE_OF_CALL = /\.file\d+$/

const offsetOf = (ref: string) => parseRef(ref)?.offset ?? 0

const relativeTo = (directory: string) => {
  const local = (path: string) => (path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : path)

  return (part: T.Part): T.Part => {
    if (part.type === "data-vibest-edit") return { ...part, data: { ...part.data, path: local(part.data.path) } }

    if (part.type !== "dynamic-tool") return part
    const { vibest } = part.callProviderMetadata

    const title = vibest.title === directory ? "" : local(vibest.title)

    return { ...part, callProviderMetadata: { vibest: { ...vibest, title } } }
  }
}

const SENT_FILE = /^file:(\d+)\/(.+)$/

const sentFile = (messageId: number, name: string, size: number, url = ""): typeof T.FilePart.Type => ({
  type: "file",
  mediaType: T.mediaTypeOf(name),
  filename: name,
  url,
  providerMetadata: { vibest: { ref: `file:${messageId}/${name}`, size } },
})

const NOT_FOUND = "Vibest did not find the record of this conversation on the computer where the agent runs"

const LIST_CURSOR = /^(older|newer):(.+)$/

const unsupported = (harness: string, why: string, replaced: boolean): Page => ({
  messages: [
    {
      id: "unsupported",
      role: "assistant",
      metadata: { harness },
      parts: [T.notice("unsupported", why)],
    },
  ],
  cursor: { before: null, after: null },
  replaced,
})

type Messages = ReadonlyArray<T.Read>

type Session = Parameters<Attachments.Interface["shown"]>[0]

const lastTurnStart = (messages: ReadonlyArray<T.Message>) => {
  const last = messages.at(-1)
  const executionId = last?.metadata.executionId

  return executionId === undefined ? last : messages.find((m) => m.metadata.executionId === executionId)
}

const turnsOf = (messages: ReadonlyArray<T.Message>) =>
  messages.flatMap(({ metadata }) => (metadata.executionId === undefined ? [] : [metadata.executionId]))

const answered = (part: T.Part) => part.type !== "dynamic-tool" || part.state !== "input-available"

const summarized = (message: T.Message): T.Message => ({ ...message, parts: message.parts.map(T.summary) })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const bus = yield* Bus.Service
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    const harnesses = yield* Harnesses.Service
    const harnessHost = yield* Harness.Service
    const attachments = yield* Attachments.Service
    const userHome = yield* Config.String("HOME").pipe(Config.withDefault(""))

    const source = Effect.fn("Transcript.source")(function* (sessionId: string) {
      const row = yield* sessionStore.sessionIdentity(sessionId)
      const harness = row?.harness ?? ""
      const reader = harnesses.find(harness)?.transcript

      if (row === undefined || reader === undefined) return { harness, session: row, file: undefined }
      const key = row.harnessSessionId

      if (key === null) return { harness, session: row, reader, file: undefined }
      const at = { userHome, directory: row.directory, harnessSessionId: key }

      const written = Effect.fnUntraced(function* (from: PluginHarness.TranscriptSource) {
        const file = yield* reader.file(from)

        if (file === undefined) return undefined

        return (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) ? file : undefined
      })

      const configDir = reader.configDirEnv === undefined ? undefined : yield* harnessHost.loginEnv(reader.configDirEnv)
      const configured = configDir === undefined ? undefined : yield* written({ ...at, configDir })
      const path = configured ?? (yield* written(at))

      if (path !== undefined) return { harness, session: row, reader, file: { key, path, directory: row.directory } }
      const processes = yield* bus.storedOf(sessionId, [ProcessEvent.Started, ProcessEvent.Updated])
      const since = processes.find(({ data }) => data.harnessSessionId === key)?.created ?? 0
      const turns = yield* sessionStore.executionsSince(sessionId, since)

      const missing = turns.some(({ endedAt }) => endedAt !== null)

      return { harness, session: row, reader, file: undefined, missing }
    })

    const shownTo = <R extends InboxRow & { readonly handoff: boolean }>(
      session: Session | undefined,
      rows: ReadonlyArray<R>,
    ) =>
      session === undefined
        ? Effect.succeed([])
        : Effect.forEach(rows, (row) =>
            Effect.map(saidIn(attachments, session, row), ({ text, files }) => ({
              ...row,
              shown: text,
              files: files.map(({ name, size }) => sentFile(row.id, name, size)),
            })),
          )

    type File = NonNullable<Effect.Success<ReturnType<typeof source>>["file"]>

    const versionOf = Effect.fnUntraced(function* (
      sessionId: string,
      file: File,
      reader: PluginHarness.TranscriptReader,
    ) {
      const told = yield* bus.sequenceOf(sessionId)
      const written = yield* reader.version(file.path, file.key)

      return written === undefined ? undefined : `${told}.${written}`
    })

    const readIn = (file: File, { messages }: PluginHarness.TranscriptStretch): Messages =>
      messages.map((m) => ({ ...m, parts: m.parts.map(relativeTo(file.directory)) }))

    const inTheirTurns = Effect.fnUntraced(function* (sessionId: string, messages: Messages) {
      const since = messages.find((m) => m.metadata.time !== undefined)?.metadata.time
      const executions = since === undefined ? [] : yield* sessionStore.executionsSince(sessionId, since - ROUNDED_UP)

      return { executions, placed: inTurns(messages, executions) }
    })

    const pageIn = Effect.fnUntraced(function* (
      sessionId: string,
      file: File,
      reader: PluginHarness.TranscriptReader,
      { before, after, limit }: { before?: number; after?: number; limit: number },
    ) {
      const opened = yield* reader.open(file.path, file.key, before)
      let stretch = before === undefined ? opened : yield* opened.later
      let isRefresh = after !== undefined && after < stretch.from
      let goes: "earlier" | "later" = "earlier"

      while (true) {
        stretch = yield* goes === "earlier" ? stretch.earlier((isRefresh && after) || 0) : stretch.later
        const read = readIn(file, stretch)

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

        const known = turnsOf(placed)
        const shown = turnsOf(placed.slice(start, end))

        if (stretch.from > 0 && known[0]! >= shown[0]! - 1) continue
        goes = "later"

        if (!stretch.ended && (stretch.waits || (shown.length > 0 && known.at(-1) === shown.at(-1)))) continue

        return { executions, placed, start, end, replaced: true }
      }
    })

    const whole = Effect.fnUntraced(function* (part: T.Part, reader: PluginHarness.TranscriptReader, file: string) {
      if (part.type === "dynamic-tool" && part.callProviderMetadata.vibest.size === 0) return undefined

      if (part.type !== "file" || reader.attachment === undefined || part.url.startsWith("data:")) return part
      const bytes = yield* reader.attachment(file, part.url)

      return bytes && { ...part, url: `data:${part.mediaType};base64,${Base64.encode(bytes)}` }
    })

    const pageOf = Effect.fnUntraced(function* (
      sessionId: string,
      session: Session | undefined,
      { executions, placed, start, end }: Omit<Effect.Success<ReturnType<typeof pageIn>>, "replaced">,
    ) {
      const shown = new Set(placed.slice(start, end).map((m) => m.metadata.executionId))
      const turns = executions.filter(({ executionId }) => shown.has(executionId))

      const handedTo = new Set(turns.flatMap(({ executionId }) => [executionId - 1, executionId]))

      const handed = yield* Effect.forEach(handedTo, (executionId) =>
        inboxStore.handedIn(sessionId, executionId).pipe(
          Effect.flatMap((rows) => shownTo(session, rows)),
          Effect.map((rows) => [executionId, rows] as const),
        ),
      )

      const messages = deliveredIn(placed, new Map(handed))

      return {
        messages,
        shown: messages
          .slice(start, end)
          .filter((message) => !isRootFirstInput(message))
          .map(summarized),
        turns: turns.map((turn) => turnOf(placed, turn)),
        ends: new Set(new Map(placed.map((m) => [m.metadata.executionId, m.id])).values()),
      }
    })

    const service: Interface = {
      page: Effect.fn("Transcript.page")(function* (sessionId, query) {
        const given = query.before ?? query.after
        const cursor = given === undefined ? undefined : parseRef(given)

        if (given !== undefined && cursor === undefined) return yield* new InvalidCursor({ cursor: given })
        const { harness, session, reader, file, missing } = yield* source(sessionId)
        const { limit } = query
        const from = cursor?.key === file?.key ? cursor?.offset : undefined
        const older = from !== undefined && query.before !== undefined

        const version =
          older || file === undefined || reader === undefined ? undefined : yield* versionOf(sessionId, file, reader)

        const undelivered = older ? [] : yield* shownTo(session, yield* inboxStore.undeliveredTo(sessionId))

        const queued = waitingIn(
          undelivered.filter(({ status }) => status !== "delivered"),
          [],
        )

        if (reader === undefined || missing) {
          const why = missing ? NOT_FOUND : `Vibest cannot read ${harness} transcripts yet`

          return { ...unsupported(harness, why, query.after !== undefined), waiting: queued }
        }

        if (from !== undefined && version !== undefined && query.after?.endsWith(`@${version}`))
          return {
            messages: [],
            turns: [],
            ends: new Set(),
            waiting: queued,
            cursor: { before: null, after: query.after },
            replaced: false,
          }

        const nothing = { executions: [], placed: [], start: 0, end: 0, replaced: true }

        const read = (range: Parameters<typeof pageIn>[3]) =>
          file === undefined ? Effect.succeed(nothing) : pageIn(sessionId, file, reader, range)

        const page = yield* read(
          older ? { before: from, limit } : { ...(from !== undefined && { after: from }), limit },
        )

        const { messages, shown, turns, ends } = yield* pageOf(sessionId, session, page)
        const newest = older ? yield* read({ limit: 1 }) : page
        const after = lastTurnStart(newest.placed)?.id ?? null
        const waiting = waitingIn(undelivered, messages)
        const isTold = version !== undefined && waiting.length === queued.length

        return {
          messages: shown,
          turns,
          ends,
          ...(!older && { waiting }),
          cursor: {
            before: (page.start > 0 && page.placed[page.start]?.id) || null,
            after: after !== null && isTold ? `${after}@${version}` : after,
          },
          replaced: page.replaced && cursor !== undefined && !older,
        }
      }),
      list: Effect.fn("Transcript.list")(function* (sessionId, { limit, cursor }) {
        const [, way, at] = LIST_CURSOR.exec(cursor ?? "") ?? []
        const invalid = new InvalidCursor({ cursor: cursor ?? "" })

        if (cursor !== undefined && at === undefined) return yield* invalid

        const read = yield* service
          .page(sessionId, { limit, before: way === "older" ? at : undefined, after: way === "newer" ? at : undefined })
          .pipe(Effect.mapError(() => invalid))

        if (cursor !== undefined && read.replaced) return yield* invalid
        const { before, after } = read.cursor

        return {
          data: withIdles(read.messages, read.turns ?? [], read.ends ?? new Set()).toReversed(),
          cursor: {
            ...(after !== null && way !== "older" && { previous: `newer:${after}` }),
            ...(before !== null && way !== "newer" && { next: `older:${before}` }),
          },
        }
      }),
      part: Effect.fn("Transcript.part")(function* (sessionId, ref) {
        const notFound = new T.MessageNotFound({ sessionId, messageId: ref })
        const at = parseRef(ref)
        const { session, reader, file } = yield* source(sessionId)
        const sent = SENT_FILE.exec(ref)

        if (session !== undefined && sent !== null) {
          const messageId = Number(sent[1])

          const { name, content } = yield* attachments
            .read(session, messageId, sent[2]!)
            .pipe(Effect.mapError(() => notFound))

          const url = `data:${T.mediaTypeOf(name)};base64,${Base64.encode(content)}`

          return { part: sentFile(messageId, name, content.length, url) }
        }

        if (at === undefined || reader === undefined || file === undefined || at.key !== file.key)
          return yield* notFound

        const call = ref.replace(FILE_OF_CALL, "")
        let stretch = yield* reader.open(file.path, file.key, at.offset)

        while (true) {
          stretch = yield* stretch.later
          const messages = readIn(file, stretch)
          const holder = messages.findIndex(({ parts }) => parts.some((part) => T.refOf(part) === call))
          const parts = messages[holder]?.parts ?? []
          const made = parts.find((p) => T.refOf(p) === call)

          if (
            made !== undefined &&
            !stretch.ended &&
            !answered(made) &&
            (stretch.waits || holder === messages.length - 1)
          )
            continue

          const found = parts.find((p) => T.refOf(p) === ref)

          const part = found && (yield* whole(found, reader, file.path))

          return part === undefined ? yield* notFound : { part }
        }
      }),
    }

    return Service.of(service)
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    SessionStore.node,
    InboxStore.node,
    Harnesses.node,
    Harness.node,
    Attachments.node,
    PlatformNode.fileSystem,
  ],
})
