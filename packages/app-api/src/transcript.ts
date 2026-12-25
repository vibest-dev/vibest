import type { Transcript as Schema } from "@vibest/schema/transcript"
import { useCallback, useEffect, useRef, useState } from "react"

import { useApp } from "./context.ts"
import type { Row } from "./rows.ts"
import type { Attached } from "./turns.ts"

type Message = Schema.Message

export interface Sent {
  readonly id: number
  readonly text: string
  readonly files: readonly Attached[]
  readonly at: number
  readonly rests: boolean
  readonly way: "sending" | "there" | "asked"
}

export interface Transcript {
  readonly messages: readonly Message[]
  readonly turns: readonly Schema.Turn[]
  readonly before: string | null
  readonly after: string | null
  readonly queued: readonly Schema.InboxMessage[] | null
  readonly sent: readonly Sent[]
}

const EMPTY: Transcript = { messages: [], turns: [], before: null, after: null, queued: null, sent: [] }

const isUnsupported = ({ parts: [part, ...others] }: Message) =>
  others.length === 0 && part?.type === "data-vibest-notice" && part.data.kind === "unsupported"

export const unsupportedOf = ({ messages: [message, ...others] }: Transcript): string | null => {
  const part = message?.parts[0]

  return message !== undefined && others.length === 0 && isUnsupported(message) && part?.type === "data-vibest-notice"
    ? part.data.text
    : null
}

const userTexts = (messages: readonly Message[]) =>
  messages.flatMap((m) =>
    m.role === "user"
      ? (m.metadata.delivered?.map(({ text }) => text) ?? m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))
      : [],
  )

const settled = (sent: readonly Sent[], page: Schema.Page, arrived: readonly Message[]) => {
  if (page.waiting === undefined) {
    const texts = userTexts(arrived)

    return sent.filter((each) => each.way !== "asked" || !texts.some((text) => text.includes(each.text)))
  }

  const queued = page.waiting

  return sent.filter(
    (each) =>
      each.way !== "asked" ||
      (each.rests && queued.some(({ failed, text }) => failed === undefined && text === each.text)),
  )
}

const missingFrom = (t: Transcript, page: Schema.Page) => {
  const known = new Set(t.messages.map(({ id }) => id))

  return page.messages.filter(({ id }) => !known.has(id))
}

const withTurns = (turns: readonly Schema.Turn[], next: readonly Schema.Turn[]) => {
  const ids = new Set(next.map(({ executionId }) => executionId))

  return turns.filter(({ executionId }) => !ids.has(executionId))
}

export const firstPage = (page: Schema.Page, { sent } = EMPTY): Transcript => ({
  messages: page.messages,
  turns: page.turns ?? [],
  before: page.cursor.before,
  after: page.cursor.after,
  queued: page.waiting ?? null,
  sent: settled(sent, page, page.messages),
})

export const withOlder = (t: Transcript, page: Schema.Page): Transcript => ({
  ...t,
  messages: [...missingFrom(t, page), ...t.messages],
  turns: [...withTurns(page.turns ?? [], t.turns), ...t.turns],
  before: page.cursor.before,
})

export const withNewer = (t: Transcript, page: Schema.Page): Transcript => {
  if (page.replaced) return firstPage(page, t)
  const from = t.messages.findIndex(({ id }) => id === page.messages[0]?.id)

  return {
    messages: [...(from === -1 ? t.messages : t.messages.slice(0, from)), ...page.messages],
    turns: [...withTurns(t.turns, page.turns ?? []), ...(page.turns ?? [])],
    before: t.before,
    after: page.cursor.after ?? t.after,
    queued: page.waiting ?? null,
    sent: settled(t.sent, page, missingFrom(t, page)),
  }
}

const sentRows = ({ id, text, files, at }: Sent): readonly Row[] => {
  const key = `sent${id}`
  const line = { type: "item" as const, latest: false }

  return [
    ...(text === ""
      ? []
      : [
          {
            key,
            inside: false,
            line: {
              ...line,
              item: {
                type: "message" as const,
                id: key,
                from: { type: "person" as const },
                text,
                sentAt: at,
                taken: false,
              },
            },
          },
        ]),
    ...(files.length === 0
      ? []
      : [
          {
            key: `${key}/files`,
            inside: false,
            line: { ...line, item: { type: "files" as const, id: `${key}/files`, mine: true, files } },
          },
        ]),
  ]
}

