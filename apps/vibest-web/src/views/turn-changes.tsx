import { useQuery } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import { sessionKey } from "@vibest/app-api/queries"
import type { Vcs } from "@vibest/schema/vcs"
import { diffRows, hunkLines, shownLines } from "@vibest/state/changes"
import { relativeTime } from "@vibest/state/vibest-model"
import { ChatFold, CodeBlock, Glyph, Text } from "@vibest/ui"
import { FileDiffIcon, FilePenIcon } from "lucide-react"

interface Where {
  readonly sessionId: string
  readonly environmentId: string
}

const TONE = { "+": "success", "-": "destructive", "@": "info", " ": "default", "": "muted" } as const

const files = (count: number) => `${count} file${count === 1 ? "" : "s"}`

function Counts({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <>
      <Text nowrap size="xs" tone="success">
        +{additions}
      </Text>
      <Text nowrap size="xs" tone="destructive">
        −{deletions}
      </Text>
    </>
  )
}

function FileChange({ change }: { change: Vcs.FileDiff }) {
  return (
    <ChatFold
      label={
        <>
          <Glyph icon={FilePenIcon} />
          <Text mono size="xs" truncate>
            {change.file}
          </Text>
          <Counts additions={change.additions} deletions={change.deletions} />
        </>
      }
    >
      <CodeBlock>
        {diffRows(shownLines(hunkLines(change.patch, false))).map((row, i) => (
          <Text data-kind={row.kind} key={i} render={<div />} size="xs" tone={TONE[row.kind]}>
            {row.kind === "@" ? row.text : `${row.kind}${row.text}`}
          </Text>
        ))}
      </CodeBlock>
    </ChatFold>
  )
}

function TurnDiff({ where, executionId }: { where: Where; executionId: number }) {
  const { api } = useApp()

  const read = useQuery({
    queryKey: ["turn-diff", where.environmentId, where.sessionId, executionId],
    queryFn: () => api.turnDiff(where.sessionId, where.environmentId, executionId),
  })

  if (read.isPending) return <Text tone="muted">Loading…</Text>

  if (read.isError) return <Text tone="destructive">Couldn't read what this turn changed.</Text>

  return read.data.map((change) => <FileChange change={change} key={change.file} />)
}

export function TurnChanges({ where }: { where: Where }) {
  const { api } = useApp()

  const read = useQuery({
    queryKey: [...sessionKey(where.environmentId, where.sessionId), "turns"],
    queryFn: () => api.turns(where.sessionId, where.environmentId),
  })

  const turns = (read.data ?? []).flatMap(({ changes, ...turn }) =>
    changes === null || changes.fileCount === 0 ? [] : [{ ...turn, changes }],
  )

  if (turns.length === 0) return null

  return (
    <ChatFold
      label={
        <>
          <Glyph icon={FileDiffIcon} />
          <Text weight="medium">Changes by turn</Text>
        </>
      }
    >
      {turns.map(({ executionId, summary, changes, endedAt }) => (
        <ChatFold
          key={executionId}
          label={
            <>
              <Text truncate>{summary || `Turn ${executionId}`}</Text>
              <Text nowrap size="xs" tone="muted">
                {files(changes.fileCount)}
              </Text>
              <Counts additions={changes.additions} deletions={changes.deletions} />
              <Text nowrap size="xs" tone="muted">
                {relativeTime(endedAt, Date.now())}
              </Text>
            </>
          }
        >
          <TurnDiff executionId={executionId} where={where} />
        </ChatFold>
      ))}
    </ChatFold>
  )
}
