import { InvalidCursor } from "@vibest/schema/page"
import { SessionEvent } from "@vibest/schema/session-event"
import type { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { Bus } from "../bus.ts"
import type { SessionRow } from "../database/rows.ts"
import { isInTurn, whoseWords } from "../inbox/sql.ts"
import { InboxStore } from "../inbox/store.ts"
import { Attachments, saidIn, sentFile } from "../session/attachments.ts"
import { SessionStore } from "../session/store.ts"
import { endOfTurn } from "../session/transcript-turns.ts"
import { EXECUTION_ENDED } from "../session/transition.ts"

export * as BotMessages from "./messages.ts"

const CHANGES_MESSAGES = [
  SessionEvent.ExecutionAllocated,
  ...EXECUTION_ENDED,
  SessionEvent.InboxDeliveryStarted,
  SessionEvent.InboxDelivered,
]

const CURSOR = /^(older|newer):(\d+)(?:@(\d+))?$/

const MESSAGE = /^inbox:(\d+)$/

const MOST_NEWER = 50

const NO_STEPS = { files: [], commands: { total: 0, failed: 0 } }

export const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const attachments = yield* Attachments.Service

  type Row = Effect.Success<ReturnType<typeof inboxStore.handedIn>>[number]

  const isShown = (row: Row) => isInTurn(row) && whoseWords(row) !== "nobody"

  const messageOf = (bot: SessionRow, row: Row) =>
    Effect.map(saidIn(attachments, bot, row), ({ text, files }): T.Message => {
      const byUser = whoseWords(row) === "user"

      const delivered = {
        messageId: row.id,
        text,
        ...(files.length > 0 && { files: files.map(({ name, size }) => sentFile(row.id, name, size)) }),
      }

      return {
        id: `inbox:${row.id}`,
        role: byUser ? "user" : "assistant",
        metadata: {
          harness: bot.choice.harness,
          time: row.enqueuedAt,
          ...(row.executionId !== null && { executionId: row.executionId }),
          ...(byUser && { delivered: [delivered] }),
        },
        parts: [{ type: "text", text }],
      }
    })

  const mark = Effect.fn("BotMessages.mark")((id: string) => bus.sequenceOf(id, CHANGES_MESSAGES))

  const list = Effect.fn("BotMessages.list")(function* (
    bot: SessionRow,
    { limit, cursor }: { readonly limit: number; readonly cursor?: string | undefined },
  ): Effect.fn.Return<T.MessagePage, InvalidCursor> {
    const invalid = new InvalidCursor({ cursor: cursor ?? "" })
    const given = cursor === undefined ? undefined : CURSOR.exec(cursor)

    if (given === null) return yield* invalid
    const [, way, at, seen] = given ?? []
    const now = yield* mark(bot.id)

    if (seen === String(now)) return { data: [], cursor: { previous: cursor } }
    const isNewer = way === "newer"
    const most = isNewer ? Math.max(limit, MOST_NEWER) : limit
    const latest = yield* sessionStore.latestExecutions(bot.id, most + 1, way === "older" ? Number(at) : undefined)
    const turns = isNewer ? latest.filter(({ executionId }) => executionId >= Number(at)) : latest
    const [newest] = turns
    const last = turns.at(-1)

    if (newest === undefined || last === undefined) return { data: [], cursor: {} }
    const rows = yield* inboxStore.handedIn(bot.id, last.executionId, newest.executionId)
    const messages = yield* Effect.forEach(rows.filter(isShown), (row) => messageOf(bot, row))
    const data: Array<T.Message> = []
    let oldest = newest

    for (const turn of turns) {
      const items = [
        ...(turn.outcome === null ? [] : [endOfTurn(bot.choice.harness, { ...turn, outcome: turn.outcome }, NO_STEPS)]),
        ...messages.filter(({ metadata }) => metadata.executionId === turn.executionId).toReversed(),
      ]

      if (turn !== newest && data.length + items.length > most) break
      data.push(...items)
      oldest = turn
    }

    const isCut = oldest !== last

    if (isNewer && isCut) return yield* invalid

    return {
      data,
      cursor: {
        ...(way !== "older" && { previous: `newer:${newest.executionId}@${now}` }),
        ...(isCut && { next: `older:${oldest.executionId}` }),
      },
    }
  })

  const find = Effect.fn("BotMessages.find")(function* (bot: SessionRow, messageId: string) {
    const id = MESSAGE.exec(messageId)?.[1]
    const row = id === undefined ? undefined : yield* inboxStore.message(bot.id, Number(id))

    return row !== undefined && isShown(row) ? yield* messageOf(bot, row) : undefined
  })

  return { list, find, mark }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/BotMessages") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionStore.node, InboxStore.node, Attachments.node],
})
