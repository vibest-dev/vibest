export * as Text from "./text.ts"

export const MARK = "…"

const clusterStart = (text: string, index: number) =>
  new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text.slice(0, index + 2)).containing(index)
    ?.index ?? index

export const cut = (text: string, max: number, mark: string = MARK): string =>
  text.length <= max ? text : `${text.slice(0, clusterStart(text, Math.max(0, max - mark.length)))}${mark}`

export const firstLine = (text: string, mark: string = MARK): string => {
  const end = text.indexOf("\n")

  return end === -1 ? text : `${text.slice(0, end).trimEnd()}${mark}`
}

const lineStart = (text: string, at: number) => (at <= 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1)

const lineEnd = (text: string, at: number) => {
  const end = text.indexOf("\n", at)

  return end === -1 ? text.length : end
}

export const around = (text: string, at: number, length: number, room: number): string => {
  const first = lineStart(text, lineStart(text, at) - 1)
  const last = lineEnd(text, lineEnd(text, at + length) + 1)
  const from = Math.max(first, at - room)
  const to = Math.min(last, at + length + room)

  const shown = text.slice(clusterStart(text, from), clusterStart(text, to)).trim()

  return `${from > first ? MARK : ""}${shown}${to < last ? MARK : ""}`
}

export const cap = <A>(items: ReadonlyArray<A>, max: number) => ({
  shown: items.slice(0, max),
  more: Math.max(0, items.length - max),
})
