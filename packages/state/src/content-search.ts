import { Text } from "@vibest/schema/text"

export const CONTENT_LIMIT = 100

const BEFORE = 120
const AFTER = 160

export interface ContentHit {
  readonly path: string
  readonly line: number
  readonly before: string
  readonly match: string
  readonly after: string
}

export interface ContentMatches {
  readonly hits: readonly ContentHit[]
  readonly more: boolean
}

const contentHit = (row: string, query: string): ContentHit | null => {
  const [, path, number, rest] = /^([^\0]*)\0(\d+)[\0:](.*)$/s.exec(row) ?? []

  if (path === undefined || number === undefined || rest === undefined) return null

  const text = rest.trim()
  const at = Math.max(0, text.toLowerCase().indexOf(query))
  const end = at + query.length

  return {
    path: path.replace(/^\.\//, ""),
    line: Number(number),
    before: Text.cap(Array.from(text.slice(0, at)).reverse(), BEFORE)
      .shown.reverse()
      .join(""),
    match: text.slice(at, end),
    after: Text.cap(Array.from(text.slice(end)), AFTER).shown.join(""),
  }
}

export const contentMatches = (output: string, query: string): ContentMatches => {
  const words = query.toLowerCase()
  const hits: ContentHit[] = []

  for (const row of output.split("\n")) {
    const hit = contentHit(row, words)

    if (hit === null) continue

    if (hits.length === CONTENT_LIMIT) return { hits, more: true }

    hits.push(hit)
  }

  return { hits, more: false }
}

export const lineRange = (text: string, line: number) => {
  const lines = text.split("\n")
  const start = lines.slice(0, line - 1).reduce((sum, each) => sum + each.length + 1, 0)

  return { start: Math.min(start, text.length), end: Math.min(start + (lines[line - 1]?.length ?? 0), text.length) }
}

export const hitRange = (text: string, { line, before, match }: ContentHit) => {
  const whole = lineRange(text, line)
  const at = text.slice(whole.start, whole.end).indexOf(before + match)

  if (at === -1) return whole
  const start = whole.start + at + before.length

  return { start, end: start + match.length }
}
