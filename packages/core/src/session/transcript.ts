import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import { InvalidCursor } from "@vibest/schema/page"
import { ProcessEvent } from "@vibest/schema/process-event"
import { type InboxRow, Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FiberMap, FileSystem, Layer } from "effect"
import { Base64 } from "effect/encoding"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { InboxStore } from "../inbox/store.ts"
import { Attachments, saidIn } from "./attachments.ts"
import { SessionStore } from "./store.ts"
import { deliveredIn, inTurns, isRootFirstInput, ROUNDED_UP, withIdles } from "./transcript-turns.ts"

export * as Transcript from "./transcript.ts"

export interface ListQuery {
  readonly limit: number
  readonly cursor?: string | undefined
}

export interface Interface {
  readonly list: (sessionId: string, query: ListQuery) => Effect.Effect<T.MessagePage, InvalidCursor>
  readonly get: (sessionId: string, messageId: string) => Effect.Effect<T.Message, T.MessageNotFound>
  readonly follow: (sessionId: Session.Id) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Transcript") {}

const REF = /^(.+):(\d+)(?:\.[^:]*)?$/

const parseRef = (ref: string) => {
  const match = REF.exec(ref)

  return match === null ? undefined : { key: match[1]!, offset: Number(match[2]) }
}

const offsetOf = (ref: string) => parseRef(ref)?.offset ?? 0

const CURSOR = /^(older|newer):(.+):(\d+)(?:@(.+))?$/

const parseCursor = (cursor: string) => {
  const match = CURSOR.exec(cursor)

  return match === null ? undefined : { way: match[1]!, key: match[2]!, offset: Number(match[3]), mark: match[4] }
}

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

const sentFile = (messageId: number, name: string, size: number): typeof T.FilePart.Type => ({
  type: "file",
  mediaType: T.mediaTypeOf(name),
  filename: name,
  url: "",
  providerMetadata: { vibest: { ref: `file:${messageId}/${name}`, size } },
})

const dataUrl = (mediaType: string, bytes: Uint8Array) => `data:${mediaType};base64,${Base64.encode(bytes)}`

const unsupported = (harness: string, why: string): T.MessagePage => ({
  data: [{ id: "unsupported", role: "assistant", metadata: { harness }, parts: [T.notice("unsupported", why)] }],
  cursor: {},
})

const CHANGES_MESSAGES = [
  SessionEvent.ExecutionAllocated,
  SessionEvent.ExecutionCompleted,
  SessionEvent.ExecutionFailed,
  SessionEvent.ExecutionInterrupted,
  SessionEvent.ExecutionUnresolved,
  SessionEvent.InboxDelivered,
]

const NOT_FOUND = "Vibest did not find the record of this conversation on the computer where the agent runs"

const LOOK = "500 millis"

const LOOKS_AT_REST = 5

type Messages = ReadonlyArray<T.Read>

type Owner = Parameters<Attachments.Interface["shown"]>[0]

const lastTurnStart = (messages: ReadonlyArray<T.Message>) => {
  const last = messages.at(-1)
  const executionId = last?.metadata.executionId

  return executionId === undefined ? last : messages.find((m) => m.metadata.executionId === executionId)
}

const turnsOf = (messages: ReadonlyArray<T.Message>) =>
  messages.flatMap(({ metadata }) => (metadata.executionId === undefined ? [] : [metadata.executionId]))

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
      session: Owner | undefined,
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

    const readIn = (file: File, { messages }: PluginHarness.TranscriptStretch): Messages =>
      messages.map((m) => ({ ...m, parts: m.parts.map(relativeTo(file.directory)) }))

    const inTheirTurns = Effect.fnUntraced(function* (sessionId: string, messages: Messages) {
      const since = messages.find((m) => m.metadata.time !== undefined)?.metadata.time
      const executions = since === undefined ? [] : yield* sessionStore.executionsSince(sessionId, since - ROUNDED_UP)

      return { executions, placed: inTurns(messages, executions) }
    })

