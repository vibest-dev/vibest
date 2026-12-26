import type { Transcript as Schema } from "@vibest/schema/transcript"
import { useCallback, useEffect, useRef, useState } from "react"

import { useApp } from "./context.ts"

type Message = Schema.Message

export interface Transcript {
  readonly messages: readonly Message[]
  readonly before: string | null
  readonly after: string | null
  readonly echoes: readonly string[]
}

const userTexts = (messages: readonly Message[]) =>
  messages.flatMap((m) =>
    m.role === "user"
      ? (m.metadata.delivered?.map(({ text }) => text) ?? m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))
      : [],
  )

const withoutEditSteps = (message: Message): Message => {
  const edits = new Set(message.parts.flatMap((p) => (p.type === "data-vibest-edit" ? [p.data.toolCallId] : [])))

  return edits.size === 0
    ? message
    : { ...message, parts: message.parts.filter((p) => p.type !== "dynamic-tool" || !edits.has(p.toolCallId)) }
}

const BATCH_SEPARATOR = "\n\n"

const matchesAt = (blocks: ReadonlyArray<string | null>, wanted: readonly string[], at: number) =>
  wanted.every((block, i) => blocks[at + i] === block)

const withoutEchoed = (echoes: readonly string[], arrived: readonly Message[]) => {
  const prompts = userTexts(arrived).map((text): Array<string | null> => text.split(BATCH_SEPARATOR))

  return echoes.filter((echo) => {
    const wanted = echo.split(BATCH_SEPARATOR)

    for (const blocks of prompts) {
      const at = blocks.findIndex((_, i) => matchesAt(blocks, wanted, i))

      if (at !== -1) {
        blocks.fill(null, at, at + wanted.length)

        return false
      }
    }

    return true
  })
}

const oldestFirst = (page: Schema.MessagePage) => [...page.data].reverse()

export const firstPage = (page: Schema.MessagePage, echoes: readonly string[] = []): Transcript => ({
  messages: oldestFirst(page).map(withoutEditSteps),
  before: page.cursor.next ?? null,
  after: page.cursor.previous ?? null,
  echoes: withoutEchoed(echoes, oldestFirst(page)),
})

const missingFrom = (t: Transcript, page: Schema.MessagePage) => {
  const known = new Set(t.messages.map(({ id }) => id))

  return oldestFirst(page).filter(({ id }) => !known.has(id))
}

export const withOlder = (t: Transcript, page: Schema.MessagePage): Transcript => ({
  ...t,
  messages: [...missingFrom(t, page).map(withoutEditSteps), ...t.messages],
  before: page.cursor.next ?? null,
})

export const withNewer = (t: Transcript, page: Schema.MessagePage): Transcript => ({
  messages: [
    ...t.messages.filter((m) => !page.data.some((next) => next.id === m.id)),
    ...oldestFirst(page).map(withoutEditSteps),
  ],
  before: t.before,
  after: page.cursor.previous ?? t.after,
  echoes: withoutEchoed(t.echoes, missingFrom(t, page)),
})

export const useTranscript = (sessionId: string, environmentId: string) => {
  const { api, live } = useApp()
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [failed, setFailed] = useState(false)
  const current = useRef<Transcript | null>(null)
  const chain = useRef(Promise.resolve())
  const waiting = useRef({ older: false, newer: false })

  const commit = (next: Transcript) => {
    current.current = next
    setTranscript(next)
  }

  const enqueue = useCallback((task: () => Promise<void>) => {
    chain.current = chain.current.then(task).catch(() => setFailed(true))
  }, [])

  const readFirst = useCallback(async () => {
    const page = await api.messages(sessionId, environmentId)

    if (page !== null) commit(firstPage(page, current.current?.echoes))
  }, [api, environmentId, sessionId])

  const readNewer = useCallback(() => {
    if (waiting.current.newer) return

    waiting.current.newer = true
    enqueue(async () => {
      waiting.current.newer = false
      const known = current.current

      const page =
        known === null || known.after === null ? null : await api.messages(sessionId, environmentId, known.after)

      if (known === null || page === null) return readFirst()
      commit(withNewer(known, page))
    })
  }, [api, enqueue, environmentId, readFirst, sessionId])

  const loadOlder = useCallback(() => {
    const before = current.current?.before

    if (before === null || before === undefined || waiting.current.older) return

    waiting.current.older = true
    enqueue(async () => {
      const page = await api.messages(sessionId, environmentId, before).finally(() => {
        waiting.current.older = false
      })

      if (page === null) return readFirst()

      if (current.current !== null) commit(withOlder(current.current, page))
    })
  }, [api, enqueue, environmentId, readFirst, sessionId])

  const echo = useCallback((text: string) => {
    if (current.current !== null) commit({ ...current.current, echoes: [...current.current.echoes, text] })
  }, [])

  useEffect(() => {
    readNewer()

    return live.hear((item) => {
      if (item.environmentId !== environmentId) return

      if (item.type === "server.connected") readNewer()
      else if (item.type === "session.message.updated" && item.data.sessionId === sessionId) readNewer()
    })
  }, [live, readNewer, environmentId, sessionId])

  const unecho = useCallback((text: string) => {
    const known = current.current

    if (known === null) return

    const at = known.echoes.lastIndexOf(text)

    if (at !== -1) commit({ ...known, echoes: known.echoes.filter((_, i) => i !== at) })
  }, [])

  return { transcript, failed, loadOlder, echo, unecho }
}
