import type { GroupKind, RepositoryBranches, Selection } from "./changes.ts"
import {
  CHANGED,
  type FileDiff,
  type Line,
  type LineAnchor,
  lineAnchorOn,
  lineLabel,
  type LinePlace,
  linePlaceInDiffs,
  type PullDiffLayout,
  pullDiffLayout,
  type PullFilePatch,
  pullLineAt,
  selectionAnchor,
  splitFilePatches,
  uniqueLineIn,
} from "./comments-diff.ts"
import {
  CHANGED_PASSAGE,
  oneLineQuote,
  type PassageAnchor,
  passageAnchorOn,
  type PassagePlace,
  passagePlaceIn,
  shortQuote,
  type TextRange,
} from "./comments-passage.ts"
import {
  formatTextLineRange,
  type TextLineRange,
  type TextLinesAnchor,
  textLineOffsetsForRange,
  textLineRangeForOffsets,
  textLinesAnchorOn,
  type TextLinesPlace,
  textLinesPlaceIn,
} from "./comments-text-lines.ts"
import { relativeFilePath } from "./file-meta.ts"
import { githubPull } from "./github-pull.ts"
import { artifactRelPath } from "./panel-data.ts"
import type { PanelFile } from "./panel-file.ts"
import type { VibestIssue } from "./project-focus.ts"
import { mainSession, type ProjectGroup, type ProjectMember } from "./project-groups.ts"
import {
  environmentPlace,
  relativeTime,
  sameSession,
  sessionKey,
  type VibestSession,
  type VibestState,
} from "./vibest-model.ts"
import { holding, trimmed } from "./worktrees.ts"

export {
  CHANGED,
  CHANGED_PASSAGE,
  type FileDiff,
  formatTextLineRange,
  type Line,
  type LineAnchor,
  lineLabel,
  type LinePlace,
  oneLineQuote,
  type PassageAnchor,
  type PassagePlace,
  type PullDiffLayout,
  pullDiffLayout,
  type PullFilePatch,
  pullLineAt,
  shortQuote,
  splitFilePatches,
  type TextLineRange,
  type TextLinesAnchor,
  textLineOffsetsForRange,
  textLineRangeForOffsets,
  type TextLinesPlace,
  type TextRange,
}

export type Anchor = LineAnchor | TextLinesAnchor | PassageAnchor

export interface Comment {
  readonly id: number
  readonly anchor: Anchor
  readonly text: string
  readonly sent: string | null
}

export type Place = LinePlace | TextLinesPlace | PassagePlace

export interface Seen {
  readonly file: Selection
  readonly version: string
}

export interface Review {
  readonly comments: readonly Comment[]
  readonly writing: Comment | null
  readonly seen: readonly Seen[]
  readonly agent: string | null
}

export interface Reviewed {
  readonly id: string
  readonly name: string
}

export type Subject =
  | { readonly kind: "branch"; readonly branch: string; readonly folder: string }
  | { readonly kind: "pull"; readonly number: number; readonly title: string; readonly head: string }
  | { readonly kind: "document"; readonly path: string }

export const NO_REVIEW: Review = { comments: [], writing: null, seen: [], agent: null }

export const commentPath = (comment: Comment): string =>
  comment.anchor.kind === "line" ? comment.anchor.path : comment.anchor.file

export const isUnsent = (comment: Comment): boolean => comment.sent !== comment.text

export const unsentComments = (review: Review): readonly Comment[] => review.comments.filter(isUnsent)

export const commentOn = (file: Selection, lines: readonly string[], index: number): Comment | null => {
  const anchor = selectionAnchor(file, lines, index)

  return anchor === null ? null : { id: 0, anchor, text: "", sent: null }
}

export const commentOnDiff = (path: string, lines: readonly string[], index: number): Comment | null => {
  const anchor = lineAnchorOn(null, path, lines, index)

  return anchor === null ? null : { id: 0, anchor, text: "", sent: null }
}

