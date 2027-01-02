import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import type { EventStream } from "@vibest/schema/event-stream"
import { InvalidCursor } from "@vibest/schema/page"
import { ProcessEvent } from "@vibest/schema/process-event"
import { type InboxRow, Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FiberHandle, FileSystem, Layer, Path, Queue, Schedule, Stream } from "effect"
import { Base64 } from "effect/encoding"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { InboxStore } from "../inbox/store.ts"
import { Attachments, saidIn } from "./attachments.ts"
import { SessionStore } from "./store.ts"
import { deliveredIn, inTurns, isRootFirstInput, ROUNDED_UP, withIdles } from "./transcript-turns.ts"
import { EXECUTION_ENDED } from "./transition.ts"

export * as Transcript from "./transcript.ts"

export type Changed = Extract<EventStream.Change, { readonly type: "session.message.updated" }>

export interface ListQuery {
  readonly limit: number
  readonly cursor?: string | undefined
}

export interface Interface {
  readonly list: (sessionId: string, query: ListQuery) => Effect.Effect<T.MessagePage, InvalidCursor>
  readonly get: (sessionId: string, messageId: string, part?: string) => Effect.Effect<T.Message, T.MessageNotFound>
  readonly lacks: (sessionId: string, delivered: ReadonlyArray<number>) => Effect.Effect<ReadonlyArray<number>>
  readonly userMessageCount: (sessionId: string) => Effect.Effect<number | undefined>
  readonly anchor: (
    sessionId: string,
    messageId: string,
  ) => Effect.Effect<{ readonly at: string; readonly turn: number | undefined } | undefined, T.MessageNotFound>
  readonly watch: (sessionId: Session.Id) => Stream.Stream<Changed>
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

const CHANGES_MESSAGES = [SessionEvent.ExecutionAllocated, ...EXECUTION_ENDED, SessionEvent.InboxDelivered]

const NOT_FOUND = "Vibest did not find the record of this conversation on the computer where the agent runs"

const LOOK = Schedule.spaced("500 millis")

const LEAST_BETWEEN_WRITES = "100 millis"

const UNTIL_COMMITTED = "20 millis"

const MOST_NEWER = 50

type Messages = ReadonlyArray<T.Read>

type Owner = Parameters<Attachments.Interface["shown"]>[0]

const turnStart = (messages: Messages, message: T.Read | undefined) => {
  const executionId = message?.metadata.executionId

  return executionId === undefined ? message : messages.find((m) => m.metadata.executionId === executionId)
}

const isRunning = (message: T.Message, background: ReadonlyArray<string> = []) =>
  message.parts.some(
    (part) => part.type === "dynamic-tool" && background.includes(part.callProviderMetadata.vibest.ref),
  )

const isOpen = (part: T.Part) => part.type === "dynamic-tool" && part.state === "input-available"

const refOf = (part: T.Part) => {
  if (part.type === "dynamic-tool") return part.callProviderMetadata.vibest.ref

  return part.type === "file" ? part.providerMetadata.vibest.ref : undefined
}

const turnsOf = (messages: ReadonlyArray<T.Message>) =>
  messages.flatMap(({ metadata }) => (metadata.executionId === undefined ? [] : [metadata.executionId]))

const isUnreadable = (message: T.Read) =>
  message.parts.some(
    (part) =>
      part.type === "data-vibest-notice" &&
      part.data.kind === "unsupported" &&
      part.data.text.includes("Vibest cannot read"),
  )

const summarized = (message: T.Message): T.Message => ({ ...message, parts: message.parts.map(T.summary) })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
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

    type Source = Effect.Success<ReturnType<typeof source>>

    type File = NonNullable<Source["file"]>

    const readIn = (file: File, { messages }: PluginHarness.TranscriptStretch): Messages =>
      messages.map((m) => ({ ...m, parts: m.parts.map(relativeTo(file.directory)) }))

    const inTheirTurns = Effect.fnUntraced(function* (sessionId: string, messages: Messages) {
      const since = messages.find((m) => m.metadata.time !== undefined)?.metadata.time
      const executions = since === undefined ? [] : yield* sessionStore.executionsSince(sessionId, since - ROUNDED_UP)
      const ids = [...new Set(messages.flatMap((m) => m.messageIds ?? []))]

      const handed =
        ids.length === 0 ? new Map<number, number>() : yield* inboxStore.deliveredExecutions(sessionId, ids)

      return { executions, placed: inTurns(messages, executions, handed) }
    })

