export * as Text from "./text.ts"

export const MARK = "…"

const LAST_ASCII = 0x7f

const CLUSTER =
  /\r\n|\p{RI}{2}|.(?:[\p{M}\p{Emoji_Modifier}\u{1160}-\u{11ff}\u{200c}\u{e0020}-\u{e007f}]|\u{200d}\p{Extended_Pictographic}?)*/gsu

const clusterStartWithoutIntl = (text: string, index: number): number => {
  let from = index

  while (from > 0 && (text.charCodeAt(from) > LAST_ASCII || text[from] === "\n")) from--

  for (const match of text.slice(from, index + 2).matchAll(CLUSTER)) {
    const start = from + match.index

    if (start + match[0].length > index) return start
  }

  return index
}

const clusterStart = (text: string, index: number): number => {
  const Segmenter = globalThis.Intl?.Segmenter

  if (Segmenter === undefined) return clusterStartWithoutIntl(text, index)

  const segments = new Segmenter(undefined, { granularity: "grapheme" }).segment(text.slice(0, index + 2))

  return segments.containing(index)?.index ?? index
}

export const cut = (text: string, max: number, mark: string = MARK): string =>
  text.length <= max ? text : `${text.slice(0, clusterStart(text, Math.max(0, max - mark.length)))}${mark}`

export const firstLine = (text: string, mark: string = MARK): string => {
  const end = text.indexOf("\n")

  return end === -1 ? text : `${text.slice(0, end).trimEnd()}${mark}`
}

export const markdownHeading = (text: string): string =>
  /^ {0,3}#{1,6}[ \t]+(.+)$/m
    .exec(text)?.[1]
    ?.replace(/[ \t]+#+[ \t]*$/, "")
    .trim() ?? ""

export const cap = <A>(items: ReadonlyArray<A>, max: number) => ({
  shown: items.slice(0, max),
  more: Math.max(0, items.length - max),
})
