import { InvalidCursor } from "@vibest/schema/page"
import { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, Layer } from "effect"

import { Harnesses } from "../harness/registry.ts"
import { SessionStore } from "./store.ts"

export * as Transcript from "./transcript.ts"

export interface PageQuery {
  readonly before?: string | undefined
  readonly after?: string | undefined
  readonly limit: number
}

export interface Newer {
  readonly messages: ReadonlyArray<T.Message>
  readonly joined: boolean
}

export interface Interface {
  readonly since: (sessionId: string, messageId: string | undefined) => Effect.Effect<Newer>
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

type Messages = ReadonlyArray<T.Message>

const pageOf = (all: Messages, picked: Messages, replaced: boolean): T.Page => ({
  messages: picked.map((m) => ({ ...m, parts: m.parts.map(T.summary) })),
  cursor: {
    before: picked[0] !== undefined && picked[0] !== all[0] ? picked[0].id : null,
    after: all.at(-1)?.id ?? null,
  },
  replaced,
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const harnesses = yield* Harnesses.Service
    const userHome = yield* Config.String("HOME").pipe(Config.withDefault(""))

    const source = Effect.fn("Transcript.source")(function* (sessionId: string) {
      const row = yield* sessionStore.sessionIdentity(sessionId)
      const harness = row?.harness ?? ""
      const reader = harnesses.find(harness)?.transcript

      if (row === undefined || reader === undefined) return { harness, supported: false }
      const { directory, harnessSessionId } = row

      if (harnessSessionId === null) return { harness, supported: true }
      const local = relativeTo(directory)

      const read = (from: number) =>
        reader({ userHome, directory, harnessSessionId }, from).pipe(
          Effect.map((messages): Messages => messages.map((m) => ({ ...m, parts: m.parts.map(local) }))),
        )

      return { harness, supported: true, conversation: { key: harnessSessionId, read } }
    })

    return Service.of({
      since: Effect.fn("Transcript.since")(function* (sessionId, messageId) {
        const { conversation } = yield* source(sessionId)

        if (conversation === undefined) return { messages: [], joined: false }
        const known = messageId === undefined ? undefined : parseRef(messageId)

        if (known?.key === conversation.key) {
          const tail = yield* conversation.read(known.at)

          if (tail[0]?.id === messageId) return { messages: tail, joined: true }
        }

        return { messages: yield* conversation.read(0), joined: false }
      }),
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

          if (tail[0]?.id === given && tail.length <= query.limit) return pageOf(tail, tail, false)
        }

        const all = yield* conversation.read(0)

        if (from !== undefined && query.before !== undefined) {
          const earlier = all.filter((m) => atOf(m.id) < from)

          return pageOf(all, earlier.slice(-query.limit), false)
        }

        return pageOf(all, all.slice(-query.limit), cursor !== undefined)
      }),
      part: Effect.fn("Transcript.part")(function* (sessionId, ref) {
        const at = parseRef(ref)
        const { conversation } = yield* source(sessionId)

        if (at === undefined || at.key !== conversation?.key) return yield* new T.PartNotFound({ part: ref })
        const messages = yield* conversation.read(at.at)
        const part = messages.flatMap((m) => m.parts).find((p) => T.refOf(p) === ref)

        return part === undefined ? yield* new T.PartNotFound({ part: ref }) : { part }
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, Harnesses.node],
})
