import { type DiffRow, diffRows, type GroupKind, type RepositoryBranches, type Selection } from "./changes.ts"

export interface Line {
  readonly side: "old" | "new"
  readonly number: number
}

export interface Comment {
  readonly file: Selection
  readonly line: Line
  readonly marked: string
  readonly above: readonly string[]
  readonly below: readonly string[]
  readonly others: number
  readonly text: string
}

export interface CommentPlace {
  readonly line: Line
  readonly row: number
}

export interface FileDiff {
  readonly group: GroupKind
  readonly lines: readonly string[]
}

export interface Seen {
  readonly file: Selection
  readonly version: string
}

export interface Review {
  readonly comments: readonly Comment[]
  readonly writing: { readonly comment: Comment; readonly before: Comment | null } | null
  readonly seen: readonly Seen[]
}

export interface Reviewed {
  readonly id: string
  readonly name: string
}

export const NO_REVIEW: Review = { comments: [], writing: null, seen: [] }

const lineOn = (row: DiffRow | undefined, side: Line["side"]): Line | null => {
  const number = side === "old" ? row?.before : row?.after

  return number === undefined ? null : { side, number }
}

const sideOf = (lines: readonly string[], side: Line["side"]) =>
  diffRows(lines).flatMap((each, row) => {
    const line = lineOn(each, side)

    return line === null ? [] : [{ line, row, text: lines[row]!.slice(1) }]
  })

const shared = (now: readonly string[], at: number, then: readonly string[], from: number, step: 1 | -1): number => {
  let count = 0

  while (then[from + step * count] !== undefined && then[from + step * count] === now[at + step * count]) count++

  return count
}

const foundIn = ({ line, marked, above, below }: Comment, lines: readonly string[]) => {
  const all = sideOf(lines, line.side)
  const texts = all.map(({ text }) => text)

  return all.flatMap(({ text, ...place }, at) =>
    text === marked.slice(1)
      ? [{ place, near: shared(texts, at - 1, above, above.length - 1, -1) + shared(texts, at + 1, below, 0, 1) }]
      : [],
  )
}

export const commentOn = (file: Selection, lines: readonly string[], index: number): Comment | null => {
  const row = diffRows(lines)[index]
  const line = lineOn(row, "new") ?? lineOn(row, "old")

  if (line === null) return null

  const all = sideOf(lines, line.side)

  const comment: Comment = {
    file,
    line,
    marked: lines[index]!,
    above: all.filter((each) => each.row < index).map(({ text }) => text),
    below: all.filter((each) => each.row > index).map(({ text }) => text),
    others: 0,
    text: "",
  }

  const others = foundIn(comment, lines).filter(({ place }) => place.row !== index)

  return { ...comment, others: Math.max(0, ...others.map(({ near }) => near)) }
}

export const commentPlace = (comment: Comment, diffs: readonly FileDiff[]): CommentPlace | null => {
  const alone = comment.above.length + comment.below.length === 0
  const isHome = ({ group }: FileDiff): boolean => group === comment.file.group

  for (const { lines } of [...diffs.filter(isHome), ...diffs.filter((diff) => !isHome(diff))]) {
    const found = foundIn(comment, lines).filter(({ near }) => alone || near > comment.others)
    const most = Math.max(...found.map(({ near }) => near))
    const best = found.filter(({ near }) => near === most)

    if (best.length > 0) return best.length === 1 ? best[0]!.place : null
  }

  return null
}

export const lineLabel = (line: Line | null): string => {
  if (line === null) return "these lines have changed since"

  return `${line.side === "old" ? "old " : ""}line ${line.number}`
}

export const reviewed = (lists: readonly RepositoryBranches[], key: string): Reviewed => {
  for (const { path, label, worktrees } of lists) {
    const tree = worktrees.find((each) => each.path === key)

    if (tree !== undefined) {
      const name = tree.branch ?? `commit ${tree.head.slice(0, 7)}`

      return {
        id: tree.branch === null ? key : `${path}#${tree.branch}`,
        name: label === null ? name : `${label} · ${name}`,
      }
    }
  }

  return { id: key, name: key }
}

export const reviewKey = (environmentId: string, lists: readonly RepositoryBranches[], key: string): string =>
  JSON.stringify([environmentId, reviewed(lists, key).id])

export const commentCount = (count: number): string => `${count} comment${count === 1 ? "" : "s"}`

export const commentsMessage = (
  branch: string,
  folder: string,
  comments: readonly { readonly comment: Comment; readonly line: Line | null }[],
): string =>
  [
    `Please go through these comments on the changes of ${branch} in ${folder}.\n`,
    ...comments.map(({ comment: { file, marked, text }, line }) => {
      let fence = "```"

      while (marked.includes(fence)) fence += "`"

      return `\n${file.path}, ${lineLabel(line)}:\n${fence}diff\n${marked}\n${fence}\n${text}\n`
    }),
  ].join("")

const inOrder = (a: Comment, b: Comment): number => {
  if (a.file.path !== b.file.path) return a.file.path < b.file.path ? -1 : 1

  return a.line.number - b.line.number
}

export const keepWriting = (review: Review): Review => {
  const { comments, writing } = review

  if (writing === null) return review

  const text = writing.comment.text.trim()
  const others = comments.filter((comment) => comment !== writing.before)

  return {
    ...review,
    comments: text === "" ? others : [...others, { ...writing.comment, text }].sort(inOrder),
    writing: null,
  }
}

export const startWriting = (review: Review, comment: Comment): Review => {
  const kept = keepWriting(review)

  return { ...kept, writing: { comment, before: kept.comments.includes(comment) ? comment : null } }
}

export const writeText = (review: Review, text: string): Review =>
  review.writing === null
    ? review
    : { ...review, writing: { ...review.writing, comment: { ...review.writing.comment, text } } }

export const cancelWriting = (review: Review): Review => ({ ...review, writing: null })

export const withoutSent = (review: Review, sent: readonly Comment[]): Review => ({
  ...review,
  comments: review.comments.filter((comment) => !sent.includes(comment)),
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
