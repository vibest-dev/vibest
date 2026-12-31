import { isMap, isNode, parseDocument, type YAMLMap } from "yaml"

export { fetchMissingHugeicons, parseHugeiconModule, parseIcons, renderIcons } from "./icons.ts"

export interface Token {
  readonly name: string
  readonly path: readonly string[]
  readonly text: string
  readonly fields: Readonly<Record<string, string>>
  readonly stance: "follows" | "differs" | "ours"
  readonly counterpart: string | undefined
  readonly range: readonly [number, number]
}

export type Tokens = ReadonlyMap<string, Token>

const OPENING = "---\n"
const MARK = /^(?:ours|(?:ours, )?(?:(follows)(?: (\S+))?|(differs)(?: from (\S+))?: .+))$/

const PHONE = "apps/vibest-mobile/src/type-sizes.ts"
const DESKTOP = "packages/desktop/crates/ui"
const LAYOUT_THEMES = "apps/vibest-herdr-app-layout/src/themes"
const WEBSITE_TOKENS = "apps/website/src/tokens.css"

const GENERATED =
  "//! Generated from DESIGN.md at the root of the repository; `pnpm --filter @vibest/ui design` writes it again."

const GENERATED_CSS =
  "/* Generated from DESIGN.md at the root of the repository; `pnpm --filter @vibest/ui design` writes it again. */"

const NAMES_IN_A_THEME_FILE = new Map([
  ["sidebar", "chrome"],
  ["card", "surface"],
  ["accent", "hover"],
  ["muted_foreground", "muted"],
  ["link", "accent"],
  ["link_foreground", "accent_foreground"],
  ["primary", "solid"],
  ["primary_foreground", "solid_foreground"],
  ["terminal_selection", "selection"],
  ["terminal_cursor", "cursor"],
])

const NOT_IN_A_THEME_FILE = [
  "muted",
  "pane_border",
  "pressed",
  "ring",
  "control_border",
  "destructive",
  "destructive_foreground",
  "warning",
  "success",
]

const ANSI = /^terminal_(?:bright_)?(?:black|red|green|yellow|blue|magenta|cyan|white)$/

export const frontMatter = (design: string) => {
  const end = design.indexOf("\n---\n", OPENING.length)

  if (!design.startsWith(OPENING) || end < 0) throw new Error("DESIGN.md has no front matter")

  return parseDocument(design.slice(OPENING.length, end + 1))
}

const sameName = ([group, name = "", ...rest]: readonly string[]) => {
  if (group === "colors") return rest.join("-").replaceAll("_", "-")

  if (group === "typography") return `text-${name.split("_")[0]}`

  if (group === "rounded") return `radius-${name}`

  if (group === "spacing") return `spacing-${name}`

  return [name, ...rest].join(".")
}

const markOf = (path: readonly string[], comment: string | undefined) => {
  const [mark, follows, followed, differs, differing] = MARK.exec(comment?.trim() ?? "") ?? []

  if (mark === undefined) throw new Error(`${path.join(".")} does not say whether it follows coss ui`)

  const stance = follows ? "follows" : differs ? "differs" : "ours"
  const named = followed ?? differing ?? sameName(path)

  return { stance, counterpart: stance === "ours" ? undefined : named } as const
}

export const tokens = (design: string): Tokens => {
  const found = new Map<string, Token>()

  const walk = (map: YAMLMap, path: readonly string[], inherited: string | undefined) => {
    for (const { key, value } of map.items) {
      if (!isNode(value)) throw new Error(`${[...path, String(key)].join(".")} has no value`)

      const at = [...path, String(key)]
      const comment = value.comment ?? value.commentBefore ?? inherited

      if (isMap(value) && path[0] !== "typography") {
        walk(value, at, comment)
        continue
      }

      const [from = 0, to = 0] = value.range ?? []
      const name = at.join(".")

      const fields = isMap(value)
        ? Object.fromEntries(value.items.map((field) => [String(field.key), String(field.value)]))
        : {}

      found.set(name, {
        name,
        path: at,
        text: isMap(value) ? `${fields.fontSize}/${fields.lineHeight}` : String(value),
        fields,
        ...markOf(at, comment),
        range: [OPENING.length + from, OPENING.length + to],
      })
    }
  }

  const matter = frontMatter(design)

  for (const group of ["colors", "typography", "rounded", "spacing", "borders", "shadows", "opacity", "components"]) {
    const map = matter.get(group)

    if (isMap(map)) walk(map, [group], undefined)
  }

  return found
}

export const target = (all: Tokens, token: Token): Token | undefined => {
  const name = /^\{(.+)\}$/.exec(token.text)?.[1]

  if (name === undefined) return undefined

  const found = all.get(name)

  if (!found) throw new Error(`${token.name} points to ${name}, which is not there`)

  return found
}

