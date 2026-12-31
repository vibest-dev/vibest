import { replaceEqualDeep } from "@tanstack/react-query"
import type { AgentStatus } from "@vibest/schema/session"
import { BUSY } from "@vibest/state/vibest-model"
import { useCallback, useMemo, useRef, useState } from "react"

import type { SessionRequest } from "./api.ts"
import { useAsks } from "./asks.ts"
import { saidNow, unsupportedOf, useMessages, waitingOf } from "./messages.ts"
import { openTodo } from "./progress.ts"
import { doingOf, type Row, turnRows, workedKey } from "./rows.ts"
import { turnsOf } from "./turns.ts"
import { notRecorded, writingRows } from "./writing.ts"

const idOf = ({ key, line }: Row) => (line.type === "item" ? line.item.id : key)

const textOf = ({ line }: Row) => (line.type === "item" && line.item.type === "text" ? line.item.text.trim() : "")

const kept = (before: readonly Row[], written: readonly Row[], rows: readonly Row[]): readonly Row[] => {
  const known = new Map(before.map((row) => [idOf(row), row]))

  const recorded = new Map(
    written.flatMap((each) => {
      const wrote = textOf(each)
      const row = rows.findLast((row) => wrote !== "" && !known.has(idOf(row)) && textOf(row).startsWith(wrote))

      return row === undefined ? [] : [[row, each] as const]
    }),
  )

  return rows.map((row) => {
    const was = recorded.get(row) ?? known.get(idOf(row))

    return was === undefined ? row : replaceEqualDeep(was, { ...row, key: was.key })
  })
}

interface Reader {
  readonly above: boolean
  readonly watched: boolean
  readonly connected: boolean
  readonly unpublished: boolean
}

const PUBLISH: readonly Row[] = [{ key: "publish", inside: false, line: { type: "publish" } }]

export const useConversation = (
  session: SessionRequest,
  status: AgentStatus,
  { above, watched, connected, unpublished }: Reader,
) => {
  const works = status === "working"

  const reading = useMessages(session, { works, watched, connected })
  const asking = useAsks(session)
  const { transcript, writing } = reading
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const before = useRef<readonly Row[]>([])
  const written = useRef<readonly Row[]>([])

  const turns = useMemo(() => (transcript === null ? [] : turnsOf(transcript.messages, works)), [transcript, works])

  const going = turns.flatMap((turn) => (turn.endedAt === null ? [workedKey(turn)] : [])).join("\n")
  const [went, setWent] = useState(going)

  if (went !== going) {
    setWent(going)

    if (above && went !== "") setOpen(new Set([...open, ...went.split("\n")]))
  }

  const unrecorded = useMemo(
    () => (transcript === null ? [] : notRecorded(writing, transcript.messages)),
    [transcript, writing],
  )

  const doing = doingOf(status, turns, asking.asks, unrecorded)
  const working = doing?.type === "works" ? doing : null

  const said = useMemo(() => {
    before.current = kept(before.current, written.current, [
      ...turns.flatMap((turn) => turnRows(turn, open, session.sessionId)),
      ...(transcript === null ? [] : saidNow(transcript)),
    ])

    return before.current
  }, [open, session.sessionId, transcript, turns])

  const writes = useMemo(() => {
    written.current = transcript === null ? [] : writingRows(unrecorded, said)

    return written.current
  }, [said, transcript, unrecorded])

  const now = useMemo(
    (): readonly Row[] =>
      working === null
        ? []
        : [{ key: "now", inside: false, line: { type: "now", since: working.since, work: working.work } }],
    [working],
  )

  const waiting = transcript === null ? [] : waitingOf(transcript)
  const turn = turns.at(-1)
  const changed = turn?.outcome === "done" && turn.endedAt !== null && turn.result.files > 0
  const rests = !BUSY[status] && transcript?.sent.length === 0 && waiting.length === 0
  const publishes = unpublished && changed && rests

  const rows = useMemo(
    () => [...said, ...writes, ...(publishes ? PUBLISH : []), ...now],
    [now, publishes, said, writes],
  )

  const toggle = useCallback(
    (key: string, ...inside: readonly string[]) =>
      setOpen((now) =>
        now.has(key) ? new Set([...now].filter((each) => each !== key)) : new Set([...now, key, ...inside]),
      ),
    [],
  )

  const last = transcript?.messages.at(-1)
  const todo = useMemo(() => openTodo(turns), [turns])

  return {
    ...reading,
    ...asking,
    rows,
    open,
    toggle,
    waiting,
    unsupported: transcript === null ? null : unsupportedOf(transcript),
    doing,
    todo,
    busy: BUSY[status],
    newest: last === undefined ? "" : `${last.id}/${last.parts.length}/${writing.length}`,
  }
}

export type Conversation = ReturnType<typeof useConversation>
