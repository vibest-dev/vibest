import { type DiffRow, diffRows, type GroupKind, type Selection } from "./changes.ts"

export interface Line {
  readonly side: "old" | "new"
  readonly number: number
}

export interface Lines {
  readonly start: Line
  readonly end: Line
}

export interface Comment extends Lines {
  readonly file: Selection
  readonly marked: readonly string[]
  readonly above: readonly string[]
  readonly below: readonly string[]
  readonly others: number
  readonly text: string
}

export interface CommentPlace extends Lines {
  readonly group: GroupKind
  readonly rows: readonly number[]
}

export interface FileDiff {
  readonly group: GroupKind
  readonly lines: readonly string[]
}

export interface Review {
  readonly comments: readonly Comment[]
  readonly writing: { readonly comment: Comment; readonly before: Comment | null } | null
}

export const NO_REVIEW: Review = { comments: [], writing: null }

const CHANGED = "these lines have changed since"

interface Numbered {
  readonly index: number
  readonly line: string
  readonly row: DiffRow
}

const lineOn = ({ row }: Numbered, side: Line["side"]): Line | null => {
  const number = side === "old" ? row.before : row.after

  return number === undefined ? null : { side, number }
}

const lineOf = (row: Numbered): Line | null => lineOn(row, "new") ?? lineOn(row, "old")

const numbered = (lines: readonly string[], start: Line["side"], end: Line["side"]): Numbered[] => {
  const rows = diffRows(lines).map((row, index): Numbered => ({ index, line: lines[index]!, row }))

  return rows.filter((row) => (start === end ? lineOn(row, start) : lineOf(row)) !== null)
}

const textOf = (line: string): string => line.slice(1)

const shared = (now: readonly string[], then: readonly string[]): number => {
  const differs = then.findIndex((text, i) => text !== now[i])

  return differs < 0 ? then.length : differs
}

interface Found extends Lines {
  readonly near: number
  readonly rows: readonly number[]
}

const foundIn = (comment: Comment, lines: readonly string[]): Found[] => {
  const { start, end, marked, above, below } = comment
  const rows = numbered(lines, start.side, end.side)
  const texts = rows.map(({ line }) => textOf(line))

  return rows.flatMap((_row, at): Found[] => {
    const part = rows.slice(at, at + marked.length)

    if (part.length < marked.length || marked.some((line, i) => textOf(line) !== texts[at + i])) return []

    const from = lineOn(part[0]!, start.side)
    const to = lineOn(part.at(-1)!, end.side)

    if (from === null || to === null) return []

    const near =
      shared(texts.slice(0, at).toReversed(), above.toReversed()) + shared(texts.slice(at + marked.length), below)

    return [{ start: from, end: to, near, rows: part.map(({ index }) => index) }]
  })
}

export const commentOn = (file: Selection, lines: readonly string[], from: number, to: number): Comment | null => {
  const [first, last] = [from, to].toSorted((a, b) => a - b)
  const all = numbered(lines, "old", "new")
  const start = all.find(({ index }) => index === first)
  const end = all.find(({ index }) => index === last)

  if (start === undefined || end === undefined) return null

  const [startLine, endLine] = [lineOf(start)!, lineOf(end)!]
  const rows = numbered(lines, startLine.side, endLine.side)
  const at = rows.findIndex(({ index }) => index === first)
  const after = rows.findIndex(({ index }) => index === last) + 1
  const texts = rows.map(({ line }) => textOf(line))

  const comment: Comment = {
    file,
    start: startLine,
    end: endLine,
    marked: rows.slice(at, after).map(({ line }) => line),
    above: texts.slice(0, at),
    below: texts.slice(after),
    others: 0,
    text: "",
  }

  const others = foundIn(comment, lines).filter(({ rows: found }) => found[0] !== first)

  return { ...comment, others: Math.max(0, ...others.map(({ near }) => near)) }
}

export const commentPlace = (comment: Comment, diffs: readonly FileDiff[]): CommentPlace | null => {
  const alone = comment.above.length + comment.below.length === 0
  const home = diffs.filter(({ group }) => group === comment.file.group)

  for (const { group, lines } of [...home, ...diffs.filter((diff) => !home.includes(diff))]) {
    const found = foundIn(comment, lines).filter(({ near }) => alone || near > comment.others)
    const most = Math.max(...found.map(({ near }) => near))
    const [best, ...rest] = found.filter(({ near }) => near === most)

    if (best !== undefined) return rest.length > 0 ? null : { group, start: best.start, end: best.end, rows: best.rows }
  }

  return null
}

const old = ({ side }: Line): string => (side === "old" ? "old " : "")

export const linesLabel = (lines: Lines | null): string => {
  if (lines === null) return CHANGED

  const { start, end } = lines

  if (start.side !== end.side) return `${old(start)}line ${start.number} to ${old(end)}line ${end.number}`

  return start.number === end.number
    ? `${old(start)}line ${start.number}`
    : `${old(start)}lines ${start.number}-${end.number}`
}

export const commentCount = (count: number): string => `${count} comment${count === 1 ? "" : "s"}`

export const commentsMessage = (
  branch: string,
  folder: string,
  comments: readonly { readonly comment: Comment; readonly place: Lines | null }[],
): string =>
  [
    `Please go through these comments on the changes of ${branch} in ${folder}.\n`,
    ...comments.map(({ comment, place }) => {
      const marked = comment.marked.join("\n")
      let fence = "```"

      while (marked.includes(fence)) fence += "`"

      return `\n${comment.file.path}, ${linesLabel(place)}:\n${fence}diff\n${marked}\n${fence}\n${comment.text}\n`
    }),
  ].join("")

const inOrder = (a: Comment, b: Comment): number => {
  if (a.file.path !== b.file.path) return a.file.path < b.file.path ? -1 : 1

  return a.start.number - b.start.number
}

export const keepWriting = ({ comments, writing }: Review): Review => {
  if (writing === null) return { comments, writing }

  const text = writing.comment.text.trim()
  const others = comments.filter((comment) => comment !== writing.before)

  return {
    comments: text === "" ? others : [...others, { ...writing.comment, text }].toSorted(inOrder),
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
