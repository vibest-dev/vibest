import { replaceEqualDeep, useQueryClient } from "@tanstack/react-query"
import type { InboxItem } from "@vibest/schema/inbox-item"
import type { Transcript as Schema } from "@vibest/schema/transcript"
import { useCallback, useEffect, useRef, useState } from "react"

import type { SessionRequest } from "./api.ts"
import { type TooOld, tooOldOf } from "./connection-problem.ts"
import { TRANSCRIPTS, useApp } from "./context.ts"
import { RETRY_MS } from "./live.ts"
import type { Row } from "./rows.ts"
import { type Attached, noticeLine, shownActor } from "./turns.ts"
import { allEnded, asked, notRead, type Writing, written } from "./writing.ts"

export interface Sent {
  readonly id: number
  readonly requestId: string
  readonly inboxId: number | null
  readonly text: string
  readonly files: readonly Attached[]
  readonly at: number
  readonly rests: boolean
  readonly way: "sending" | "there" | "asked"
}

export interface Messages {
  readonly messages: readonly Schema.Message[]
  readonly before: string | null
  readonly after: string | null
  readonly inbox: readonly InboxItem.Info[]
  readonly sent: readonly Sent[]
}

const EMPTY: Messages = { messages: [], before: null, after: null, inbox: [], sent: [] }

export const unsupportedOf = ({ messages: [message, ...others] }: Messages): string | null => {
  const [part, ...more] = message?.parts ?? []
  const alone = others.length === 0 && more.length === 0

  return alone && part?.type === "data-vibest-notice" && part.data.kind === "unsupported" ? part.data.text : null
}

const oldestFirst = ({ data }: Schema.MessagePage) => [...data].reverse()

const settled = (sent: readonly Sent[], inbox: readonly InboxItem.Info[]) =>
  sent.filter(
    ({ way, rests, inboxId }) =>
      way !== "asked" || (rests && inbox.some(({ id, failed }) => failed === undefined && id === inboxId)),
  )

export const firstPage = (page: Schema.MessagePage, inbox: Messages["inbox"], { sent } = EMPTY): Messages => ({
  messages: oldestFirst(page),
  before: page.cursor.next ?? null,
  after: page.cursor.previous ?? null,
  inbox,
  sent: settled(sent, inbox),
})

export const withOlder = (t: Messages, page: Schema.MessagePage): Messages => {
  const known = new Set(t.messages.map(({ id }) => id))

  return {
    ...t,
    messages: [...oldestFirst(page).filter(({ id }) => !known.has(id)), ...t.messages],
    before: page.cursor.next ?? null,
  }
}

export const withNewer = (t: Messages, page: Schema.MessagePage, inbox: Messages["inbox"]): Messages => {
  const next = oldestFirst(page)
  const from = t.messages.findIndex(({ id }) => id === next[0]?.id)

  return {
    messages: [...(from === -1 ? t.messages : t.messages.slice(0, from)), ...next],
    before: t.before,
    after: page.cursor.previous ?? t.after,
    inbox,
    sent: settled(t.sent, inbox),
  }
}

export const withNewest = (t: Messages, page: Schema.MessagePage, inbox: Messages["inbox"]): Messages =>
  t.messages.some(({ id }) => id === page.data.at(-1)?.id) ? withNewer(t, page, inbox) : firstPage(page, inbox, t)

const takenIn = ({ messages }: Messages) =>
  new Set(messages.flatMap(({ metadata: { delivered = [] } }) => delivered.map(({ messageId }) => messageId)))

const notTaken = (t: Messages) => {
  const taken = takenIn(t)

  return t.sent.filter(({ inboxId }) => inboxId === null || !taken.has(inboxId))
}

