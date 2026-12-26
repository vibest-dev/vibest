import { replaceEqualDeep } from "@tanstack/react-query"
import type { AgentStatus } from "@vibest/schema/session"
import { BUSY } from "@vibest/state/vibest-model"
import { useCallback, useMemo, useRef, useState } from "react"

import type { SessionRequest } from "./api.ts"
import { openTodo } from "./progress.ts"
import { useRequests } from "./requests.ts"
import { doingOf, type Row, turnRows, workedKey } from "./rows.ts"
import { notRecorded, saidNow, unsupportedOf, useTranscript, waitingOf, writingRows } from "./transcript.ts"
import { turnsOf } from "./turns.ts"

const idOf = ({ key, line }: Row) => (line.type === "item" ? line.item.id : key)

const textOf = (row: Row | undefined) =>
  row?.line.type === "item" && row.line.item.type === "text" ? row.line.item.text.trim() : ""

const kept = (before: readonly Row[], written: Row | undefined, rows: readonly Row[]): readonly Row[] => {
  const known = new Map(before.map((row) => [idOf(row), row]))
  const wrote = textOf(written)

  const recorded =
    wrote === "" ? undefined : rows.findLast((row) => !known.has(idOf(row)) && textOf(row).startsWith(wrote))

  return rows.map((row) => {
    const was = row === recorded ? written : known.get(idOf(row))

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

  const reading = useTranscript(session.sessionId, session.environmentId, {
    works: works && connected,
    watched,
    follows: connected,
  })

  const asking = useRequests(session)
  const { transcript, writing } = reading
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const before = useRef<readonly Row[]>([])
  const written = useRef<readonly Row[]>([])

  const turns = useMemo(
    () => (transcript === null ? [] : turnsOf(transcript.messages, transcript.turns, works)),
    [transcript, works],
  )

  const going = turns.flatMap((turn) => (turn.endedAt === null ? [workedKey(turn)] : [])).join("\n")
  const [went, setWent] = useState(going)

  if (went !== going) {
    setWent(going)

    if (above && went !== "") setOpen(new Set([...open, ...went.split("\n")]))
  }

  const doing = doingOf(status, turns, asking.requests)
  const since = doing?.type === "works" ? doing.since : undefined

  const said = useMemo(() => {
    before.current = kept(before.current, written.current.at(-1), [
      ...turns.flatMap((turn) => turnRows(turn, open)),
      ...(transcript === null ? [] : saidNow(transcript)),
    ])

    return before.current
  }, [open, transcript, turns])

  const writes = useMemo(() => {
    written.current = transcript === null ? [] : writingRows(notRecorded(writing, transcript), said)

    return written.current
  }, [said, transcript, writing])

  const now = useMemo(
    (): readonly Row[] => (since === undefined ? [] : [{ key: "now", inside: false, line: { type: "now", since } }]),
    [since],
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
    (key: string) =>
      setOpen((now) => (now.has(key) ? new Set([...now].filter((each) => each !== key)) : new Set([...now, key]))),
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