    const upTo = Effect.fnUntraced(function* (
      sessionId: string,
      file: File,
      reader: PluginHarness.TranscriptReader,
      limit: number,
      before = Infinity,
    ) {
      const isNewest = before === Infinity
      const opened = yield* reader.open(file.path, file.key, isNewest ? undefined : before)
      let stretch = isNewest ? opened : yield* opened.later
      let goes: "earlier" | "later" = "earlier"

      while (true) {
        stretch = yield* goes === "earlier" ? stretch.earlier(0) : stretch.later
        goes = "earlier"
        const { from, ended, background = [] } = stretch
        const read = readIn(file, stretch)
        const begun = from === 0 ? 0 : read.findIndex(({ role }) => role === "user")
        const end = read.filter(({ id }) => offsetOf(id) < before).length
        const start = Math.max(begun, end - limit)

        if (from > 0 && (begun === -1 || start === begun)) continue
        const { executions, placed } = yield* inTheirTurns(sessionId, read)
        const known = turnsOf(placed)
        const shown = turnsOf(placed.slice(start, end))

        if (from > 0 && known[0]! >= shown[0]!) continue
        goes = "later"
        const isLast = end === placed.length || (shown.length > 0 && known.at(-1) === shown.at(-1))

        if (!ended && (isLast || background.some((ref) => offsetOf(ref) < before))) continue

        return { executions, placed: placed.slice(begun), start: start - begun, end: end - begun, background }
      }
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
      const { background = [] } = stretch
      const read = readIn(file, stretch)

      if (read[0] === undefined || offsetOf(read[0].id) !== offset) return undefined

      return { ...(yield* inTheirTurns(sessionId, read)), start: 0, end: read.length, background }
    })

    const withDelivered = Effect.fnUntraced(function* (
      session: Owner | undefined,
      sessionId: string,
      messages: Messages,
    ) {
      const turns = new Set(
        messages.flatMap(({ role, messageIds, metadata: { executionId } }) => {
          if (role !== "user" || executionId === undefined) return []

          return messageIds === undefined ? [executionId] : [executionId - 1, executionId]
        }),
      )

      const handed = yield* Effect.forEach(turns, (executionId) =>
        inboxStore.handedIn(sessionId, executionId).pipe(
          Effect.flatMap((rows) => shownTo(session, rows)),
          Effect.map((rows) => [executionId, rows] as const),
        ),
      )

      return deliveredIn(messages, new Map(handed))
    })

    const readStretch = Effect.fnUntraced(function* (
      file: File,
      reader: PluginHarness.TranscriptReader,
      offset: number,
      isRead: (message: T.Read) => boolean,
    ) {
      const opened = yield* reader.open(file.path, file.key, offset, true)
      let stretch = yield* opened.later

      while (!stretch.ended) {
        const { messages, background } = stretch
        const [message, next] = messages

        if (message !== undefined && (isRead(message) || (next !== undefined && !isRunning(message, background)))) break
        stretch = yield* stretch.later
      }

      return stretch
    })

    const readFrom = (
      file: File,
      reader: PluginHarness.TranscriptReader,
      offset: number,
      isRead: (message: T.Read) => boolean,
    ) => Effect.map(readStretch(file, reader, offset, isRead), (stretch) => readIn(file, stretch))

    const withTurnPrompt = Effect.fnUntraced(function* (
      file: File,
      stretch: PluginHarness.TranscriptStretch,
      messageId: string,
    ) {
      if (stretch.messages[0]?.role !== "assistant" || stretch.from === 0)
        return { messages: readIn(file, stretch).slice(0, 2), at: 0 }

      let current = stretch

      while (current.from > 0) {
        current = yield* current.earlier(0)
        const { messages } = current
        const index = messages.findIndex((m) => m.id === messageId)

        if (index === -1) break

        const prompt = messages
          .slice(0, index)
          .findLastIndex(({ role, parts }) => role === "user" && !parts.some(({ type }) => type === "dynamic-tool"))

        if (prompt !== -1 || current.from === 0) {
          const start = prompt === -1 ? 0 : prompt

          return { messages: readIn(file, current).slice(start, index + 2), at: index - start }
        }
      }

      return { messages: readIn(file, stretch).slice(0, 2), at: 0 }
    })

