const AROUND_CHARS = 32

export const CHANGED_PASSAGE = "this passage has changed since"

export interface PassageAnchor {
  readonly kind: "passage"
  readonly file: string
  readonly quote: string
  readonly marked: string
  readonly before: string
  readonly after: string
  readonly others: number
  readonly offset: number
}

export interface PassagePlace {
  readonly kind: "passage"
  readonly start: number
  readonly end: number
}

export interface TextRange {
  readonly start: number
  readonly end: number
}

const cleanQuote = (quote: string): string =>
  quote
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n")

export const oneLineQuote = (quote: string): string => quote.trim().split(/\s+/).filter(Boolean).join(" ")

export const shortQuote = (quote: string): string => {
  const flat = oneLineQuote(quote)
  const chars = [...flat]

  if (chars.length <= 42) return flat

  return `${chars.slice(0, 40).join("").trimEnd()}…`
}

const sharedTail = (left: string, right: string): number => {
  let count = 0
  let i = left.length - 1
  let j = right.length - 1

  while (i >= 0 && j >= 0 && left[i] === right[j]) {
    count++
    i--
    j--
  }

  return count
}

const sharedHead = (left: string, right: string): number => {
  let count = 0
  const max = Math.min(left.length, right.length)

  while (count < max && left[count] === right[count]) count++

  return count
}

const foundPassages = (
  { marked, before, after }: Pick<PassageAnchor, "marked" | "before" | "after">,
  document: string,
): { readonly near: number; readonly start: number; readonly end: number }[] => {
  if (marked.length === 0) return []

  const matches: { readonly near: number; readonly start: number; readonly end: number }[] = []
  let from = 0

  while (from <= document.length - marked.length) {
    const start = document.indexOf(marked, from)

    if (start < 0) break

    const end = start + marked.length
    const near = sharedTail(document.slice(0, start), before) + sharedHead(document.slice(end), after)

    matches.push({ near, start, end })
    from = end
  }

  return matches
}

export const passageAnchorOn = (
  file: string,
  rawQuote: string,
  range: TextRange,
  document: string,
): PassageAnchor | null => {
  const quote = cleanQuote(rawQuote)

  if (quote === "" || range.start < 0 || range.start >= range.end || range.end > document.length) return null

  const marked = document.slice(range.start, range.end)

  if (marked.length === 0) return null

  const prefix = document.slice(0, range.start)
  const suffix = document.slice(range.end)
  const maxAround = Math.max(prefix.length, suffix.length)
  let around = AROUND_CHARS

  for (;;) {
    const before = prefix.slice(Math.max(0, prefix.length - around))
    const after = suffix.slice(0, around)

    const scores = foundPassages({ marked, before, after }, document)
      .map(({ near }) => near)
      .sort((a, b) => b - a)

    const others = scores[1] ?? 0

    if (around >= maxAround || (scores[1] ?? -1) < (scores[0] ?? 0)) {
      return {
        kind: "passage",
        file,
        quote,
        marked,
        before,
        after,
        others,
        offset: range.start,
      }
    }

    around *= 2
  }
}

export const passagePlaceIn = (anchor: PassageAnchor, document: string): PassagePlace | null => {
  const alone = anchor.before.length === 0 && anchor.after.length === 0
  const found = foundPassages(anchor, document).filter(({ near }) => alone || near > anchor.others)

  if (found.length === 0) return null

  const most = Math.max(...found.map(({ near }) => near))
  const best = found.filter(({ near }) => near === most)

  return best.length === 1 ? { kind: "passage", start: best[0]!.start, end: best[0]!.end } : null
}