    const withWholeTurns = Effect.fnUntraced(function* (
      sessionId: string,
      file: File,
      opened: PluginHarness.TranscriptStretch,
      limit: number,
      endIn: (messages: Messages) => number,
    ) {
      let stretch = opened
      let goes: "earlier" | "later" = "earlier"

      while (true) {
        stretch = yield* goes === "earlier" ? stretch.earlier(0) : stretch.later
        const read = readIn(file, stretch)
        const begun = read.findIndex(({ role }) => role === "user")
        const messages = stretch.from === 0 ? read : begun === -1 ? [] : read.slice(begun)
        const end = endIn(messages)
        const start = Math.max(0, end - limit)
        goes = "earlier"

        if (stretch.from > 0 && start === 0) continue
        const { executions, placed } = yield* inTheirTurns(sessionId, messages)

        const known = turnsOf(placed)
        const shown = turnsOf(placed.slice(start, end))

        if (stretch.from > 0 && known[0]! >= shown[0]! - 1) continue
        goes = "later"
        const isLast = end === placed.length || (shown.length > 0 && known.at(-1) === shown.at(-1))

        if (!stretch.ended && (stretch.waits || isLast)) continue

        return { executions, placed, start, end }
      }
    })

    const upTo = Effect.fnUntraced(function* (
      sessionId: string,
      file: File,
      reader: PluginHarness.TranscriptReader,
      limit: number,
      before?: number,
    ) {
      const opened = yield* reader.open(file.path, file.key, before)
      const stretch = before === undefined ? opened : yield* opened.later

      return yield* withWholeTurns(
        sessionId,
        file,
        stretch,
        limit,
        (messages) => messages.filter(({ id }) => before === undefined || offsetOf(id) < before).length,
      )
    })

    const since = Effect.fnUntraced(function* (
      sessionId: string,
      file: File,
      reader: PluginHarness.TranscriptReader,
      limit: number,
      offset: number,
    ) {
      let stretch = yield* reader.open(file.path, file.key)

      while (stretch.from > offset && stretch.messages.length <= limit) stretch = yield* stretch.earlier(offset)
      const read = readIn(file, stretch)

      if (read[0] === undefined || offsetOf(read[0].id) !== offset) return undefined

      return { ...(yield* inTheirTurns(sessionId, read)), start: 0, end: read.length }
    })

    type Shown = Effect.Success<ReturnType<typeof withWholeTurns>>

    const withDelivered = Effect.fnUntraced(function* (
      session: Owner | undefined,
      sessionId: string,
      { placed, start, end }: Shown,
    ) {
      const turns = new Set(turnsOf(placed.slice(start, end)).flatMap((executionId) => [executionId - 1, executionId]))

      const handed = yield* Effect.forEach(turns, (executionId) =>
        inboxStore.handedIn(sessionId, executionId).pipe(
          Effect.flatMap((rows) => shownTo(session, rows)),
          Effect.map((rows) => [executionId, rows] as const),
        ),
      )

      return deliveredIn(placed, new Map(handed)).slice(start, end)
    })

    const told = new Map<string, string>()
    const followed = yield* FiberMap.make<string>()

    const lookOn = Effect.fnUntraced(function* (sessionId: Session.Id) {
      for (let rests = 0; rests < LOOKS_AT_REST; rests++) {
        const { reader, file } = yield* source(sessionId)

        if (reader === undefined) return yield* bus.publish(Session.Event.MessageUpdated, { sessionId })
        const own = yield* bus.sequenceOf(sessionId, CHANGES_MESSAGES)
        const mark = [file?.key, own, file && (yield* reader.version(file.path, file.key))].join()

        if (told.get(sessionId) !== mark) {
          yield* bus.publish(Session.Event.MessageUpdated, { sessionId })
          told.set(sessionId, mark)
          rests = 0
        }

        if ((yield* sessionStore.openExecution(sessionId)) !== undefined) rests = 0
        yield* Effect.sleep(LOOK)
      }
    })