    const contentOf =
      (file: File, { attachment }: PluginHarness.TranscriptReader) =>
      (part: T.Part): Effect.Effect<T.Part> =>
        part.type !== "file" || part.url.startsWith("data:") || attachment === undefined
          ? Effect.succeed(part)
          : Effect.map(attachment(file.path, part.url), (bytes) => ({
              ...part,
              url: bytes === undefined ? "" : dataUrl(part.mediaType, bytes),
            }))

    const contentSent = (session: Owner, messageId: number) => (part: typeof T.FilePart.Type) =>
      attachments.read(session, messageId, part.filename ?? "").pipe(
        Effect.map(({ content }) => ({ ...part, url: dataUrl(part.mediaType, content) })),
        Effect.orElseSucceed(() => part),
      )

    const compacts = ({ parts }: T.Read) =>
      parts.some((part) => part.type === "data-vibest-notice" && part.data.kind === "compacted")

    const firstSaid = Effect.fnUntraced(function* (file: File, reader: PluginHarness.TranscriptReader) {
      let stretch = yield* reader.open(file.path, file.key, 0)
      const isSaid = ({ role }: T.Read) => role === "user"

      while (!stretch.ended && !stretch.messages.some(isSaid)) stretch = yield* stretch.later

      return stretch.messages.find(isSaid)?.id
    })

    const lastCompaction = Effect.fnUntraced(function* (
      file: File,
      reader: PluginHarness.TranscriptReader,
      floor: number,
    ) {
      let stretch = yield* (yield* reader.open(file.path, file.key)).earlier(floor)

      while (stretch.from > floor && !stretch.messages.some(compacts)) stretch = yield* stretch.earlier(floor)

      return stretch.messages.findLast(compacts)?.id
    })

    const editableOf = Effect.fnUntraced(function* (
      sessionId: string,
      harness: string,
      file: File,
      reader: PluginHarness.TranscriptReader,
      read: Messages,
      shown: ReadonlyArray<T.Message>,
    ) {
      const none = new Set<string>()

      if (harnesses.find(harness)?.editMessages !== true) return none
      const delivered = new Map(shown.map(({ id, metadata }) => [id, metadata.delivered]))
      const sent = [...delivered.values()].flatMap((each) => each?.map(({ messageId }) => messageId) ?? [])
      const written = sent.length === 0 ? new Set<number>() : yield* inboxStore.writtenIds(sessionId, sent)

      const said = read.filter(({ id, anchor, messageIds }) => {
        if (anchor === undefined || !delivered.has(id)) return false

        return delivered.get(id)?.every((each) => written.has(each.messageId)) ?? messageIds === undefined
      })

      if (said[0] === undefined) return none
      const first = yield* firstSaid(file, reader)
      const cut = yield* lastCompaction(file, reader, offsetOf(said[0].id))
      const kept = said.filter(({ id }) => id !== first && (cut === undefined || offsetOf(id) > offsetOf(cut)))

      return new Set(kept.map(({ id }) => id))
    })

    const marked = (editable: ReadonlySet<string>) => (message: T.Message) =>
      editable.has(message.id) ? { ...message, metadata: { ...message.metadata, editable: true } } : message

    const located = Effect.fnUntraced(function* (sessionId: string, messageId: string) {
      const notFound = new T.MessageNotFound({ sessionId, messageId })
      const at = parseRef(messageId)
      const { harness, session, reader, file } = yield* source(sessionId)

      if (at === undefined || session === undefined || reader === undefined || at.key !== file?.key)
        return yield* notFound
      const stretch = yield* readStretch(file, reader, at.offset, () => true)

      if (stretch.messages[0]?.id !== messageId) return yield* notFound

      return { harness, session, reader, file, stretch }
    })

    const marksOf = Effect.fnUntraced(function* (sessionId: string, { reader, file }: Pick<Source, "reader" | "file">) {
      const own = yield* bus.sequenceOf(sessionId, CHANGES_MESSAGES)

      return { own, version: file && (yield* reader!.version(file.path, file.key)) }
    })

