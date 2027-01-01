import fs from "node:fs"
import path from "node:path"

import { expect, it } from "vitest"

import { render, tokens, type Tokens } from "../script/design.ts"

const ROOT = path.join(import.meta.dirname, "../../..")
const THEMES_DIR = "packages/desktop/crates/ui/assets/themes"
const HEX = /^#[\da-f]{6}(?:[\da-f]{2})?$/i
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8")

const parseHex = (color: string) => {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})([\da-f]{2})?$/i.exec(color)

  if (!match) throw new Error(`${color} is not #rrggbb or #rrggbbaa`)

  return {
    r: Number.parseInt(match[1] ?? "0", 16),
    g: Number.parseInt(match[2] ?? "0", 16),
    b: Number.parseInt(match[3] ?? "0", 16),
    a: match[4] ? Number.parseInt(match[4], 16) / 255 : 1,
  }
}

const linearChannel = (byte: number) => {
  const channel = byte / 255

  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

const linearToByte = (linear: number) => {
  const encoded = linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055

  return Math.round(Math.max(0, Math.min(1, encoded)) * 255)
}

const mixLinear = (fromHex: string, toHex: string, share: number) => {
  const from = parseHex(fromHex)
  const to = parseHex(toHex)

  const channel = (a: number, b: number) =>
    linearToByte(linearChannel(a) + (linearChannel(b) - linearChannel(a)) * share)

  const hex = (byte: number) => byte.toString(16).padStart(2, "0")

  return `#${hex(channel(from.r, to.r))}${hex(channel(from.g, to.g))}${hex(channel(from.b, to.b))}`
}

const luminance = (r: number, g: number, b: number) =>
  0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b)

const contrast = (textHex: string, surfaceHex: string, cover: number, behindHex: string) => {
  const text = parseHex(textHex)
  const surface = parseHex(surfaceHex)
  const behind = parseHex(behindHex)
  const mix = (over: number, under: number) => Math.round(over * cover + under * (1 - cover))
  const textLum = luminance(text.r, text.g, text.b)

  const groundLum = luminance(mix(surface.r, behind.r), mix(surface.g, behind.g), mix(surface.b, behind.b))

  return (Math.max(textLum, groundLum) + 0.05) / (Math.min(textLum, groundLum) + 0.05)
}

const paletteColor = (all: Tokens, mode: "light" | "dark", name: string) => {
  const token = all.get(`colors.${mode}.${name}`)

  if (!token) throw new Error(`colors.${mode}.${name} is missing from DESIGN.md`)

  return token.text
}

const sidebarTransparencyRange = () => {
  const settings = read("packages/desktop/crates/client/src/settings.rs")
  const match = /^pub const SIDEBAR_TRANSPARENCY: Range = range\(([0-9.]+), ([0-9.]+), ([0-9.]+)\);$/m.exec(settings)

  if (!match?.[1] || !match[2] || !match[3]) {
    throw new Error("SIDEBAR_TRANSPARENCY is missing from settings.rs")
  }

  return {
    min: Number.parseFloat(match[1]),
    max: Number.parseFloat(match[2]),
    step: Number.parseFloat(match[3]),
  }
}

interface ThemeFile {
  background?: string
  foreground?: string
  selection?: string
  cursor?: string
  ansi?: readonly string[]
  colors?: Readonly<Record<string, string>>
}

it.each(render(read("DESIGN.md")))(
  "%s holds the values of DESIGN.md (pnpm --filter @vibest/ui design rewrites it)",
  (file, text) => {
    expect(read(file)).toBe(text)
  },
)

it("the table of text sizes in DESIGN.md has every style with its values, and no other", () => {
  const design = read("DESIGN.md")
  const rows = design.matchAll(/^\| \w[\w ]*\| `(\w+)` *\| (\d+) \/ (\d+) *\| (\d+) /gm)
  const written = new Set([...rows].map(([, name, size, line, weight]) => `${name} ${size}px ${line}px ${weight}`))

  const styles = [...tokens(design).values()].filter(({ path }) => path[0] === "typography")

  const held = styles.map(
    ({ path, fields }) => `${path[1]} ${fields.fontSize} ${fields.lineHeight} ${fields.fontWeight}`,
  )

  expect([...written].toSorted()).toStrictEqual(held.toSorted())
})

