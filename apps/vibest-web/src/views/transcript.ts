import type { Transcript as Schema } from "@vibest/schema/transcript"
import { useCallback, useEffect, useRef, useState } from "react"

import { useApp } from "../app.tsx"

type Message = Schema.Message

export interface Transcript {
  readonly messages: readonly Message[]
  readonly before: string | null
  readonly after: string | null
  readonly echoes: readonly string[]
}

const userTexts = (messages: readonly Message[]) =>
  messages.filter((m) => m.role === "user").flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))

const withoutEchoed = (echoes: readonly string[], arrived: readonly Message[]) => {
  const texts = userTexts(arrived)

  return echoes.filter((echo) => {
    const at = texts.findIndex((text) => text.includes(echo))

    if (at === -1) return true

    texts[at] = texts[at]!.replace(echo, "")

    return false
  })
}

export const firstPage = (page: Schema.Page, echoes: readonly string[] = []): Transcript => ({
  messages: page.messages,
  before: page.cursor.before,
  after: page.cursor.after,
  echoes: withoutEchoed(echoes, page.messages),
})

export const withOlder = (t: Transcript, page: Schema.Page): Transcript => ({
  ...t,
  messages: [...page.messages.filter((m) => !t.messages.some((known) => known.id === m.id)), ...t.messages],
  before: page.cursor.before,
})

export const withNewer = (t: Transcript, page: Schema.Page): Transcript =>
  page.replaced
    ? firstPage(page, t.echoes)
    : {
        messages: [...t.messages.filter((m) => !page.messages.some((next) => next.id === m.id)), ...page.messages],
        before: t.before,
        after: page.cursor.after ?? t.after,
        echoes: withoutEchoed(t.echoes, page.messages),
      }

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

  const readNewer = useCallback(() => {
    if (waiting.current.newer) return

    waiting.current.newer = true
    enqueue(async () => {
      waiting.current.newer = false
      const known = current.current

      if (known === null || known.after === null) {
        commit(firstPage(await api.transcript(sessionId, environmentId), known?.echoes))

        return
      }

      commit(withNewer(known, await api.transcript(sessionId, environmentId, { after: known.after })))
    })
  }, [api, enqueue, environmentId, sessionId])

  const loadOlder = useCallback(() => {
    const before = current.current?.before

    if (before === null || before === undefined || waiting.current.older) return

    waiting.current.older = true
    enqueue(async () => {
      const page = await api.transcript(sessionId, environmentId, { before }).finally(() => {
        waiting.current.older = false
      })

      if (current.current !== null) commit(withOlder(current.current, page))
    })
  }, [api, enqueue, environmentId, sessionId])

  const echo = useCallback((text: string) => {
    if (current.current !== null) commit({ ...current.current, echoes: [...current.current.echoes, text] })
  }, [])

  useEffect(() => {
    readNewer()

    return live.hear((item) => {
      if (
        item.type === "session.transcript.changed" &&
        item.environmentId === environmentId &&
        item.data.sessionId === sessionId
      )
        readNewer()
    })
  }, [live, readNewer, environmentId, sessionId])

  const unecho = useCallback((text: string) => {
    const known = current.current

    if (known === null) return

    const at = known.echoes.lastIndexOf(text)

    if (at !== -1) commit({ ...known, echoes: known.echoes.toSpliced(at, 1) })
  }, [])

  return { transcript, failed, loadOlder, echo, unecho }
}