export const saidNow = ({ sent }: Transcript): readonly Row[] =>
  sent.filter(({ rests }) => rests).flatMap((each) => sentRows(each))

export const waitingOf = ({ queued, sent }: Transcript): readonly Schema.InboxMessage[] => {
  const said = new Set(sent.flatMap(({ rests, text }) => (rests ? [text] : [])))

  return [
    ...(queued ?? []).filter(({ failed, text }) => failed !== undefined || !said.has(text)),
    ...sent.flatMap(({ rests, id, text }) => (rests ? [] : [{ messageId: id, text }])),
  ]
}

export type Writing = Schema.Live["parts"]

export const writingRows = (writing: Writing): readonly Row[] =>
  writing.map(({ type, text }, n) => {
    const id = `writing/${n}`
    const item = type === "text" ? { type, id, text } : { type: "thought" as const, id, ref: null }

    return { key: id, inside: false, line: { type: "item", item, latest: n === writing.length - 1 } }
  })

const NOTHING: Writing = []

const AGAIN = 2000

export const useTranscript = (sessionId: string, environmentId: string, works = false, follows = false) => {
  const { api, live } = useApp()
  const [writing, setWriting] = useState(NOTHING)
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [failed, setFailed] = useState(false)
  const current = useRef<Transcript | null>(null)
  const chain = useRef(Promise.resolve())
  const waiting = useRef({ older: false, newer: false })
  const count = useRef(0)

  const commit = (next: Transcript) => {
    current.current = next
    setTranscript(next)
  }

  const changeSent = useCallback((change: (sent: readonly Sent[]) => readonly Sent[]) => {
    if (current.current !== null) commit({ ...current.current, sent: change(current.current.sent) })
  }, [])

  const enqueue = useCallback((task: () => Promise<void>) => {
    chain.current = chain.current.then(task).catch(() => setFailed(true))
  }, [])

  const readNewer = useCallback(() => {
    if (waiting.current.newer) return

    waiting.current.newer = true
    enqueue(async () => {
      waiting.current.newer = false
      changeSent((sent) => sent.map((each) => (each.way === "there" ? { ...each, way: "asked" } : each)))
      const after = current.current?.after ?? null
      const page = await api.transcript(sessionId, environmentId, after === null ? {} : { after })

      commit(
        after === null || current.current === null
          ? firstPage(page, current.current ?? EMPTY)
          : withNewer(current.current, page),
      )
      setFailed(false)
    })
  }, [api, changeSent, enqueue, environmentId, sessionId])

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

  useEffect(() => {
    readNewer()

    return live.hear((item) => {
      if (item.environmentId !== environmentId) return

      if (item.type === "server.connected") readNewer()
      else if (item.type === "session.transcript.changed" && item.data.sessionId === sessionId) readNewer()
    })
  }, [live, readNewer, environmentId, sessionId])

  useEffect(() => {
    if (!follows) return
    let following = new AbortController()

    const write = ({ parts }: Schema.Live) => {
      if (parts.length > 0) return setWriting(parts)
      readNewer()
      enqueue(async () => setWriting(NOTHING))
    }

    const follow = () => {
      following.abort()
      following = new AbortController()
      void api.followWriting({ sessionId, environmentId }, write, following.signal).catch(() => undefined)
    }

    follow()

    const unhear = live.hear((item) => {
      if (item.type === "server.connected" && item.environmentId === environmentId) follow()
    })

    return () => {
      unhear()
      following.abort()
    }
  }, [api, enqueue, environmentId, follows, live, readNewer, sessionId])

  useEffect(() => {
    if (!works) return
    const timer = setInterval(readNewer, AGAIN)

    return () => {
      clearInterval(timer)
      readNewer()
    }
  }, [readNewer, works])

  const sending = useCallback(
    (text: string, { files = [], rests }: { readonly files?: readonly Attached[]; readonly rests: boolean }) => {
      count.current -= 1
      const id = count.current

      changeSent((sent) => [...sent, { id, text, files, at: Date.now(), rests, way: "sending" }])

      return id
    },
    [changeSent],
  )

  const sent = useCallback(
    (id: number) => {
      changeSent((all) => all.map((each) => (each.id === id ? { ...each, way: "there" } : each)))
      readNewer()
    },
    [changeSent, readNewer],
  )

  const unsent = useCallback((id: number) => changeSent((all) => all.filter((each) => each.id !== id)), [changeSent])

  return { transcript, writing, failed, loadOlder, readNewer, sending, sent, unsent }
}
