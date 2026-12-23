import { InvalidCursor } from "@vibest/schema/page"
import type { InboxRow } from "@vibest/schema/session"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer } from "effect"
import { Base64 } from "effect/encoding"

import { PlatformNode } from "../effect/platform.ts"
import { Harnesses } from "../harness/registry.ts"
import { InboxStore } from "../inbox/store.ts"
import { Attachments } from "./attachments.ts"
import { SessionStore } from "./store.ts"
import { handoffOf } from "./system-prompt.ts"
import { type Handed, inTurns, turnOf, withSenders } from "./transcript-turns.ts"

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

  return match === null ? undefined : { key: match[1]!, at: Number(match[2]) }
}

const atOf = (ref: string) => parseRef(ref)?.at ?? 0

const relativeTo = (directory: string) => {
  const local = (path: string) => (path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : path)

  return (part: T.Part): T.Part => {
    if (part.type === "data-vibest-edit") return { ...part, data: { ...part.data, path: local(part.data.path) } }

    if (part.type !== "dynamic-tool") return part
    const { vibest } = part.callProviderMetadata

    return { ...part, callProviderMetadata: { vibest: { ...vibest, title: local(vibest.title) } } }
  }
}

const sentFile = (messageId: number, name: string) => `file:${messageId}/${name}`

const SENT_FILE = /^file:(\d+)\/(.+)$/

const MEDIA_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["svg", "image/svg+xml"],
  ["pdf", "application/pdf"],
])

const mediaTypeOf = (name: string) =>
  MEDIA_TYPES.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase()) ?? "application/octet-stream"

const unsupported = (harness: string): T.Page => ({
  messages: [
    {
      id: "unsupported",
      role: "assistant",
      metadata: { harness },
      parts: [T.notice("unsupported", `vibest cannot read ${harness} transcripts yet`)],
    },
  ],
  turns: [],
  cursor: { before: null, after: null },
  replaced: false,
})

const EMPTY: T.Page = { messages: [], turns: [], cursor: { before: null, after: null }, replaced: false }

type Messages = ReadonlyArray<T.Message>

interface Session {
  readonly id: string
  readonly projectId: string
}

const lastTurnStart = (messages: Messages) => {
  const last = messages.at(-1)
  const executionId = last?.metadata.executionId

  return executionId === undefined ? last : messages.find((m) => m.metadata.executionId === executionId)
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    const harnesses = yield* Harnesses.Service
    const attachments = yield* Attachments.Service
    const fs = yield* FileSystem.FileSystem
    const userHome = yield* Config.String("HOME").pipe(Config.withDefault(""))

    const source = Effect.fn("Transcript.source")(function* (sessionId: string) {
      const row = yield* sessionStore.sessionIdentity(sessionId)
      const harness = row?.harness ?? ""
      const reader = harnesses.find(harness)?.transcript

      if (row === undefined || reader === undefined) return { harness, supported: false }
      const { harnessSessionId, id, projectId } = row

      if (harnessSessionId === null) return { harness, supported: true }
      const directory = yield* fs.realPath(row.directory).pipe(Effect.orElseSucceed(() => row.directory))
      const local = relativeTo(directory)

      const read = (from: number, onePart = false) =>
        reader({ userHome, directory, harnessSessionId }, from, onePart).pipe(
          Effect.map((messages): Messages => messages.map((m) => ({ ...m, parts: m.parts.map(local) }))),
        )

      return { harness, supported: true, conversation: { key: harnessSessionId, read, session: { id, projectId } } }
    })

    const handedIn = Effect.fnUntraced(function* (session: Session, executionId: number) {
      const rows = yield* inboxStore.handedIn(session.id, executionId)

      return yield* Effect.forEach(rows, ({ handoff, ...stored }) => {
        const row: InboxRow = handoff ? { ...stored, text: handoffOf(stored.text) } : stored

        return Effect.map(attachments.shown(session, row), ({ text, files }): Handed => ({
          ...row,
          parts: [
            ...(text === "" ? [] : [{ type: "text" as const, text }]),
            ...files.map(({ name, size }) => T.file(sentFile(row.id, name), mediaTypeOf(name), "", name, size)),
          ],
        }))
      })
    })

    const pageOf = Effect.fnUntraced(function* (
      session: Session,
      all: Messages,
      [start, end]: readonly [start: number, end: number],
      replaced: boolean,
    ) {
      const since = all.slice(start).find((m) => m.metadata.time !== undefined)?.metadata.time
      const executions = since === undefined ? [] : yield* sessionStore.executionsSince(session.id, since)
      const placed = inTurns(all, executions)
      const picked = placed.slice(start, end)
      const shown = new Set(picked.map((m) => m.metadata.executionId))
      const turns = executions.filter(({ executionId }) => shown.has(executionId))

      const handed = yield* Effect.forEach(turns, ({ executionId }) =>
        Effect.map(handedIn(session, executionId), (rows) => [executionId, rows] as const),
      )

      return {
        messages: withSenders(picked, new Map(handed)).map((m) => ({ ...m, parts: m.parts.map(T.summary) })),
        turns: turns.map((turn) => turnOf(placed, turn)),
        cursor: { before: (start > 0 && picked[0]?.id) || null, after: lastTurnStart(placed)?.id ?? null },
        replaced,
      }
    })

    return Service.of({
      page: Effect.fn("Transcript.page")(function* (sessionId, query) {
        const given = query.before ?? query.after
        const cursor = given === undefined ? undefined : parseRef(given)

        if (given !== undefined && cursor === undefined) return yield* new InvalidCursor({ cursor: given })
        const { harness, supported, conversation } = yield* source(sessionId)

        if (!supported) return unsupported(harness)

        if (conversation === undefined) return EMPTY
        const from = cursor?.key === conversation.key ? cursor.at : undefined

        if (from !== undefined && query.before === undefined) {
          const tail = yield* conversation.read(from)

          if (tail[0] !== undefined && atOf(tail[0].id) === from && tail.length <= query.limit)
            return yield* pageOf(conversation.session, tail, [0, tail.length], false)
        }

        const all = yield* conversation.read(0)

        const older = from !== undefined && query.before !== undefined
        const end = older ? all.filter((m) => atOf(m.id) < from).length : all.length
        const start = Math.max(0, end - query.limit)

        return yield* pageOf(conversation.session, all, [start, end], cursor !== undefined && !older)
      }),
      part: Effect.fn("Transcript.part")(function* (sessionId, ref) {
        const at = parseRef(ref)
        const { conversation } = yield* source(sessionId)

        const sent = SENT_FILE.exec(ref)

        if (conversation !== undefined && sent !== null) {
          const { name, content } = yield* attachments
            .read(conversation.session, Number(sent[1]), sent[2]!)
            .pipe(Effect.mapError(() => new T.PartNotFound({ part: ref })))

          const mediaType = mediaTypeOf(name)

          return { part: T.file(ref, mediaType, `data:${mediaType};base64,${Base64.encode(content)}`, name) }
        }

        if (at === undefined || at.key !== conversation?.key) return yield* new T.PartNotFound({ part: ref })
        const messages = yield* conversation.read(at.at, true)
        const part = messages.flatMap((m) => m.parts).find((p) => T.refOf(p) === ref)

        return part === undefined ? yield* new T.PartNotFound({ part: ref }) : { part }
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, InboxStore.node, Harnesses.node, Attachments.node, PlatformNode.fileSystem],
})