    const lookAt = Effect.fnUntraced(function* (sessionId: string) {
      const found = yield* source(sessionId)
      const { own, version } = yield* marksOf(sessionId, found)

      return { file: found.file?.path, mark: [found.file?.key, own, version].join() }
    })

    const writesTo = (file: string) =>
      fs.watch(path.dirname(file)).pipe(
        Stream.filter((event) => path.basename(event.path).startsWith(path.basename(file))),
        Stream.catch(() => Stream.empty),
      )

    return Service.of({
      list: Effect.fn("Transcript.list")(function* (sessionId, { limit, cursor }) {
        const given = cursor === undefined ? undefined : parseCursor(cursor)
        const invalid = new InvalidCursor({ cursor: cursor ?? "" })
        const { harness, session, reader, file, missing } = yield* source(sessionId)

        if (cursor !== undefined && (given === undefined || given.key !== file?.key)) return yield* invalid

        if (reader === undefined) return unsupported(harness, `Vibest cannot read ${harness} transcripts yet`)

        if (file === undefined) return missing ? unsupported(harness, NOT_FOUND) : { data: [], cursor: {} }
        const { own, version } = yield* marksOf(sessionId, { reader, file })
        const mark = version === undefined ? undefined : `${own}.${version}`

        if (mark !== undefined && given?.mark === mark) return { data: [], cursor: { previous: cursor } }
        const isNewer = given?.way === "newer"
        const most = isNewer ? Math.max(limit, MOST_NEWER) : limit

        const read = yield* isNewer
          ? since(sessionId, file, reader, most, given.offset)
          : upTo(sessionId, file, reader, most, given?.offset)

        if (read === undefined) return yield* invalid
        const { executions, placed, start, end, background } = read
        const page = placed.slice(start, end)
        const delivered = yield* withDelivered(session, sessionId, page)
        const messages = delivered.map(marked(yield* editableOf(sessionId, harness, file, reader, page, delivered)))
        const items = withIdles(messages, placed, executions).filter((item) => !isRootFirstInput(item))
        const room = items.findIndex(({ role }, n) => role !== "system" && items.length - n <= Math.max(most, 2))
        const cut = Math.max(0, room)

        if (isNewer && cut > 0) return yield* invalid
        const shown = items.slice(cut).map(summarized)
        const isShown = (message: T.Message) => shown.some(({ id }) => id === message.id)

        const running = placed.find((message) => isShown(message) && isRunning(message, background))
        const last = given?.way === "older" ? undefined : turnStart(placed, running ?? placed.at(-1))
        const oldest = !isNewer && start + cut > 0 ? shown[0] : undefined
        const placeOf = ({ id }: T.Message) => T.refAt(file.key, offsetOf(id))

        return {
          data: shown.toReversed(),
          cursor: {
            ...(last && { previous: `newer:${placeOf(last)}${mark === undefined ? "" : `@${mark}`}` }),
            ...(oldest && { next: `older:${placeOf(oldest)}` }),
          },
        }
      }),
      get: Effect.fn("Transcript.get")(function* (sessionId, messageId, ref) {
        const notFound = new T.MessageNotFound({ sessionId, messageId })
        const at = parseRef(messageId)
        const { harness, session, reader, file } = yield* source(sessionId)

        if (at === undefined || session === undefined || reader === undefined || at.key !== file?.key)
          return yield* notFound
        const place = ref === undefined ? undefined : parseRef(ref)
        const recorded = place?.key === file.key ? place.offset : undefined
        const isAsked = (part: T.Part) => refOf(part) === ref
        const hasBegun = ({ role }: T.Read) => recorded !== undefined && role === "assistant"
        const stretch = yield* readStretch(file, reader, at.offset, hasBegun)

        if (stretch.messages[0]?.id !== messageId) return yield* notFound
        const { messages: turnContext, at: targetIndex } = yield* withTurnPrompt(file, stretch, messageId)
        const { placed } = yield* inTheirTurns(sessionId, turnContext)
        const target = placed[targetIndex]!
        const resolved = (yield* withDelivered(session, sessionId, [target]))[0]!
        const editable = yield* editableOf(sessionId, harness, file, reader, [target], [resolved])
        const { id, role, metadata } = marked(editable)({ ...resolved, metadata: target.metadata })
        const content = contentOf(file, reader)

        if (recorded !== undefined) {
          const holds = ({ parts }: T.Read) => parts.some((part) => isAsked(part) && !isOpen(part))
          const holder = holds(target) ? target : (yield* readFrom(file, reader, recorded, holds))[0]
          const part = holder?.parts.find(isAsked)

          if (part === undefined) return yield* notFound

          return { id, role, metadata, parts: [yield* content(part)] }
        }

        const message = marked(editable)(resolved)
        const sent = message.metadata.delivered ?? []

        if (ref !== undefined) {
          const holder = sent.find(({ files = [] }) => files.some(isAsked))
          const part = holder?.files?.find(isAsked)

          if (holder === undefined || part === undefined) return yield* notFound

          return { id, role, metadata, parts: [yield* contentSent(session, holder.messageId)(part)] }
        }

        const parts = yield* Effect.forEach(message.parts, content)

        const delivered = yield* Effect.forEach(sent, (each) =>
          Effect.map(Effect.forEach(each.files ?? [], contentSent(session, each.messageId)), (files) =>
            files.length === 0 ? each : { ...each, files },
          ),
        )

        return { ...message, metadata: sent.length === 0 ? metadata : { ...metadata, delivered }, parts }
      }),
      lacks: Effect.fn("Transcript.lacks")(function* (sessionId, delivered) {
        const { session, reader, file, missing } = yield* source(sessionId)

        if (reader === undefined || missing) return []

        if (file === undefined) return delivered
        const { placed } = yield* upTo(sessionId, file, reader, 1)
        const messages = yield* withDelivered(session, sessionId, placed)

        const known = new Set(
          messages.flatMap(({ metadata }) => metadata.delivered?.map((each) => each.messageId) ?? []),
        )

        return delivered.filter((id) => !known.has(id))
      }),
      anchor: Effect.fn("Transcript.anchor")(function* (sessionId, messageId) {
        const { harness, session, reader, file, stretch } = yield* located(sessionId, messageId)
        const { messages: turnContext, at } = yield* withTurnPrompt(file, stretch, messageId)
        const target = (yield* inTheirTurns(sessionId, turnContext)).placed[at]!
        const delivered = yield* withDelivered(session, sessionId, [target])
        const editable = yield* editableOf(sessionId, harness, file, reader, [target], delivered)

        if (!editable.has(messageId) || target.anchor === undefined) return undefined

        return { at: target.anchor, turn: target.metadata.executionId }
      }),
      userMessageCount: Effect.fn("Transcript.userMessageCount")(function* (sessionId) {
        const { reader, file } = yield* source(sessionId)

        if (reader === undefined || file === undefined) return undefined
        let stretch = yield* reader.open(file.path, file.key)

        while (stretch.from > 0) {
          const next = yield* stretch.earlier(0)

          if (next.from >= stretch.from) return undefined
          stretch = next
        }

        if (stretch.messages.some(isUnreadable)) return undefined
        const count = stretch.messages.filter(({ role }) => role === "user").length

        return count === 0 ? undefined : count
      }),
      watch: (sessionId) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const written = yield* Queue.sliding<void>(1)
            const watching = yield* FiberHandle.make()
            let watched: string | undefined

            const look = Effect.gen(function* () {
              const { file, mark } = yield* lookAt(sessionId)

              if (file !== watched) yield* FiberHandle.clear(watching)
              watched = file

              if (file !== undefined)
                yield* FiberHandle.run(
                  watching,
                  Stream.runForEach(writesTo(file), () => Queue.offer(written, undefined)),
                  { onlyIfMissing: true },
                )

              return mark
            })

            return Stream.fromEffectSchedule(Effect.void, LOOK).pipe(
              Stream.merge(
                Stream.fromQueue(written).pipe(
                  Stream.throttle({ cost: () => 1, units: 1, duration: LEAST_BETWEEN_WRITES }),
                  Stream.tap(() => Effect.sleep(UNTIL_COMMITTED)),
                ),
              ),
              Stream.mapEffect(() => look),
            )
          }),
        ).pipe(
          Stream.changes,
          Stream.map((): Changed => ({ type: Session.Event.MessageUpdated.type, data: { sessionId } })),
        ),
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
    PlatformNode.path,
  ],
})