export const commentOnTextLines = (file: string, range: TextLineRange, text: string): Comment | null => {
  const anchor = textLinesAnchorOn(file, range, text)

  return anchor === null ? null : { id: 0, anchor, text: "", sent: null }
}

export const commentOnPassage = (file: string, quote: string, range: TextRange, document: string): Comment | null => {
  const anchor = passageAnchorOn(file, quote, range, document)

  return anchor === null ? null : { id: 0, anchor, text: "", sent: null }
}

export const commentPlace = (comment: Comment, diffs: readonly FileDiff[]): LinePlace | null =>
  comment.anchor.kind === "line" ? linePlaceInDiffs(comment.anchor, diffs) : null

export const commentPlaceInDiff = (comment: Comment, lines: readonly string[]): LinePlace | null =>
  comment.anchor.kind === "line" ? uniqueLineIn(comment.anchor, lines, null) : null

export const commentPlaceInDocument = (comment: Comment, document: string): PassagePlace | null =>
  comment.anchor.kind === "passage" ? passagePlaceIn(comment.anchor, document) : null

export const commentPlaceInText = (comment: Comment, text: string, document: string | null): Place | null => {
  if (comment.anchor.kind === "text-lines") return textLinesPlaceIn(comment.anchor, text)

  if (comment.anchor.kind === "passage") return document === null ? null : passagePlaceIn(comment.anchor, document)

  return null
}

export const commentLocationLabel = (comment: Comment, place: Place | null, withFile: boolean): string => {
  if (comment.anchor.kind === "line") {
    const at = place?.kind === "line" ? lineLabel(place.line) : CHANGED

    return withFile ? `${comment.anchor.path}, ${at}` : at
  }

  if (comment.anchor.kind === "text-lines") {
    const at = place?.kind === "text-lines" ? formatTextLineRange(place) : CHANGED_PASSAGE

    return withFile ? `${comment.anchor.file}, ${at}` : at
  }

  const { file, quote } = comment.anchor

  if (place?.kind === "passage") return withFile ? `${file}, “${shortQuote(quote)}”` : `“${oneLineQuote(quote)}”`

  return withFile ? `${file}, ${CHANGED_PASSAGE}` : CHANGED_PASSAGE
}

export const commentCopyText = (comment: Comment): string => {
  if (comment.anchor.kind === "line") return comment.anchor.marked.slice(1)

  if (comment.anchor.kind === "text-lines") return comment.anchor.marked

  return comment.anchor.quote
}

export const reviewed = (lists: readonly RepositoryBranches[], key: string): Reviewed => {
  for (const { path, label, worktrees, branches } of lists) {
    const tree = worktrees.find((each) => each.path === key)

    if (tree !== undefined) {
      const name = tree.branch ?? `commit ${tree.head.slice(0, 7)}`

      return {
        id: tree.branch === null ? key : `${path}#${tree.branch}`,
        name: label === null ? name : `${label} · ${name}`,
      }
    }

    const branch = branches.find((each) => `${path}#${each}` === key)

    if (branch !== undefined) {
      return {
        id: key,
        name: label === null ? branch : `${label} · ${branch}`,
      }
    }
  }

  return { id: key, name: key }
}

export const reviewKey = (environmentId: string, lists: readonly RepositoryBranches[], key: string): string =>
  JSON.stringify([environmentId, reviewed(lists, key).id])

export const pullReviewKey = (url: string): string => {
  const pull = githubPull(url)

  return pull === null ? `pull\0${url}` : `pull\0${pull.repository}#${pull.number}`
}

export const docReviewKey = (file: Pick<PanelFile, "on" | "path">): string => `doc\0${file.on ?? ""}\0${file.path}`

export const commentCount = (count: number): string => `${count} comment${count === 1 ? "" : "s"}`

export const reviewSummaryLabel = (comments: readonly Comment[]): string => {
  const unsent = comments.filter(isUnsent).length

  return unsent === 0 ? `${commentCount(comments.length)} sent` : commentCount(unsent)
}