it("secondary text and unchecked controls stand out", () => {
  const all = tokens(read("DESIGN.md"))

  for (const mode of ["light", "dark"] as const) {
    const color = (name: string) => paletteColor(all, mode, name)
    const grounds = [color("background"), color("card"), color("canvas")]
    const selected = color("selected")
    const selectedAlpha = parseHex(selected).a

    for (const ground of grounds) {
      expect(contrast(color("dim"), ground, 1, ground), `${mode} dim on ${ground}`).toBeGreaterThanOrEqual(4.5)
    }

    for (const name of ["muted_foreground", "blocked", "done"] as const) {
      const text = color(name)

      for (const ground of grounds) {
        expect(contrast(text, ground, 1, ground), `${mode} ${name} on ${ground}`).toBeGreaterThanOrEqual(4.5)

        expect(
          contrast(text, selected, selectedAlpha, ground),
          `${mode} ${name} on selected over ${ground}`,
        ).toBeGreaterThanOrEqual(name === "muted_foreground" ? 4.5 : 4)
      }
    }
  }

  const lightBg = paletteColor(all, "light", "background")
  const darkBg = paletteColor(all, "dark", "background")
  const darkSelected = paletteColor(all, "dark", "selected")

  expect(
    contrast(paletteColor(all, "light", "control_border"), lightBg, 1, lightBg),
    "light control_border on background",
  ).toBeGreaterThanOrEqual(3)

  expect(
    contrast(paletteColor(all, "dark", "control_border"), darkSelected, parseHex(darkSelected).a, darkBg),
    "dark control_border on selected",
  ).toBeGreaterThanOrEqual(3)
})

it("text on the frame is readable across the sidebar transparency range", () => {
  const all = tokens(read("DESIGN.md"))
  const { min, max, step } = sidebarTransparencyRange()
  const darkChosenAlpha = Number.parseFloat(all.get("opacity.sidebar_active_dark")?.text ?? "")
  const lightGroupAlpha = Number.parseFloat(all.get("opacity.sidebar_group_light")?.text ?? "")

  const measuredBehind = {
    light: ["#f4f4f4", "#c7d3db"],
    dark: ["#111111", "#5f5f40"],
  } as const

  const measuredRowExtremes = {
    light: { ground: "#e2e7ea", row: "#dcd9dd" },
    dark: { ground: "#333329", row: "#52514c" },
  } as const

  const stateTokens = ["working", "blocked", "done", "destructive_foreground"] as const

  const stateMin = {
    light: {
      working: 5.4,
      blocked: 4.1,
      done: 4.3,
      destructive_foreground: 5.1,
    },
    dark: {
      working: 3.8,
      blocked: 5.1,
      done: 4.7,
      destructive_foreground: 3.6,
    },
  } as const

  const blendOver = (topHex: string, topAlpha: number, bottomHex: string) => {
    const top = parseHex(topHex)
    const bottom = parseHex(bottomHex)
    const mix = (a: number, b: number) => Math.round(a * topAlpha + b * (1 - topAlpha))
    const hex = (byte: number) => byte.toString(16).padStart(2, "0")

    return `#${hex(mix(top.r, bottom.r))}${hex(mix(top.g, bottom.g))}${hex(mix(top.b, bottom.b))}`
  }

  for (const mode of ["light", "dark"] as const) {
    const color = (name: string) => paletteColor(all, mode, name)
    const sidebar = color("sidebar")
    const foreground = color("foreground")
    const muted = color("muted_foreground")
    const maxShare = max / 100
    const maxMuted = maxShare === 0 ? muted : mixLinear(muted, foreground, maxShare)

    for (let percent = min; percent <= max; percent += step) {
      const share = percent / 100
      const stateShare = share * 0.5
      const cover = 1 - share
      const sidebarMuted = share === 0 ? muted : mixLinear(muted, foreground, share)

      for (const behind of measuredBehind[mode]) {
        const bareGround = blendOver(sidebar, cover, behind)

        expect(
          contrast(foreground, bareGround, 1, bareGround),
          `${mode} foreground at ${percent}% over ${behind}`,
        ).toBeGreaterThanOrEqual(7)

        expect(
          contrast(sidebarMuted, bareGround, 1, bareGround),
          `${mode} muted_foreground at ${percent}% over ${behind}`,
        ).toBeGreaterThanOrEqual(4.5)

        const stateGround =
          mode === "dark"
            ? blendOver("#ffffff", darkChosenAlpha, blendOver("#ffffff", 0.04, bareGround))
            : blendOver("#000000", lightGroupAlpha, bareGround)

        for (const state of stateTokens) {
          const ink = stateShare === 0 ? color(state) : mixLinear(color(state), foreground, stateShare)

          expect(
            contrast(ink, stateGround, 1, stateGround),
            `${mode} ${state} at ${percent}% over ${behind}`,
          ).toBeGreaterThanOrEqual(stateMin[mode][state])
        }
      }
    }

    const { ground, row } = measuredRowExtremes[mode]
    const maxStateShare = maxShare * 0.5

    expect(contrast(foreground, ground, 1, ground), `${mode} foreground on measured ${ground}`).toBeGreaterThanOrEqual(
      7,
    )

    expect(
      contrast(maxMuted, ground, 1, ground),
      `${mode} muted_foreground on measured ${ground}`,
    ).toBeGreaterThanOrEqual(4.5)

    for (const state of stateTokens) {
      const ink = maxStateShare === 0 ? color(state) : mixLinear(color(state), foreground, maxStateShare)

      expect(contrast(ink, row, 1, row), `${mode} ${state} on measured ${row}`).toBeGreaterThanOrEqual(
        Math.max(3, stateMin[mode][state]),
      )
    }
  }
})

