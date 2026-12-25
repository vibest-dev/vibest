import type { ColorValue } from "react-native"

import type { Theme } from "../theme.ts"

export interface Span {
  readonly text: string
  readonly color: number | null
  readonly strong: boolean
  readonly faint: boolean
}

const ESCAPE = String.fromCharCode(27)

const SEQUENCE = new RegExp(
  `${ESCAPE}(?:\\[([0-9;?]*)([@-~])|\\][^${ESCAPE}\\u0007]*(?:\\u0007|${ESCAPE}\\\\)|[@-Z\\\\^_])`,
  "g",
)

type Look = Omit<Span, "text">

const PLAIN: Look = { color: null, strong: false, faint: false }

const looksAfter = (codes: readonly number[], before: Look): Look => {
  const [code = 0, ...rest] = codes

  const next = (look: Look, skip = 0) => {
    const left = rest.slice(skip)

    return left.length === 0 ? look : looksAfter(left, look)
  }

  if (code === 0) return next(PLAIN)

  if (code === 1) return next({ ...before, strong: true })

  if (code === 2) return next({ ...before, faint: true })

  if (code === 22) return next({ ...before, strong: false, faint: false })

  if (code >= 30 && code <= 37) return next({ ...before, color: code - 30 })

  if (code >= 90 && code <= 97) return next({ ...before, color: code - 90 })

  if (code === 38 || code === 48) return next(before, rest[0] === 5 ? 2 : 4)

  return next(code === 39 ? { ...before, color: null } : before)
}

export const spansOf = (text: string): readonly Span[] => {
  const spans: Span[] = []
  let look = PLAIN
  let from = 0

  const add = (to: number) => {
    if (to > from) spans.push({ ...look, text: text.slice(from, to) })
  }

  for (const found of text.matchAll(SEQUENCE)) {
    add(found.index)
    from = found.index + found[0].length

    if (found[2] === "m") look = looksAfter((found[1] ?? "").split(";").map(Number), look)
  }

  add(text.length)

  return spans
}

export const plainText = (text: string): string => text.replace(SEQUENCE, "")

export const spanColor = ({ color, faint }: Span, theme: Theme): ColorValue => {
  switch (color) {
    case 1:
      return theme.removed.text
    case 2:
      return theme.added.text
    case 3:
      return theme.warning
    case 4:
    case 6:
      return theme.info
    case 5:
      return theme.dark ? "#d7a6ff" : "#8a3ffc"
    default:
      return faint || color === 0 ? theme.mutedForeground : theme.foreground
  }
}