const subjectHeader = (subject: Subject): string => {
  if (subject.kind === "branch") {
    return `Please go through these comments on the changes of ${subject.branch} in ${subject.folder}.\n`
  }

  if (subject.kind === "pull") {
    return `Please go through these comments on pull request #${subject.number} (${subject.title}) on ${subject.head}.\n`
  }

  return `Please go through these comments on ${subject.path}.\n`
}

const quoteLines = (lines: readonly string[]): string =>
  lines.map((line) => (line === "" ? ">" : `> ${line}`)).join("\n")

export const commentsMessage = (
  subject: Subject,
  comments: readonly { readonly comment: Comment; readonly place: Place | null }[],
): string =>
  [
    subjectHeader(subject),
    ...comments.map(({ comment, place }) => {
      if (comment.anchor.kind === "line") {
        const { path, marked } = comment.anchor
        let fence = "```"

        while (marked.includes(fence)) fence += "`"

        const lines = place?.kind === "line" ? lineLabel(place.line) : CHANGED

        return `\n${path}, ${lines}:\n${fence}diff\n${marked}\n${fence}\n${comment.text}\n`
      }

      if (comment.anchor.kind === "text-lines") {
        const { file, marked } = comment.anchor
        const quoted = quoteLines(marked.split("\n"))

        const head =
          place?.kind === "text-lines" ? `${file}, ${formatTextLineRange(place)}:` : `${file}, ${CHANGED_PASSAGE}:`

        return `\n${head}\n${quoted}\n${comment.text}\n`
      }

      const { file, quote } = comment.anchor
      const quoted = quoteLines(quote.split("\n"))
      const head = place?.kind === "passage" ? `${file}:` : `${file}, ${CHANGED_PASSAGE}:`

      return `\n${head}\n${quoted}\n${comment.text}\n`
    }),
  ].join("")

const sortPosition = (comment: Comment): number => {
  if (comment.anchor.kind === "line") return comment.anchor.line.number

  if (comment.anchor.kind === "text-lines") return comment.anchor.start

  return comment.anchor.offset
}

const inOrder = (a: Comment, b: Comment): number => {
  const pathA = commentPath(a)
  const pathB = commentPath(b)

  if (pathA !== pathB) return pathA < pathB ? -1 : 1

  return sortPosition(a) - sortPosition(b)
}

export const keepWriting = (review: Review): Review => {
  const { comments, writing } = review

  if (writing === null) return review

  const text = writing.text.trim()

  if (text === "") return { ...review, writing: null }

  if (writing.id > 0) {
    const updated = comments.map((each) => (each.id === writing.id ? { ...each, text } : each))

    return { ...review, comments: updated, writing: null }
  }

  const nextId = comments.reduce((max, each) => Math.max(max, each.id), 0) + 1

  return {
    ...review,
    comments: [...comments, { ...writing, id: nextId, text }].sort(inOrder),
    writing: null,
  }
}

export const startWriting = (review: Review, comment: Comment): Review => {
  const kept = keepWriting(review)

  return { ...kept, writing: comment }
}

export const editComment = (review: Review, id: number): Review => {
  const kept = keepWriting(review)
  const found = kept.comments.find((each) => each.id === id)

  return found === undefined ? kept : { ...kept, writing: found }
}

export const writeText = (review: Review, text: string): Review =>
  review.writing === null ? review : { ...review, writing: { ...review.writing, text } }

export const cancelWriting = (review: Review): Review => ({ ...review, writing: null })

export const removeComment = (review: Review, id: number): Review => ({
  ...review,
  comments: review.comments.filter((each) => each.id !== id),
  writing: review.writing?.id === id ? null : review.writing,
})

export const markSent = (review: Review, went: readonly Comment[]): Review => ({
  ...review,
  comments: review.comments.map((comment) => {
    const matched = went.find((each) => each.id === comment.id)

    return matched === undefined ? comment : { ...comment, sent: matched.text }
  }),
})