export const resolved = (all: Tokens, token: Token): string => target(all, token)?.text ?? token.text

const constant = ([group = "", ...rest]: readonly string[]) => {
  const prefix = { spacing: "spacing", rounded: "radius", typography: "text", borders: "border", opacity: "opacity" }[
    group
  ]

  const words = prefix === undefined || rest[0] === "size" ? rest : [prefix, ...rest]

  return words
    .join("_")
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .replace(/[^\w]/g, "_")
    .toUpperCase()
}

const float = (text: string) => {
  const value = Number.parseFloat(text)

  if (Number.isNaN(value)) throw new Error(`${text} is not a number`)

  return Number.isInteger(value) ? value.toFixed(1) : String(value)
}

const textStyle = ({ fontFamily, fontSize = "", fontWeight = "", lineHeight = "" }: Token["fields"]) =>
  `TextStyle::new(${float(fontSize)}, ${float(fontWeight)}).lh(${float(lineHeight)})${fontFamily?.endsWith("Mono") ? ".mono()" : ""}`

const shadowLayer = (text: string, indent: string) => {
  const match = /^(\S+) (\S+) (\S+)(?: (\S+))? #([\da-f]{8})$/.exec(text.trim())

  if (!match) throw new Error(`invalid shadow layer: ${text}`)

  const [, x = "", y = "", blur = "", spread, color = ""] = match

  const spreadLine =
    spread !== undefined && Number.parseFloat(spread) !== 0 ? `\n${indent}    spread: ${float(spread)},` : ""

  return `${indent}Shadow {
${indent}    x: ${float(x)},
${indent}    y: ${float(y)},
${indent}    blur: ${float(blur)},${spreadLine}
${indent}    color: Color::srgba(0x${color}),
${indent}    ..Shadow::default()
${indent}}`
}

const shadow = (name: string, text: string) => {
  const layers = text.split(",")

  if (layers.length === 1) {
    return `pub fn shadow_${name}() -> Shadow {
${shadowLayer(layers[0] ?? "", "    ")}
}
`
  }

  return `pub fn shadow_${name}() -> [Shadow; ${layers.length}] {
    [
${layers.map((layer) => `${shadowLayer(layer, "        ")},`).join("\n")}
    ]
}
`
}

const sizes = (all: Tokens) => {
  const constants: string[] = []
  const shadows: string[] = []

  for (const token of all.values()) {
    const [group, name = ""] = token.path

    if (group === "colors") continue

    if (group === "shadows") {
      shadows.push(shadow(name, token.text))
      continue
    }

    const other = target(all, token)
    const style = (other ?? token).path[0] === "typography"
    const value = other ? constant(other.path) : style ? textStyle(token.fields) : float(token.text)

    constants.push(`pub const ${constant(token.path)}: ${style ? "TextStyle" : "f32"} = ${value};\n`)
  }

  return `${GENERATED}
//!
//! The sizes and text styles of the interface, in points. The zoom changes all of them.

use rune::{Color, Shadow, TextStyle};

${constants.join("")}
${shadows.join("\n")}`
}

const colors = (all: Tokens, mode: "light" | "dark") =>
  [...all.values()].flatMap(({ path: [group, of, ...name], text }) =>
    group === "colors" && of === mode ? [[name.join("_"), text] as const] : [],
  )

const literal = (hex: string) =>
  hex.length === 9 ? `Color::srgba(0x${hex.slice(1)})` : `Color::srgb(0x${hex.slice(1)})`

const palette = (all: Tokens) => {
  const [light, dark] = [colors(all, "light"), Object.fromEntries(colors(all, "dark"))]
  const names = light.map(([name]) => name).filter((name) => !ANSI.test(name))
  const own = light.filter(([name]) => NOT_IN_A_THEME_FILE.includes(name))
  const named = names.filter((name) => !NOT_IN_A_THEME_FILE.includes(name))

  return `${GENERATED}
//!
//! The colours of the interface, and the names a theme file has for them.

use rune::Color;

/// The colours of a theme, by the names of DESIGN.md.
#[derive(Clone, Debug, PartialEq)]
pub struct Palette {
    pub ansi: [Color; 16],
${names.map((name) => `    pub ${name}: Color,\n`).join("")}}

impl Palette {
    /// This colour for all that a theme file gives, and Vibest's own for what it does not.
    pub(crate) fn of(color: Color, is_dark: bool) -> Self {
        let own = |light, dark| if is_dark { dark } else { light };
        Self {
            ansi: [color; 16],
${named.map((name) => `            ${name}: color,\n`).join("")}${own.map(([name, text]) => `            ${name}: own(${literal(text)}, ${literal(dark[name] ?? "")}),\n`).join("")}        }
    }

    /// The colour that a theme file calls by this name.
    pub(crate) fn named(&mut self, name: &str) -> Option<&mut Color> {
        Some(match name {
${named.map((name) => `            "${NAMES_IN_A_THEME_FILE.get(name) ?? name}" => &mut self.${name},\n`).join("")}            _ => return None,
        })
    }
}
`
}