it("words inside an open light sidebar group stay readable on #e9e9e9", () => {
  const all = tokens(read("DESIGN.md"))
  const sidebar = paletteColor(all, "light", "sidebar")
  const cover = Number.parseFloat(all.get("opacity.sidebar_group_light")?.text ?? "")
  const base = parseHex(sidebar)
  const mixed = [base.r, base.g, base.b].map((channel) => Math.round(channel * (1 - cover)))
  const hex = `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`

  expect(hex).toBe("#e9e9e9")

  for (const name of ["foreground", "muted_foreground", "working", "destructive_foreground"]) {
    expect(
      contrast(paletteColor(all, "light", name), "#000000", cover, sidebar),
      `light ${name} on open sidebar group`,
    ).toBeGreaterThanOrEqual(4.5)
  }

  for (const name of ["blocked", "done"]) {
    expect(
      contrast(paletteColor(all, "light", name), "#000000", cover, sidebar),
      `light ${name} on open sidebar group`,
    ).toBeGreaterThanOrEqual(4)
  }
})

it("every desktop theme file uses valid keys and hex colours", () => {
  const canonical = JSON.parse(read(`${THEMES_DIR}/vibest-light.json`)) as ThemeFile
  const allowedTop = new Set(Object.keys(canonical))
  const allowedColors = new Set(Object.keys(canonical.colors ?? {}))
  const themeSource = read("packages/desktop/crates/ui/src/theme.rs")

  const included = [...themeSource.matchAll(/include_str!\("\.\.\/assets\/themes\/([^"]+\.json)"\)/g)].map(
    ([, file]) => file ?? "",
  )

  const onDisk = fs.readdirSync(path.join(ROOT, THEMES_DIR)).filter((file) => file.endsWith(".json"))
  const files = [...new Set([...included, ...onDisk])].toSorted()

  expect(included.length).toBeGreaterThan(0)

  for (const file of files) {
    const parsed = JSON.parse(read(`${THEMES_DIR}/${file}`)) as ThemeFile

    for (const [key, value] of Object.entries(parsed)) {
      expect(allowedTop.has(key), `${file}: unexpected key ${key}`).toBe(true)

      if (key === "ansi") {
        expect(Array.isArray(value), `${file}: ansi must be an array`).toBe(true)
        expect(value).toHaveLength(16)

        for (const swatch of parsed.ansi ?? []) {
          expect(swatch, `${file}: ansi`).toEqual(expect.stringMatching(HEX))
        }
      } else if (key === "colors") {
        for (const [colorKey, colorValue] of Object.entries(parsed.colors ?? {})) {
          expect(allowedColors.has(colorKey), `${file}: unexpected colors.${colorKey}`).toBe(true)
          expect(colorValue, `${file}: colors.${colorKey}`).toEqual(expect.stringMatching(HEX))
        }
      } else {
        expect(value, `${file}: ${key}`).toEqual(expect.stringMatching(HEX))
      }
    }
  }
})
