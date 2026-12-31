import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query"
import type { SessionRequest } from "@vibest/app-api/api"
import { useApp } from "@vibest/app-api/context"
import { type DiffLine, diffOf } from "@vibest/app-api/diff"
import { useDisconnected } from "@vibest/app-api/project-data"
import { changesKey } from "@vibest/app-api/queries"
import { count } from "@vibest/app-api/rows"
import type { Vcs } from "@vibest/schema/vcs"
import { isImageFile } from "@vibest/state/file-meta"
import { useMemo, useState } from "react"
import { StyleSheet, Text, View } from "react-native"

import { fileKeyPrefix, useFileAt } from "../chat/part.ts"
import { FilePicture } from "../chat/picture.tsx"
import { Sideways } from "../chat/sideways.tsx"
import { DiffLines, Fold, LineCounts } from "../chat/step.tsx"
import { FileTile, ThingTile, TILE_SM } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { space, useTheme } from "../theme.ts"
import { Button, EmptyState, Screen, Section, StaleBanner, Txt } from "../ui.tsx"

const FEW_LINES = 120

const OPEN_LINES = 300

const WORDS: Readonly<Record<Vcs.ChangeStatus, string>> = { added: "New", deleted: "Deleted", modified: "" }

const BINARY_PATCH = /^(?:Binary files .* differ|GIT binary patch)$/m

export type ChangeFileKind = "lines" | "image" | "binary" | "empty"

export const isBinaryPatch = (patch: string): boolean => BINARY_PATCH.test(patch)

export const fileKindOf = (
  change: Pick<Vcs.FileDiff, "file" | "patch" | "additions" | "deletions">,
  lines: readonly DiffLine[],
): ChangeFileKind => {
  if (lines.length > 0) return "lines"

  if (isImageFile(change.file) && (isBinaryPatch(change.patch) || (change.additions === 0 && change.deletions === 0)))
    return "image"

  if (isBinaryPatch(change.patch)) return "binary"

  return "empty"
}

interface Shown {
  readonly change: Vcs.FileDiff
  readonly lines: readonly DiffLine[]
  readonly kind: ChangeFileKind
  readonly opens: boolean
}

const shownOf = (changes: readonly Vcs.FileDiff[]): readonly Shown[] => {
  let drawn = 0

  return changes.map((change) => {
    const lines = diffOf(change.patch).flatMap((file) => file.lines)
    const kind = fileKindOf(change, lines)

    drawn += Math.min(lines.length, FEW_LINES)

    return { change, lines, kind, opens: drawn <= OPEN_LINES }
  })
}

function FileImage({ place, file, name }: { place: SessionRequest; file: string; name: string }) {
  const theme = useTheme()
  const content = useFileAt(place, file, { retry: false })

  return (
    <View style={styles.picture}>
      <FilePicture content={content} fallback={<Txt color={theme.mutedForeground}>Image file</Txt>} name={name} />
    </View>
  )
}

