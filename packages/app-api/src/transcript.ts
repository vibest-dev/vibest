import { focusManager } from "@tanstack/react-query"
import type { Transcript as Schema } from "@vibest/schema/transcript"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import { useApp } from "./context.ts"
import { useQueue } from "./queue.ts"

type Message = Schema.Message

type Writing = Schema.Live["parts"]

const NOTHING: Writing = []

export interface Transcript {
  readonly messages: readonly Message[]
  readonly before: string | null
  readonly after: string | null
  readonly echoes: readonly string[]
}

export interface Row {
  readonly part: Schema.Part
  readonly opens?: string | undefined
}

export const rowsOf = (parts: readonly Schema.Part[]): readonly Row[] => {
  const edited = new Set(parts.flatMap((part) => (part.type === "data-vibest-edit" ? [part.data.toolCallId] : [])))

  const steps = new Map(
    parts.flatMap((part) =>
      part.type === "dynamic-tool" && edited.has(part.toolCallId)
        ? [[part.toolCallId, part.callProviderMetadata.vibest.ref] as const]
        : [],
    ),
  )

  return parts.flatMap((part): readonly Row[] => {
    if (part.type === "dynamic-tool" && steps.has(part.toolCallId)) return []

    return [part.type === "data-vibest-edit" ? { part, opens: steps.get(part.data.toolCallId ?? "") } : { part }]
  })
}

const userTexts = (messages: readonly Message[]) =>
  messages.filter((m) => m.role === "user").flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))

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
        echoes: withoutEchoed(
          t.echoes,
          page.messages.filter((m) => !t.messages.some((known) => known.id === m.id)),
        ),
      }

export const useTranscript = (sessionId: string, environmentId: string) => {
  const { api, live } = useApp()
  const queue = useQueue({ sessionId, environmentId })
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [failed, setFailed] = useState(false)
  const [writing, setWriting] = useState(NOTHING)
  const written = useRef(NOTHING)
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
      if (item.environmentId !== environmentId) return

      if (item.type === "server.connected") readNewer()
      else if (item.type === "session.transcript.changed" && item.data.sessionId === sessionId) readNewer()
    })
  }, [live, readNewer, environmentId, sessionId])

  useEffect(() => {
    let following = new AbortController()

    const show = (parts: Writing) => {
      written.current = parts
      setWriting(parts)
    }

    const write = ({ parts }: Schema.Live) => {
      if (parts.length > 0) return show(parts)
      const recorded = written.current

      readNewer()
      enqueue(async () => {
        if (written.current === recorded) show(NOTHING)
      })
    }

    const follow = () => {
      following.abort()
      following = new AbortController()
      show(NOTHING)

      if (!focusManager.isFocused()) return

      readNewer()
      void api.followText(sessionId, environmentId, write, following.signal).catch(() => undefined)
    }

    follow()
    const unfocus = focusManager.subscribe(follow)

    const unhear = live.hear((item) => {
      if (item.type === "server.connected" && item.environmentId === environmentId) follow()
    })

    return () => {
      unfocus()
      unhear()
      following.abort()
    }
  }, [api, enqueue, live, readNewer, environmentId, sessionId])

  useLayoutEffect(() => {
    const known = current.current
    const echoes = known?.echoes.filter((echo) => !queue.some(({ text }) => text === echo)) ?? []

    if (known !== null && echoes.length < known.echoes.length) commit({ ...known, echoes })
  }, [queue])

  const unecho = useCallback((text: string) => {
    const known = current.current

    if (known === null) return

    const at = known.echoes.lastIndexOf(text)

    if (at !== -1) commit({ ...known, echoes: known.echoes.filter((_, i) => i !== at) })
  }, [])

  return { transcript, writing, queue, failed, loadOlder, echo, unecho }
}
