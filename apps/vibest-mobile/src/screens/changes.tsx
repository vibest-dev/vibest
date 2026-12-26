import { useQuery } from "@tanstack/react-query"
import type { SessionRequest } from "@vibest/app-api/api"
import { useApp } from "@vibest/app-api/context"
import { type DiffLine, diffOf } from "@vibest/app-api/diff"
import { useDisconnected } from "@vibest/app-api/project-data"
import { changesKey } from "@vibest/app-api/queries"
import { count } from "@vibest/app-api/rows"
import type { Vcs } from "@vibest/schema/vcs"
import { useMemo, useState } from "react"
import { StyleSheet, Text, View } from "react-native"

import { Sideways } from "../chat/sideways.tsx"
import { DiffLines, Fold, LineCounts } from "../chat/step.tsx"
import { ICONS } from "../icon.tsx"
import { Nothing } from "../nothing.tsx"
import { space, useTheme } from "../theme.ts"
import { Button, EmptyState, Screen, Section, StaleBanner, Txt } from "../ui.tsx"

const FEW_LINES = 120

const OPEN_LINES = 300

const WORDS: Readonly<Record<Vcs.ChangeStatus, string>> = { added: "New", deleted: "Deleted", modified: "" }

interface Shown {
  readonly change: Vcs.FileDiff
  readonly lines: readonly DiffLine[]
  readonly opens: boolean
}

const shownOf = (changes: readonly Vcs.FileDiff[]): readonly Shown[] => {
  let drawn = 0

  return changes.map((change) => {
    const lines = diffOf(change.patch).flatMap((file) => file.lines)

    drawn += Math.min(lines.length, FEW_LINES)

    return { change, lines, opens: drawn <= OPEN_LINES }
  })
}

function FileLines({ lines }: { lines: readonly DiffLine[] }) {
  const theme = useTheme()
  const [whole, setWhole] = useState(false)

  if (lines.length === 0)
    return (
      <Txt color={theme.mutedForeground} kind="footnote" style={styles.none}>
        This file has no lines to show.
      </Txt>
    )

  return (
    <>
      <Sideways style={styles.lines}>
        <DiffLines lines={whole ? lines : lines.slice(0, FEW_LINES)} />
      </Sideways>
      {whole || lines.length <= FEW_LINES ? null : (
        <Button kind="plain" onPress={() => setWhole(true)} small>
          {`Show all ${lines.length} lines`}
        </Button>
      )}
    </>
  )
}

function FileChange({ shown: { change, lines, opens } }: { shown: Shown }) {
  const theme = useTheme()
  const [open, setOpen] = useState(opens)
  const { file, additions, deletions, status } = change
  const nameAt = file.lastIndexOf("/") + 1
  const word = WORDS[status]

  return (
    <Section>
      <View style={styles.file}>
        <Fold
          icon={ICONS.file}
          label={`${word === "" ? "" : `${word} `}${file}, ${additions} added, ${deletions} removed`}
          onPress={() => setOpen(!open)}
          open={open}
          trailing={<LineCounts added={additions} removed={deletions} />}
        >
          {word === "" ? null : `${word} `}
          <Text style={{ color: theme.foreground }}>{file.slice(nameAt)}</Text>
          {nameAt === 0 ? null : <Text style={{ color: theme.faint }}>{`  ${file.slice(0, nameAt - 1)}`}</Text>}
        </Fold>
      </View>
      {open ? <FileLines lines={lines} /> : null}
    </Section>
  )
}

function Files({ changes }: { changes: readonly Vcs.FileDiff[] }) {
  const theme = useTheme()
  const files = useMemo(() => shownOf(changes), [changes])
  const added = changes.reduce((sum, { additions }) => sum + additions, 0)
  const removed = changes.reduce((sum, { deletions }) => sum + deletions, 0)

  return (
    <>
      <View style={styles.sum}>
        <Txt kind="headline">{`${count(changes.length, "file")} +${added} −${removed}`}</Txt>
        <Txt color={theme.mutedForeground} kind="footnote">
          Everything in the agent's folder that is not on the main branch, committed or not.
        </Txt>
      </View>
      {files.map((shown) => (
        <FileChange key={shown.change.file} shown={shown} />
      ))}
    </>
  )
}

export function ChangesScreen({ environmentId, sessionId }: SessionRequest) {
  const { api } = useApp()
  const away = useDisconnected(environmentId)

  const read = useQuery({
    queryKey: changesKey(environmentId, sessionId),
    queryFn: () => api.changes({ environmentId, sessionId }),
    refetchOnMount: "always",
  })

  const refresh = async () => {
    await read.refetch()
  }

  const body = () => {
    if (read.data === undefined)
      return (
        <Nothing
          computers={[environmentId]}
          icon={ICONS.edit}
          loading={read.isPending}
          missing={away}
          what="The changes"
        >
          <EmptyState icon={ICONS.offline} title="Couldn't load the changes">
            <Button icon={ICONS.retry} kind="secondary" onPress={() => void refresh()}>
              Try again
            </Button>
          </EmptyState>
        </Nothing>
      )

    if (read.data === null)
      return (
        <EmptyState
          icon={ICONS.edit}
          text="The agent's folder is gone, or it is not a Git repository."
          title="No changes to show"
        />
      )

    if (read.data.length === 0)
      return (
        <EmptyState icon={ICONS.edit} text="The agent's folder is the same as the main branch." title="No changes" />
      )

    return <Files changes={read.data} />
  }

  return (
    <Screen onRefresh={refresh}>
      <StaleBanner environmentId={environmentId} />
      {body()}
    </Screen>
  )
}

const styles = StyleSheet.create({
  sum: { gap: 2, paddingHorizontal: space.lg },
  file: { paddingHorizontal: space.lg },
  lines: { paddingHorizontal: space.md, paddingVertical: space.sm, minWidth: "100%" },
  none: { paddingHorizontal: space.lg, paddingVertical: space.md },
})
