import { replaceEqualDeep } from "@tanstack/react-query"
import type { AgentStatus } from "@vibest/schema/session"
import { BUSY } from "@vibest/state/vibest-model"
import { useCallback, useMemo, useRef, useState } from "react"

import type { SessionRequest } from "./api.ts"
import { useRequests } from "./requests.ts"
import { doingOf, type Row, turnRows, workedKey } from "./rows.ts"
import { saidNow, unsupportedOf, useTranscript, waitingOf, writingRows } from "./transcript.ts"
import { turnsOf } from "./turns.ts"

const kept = (before: readonly Row[], rows: readonly Row[]): readonly Row[] => {
  const known = new Map(before.map((row) => [row.key, row]))

  return rows.map((row) => replaceEqualDeep(known.get(row.key), row))
}

interface Reader {
  readonly above: boolean
  readonly watches: boolean
}

export const useConversation = (session: SessionRequest, status: AgentStatus, { above, watches }: Reader) => {
  const works = status === "working"
  const reading = useTranscript(session.sessionId, session.environmentId, works, watches)
  const asking = useRequests(session)
  const { transcript, writing } = reading
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const before = useRef<readonly Row[]>([])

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

  const rows = useMemo(() => {
    before.current = kept(before.current, [
      ...turns.flatMap((turn) => turnRows(turn, open)),
      ...(transcript === null ? [] : saidNow(transcript)),
      ...(transcript === null ? [] : writingRows(writing)),
      ...(since === undefined
        ? []
        : [{ key: "now", inside: false, line: { type: "now", doing: { type: "works", since } } } as const]),
    ])

    return before.current
  }, [open, since, transcript, turns, writing])

  const toggle = useCallback(
    (key: string) =>
      setOpen((now) => (now.has(key) ? new Set([...now].filter((each) => each !== key)) : new Set([...now, key]))),
    [],
  )

  const last = transcript?.messages.at(-1)

  return {
    ...reading,
    ...asking,
    rows,
    open,
    toggle,
    waiting: transcript === null ? [] : waitingOf(transcript),
    unsupported: transcript === null ? null : unsupportedOf(transcript),
    doing,
    busy: BUSY[status],
    newest: last === undefined ? "" : `${last.id}/${last.parts.length}/${writing.length}`,
  }
}

export type Conversation = ReturnType<typeof useConversation>
