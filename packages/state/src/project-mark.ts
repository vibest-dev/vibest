export type Hex = `#${string}`

export interface ProjectColor {
  readonly name: string
  readonly color: Hex
}

export const PROJECT_COLORS: readonly ProjectColor[] = [
  { name: "Teal", color: "#22a99a" },
  { name: "Orange", color: "#e3814f" },
  { name: "Blue", color: "#5b8def" },
  { name: "Violet", color: "#8b7cf6" },
  { name: "Green", color: "#3fae6a" },
  { name: "Pink", color: "#d9649a" },
]

export const COLORS: readonly Hex[] = PROJECT_COLORS.map((entry) => entry.color)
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

export type ProjectMarks = Readonly<Record<string, MarkChoice>>

export const withProjectColor = (marks: ProjectMarks, projectKey: string, color: Hex | null): ProjectMarks => {
  const existing = marks[projectKey]

  if (color === null) {
    if (!existing?.color) return marks

    const kept = Object.entries(marks).filter(([key]) => key !== projectKey)

    if (existing.text) kept.push([projectKey, { text: existing.text }])

    return Object.fromEntries(kept)
  }

  if (existing?.color === color) return marks

  return Object.fromEntries([
    ...Object.entries(marks).filter(([key]) => key !== projectKey),
    [projectKey, { ...existing, color }],
  ])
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