const themeFile = (all: Tokens, mode: "light" | "dark") => {
  const given = colors(all, mode).filter(([name]) => !NOT_IN_A_THEME_FILE.includes(name))

  const { background, terminal_foreground, terminal_selection, terminal_cursor, ...rest } = Object.fromEntries(
    given.filter(([name]) => !ANSI.test(name)),
  )

  const theme = {
    background,
    foreground: terminal_foreground,
    selection: terminal_selection,
    cursor: terminal_cursor,
    ansi: given.filter(([name]) => ANSI.test(name)).map(([, text]) => text),
    colors: Object.fromEntries(
      Object.entries(rest).map(([name, text]) => [NAMES_IN_A_THEME_FILE.get(name) ?? name, text]),
    ),
  }

  return `${JSON.stringify(theme, null, 2)}\n`
}

const phoneSizes = (design: string) => {
  const styles: Readonly<Record<string, Token["fields"]>> = frontMatter(design).toJS().phone

  const lines = Object.entries(styles).map(
    ([name, { fontSize = "", fontWeight, lineHeight = "" }]) =>
      `  ${name}: { fontSize: ${Number.parseFloat(fontSize)}, lineHeight: ${Number.parseFloat(lineHeight)}, fontWeight: "${fontWeight}" },\n`,
  )

  return `export const sizes = {\n${lines.join("")}} as const\n`
}

const websiteTokens = (all: Tokens) => {
  const dark = Object.fromEntries(
    [...all.values()].flatMap(({ path: [group, of, name, ...rest], text }) =>
      group === "colors" && of === "dark" && name !== undefined && rest.length === 0 ? [[name, text] as const] : [],
    ),
  )

  const colorLines = [...all.values()].flatMap(({ path: [group, of, name, ...rest], text }) => {
    if (group !== "colors" || of !== "light" || name === undefined || rest.length > 0) return []

    const darkValue = dark[name]

    if (darkValue === undefined) throw new Error(`colors.dark.${name} is missing from DESIGN.md`)

    return [`  --${name.replaceAll("_", "-")}: light-dark(${text}, ${darkValue});`]
  })

  const radiusLines = [...all.values()].flatMap(({ path: [group, name], text }) =>
    group === "rounded" && name !== undefined ? [`  --radius-${name}: ${text};`] : [],
  )

  const paneRadius = all.get("components.pane.rounded")

  if (paneRadius) radiusLines.push(`  --radius-pane: ${resolved(all, paneRadius)};`)

  const shadowLines = [...all.values()].flatMap(({ path: [group, name], text }) =>
    group === "shadows" && name !== undefined ? [`  --shadow-${name}: ${text};`] : [],
  )

  const borderLines = [...all.values()].flatMap(({ path: [group, name], text }) =>
    group === "borders" && name !== undefined ? [`  --border-${name}: ${text};`] : [],
  )

  const sans = all.get("typography.sm")?.fields.fontFamily
  const mono = all.get("typography.sm_mono")?.fields.fontFamily

  if (!sans || !mono) throw new Error("DESIGN.md typography.sm and typography.sm_mono must name a fontFamily")

  const lines = [
    "  color-scheme: light dark;",
    ...colorLines,
    ...radiusLines,
    ...shadowLines,
    ...borderLines,
    `  --font-sans: "${sans} Variable", "${sans}", system-ui, sans-serif;`,
    `  --font-mono: "${mono} Variable", "${mono}", ui-monospace, monospace;`,
  ]

  return `${GENERATED_CSS}\n\n:root {\n${lines.join("\n")}\n}\n`
}

export const render = (design: string) => {
  const all = tokens(design)

  return [
    [PHONE, phoneSizes(design)],
    [`${DESKTOP}/src/tokens.rs`, sizes(all)],
    [`${DESKTOP}/src/palette.rs`, palette(all)],
    [`${DESKTOP}/assets/themes/vibest-light.json`, themeFile(all, "light")],
    [`${DESKTOP}/assets/themes/vibest-dark.json`, themeFile(all, "dark")],
    [`${LAYOUT_THEMES}/vibest-light.json`, themeFile(all, "light")],
    [`${LAYOUT_THEMES}/vibest-dark.json`, themeFile(all, "dark")],
    [WEBSITE_TOKENS, websiteTokens(all)],
  ] as const
}
