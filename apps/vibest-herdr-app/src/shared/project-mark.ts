type Hex = `#${string}`

const COLORS: readonly Hex[] = ["#22a99a", "#e3814f", "#5b8def", "#8b7cf6", "#3fae6a", "#d9649a"]
const WORD = /[\p{L}\p{N}]+/gu
const ONE_GLYPH = /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]/u

export interface ProjectMark {
  readonly text: string
  readonly color: Hex
  readonly fill: Hex
}

const monogram = (name: string): string => {
  const words = name.normalize("NFKC").match(WORD) ?? []
  const glyphs = [...(words[0] ?? "")]
  const [first] = glyphs

  if (first === undefined) return "PR"

  if (ONE_GLYPH.test(first)) return first

  const second = words.length > 1 ? [...(words.at(-1) ?? "")][0] : glyphs.at(-1)

  return `${first}${second ?? first}`.toUpperCase()
}

export const projectMark = (name: string): ProjectMark => {
  const seed = name.normalize("NFKC").trim().toLowerCase()
  const index = [...seed].reduce((n, glyph) => (n * 31 + (glyph.codePointAt(0) ?? 0)) % COLORS.length, 0)

  const color = COLORS[index] ?? "#5b8def"

  return { text: monogram(name), color, fill: `${color}24` }
}