    return Service.of({
      list: Effect.fn("Transcript.list")(function* (sessionId, { limit, cursor }) {
        const given = cursor === undefined ? undefined : parseCursor(cursor)
        const invalid = new InvalidCursor({ cursor: cursor ?? "" })
        const { harness, session, reader, file, missing } = yield* source(sessionId)

        if (cursor !== undefined && (given === undefined || given.key !== file?.key)) return yield* invalid

        if (reader === undefined) return unsupported(harness, `Vibest cannot read ${harness} transcripts yet`)

        if (file === undefined) return missing ? unsupported(harness, NOT_FOUND) : { data: [], cursor: {} }
        const own = yield* bus.sequenceOf(sessionId, CHANGES_MESSAGES)
        const version = yield* reader.version(file.path, file.key)
        const mark = version === undefined ? undefined : `${own}.${version}`

        if (mark !== undefined && given?.mark === mark) return { data: [], cursor: { previous: cursor } }
        const isNewer = given?.way === "newer"

        const read = yield* isNewer
          ? since(sessionId, file, reader, limit, given.offset)
          : upTo(sessionId, file, reader, limit, given?.offset)

        if (read === undefined) return yield* invalid
        const messages = yield* withDelivered(session, sessionId, read)
        const items = withIdles(messages, read.placed, read.executions).filter((item) => !isRootFirstInput(item))
        const room = items.findIndex(({ role }, n) => role !== "system" && items.length - n <= Math.max(limit, 2))
        const cut = Math.max(0, room)

        if (isNewer && cut > 0) return yield* invalid
        const shown = items.slice(cut).map(summarized)
        const last = given?.way === "older" ? undefined : lastTurnStart(read.placed)
        const oldest = !isNewer && read.start + cut > 0 ? shown[0] : undefined
        const placeOf = ({ id }: T.Message) => T.refAt(file.key, offsetOf(id))

        return {
          data: shown.toReversed(),
          cursor: {
            ...(last && { previous: `newer:${placeOf(last)}${mark === undefined ? "" : `@${mark}`}` }),
            ...(oldest && { next: `older:${placeOf(oldest)}` }),
          },
        }
      }),
      get: Effect.fn("Transcript.get")(function* (sessionId, messageId) {
        const notFound = new T.MessageNotFound({ sessionId, messageId })
        const at = parseRef(messageId)
        const { session, reader, file } = yield* source(sessionId)

        if (at === undefined || session === undefined || reader === undefined || at.key !== file?.key)
          return yield* notFound

        const isIt = ({ id }: T.Message) => id === messageId
        const stretch = yield* Effect.flatMap(reader.open(file.path, file.key, at.offset), ({ later }) => later)

        if (!stretch.messages.some(isIt)) return yield* notFound
        const read = yield* withWholeTurns(sessionId, file, stretch, 1, (messages) => messages.findIndex(isIt) + 1)
        const message = (yield* withDelivered(session, sessionId, read))[0]!

        const parts = yield* Effect.forEach(message.parts, (part) =>
          part.type !== "file" || part.url.startsWith("data:") || reader.attachment === undefined
            ? Effect.succeed(part)
            : Effect.map(reader.attachment(file.path, part.url), (bytes) => ({
                ...part,
                url: bytes === undefined ? "" : dataUrl(part.mediaType, bytes),
              })),
        )

        const delivered = yield* Effect.forEach(message.metadata.delivered ?? [], (sent) =>
          Effect.map(
            Effect.forEach(sent.files ?? [], (each) =>
              attachments.read(session, sent.messageId, each.filename ?? "").pipe(
                Effect.map(({ content }) => ({ ...each, url: dataUrl(each.mediaType, content) })),
                Effect.orElseSucceed(() => each),
              ),
            ),
            (files) => (files.length === 0 ? sent : { ...sent, files }),
          ),
        )

        const metadata = delivered.length === 0 ? message.metadata : { ...message.metadata, delivered }

        return { ...message, metadata, parts }
      }),
      follow: (sessionId) => Effect.asVoid(FiberMap.run(followed, sessionId, lookOn(sessionId))),
    })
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
