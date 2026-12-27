export interface Sources {
  readonly styles: string
  readonly theme: string
  readonly button: string
  readonly input: string
}

type Rgba = readonly [number, number, number, number]

export type Scope = Readonly<Record<string, string>>

const REM = 16

const oneLine = (value: string) => value.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").trim()

export const declarations = (css: string, opening: string): Record<string, string> => {
  const start = css.indexOf(`${opening} {`)

  if (start < 0) throw new Error(`no "${opening}" block`)

  const body = css.slice(start, css.indexOf("\n}", start))

  return Object.fromEntries([...body.matchAll(/^\s*(--[\w.-]+):\s*([^;]+);/gm)].map((m) => [m[1], oneLine(m[2] ?? "")]))
}

const splitTop = (text: string): string[] => {
  const parts: string[] = []
  let depth = 0
  let from = 0

  for (const [i, c] of [...text].entries()) {
    if (c === "(") depth += 1
    else if (c === ")") depth -= 1
    else if (c === "," && depth === 0) {
      parts.push(text.slice(from, i).trim())
      from = i + 1
    }
  }

  return [...parts, text.slice(from).trim()]
}

const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)

const clip = (x: number) => Math.min(1, Math.max(0, x))

const oklch = (l: number, c: number, h: number): Rgba => {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3

  return [
    clip(gamma(4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short)),
    clip(gamma(-1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short)),
    clip(gamma(-0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short)),
    1,
  ]
}

const hex = (text: string): Rgba => {
  const digits =
    text.length === 4 ? Array.from(text.slice(1), (d) => d + d) : [1, 3, 5].map((i) => text.slice(i, i + 2))

  const [r = 0, g = 0, b = 0] = digits.map((d) => Number.parseInt(d, 16) / 255)

  return [r, g, b, 1]
}

const percent = (text: string) => Number.parseFloat(text) / 100

export const color = (value: string, scope: Scope): Rgba => {
  const reference = /^var\((--[\w-]+)\)$/.exec(value)

  if (reference) {
    const name = reference[1] ?? ""
    const next = scope[name]

    if (next === undefined) throw new Error(`${name} is not defined`)

    return color(next, scope)
  }

  const alpha = /^--alpha\((.+) \/ ([\d.]+%)\)$/.exec(value)

  if (alpha) {
    const [r, g, b, a] = color(alpha[1] ?? "", scope)

    return [r, g, b, a * percent(alpha[2] ?? "")]
  }

  const mix = /^color-mix\(in srgb, (.+)\)$/.exec(value)

  if (mix) {
    const [first = "", second = ""] = splitTop(mix[1] ?? "")
    const [, left = "", weight = ""] = /^(.+) ([\d.]+%)$/.exec(first) ?? []
    const [a, b] = [color(left, scope), color(second, scope)]

    if (a[3] !== 1 || b[3] !== 1) throw new Error(`${value}: color-mix of translucent colours is not supported`)

    const p = percent(weight)

    const at = (i: 0 | 1 | 2 | 3) => a[i] * p + b[i] * (1 - p)

    return [at(0), at(1), at(2), at(3)]
  }

  const lch = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+|none)\)$/.exec(value)

  if (lch) return oklch(percent(lch[1] ?? ""), Number(lch[2]), lch[3] === "none" ? 0 : Number(lch[3]))

  if (/^#[\da-f]{3}([\da-f]{3})?$/i.test(value)) return hex(value)

  throw new Error(`cannot resolve colour ${value}`)
}

export const toHex = (rgba: Rgba) =>
  `#${rgba
    .map((c) =>
      Math.round(clip(c) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`

export const round = (n: number) => Math.round(n * 1000) / 1000

export const rem = (value: string) => {
  if (!value.endsWith("rem")) throw new Error(`${value} is not in rem`)

  return round(Number.parseFloat(value) * REM)
}

const colors = (names: readonly string[], scope: Scope) =>
  Object.fromEntries(names.map((name) => [name.slice(2), toHex(color(scope[name] ?? "", scope))]))

export const textSizes = (theme: Scope) =>
  Object.fromEntries(
    Object.keys(theme)
      .filter((name) => /^--text-\w+$/.test(name))
      .map((name) => {
        const size = rem(theme[name] ?? "")
        const leading = theme[`${name}--line-height`] ?? "1"
        const [, top = "1", bottom = "1"] = /^calc\(([\d.]+) \/ ([\d.]+)\)$/.exec(leading) ?? [leading, leading, "1"]

        return [name.slice("--text-".length), { size, lineHeight: round((size * Number(top)) / Number(bottom)) }]
      }),
  )

const heights = (source: string, pattern: RegExp, spacing: number) =>
  Object.fromEntries([...source.matchAll(pattern)].map((m) => [m[1], round(Number(m[2]) * spacing)]))

export const render = (sources: Sources): string => {
  const theme = declarations(sources.theme, "@theme default")
  const inline = declarations(sources.styles, "@theme inline")
  const root = declarations(sources.styles, ":root")
  const dark = declarations(sources.styles, ".dark")
  const light = { ...theme, ...root }
  const names = Object.keys(root).filter((name) => name !== "--radius")
  const radius = rem(root["--radius"] ?? "")
  const spacing = rem(theme["--spacing"] ?? "")

  const tokens = {
    light: colors(names, light),
    dark: colors(names, { ...light, ...dark }),
    radius: {
      base: radius,
      ...Object.fromEntries(
        Object.entries(inline).flatMap(([name, value]) => {
          const scale = name.startsWith("--radius-")
            ? value === "var(--radius)"
              ? 1
              : Number(/^calc\(var\(--radius\) \* ([\d.]+)\)$/.exec(value)?.[1])
            : Number.NaN

          return Number.isNaN(scale) ? [] : [[name.slice("--radius-".length), round(radius * scale)]]
        }),
      ),
    },
    font: Object.fromEntries(
      ["sans", "mono", "heading"].map((name) => [name, splitTop(inline[`--font-${name}`] ?? "")]),
    ),
    text: textSizes(theme),
    controlHeight: {
      button: heights(sources.button, /^\s+(\w+): "h-[\d.]+ .*\bsm:h-([\d.]+)/gm, spacing),
      input: {
        default: round(Number(/^\s+"h-[\d.]+ w-full.*\bsm:h-([\d.]+)/m.exec(sources.input)?.[1]) * spacing),
        ...heights(sources.input, /size === "(\w+)" && "h-[\d.]+.*\bsm:h-([\d.]+)/gm, spacing),
      },
    },
  }

  return `${JSON.stringify(tokens, null, 2)}\n`
}
