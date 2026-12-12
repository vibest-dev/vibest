export * as Text from "./text.ts"

export const MARK = "…"

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })

const clusterStart = (text: string, index: number) =>
  graphemes.segment(text.slice(0, index + 2)).containing(index)?.index ?? index

export const cut = (text: string, max: number, mark: string = MARK): string =>
  text.length <= max ? text : `${text.slice(0, clusterStart(text, Math.max(0, max - mark.length)))}${mark}`

export const firstLine = (text: string, mark: string = MARK): string => {
  const end = text.indexOf("\n")

  return end === -1 ? text : `${text.slice(0, end).trimEnd()}${mark}`
}

export const cap = <A>(items: ReadonlyArray<A>, max: number) => ({
  shown: items.slice(0, max),
  more: Math.max(0, items.length - max),
})