export const chooseReviewAgent = (review: Review, agentKey: string): Review => ({
  ...review,
  agent: agentKey,
})

export const newFileVersion = (hash: string): string => `${"0".repeat(hash.length)}..${hash}`

export const diffVersion = (diff: string): string => {
  const [above = ""] = diff.split(/^@@/m, 1)

  return /^index ([\da-f]+\.\.[\da-f]+)/m.exec(above)?.[1] ?? above
}

export const diffVersions = (diff: string, group: GroupKind, paths: readonly string[]): Seen[] =>
  diff.split(/^(?=diff --git )/m).flatMap((part) => {
    const path = paths.find((each) => part.startsWith(`diff --git a/${each} b/${each}\n`))

    return path === undefined ? [] : [{ file: { group, path }, version: diffVersion(part) }]
  })

const isSameFile = (a: Selection, b: Selection): boolean => a.group === b.group && a.path === b.path

export const isSeen = ({ seen }: Review, file: Selection): boolean => seen.some((mark) => isSameFile(mark.file, file))

export const toggleSeen = (review: Review, file: Selection, version: string): Review => ({
  ...review,
  seen: isSeen(review, file)
    ? review.seen.filter((mark) => !isSameFile(mark.file, file))
    : [...review.seen, { file, version }],
})

export const followSeen = (review: Review, judged: readonly Seen[], now: readonly Seen[]): Review => ({
  ...review,
  seen: review.seen.flatMap((mark) => {
    if (!judged.includes(mark)) return [mark]

    const same = now.filter(({ file, version }) => file.path === mark.file.path && version === mark.version)
    const kept = same.find(({ file }) => file.group === mark.file.group) ?? same[0]

    return kept === undefined ? [] : [kept]
  }),
})

export const forgetSentGone = (review: Review, files: ReadonlySet<string>, folder: boolean): Review => ({
  ...review,
  comments: review.comments.filter(
    (comment) =>
      comment.anchor.kind !== "line" ||
      isUnsent(comment) ||
      review.writing?.id === comment.id ||
      !(folder || comment.anchor.group === "commits") ||
      files.has(comment.anchor.path),
  ),
})

export const chosenAgent = (sessions: readonly VibestSession[], chosen: string | null): VibestSession | null =>
  chosen === null ? null : (sessions.find((session) => sessionKey(session.session) === chosen) ?? null)

export const defaultAgent = (group: ProjectGroup): VibestSession | null =>
  mainSession(group.tops) ?? group.tops[0] ?? group.sessions[0] ?? null

export const resolveReviewAgent = (
  sessions: readonly VibestSession[],
  chosenKey: string | null,
  fallback: VibestSession | null,
): VibestSession | null => (chosenKey !== null ? chosenAgent(sessions, chosenKey) : fallback)

export const pullAgent = (group: ProjectGroup, branch: string, worker: VibestSession | null): VibestSession | null =>
  worker ??
  (branch !== "" ? (group.sessions.find((session) => session.branch === branch) ?? null) : null) ??
  defaultAgent(group)

const artifactTail = (file: PanelFile): string | null => {
  const rel = relativeFilePath(file, null)

  if (rel !== null) return artifactRelPath(rel)

  const at = file.path.lastIndexOf("/artifacts/")

  if (at < 0) return null

  const tail = file.path.slice(at + "/artifacts/".length)

  return tail === "" ? null : tail
}

const fileProjectId = (file: PanelFile): string | null => {
  if (file.project) {
    const seg = trimmed(file.project.directory).split("/").at(-1)

    return seg || null
  }

  const at = file.path.lastIndexOf("/artifacts/")

  if (at < 0) return null

  const seg = trimmed(file.path.slice(0, at)).split("/").at(-1)

  return seg || null
}