function FileLines({ lines }: { lines: readonly DiffLine[] }) {
  const theme = useTheme()
  const [whole, setWhole] = useState(false)

  if (lines.length === 0)
    return (
      <Txt color={theme.mutedForeground} style={styles.none}>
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

const aboutOf = (kind: ChangeFileKind, additions: number, deletions: number): string => {
  switch (kind) {
    case "image":
      return "image file"
    case "binary":
      return "binary file"
    case "lines":
    case "empty":
      return `${additions} added, ${deletions} removed`
  }
}

function FileChange({ shown: { change, lines, kind, opens }, place }: { shown: Shown; place: SessionRequest }) {
  const theme = useTheme()
  const [open, setOpen] = useState(opens)
  const { file, additions, deletions, status } = change
  const nameAt = file.lastIndexOf("/") + 1
  const name = file.slice(nameAt)
  const word = WORDS[status]
  const counts = kind === "lines" || kind === "empty"
  const about = aboutOf(kind, additions, deletions)

  const body = () => {
    if (kind === "image") {
      return status === "deleted" ? (
        <Txt color={theme.mutedForeground} style={styles.none}>
          Image file
        </Txt>
      ) : (
        <FileImage file={file} name={name} place={place} />
      )
    }

    if (kind === "binary") {
      return (
        <Txt color={theme.mutedForeground} style={styles.none}>
          Binary file
        </Txt>
      )
    }

    return <FileLines lines={lines} />
  }

  return (
    <Section>
      <View style={styles.file}>
        <Fold
          label={`${word === "" ? "" : `${word} `}${file}, ${about}`}
          leading={
            kind === "image" ? <ThingTile id="picture" size={TILE_SM} /> : <FileTile path={file} size={TILE_SM} />
          }
          onPress={() => setOpen(!open)}
          open={open}
          trailing={counts ? <LineCounts added={additions} removed={deletions} /> : null}
        >
          {word === "" ? null : `${word} `}
          <Text style={{ color: theme.foreground }}>{name}</Text>
          {nameAt === 0 ? null : <Txt kind="small">{`  ${file.slice(0, nameAt - 1)}`}</Txt>}
        </Fold>
      </View>
      {open ? body() : null}
    </Section>
  )
}

function Files({ changes, place }: { changes: readonly Vcs.FileDiff[]; place: SessionRequest }) {
  const files = useMemo(() => shownOf(changes), [changes])
  const added = changes.reduce((sum, { additions }) => sum + additions, 0)
  const removed = changes.reduce((sum, { deletions }) => sum + deletions, 0)
  const hasLineFiles = files.some(({ kind }) => kind === "lines" || kind === "empty")

  const summary = hasLineFiles
    ? `${count(changes.length, "file")} +${added} −${removed}`
    : count(changes.length, "file")

  return (
    <>
      <View style={styles.sum}>
        <Txt kind="label">{summary}</Txt>
        <Txt kind="small">Everything in the agent's folder that is not on the main branch, committed or not.</Txt>
      </View>
      {files.map((shown) => (
        <FileChange key={shown.change.file} place={place} shown={shown} />
      ))}
    </>
  )
}

export const refreshChanges = (queryClient: QueryClient, { environmentId, sessionId }: SessionRequest) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: changesKey(environmentId, sessionId) }),
    queryClient.invalidateQueries({ queryKey: fileKeyPrefix(environmentId, sessionId) }),
  ])

export function ChangesScreen({ environmentId, sessionId }: SessionRequest) {
  const { api } = useApp()
  const queryClient = useQueryClient()
  const away = useDisconnected(environmentId)

  const read = useQuery({
    queryKey: changesKey(environmentId, sessionId),
    queryFn: () => api.changes({ environmentId, sessionId }),
    refetchOnMount: "always",
  })

  const refresh = async () => {
    await refreshChanges(queryClient, { environmentId, sessionId })
  }

  const body = () => {
    if (read.data === undefined)
      return (
        <Nothing
          computers={[environmentId]}
          icon="square-pen"
          loading={read.isPending}
          missing={away}
          what="The changes"
        >
          <EmptyState icon="wifi-off" title="Couldn't load the changes">
            <Button icon="refresh-cw" kind="secondary" onPress={() => void refresh()}>
              Try again
            </Button>
          </EmptyState>
        </Nothing>
      )

    if (read.data === null)
      return (
        <EmptyState
          icon="square-pen"
          text="The agent's folder is gone, or it is not a Git repository."
          title="No changes to show"
        />
      )

    if (read.data.length === 0)
      return (
        <EmptyState icon="square-pen" text="The agent's folder is the same as the main branch." title="No changes" />
      )

    return <Files changes={read.data} place={{ environmentId, sessionId }} />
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
  picture: { paddingHorizontal: space.lg, paddingVertical: space.md },
})
