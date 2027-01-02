import { replaceEqualDeep } from "@tanstack/react-query"
import type { AgentStatus } from "@vibest/schema/session"
import { BUSY } from "@vibest/state/vibest-model"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { SessionRequest } from "./api.ts"
import { useAsks } from "./asks.ts"
import { saidNow, unsupportedOf, useMessages, waitingOf } from "./messages.ts"
import { openTodo } from "./progress.ts"
import { doingOf, type Row, turnRows } from "./rows.ts"
import { rewordableIn, turnsOf } from "./turns.ts"
import { notRecorded, writingKey, writingRows } from "./writing.ts"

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
  const [keptRunning, setKeptRunning] = useState<ReadonlySet<string>>(new Set())
  const before = useRef<readonly Row[]>([])
  const written = useRef<readonly Row[]>([])
  const runningGroups = useRef<Map<string, Set<string>>>(new Map())

  const turns = useMemo(() => (transcript === null ? [] : turnsOf(transcript.messages, works)), [transcript, works])

  const rewordable = useMemo(() => rewordableIn(transcript?.messages ?? [], transcript?.before === null), [transcript])

  const goingIds = turns.flatMap((turn) => (turn.endedAt === null ? [turn.id] : []))
  const going = goingIds.join("\n")
  const [went, setWent] = useState(going)

  let activeKept = keptRunning

  if (went !== going) {
    setWent(going)

    const stillRunning = new Set(goingIds)
    const endedIds = went === "" ? [] : went.split("\n").filter((id) => !stillRunning.has(id))

    const keep = endedIds.filter((id) => {
      if (above) return true
      const groups = runningGroups.current.get(id)

      return groups !== undefined && [...groups].some((group) => open.has(group))
    })

    if (keep.length > 0) {
      activeKept = new Set([...keptRunning, ...keep])
      setKeptRunning(activeKept)
    }
  }

  useEffect(() => {
    const stillRunning = new Set(going === "" ? [] : going.split("\n"))

    for (const id of runningGroups.current.keys()) if (!stillRunning.has(id)) runningGroups.current.delete(id)
  }, [going])

  const said = useMemo(() => {
    const rows = turns.flatMap((turn) => {
      if (turn.endedAt !== null) return turnRows(turn, open, session.sessionId, activeKept.has(turn.id))
      const groups = new Set<string>()

      runningGroups.current.set(turn.id, groups)

      return turnRows(turn, open, session.sessionId, true, (group) => groups.add(group))
    })

    before.current = kept(before.current, written.current, [
      ...rows,
      ...(transcript === null ? [] : saidNow(transcript)),
    ])

    return before.current
  }, [activeKept, open, session.sessionId, transcript, turns])

  const unrecorded = useMemo(() => {
    if (transcript === null) return []
    const matched = new Set(said.map(({ key }) => key))

    return notRecorded(
      writing.filter((block) => !matched.has(writingKey(block))),
      transcript.messages,
    )
  }, [said, transcript, writing])

  const doing = doingOf(status, turns, asking.asks, unrecorded)
  const working = doing?.type === "works" ? doing : null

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
    rewordable,
    unsupported: transcript === null ? null : unsupportedOf(transcript),
    doing,
    todo,
    busy: BUSY[status],
    newest: last === undefined ? "" : `${last.id}/${last.parts.length}/${writing.length}`,
  }
}

export type Conversation = ReturnType<typeof useConversation>
