import type { TextRange } from "./comments-passage.ts"

const AROUND = 2
const MAX_AROUND = 32

export interface TextLineRange {
  readonly start: number
  readonly end: number
}

export interface TextLinesAnchor {
  readonly kind: "text-lines"
  readonly file: string
  readonly start: number
  readonly end: number
  readonly marked: string
  readonly above: readonly string[]
  readonly below: readonly string[]
  readonly others: number
}

export interface TextLinesPlace {
  readonly kind: "text-lines"
  readonly start: number
  readonly end: number
}

const splitTextLines = (text: string): string[] => {
  if (text.length === 0) return []

  const stripped = text.endsWith("\r\n") ? text.slice(0, -2) : text.endsWith("\n") ? text.slice(0, -1) : text

  return stripped.split(/\r?\n/)
}

const sameLines = (
  lines: readonly string[],
  at: number,
  then: readonly string[],
  from: number,
  step: 1 | -1,
): number => {
  let count = 0

  while (then[from + step * count] !== undefined && lines[at + step * count] === then[from + step * count]) count++

  return count
}

interface ContextMatch {
  readonly near: number
  readonly at: number
}

interface CapturedContext {
  readonly above: readonly string[]
  readonly below: readonly string[]
  readonly others: number
}

const contextMatches = (
  lines: readonly string[],
  marked: readonly string[],
  above: readonly string[],
  below: readonly string[],
  valid: (at: number) => boolean,
): ContextMatch[] => {
  if (marked.length === 0 || marked.length > lines.length) return []

  const found: ContextMatch[] = []

  for (let at = 0; at <= lines.length - marked.length; at++) {
    if (!valid(at)) continue

    let matches = true

    for (let i = 0; i < marked.length; i++) {
      if (lines[at + i] !== marked[i]) {
        matches = false
        break
      }
    }

    if (!matches) continue

    const end = at + marked.length

    const near = sameLines(lines, at - 1, above, above.length - 1, -1) + sameLines(lines, end, below, 0, 1)

    found.push({ near, at })
  }

  return found
}

export const captureLineContext = (
  lines: readonly string[],
  from: number,
  to: number,
  valid: (at: number) => boolean = () => true,
): CapturedContext => {
  const marked = lines.slice(from, to)
  const limit = Math.min(lines.length, MAX_AROUND)
  let around = Math.min(AROUND, limit)

  for (;;) {
    const above = lines.slice(Math.max(0, from - around), from)
    const below = lines.slice(to, Math.min(lines.length, to + around))

    const scores = contextMatches(lines, marked, above, below, valid)
      .map(({ near }) => near)
      .sort((a, b) => b - a)

    const others = scores[1] ?? 0

    if (around >= limit || (scores[1] ?? -1) < (scores[0] ?? 0)) {
      return { above, below, others }
    }

    around = Math.min(around * 2, limit)
  }
}

export const uniqueLineMatch = (
  lines: readonly string[],
  marked: readonly string[],
  above: readonly string[],
  below: readonly string[],
  others: number,
  fallback: number | null,
  valid: (at: number) => boolean = () => true,
): number | null => {
  const alone = above.length === 0 && below.length === 0
  const maxContext = above.length + below.length
  const saturated = !alone && others === maxContext && (above.length >= MAX_AROUND || below.length >= MAX_AROUND)
  const matches = contextMatches(lines, marked, above, below, valid)

  if (saturated) {
    if (fallback === null) return null

    const kept = matches.find(({ near, at }) => near === maxContext && at === fallback)

    return kept === undefined ? null : kept.at
  }

  const found = matches.filter(({ near }) => alone || near > others)

  if (found.length === 0) return null

  const most = Math.max(...found.map(({ near }) => near))
  const best = found.filter(({ near }) => near === most)

  return best.length === 1 ? best[0]!.at : null
}

export const formatTextLineRange = ({ start, end }: TextLineRange): string =>
  start === end ? `line ${start}` : `lines ${start}-${end}`

export const textLinesAnchorOn = (file: string, range: TextLineRange, text: string): TextLinesAnchor | null => {
  const lines = splitTextLines(text)

  if (lines.length === 0) return null

  const start = Math.min(range.start, range.end)
  const end = Math.min(Math.max(range.start, range.end), lines.length)

  if (start <= 0 || start > lines.length) return null

  const from = start - 1
  const marked = lines.slice(from, end).join("\n")
  const { above, below, others } = captureLineContext(lines, from, end)

  return {
    kind: "text-lines",
    file,
    start,
    end,
    marked,
    above,
    below,
    others,
  }
}

export const textLinesPlaceIn = (anchor: TextLinesAnchor, text: string): TextLinesPlace | null => {
  const lines = splitTextLines(text)
  const marked = anchor.marked.split("\n")

  const at = uniqueLineMatch(
    lines,
    marked,
    anchor.above,
    anchor.below,
    anchor.others,
    anchor.start > 0 ? anchor.start - 1 : null,
  )

  return at === null ? null : { kind: "text-lines", start: at + 1, end: at + marked.length }
}

const lineNumberAtOffset = (text: string, offset: number): number => {
  let line = 1

  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) line++
  }

  return line
}

export const textLineRangeForOffsets = (text: string, range: TextRange): TextLineRange | null => {
  const lines = splitTextLines(text)

  if (lines.length === 0) return null

  let lo = Math.max(0, Math.min(range.start, range.end))
  const hi = Math.min(text.length, Math.max(range.start, range.end))

  if (lo >= hi || text.slice(lo, hi).trim() === "") return null

  if (text[lo] === "\r" && text[lo + 1] === "\n" && lo + 2 < hi) lo += 2
  else if (text[lo] === "\n" && lo + 1 < hi) lo += 1

  const start = lineNumberAtOffset(text, lo)
  const end = Math.min(lineNumberAtOffset(text, hi - 1), lines.length)

  if (start > lines.length || end < start) return null

  return { start, end }
}

export const textLineOffsetsForRange = (text: string, range: TextLineRange): TextRange | null => {
  const lines = splitTextLines(text)

  if (lines.length === 0) return null

  const targetStart = Math.min(range.start, range.end)
  const targetEnd = Math.min(Math.max(range.start, range.end), lines.length)

  if (targetStart <= 0 || targetStart > lines.length) return null

  let line = 1
  let pos = 0
  let startOffset = 0
  let endOffset = text.length

  while (pos <= text.length) {
    if (line === targetStart) startOffset = pos

    const nextLf = text.indexOf("\n", pos)
    const rawEnd = nextLf < 0 ? text.length : nextLf
    const lineEnd = rawEnd > pos && text[rawEnd - 1] === "\r" ? rawEnd - 1 : rawEnd

    if (line === targetEnd) {
      endOffset = lineEnd
      break
    }

    if (nextLf < 0) break

    pos = nextLf + 1
    line++
  }

  return { start: startOffset, end: endOffset }
}
