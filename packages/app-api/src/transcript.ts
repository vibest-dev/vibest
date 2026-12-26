import { replaceEqualDeep, useQueryClient } from "@tanstack/react-query"
import type { Transcript as Schema } from "@vibest/schema/transcript"
import { useCallback, useEffect, useRef, useState } from "react"

import { TRANSCRIPTS, useApp } from "./context.ts"
import type { Row } from "./rows.ts"
import { type Attached, noticeLine, shownActor } from "./turns.ts"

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

export const unsupportedOf = ({ messages: [message, ...others] }: Transcript): string | null => {
  const [part, ...more] = message?.parts ?? []
  const alone = others.length === 0 && more.length === 0

  return alone && part?.type === "data-vibest-notice" && part.data.kind === "unsupported" ? part.data.text : null
}

const settled = (sent: readonly Sent[], { waiting = [] }: Schema.Page) =>
  sent.filter(
    (each) =>
      each.way !== "asked" ||
      (each.rests && waiting.some(({ failed, text }) => failed === undefined && text === each.text)),
  )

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
  sent: settled(sent, page),
})

export const withOlder = (t: Transcript, page: Schema.Page): Transcript => ({
  ...t,
  messages: [...missingFrom(t, page), ...t.messages],
  turns: [...withTurns(page.turns ?? [], t.turns), ...t.turns],
  before: page.cursor.before,
})

export const withNewer = (t: Transcript, page: Schema.Page): Transcript => {
  const from = t.messages.findIndex(({ id }) => id === page.messages[0]?.id)

  if (page.replaced && from === -1) return firstPage(page, t)

  return {
    messages: [...(from === -1 ? t.messages : t.messages.slice(0, from)), ...page.messages],
    turns: [...withTurns(t.turns, page.turns ?? []), ...(page.turns ?? [])],
    before: t.before,
    after: page.cursor.after ?? t.after,
    queued: page.waiting ?? null,
    sent: settled(t.sent, page),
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
            line: { ...line, item: { type: "files" as const, id: `${key}/files`, mine: true, sent: true, files } },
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

export const waitsFor = ({ messageId, sender, delivery, failed }: Schema.InboxMessage): string => {
  if (failed !== undefined) return `Not delivered: ${failed}`
  const from = shownActor(sender)

  if (from.type !== "person") return `${from.type === "session" ? from.title : from.name} · Waiting`

  return messageId < 0 || delivery === "queue" ? "Waiting" : "Waiting for the next step"
}

export const waitingText = ({ sender, text }: Schema.InboxMessage): string =>
  shownActor(sender).type === "system" ? noticeLine(text) : text

export type Writing = Schema.Live["parts"]

const WRITING = "writing/"

export const writingRows = (writing: Writing, said: readonly Row[]): readonly Row[] => {
  const last = said.findLast(({ key }) => key.startsWith(WRITING))
  const first = last === undefined ? 0 : Number(last.key.slice(WRITING.length)) + 1

  return writing.map(({ type, text }, n) => {
    const id = `${WRITING}${first + n}`
    const item = type === "text" ? { type, id, text } : { type: "thought" as const, id, ref: null }

    return { key: id, inside: false, line: { type: "item", item, latest: n === writing.length - 1 } }
  })
}

const NOTHING: Writing = []

export const notRecorded = (writing: Writing, { messages }: Pick<Transcript, "messages">): Writing => {
  const live = writing.at(-1)
  const message = messages.at(-1)
  const recorded = message?.role === "assistant" ? message.parts.at(-1) : undefined

  if (live?.type === "text" && recorded?.type === "text" && recorded.text.trim().startsWith(live.text.trim()))
    return NOTHING

  return writing
}

const AGAIN = 2000

interface Reader {
  readonly works?: boolean
  readonly watched?: boolean
  readonly follows?: boolean
}

export const useTranscript = (
  sessionId: string,
  environmentId: string,
  { works = false, watched = true, follows = false }: Reader = {},
) => {
  const { api, live } = useApp()
  const queryClient = useQueryClient()
  const [writing, setWriting] = useState(NOTHING)

  const [transcript, setTranscript] = useState(
    () => queryClient.getQueryData<Transcript>([TRANSCRIPTS, environmentId, sessionId]) ?? null,
  )

  const [failed, setFailed] = useState(false)
  const current = useRef(transcript)
  const chain = useRef(Promise.resolve())
  const waiting = useRef({ older: false, newer: false })
  const count = useRef(0)
  const written = useRef<"nothing" | "goes on" | "ended">("nothing")

  const commit = (given: Transcript) => {
    const next = replaceEqualDeep(current.current, given)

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
      const ended = written.current === "ended"

      waiting.current.newer = false
      changeSent((sent) => sent.map((each) => (each.way === "there" ? { ...each, way: "asked" } : each)))
      const after = current.current?.after ?? null
      const page = await api.transcript(sessionId, environmentId, after === null ? {} : { after })

      const read = (t: Transcript | null | undefined) =>
        after === null || !t ? firstPage(page, t ?? EMPTY) : withNewer(t, page)

      commit(read(current.current))
      queryClient.setQueryData<Transcript>([TRANSCRIPTS, environmentId, sessionId], read)

      if (ended && written.current === "ended") {
        written.current = "nothing"
        setWriting(NOTHING)
      }

      setFailed(false)
    })
  }, [api, changeSent, enqueue, environmentId, queryClient, sessionId])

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
    if (watched) readNewer()
  }, [readNewer, watched, works])

  useEffect(() => {
    if (!watched) return

    return live.hear((item) => {
      if (item.environmentId !== environmentId) return

      if (item.type === "server.connected") readNewer()
      else if (item.type === "session.transcript.changed" && item.data.sessionId === sessionId) readNewer()
    })
  }, [live, readNewer, environmentId, sessionId, watched])

  useEffect(() => {
    if (!follows || !watched) return
    let following = new AbortController()
    let again = setTimeout(() => undefined)

    const write = ({ parts }: Schema.Live) => {
      if (parts.length > 0) {
        written.current = "goes on"

        return setWriting(parts)
      }

      if (written.current === "nothing") return
      written.current = "ended"
      readNewer()
    }

    const follow = () => {
      following.abort()
      clearTimeout(again)
      following = new AbortController()
      const { signal } = following

      void api
        .followWriting({ sessionId, environmentId }, write, signal)
        .catch(() => undefined)
        .then(() => {
          if (signal.aborted) return
          again = setTimeout(() => {
            readNewer()
            follow()
          }, AGAIN)
        })
    }

    follow()

    const unhear = live.hear((item) => {
      if (item.type === "server.connected" && item.environmentId === environmentId) follow()
    })

    return () => {
      unhear()
      clearTimeout(again)
      following.abort()
    }
  }, [api, environmentId, follows, live, readNewer, sessionId, watched])

  useEffect(() => {
    if (!works || !watched) return
    const timer = setInterval(readNewer, AGAIN)

    return () => clearInterval(timer)
  }, [readNewer, watched, works])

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
