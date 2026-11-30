export type Hex = `#${string}`

export const COLORS: readonly Hex[] = ["#22a99a", "#e3814f", "#5b8def", "#8b7cf6", "#3fae6a", "#d9649a"]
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

export interface MarkChoice {
  readonly text?: string
  readonly color?: Hex
}

export const MARK_GLYPHS = 2

export const chosenText = (typed: string): string => [...typed.trim()].slice(0, MARK_GLYPHS).join("")

export const chosenMark = (name: string, choice: MarkChoice | undefined): ProjectMark => {
  const made = projectMark(name)
  const color = choice?.color ?? made.color

  return { text: choice?.text || made.text, color, fill: `${color}24` }
}

export const FAVICONS = [
  "favicon.svg",
  "favicon.ico",
  "favicon.png",
  "public/favicon.svg",
  "public/favicon.ico",
  "public/favicon.png",
  "app/favicon.ico",
  "app/favicon.png",
  "app/icon.svg",
  "app/icon.png",
  "app/icon.ico",
  "src/favicon.ico",
  "src/favicon.svg",
  "src/app/favicon.ico",
  "src/app/icon.svg",
  "src/app/icon.png",
  "assets/icon.svg",
  "assets/icon.png",
  "assets/logo.svg",
  "assets/logo.png",
  ".idea/icon.svg",
  "web/favicon.png",
]