export const documentOwner = (
  groups: readonly ProjectGroup[],
  currentGroup: ProjectGroup | null,
  file: PanelFile,
  environmentId: string | null,
): { readonly group: ProjectGroup; readonly member: ProjectMember | null } | null => {
  const ordered = currentGroup ? [currentGroup, ...groups.filter((g) => g.key !== currentGroup.key)] : [...groups]
  const onEnv = (member: ProjectMember): boolean => environmentId === null || member.environmentId === environmentId
  const projectId = fileProjectId(file)

  if (projectId !== null) {
    for (const group of ordered) {
      const member = group.members.find((each) => onEnv(each) && each.project.project.projectId === projectId)

      if (member) return { group, member }
    }
  }

  let best: { readonly len: number; readonly group: ProjectGroup; readonly member: ProjectMember } | null = null

  for (const group of ordered) {
    for (const member of group.members.filter(onEnv)) {
      const dirs = [
        member.project.project.directory,
        ...group.sessions
          .filter(
            (s) =>
              s.session.environmentId === member.environmentId &&
              s.session.projectId === member.project.project.projectId,
          )
          .map((s) => s.session.directory),
      ]

      const dir = holding(dirs, file.path)

      if (dir !== undefined && (best === null || dir.length > best.len)) {
        best = { len: dir.length, group, member }
      }
    }
  }

  if (best !== null) return { group: best.group, member: best.member }

  return currentGroup ? { group: currentGroup, member: null } : null
}

export const documentAgent = (
  group: ProjectGroup,
  issues: readonly VibestIssue[],
  file: PanelFile,
  environmentId: string | null,
): VibestSession | null => {
  const rel = artifactTail(file)

  if (rel !== null) {
    const live = issues
      .filter((issue) => issue.artifacts.some((ref) => artifactRelPath(ref) === rel))
      .flatMap((issue) => issue.sessions)
      .flatMap((ref) => {
        const found = group.sessions.find((session) => sameSession(session.session, ref))

        return found ? [found] : []
      })
      .sort((a, b) => b.session.activeAt - a.session.activeAt)

    if (live[0]) return live[0]
  }

  if (!file.project) {
    const onMachine = group.sessions.filter(
      (session) => environmentId === null || session.session.environmentId === environmentId,
    )

    const folder = holding(
      onMachine.map((session) => session.session.directory),
      file.path,
    )

    if (folder !== undefined) {
      const inFolder = onMachine.filter((session) => session.session.directory === folder)

      if (inFolder.length === 1) return inFolder[0]!

      const main = mainSession(inFolder)

      if (main !== null) return main

      if (inFolder[0]) return inFolder[0]
    }
  }

  return defaultAgent(group)
}

export interface CommentAgentLabel {
  readonly name: string
  readonly machine: string | null
}

export const commentAgentName = (
  sessions: readonly VibestSession[],
  state: VibestState,
  session: VibestSession,
): CommentAgentLabel => {
  const titleOf = (each: VibestSession): string => each.session.title || each.session.sessionId
  const own = titleOf(session)
  const same = sessions.filter((other) => titleOf(other) === own).length

  const machine = same > 1 ? (environmentPlace(state, session.session.environmentId).label ?? "This computer") : null

  return { name: own, machine }
}

export interface CommentAgentOption {
  readonly key: string
  readonly name: string
  readonly harness: string
  readonly hint: string | null
  readonly chosen: boolean
}

export const commentAgentOptions = (
  sessions: readonly VibestSession[],
  state: VibestState,
  chosenKey: string | null,
  openKey: string | null,
  now: number,
): readonly CommentAgentOption[] =>
  sessions.map((session) => {
    const key = sessionKey(session.session)
    const { name, machine } = commentAgentName(sessions, state, session)

    const hint =
      machine === null
        ? null
        : (() => {
            const age = relativeTime(session.session.activeAt, now)
            const active = age === "now" ? "Active now" : `Active ${age} ago`

            return `${machine} · ${active}${openKey === key ? " · Open" : ""}`
          })()

    return {
      key,
      name,
      harness: session.session.harness,
      hint,
      chosen: chosenKey === key,
    }
  })