const sentRows = ({ id, text, files, at }: Sent): readonly Row[] => {
  const key = `sent${id}`
  const line = { type: "item" as const, latest: false }
  const from = { type: "person" as const }
  const said = { type: "message" as const, id: key, from, text, sentAt: at, taken: false }
  const attached = { type: "files" as const, id: `${key}/files`, mine: true, sent: true, files }

  return [
    ...(text === "" ? [] : [{ key, inside: false, line: { ...line, item: said } }]),
    ...(files.length === 0 ? [] : [{ key: attached.id, inside: false, line: { ...line, item: attached } }]),
  ]
}

export const saidNow = (t: Messages): readonly Row[] =>
  notTaken(t)
    .filter(({ rests }) => rests)
    .flatMap(sentRows)

export type Waiting = Pick<InboxItem.Info, "id" | "delivery" | "sender" | "failed"> & {
  readonly text: string
  readonly files: readonly string[]
}

export const waitingOf = (t: Messages): readonly Waiting[] => {
  const taken = takenIn(t)
  const sent = notTaken(t)
  const said = new Set(sent.flatMap(({ rests, inboxId }) => (rests ? [inboxId] : [])))
  const known = new Set<number | null>(t.inbox.map(({ id }) => id))

  return [
    ...t.inbox.flatMap(({ id, delivery, sender, failed, payload: { text, files } }) => {
      if (taken.has(id) || (failed === undefined && said.has(id))) return []

      return [{ id, delivery, sender, text, files: files.map(({ name }) => name), ...(failed && { failed }) }]
    }),
    ...sent.flatMap(({ rests, inboxId, id, text, files }) => {
      if (rests || known.has(inboxId)) return []
      const sender = { type: "user" as const }

      return [{ id, delivery: "queue" as const, sender, text, files: files.map(({ name }) => name) }]
    }),
  ]
}

export const waitsFrom = ({ sender }: Waiting): string | null => {
  const from = shownActor(sender)

  if (from.type === "person") return null

  return from.type === "session" ? from.title : from.name
}

const ROWS_OF_MINE = 3

export const waitingShown = (waiting: readonly Waiting[]) => {
  const mine = waiting.filter((each) => waitsFrom(each) === null).slice(-ROWS_OF_MINE)

  return { mine, others: waiting.filter((each) => !mine.includes(each)) }
}

export const waitingText = ({ sender, text, files }: Waiting): string => {
  if (shownActor(sender).type === "system") return noticeLine(text)

  return text === "" ? files.join(", ") : text
}

export interface Reader {
  readonly works: boolean
  readonly watched: boolean
  readonly connected: boolean
}

export interface Sending {
  readonly text: string
  readonly files: readonly Attached[]
  readonly rests: boolean
  readonly requestId: string
}

const NOTHING: Writing = []

const CHANGES = /^(server\.connected|session\.(message\.updated|(text|reasoning)\.ended|inbox\.\w.*))$/

