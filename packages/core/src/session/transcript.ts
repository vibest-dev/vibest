import type { Harness as PluginHarness } from "@vibest/plugin/builtin"
import { InvalidCursor } from "@vibest/schema/page"
import type { InboxRow } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer } from "effect"
import { Base64 } from "effect/encoding"

import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import { Harnesses } from "../harness/registry.ts"
import { withoutItemId } from "../inbox/sql.ts"
import { InboxStore } from "../inbox/store.ts"
import { Attachments } from "./attachments.ts"
import { SessionStore } from "./store.ts"
import { handoffOf } from "./system-prompt.ts"
import { deliveredIn, inTurns, isRootFirstInput, ROUNDED_UP, turnOf, waitingIn } from "./transcript-turns.ts"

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

const unsupported = (harness: string, why: string, replaced: boolean): T.Page => ({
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

const summarized = (message: T.Message): T.Message => ({ ...message, parts: message.parts.map(T.summary) })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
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
      const since = yield* sessionStore.conversationSince(sessionId, key)
      const turns = yield* sessionStore.executionsSince(sessionId, since)

      return { harness, session: row, reader, file: undefined, missing: turns.some(({ endedAt }) => endedAt !== null) }
    })

    const shownTo = <R extends InboxRow & { readonly handoff: boolean }>(
      session: Session | undefined,
      rows: ReadonlyArray<R>,
    ) =>
      session === undefined
        ? Effect.succeed([])
        : Effect.forEach(rows, (row) =>
            Effect.map(
              attachments.shown(session, row.handoff ? { ...row, text: handoffOf(row.text) } : row),
              ({ text, files }) => ({
                ...row,
                shown: withoutItemId(text),
                files: files.map(({ name, size }) => sentFile(row.id, name, size)),
              }),
            ),
          )

    const read = (
      file: { readonly key: string; readonly path: string; readonly directory: string } | undefined,
      reader: PluginHarness.TranscriptReader,
      offset: number,
    ): Effect.Effect<Messages> =>
      file === undefined
        ? Effect.succeed([])
        : Effect.map(reader.read(file.path, file.key, offset), (messages) =>
            messages.map((m) => ({ ...m, parts: m.parts.map(relativeTo(file.directory)) })),
          )

    const whole = Effect.fnUntraced(function* (part: T.Part, reader: PluginHarness.TranscriptReader, file: string) {
      if (part.type !== "file" || reader.attachment === undefined || part.url.startsWith("data:")) return part
      const bytes = yield* reader.attachment(file, part.url)

      return bytes && { ...part, url: `data:${part.mediaType};base64,${Base64.encode(bytes)}` }
    })

    const pageOf = Effect.fnUntraced(function* (
      sessionId: string,
      session: Session | undefined,
      all: Messages,
      { start, end, latest, replaced }: { start: number; end: number; latest: boolean; replaced: boolean },
    ) {
      const since = all.find((m) => m.metadata.time !== undefined)?.metadata.time
      const executions = since === undefined ? [] : yield* sessionStore.executionsSince(sessionId, since - ROUNDED_UP)
      const placed = inTurns(all, executions)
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
        messages: messages
          .slice(start, end)
          .filter((message) => !isRootFirstInput(message))
          .map(summarized),
        turns: turns.map((turn) => turnOf(placed, turn)),
        ...(latest && {
          waiting: waitingIn(yield* shownTo(session, yield* inboxStore.undeliveredTo(sessionId)), messages),
        }),
        cursor: { before: (start > 0 && all[start]?.id) || null, after: lastTurnStart(placed)?.id ?? null },
        replaced,
      }
    })

    return Service.of({
      page: Effect.fn("Transcript.page")(function* (sessionId, query) {
        const given = query.before ?? query.after
        const cursor = given === undefined ? undefined : parseRef(given)

        if (given !== undefined && cursor === undefined) return yield* new InvalidCursor({ cursor: given })
        const { harness, session, reader, file, missing } = yield* source(sessionId)

        if (reader === undefined || missing) {
          const undelivered = yield* inboxStore.undeliveredTo(sessionId)
          const waiting = undelivered.filter(({ status }) => status !== "delivered")

          const why = missing ? NOT_FOUND : `Vibest cannot read ${harness} transcripts yet`

          return {
            ...unsupported(harness, why, query.after !== undefined),
            waiting: waitingIn(yield* shownTo(session, waiting), []),
          }
        }

        const from = cursor?.key === file?.key ? cursor?.offset : undefined

        if (from !== undefined && query.before === undefined) {
          const tail = yield* read(file, reader, from)

          if (tail[0] !== undefined && offsetOf(tail[0].id) === from && tail.length <= query.limit)
            return yield* pageOf(sessionId, session, tail, {
              start: 0,
              end: tail.length,
              latest: true,
              replaced: false,
            })
        }

        const all = yield* read(file, reader, 0)
        const older = from !== undefined && query.before !== undefined
        const end = older ? all.filter((m) => offsetOf(m.id) < from).length : all.length

        return yield* pageOf(sessionId, session, all, {
          start: Math.max(0, end - query.limit),
          end,
          latest: !older,
          replaced: cursor !== undefined && !older,
        })
      }),
      part: Effect.fn("Transcript.part")(function* (sessionId, ref) {
        const at = parseRef(ref)
        const { session, reader, file } = yield* source(sessionId)
        const sent = SENT_FILE.exec(ref)

        if (session !== undefined && sent !== null) {
          const messageId = Number(sent[1])

          const { name, content } = yield* attachments
            .read(session, messageId, sent[2]!)
            .pipe(Effect.mapError(() => new T.PartNotFound({ part: ref })))

          const url = `data:${T.mediaTypeOf(name)};base64,${Base64.encode(content)}`

          return { part: sentFile(messageId, name, content.length, url) }
        }

        if (at === undefined || reader === undefined || file === undefined || at.key !== file.key)
          return yield* new T.PartNotFound({ part: ref })

        const messages = yield* read(file, reader, at.offset)
        const found = messages.flatMap((m) => m.parts).find((p) => T.refOf(p) === ref)
        const part = found && (yield* whole(found, reader, file.path))

        return part === undefined ? yield* new T.PartNotFound({ part: ref }) : { part }
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, InboxStore.node, Harnesses.node, Harness.node, Attachments.node, PlatformNode.fileSystem],
})