export const useMessages = ({ sessionId, environmentId }: SessionRequest, { works, watched, connected }: Reader) => {
  const { api, live } = useApp()
  const queryClient = useQueryClient()
  const [writing, setWriting] = useState(NOTHING)

  const [transcript, setTranscript] = useState(
    () => queryClient.getQueryData<Messages>([TRANSCRIPTS, environmentId, sessionId]) ?? null,
  )

  const [failures, setFailures] = useState(0)
  const [tooOld, setTooOld] = useState<TooOld | null>(null)
  const follows = watched && connected && tooOld === null
  const current = useRef(transcript)
  const chain = useRef(Promise.resolve())
  const waiting = useRef({ older: false, newer: false, whole: false })
  const count = useRef(0)
  const blockId = useRef(0)

  const commit = (given: Messages) => {
    const next = replaceEqualDeep(current.current, given)

    current.current = next
    setTranscript(next)
  }

  const changeSent = useCallback((change: (sent: Sent) => Sent) => {
    if (current.current !== null) commit({ ...current.current, sent: current.current.sent.map(change) })
  }, [])

  const enqueue = useCallback((task: () => Promise<void>) => {
    chain.current = chain.current.then(task).catch((error: Error) => {
      setTooOld(tooOldOf(error))
      setFailures((now) => now + 1)
    })
  }, [])

  const readNewer = useCallback(() => {
    if (waiting.current.newer) return

    waiting.current.newer = true
    enqueue(async () => {
      const session = { sessionId, environmentId }
      const after = waiting.current.whole ? null : (current.current?.after ?? null)

      waiting.current.newer = false
      waiting.current.whole = false
      changeSent((each) => (each.way === "there" ? { ...each, way: "asked" } : each))
      setWriting(asked)

      const inbox = after === null ? null : await api.inbox(session)
      const newer = after === null ? null : await api.messages(sessionId, environmentId, after)

      const all =
        newer === null ? await Promise.all([api.messages(sessionId, environmentId), api.inbox(session)]) : null

      const read = (t: Messages | null | undefined): Messages | null | undefined => {
        if (newer !== null && inbox !== null && t) return withNewer(t, newer, inbox)

        return all?.[0] ? withNewest(t ?? EMPTY, all[0], all[1]) : t
      }

      const next = read(current.current)

      if (next) commit(next)
      queryClient.setQueryData<Messages>([TRANSCRIPTS, environmentId, sessionId], (t) => read(t) ?? undefined)
      setWriting(notRead)
      setTooOld(null)
      setFailures(0)
    })
  }, [api, changeSent, enqueue, environmentId, queryClient, sessionId])

  const reload = useCallback(() => {
    waiting.current.whole = true
    readNewer()
  }, [readNewer])

  const loadOlder = useCallback(() => {
    const before = current.current?.before

    if (before === null || before === undefined || waiting.current.older) return

    waiting.current.older = true
    enqueue(async () => {
      const page = await api.messages(sessionId, environmentId, before).finally(() => {
        waiting.current.older = false
      })

      if (current.current !== null && page !== null) commit(withOlder(current.current, page))
    })
  }, [api, enqueue, environmentId, sessionId])

  useEffect(() => {
    if (watched && (connected || current.current === null)) readNewer()
  }, [connected, readNewer, watched])

  useEffect(() => {
    if (!works) setWriting(allEnded)

    if (follows) readNewer()
  }, [follows, readNewer, works])

  useEffect(() => {
    if (failures === 0 || !follows) return
    const timer = setTimeout(readNewer, RETRY_MS)

    return () => clearTimeout(timer)
  }, [failures, follows, readNewer])

  useEffect(() => {
    if (!follows) return

    return live.hear({ sessionId, environmentId, everything: true }, (item) => {
      setWriting((now) => written(now, item, () => blockId.current++))

      if (item.type === "session.inbox.enqueued") {
        const { requestId, messageId } = item.data

        changeSent((each) => (each.requestId === requestId ? { ...each, inboxId: messageId } : each))
      }

      if (CHANGES.test(item.type)) readNewer()
    })
  }, [changeSent, environmentId, follows, live, readNewer, sessionId])

  const sending = useCallback((given: Sending) => {
    count.current -= 1
    const id = count.current
    const now = current.current ?? EMPTY

    commit({ ...now, sent: [...now.sent, { ...given, id, inboxId: null, at: Date.now(), way: "sending" }] })

    return id
  }, [])

  const sent = useCallback(
    (id: number) => {
      changeSent((each) => (each.id === id ? { ...each, way: "there" } : each))
      readNewer()
    },
    [changeSent, readNewer],
  )

  const unsent = useCallback((id: number): boolean => {
    const now = current.current
    const known = now?.sent.find((each) => each.id === id)

    if (now === null || known === undefined || known.inboxId !== null) return false
    commit({ ...now, sent: now.sent.filter((each) => each !== known) })

    return true
  }, [])

  return { transcript, writing, failed: failures > 0, tooOld, loadOlder, readNewer, reload, sending, sent, unsent }
}
