import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from "yaml"

export interface ActionEntry {
  readonly name: string
  readonly meaning: string
  readonly hugeicon: string
  readonly note: string | undefined
  readonly ios: string | undefined
  readonly android: string | undefined
}

export interface ThingEntry {
  readonly name: string
  readonly label: string
  readonly mark: string
  readonly tile: string
  readonly ink: string
  readonly full: boolean
  readonly harness: boolean
  readonly commands: readonly string[]
  readonly names: readonly string[]
  readonly extensions: readonly string[]
}

export interface IconIndex {
  readonly hugeicons: string
  readonly actions: readonly ActionEntry[]
  readonly things: readonly ThingEntry[]
}

export const ICONS_DIR = "packages/ui/icons"
export const ICONS_INDEX = `${ICONS_DIR}/icons.yaml`
export const DESKTOP_ICONS_RS = "packages/desktop/crates/ui/src/icons.rs"
export const DESKTOP_THINGS_RS = "packages/desktop/crates/ui/src/things.rs"
export const DESKTOP_PROGRAMS_RS = "packages/desktop/crates/ui/src/apps/programs.rs"
export const HERDR_ICONS_TS = "apps/vibest-herdr-app-layout/src/shared/icons.ts"
export const MOBILE_ICONS_TS = "apps/vibest-mobile/src/icons.ts"
export const UI_ICONS_TS = "packages/ui/src/icons.ts"
export const WEBSITE_ICONS_TS = "apps/website/src/icons.ts"
export const LICENSES_MD = `${ICONS_DIR}/LICENSES.md`

const WEBSITE_ACTIONS = ["arrow-up", "chevron-down", "pause", "play"] as const
const WEBSITE_THINGS = ["claude", "grok", "pi", "antigravity", "opencode"] as const

const GENERATED_RUST =
  "//! Generated from packages/ui/icons/icons.yaml; `pnpm --filter @vibest/ui design` writes it again."

const STROKE_WIDTH = "2.1"

const HUGEICONS_CDN = (version: string, name: string) =>
  `https://cdn.jsdelivr.net/npm/@hugeicons/core-free-icons@${version}/dist/esm/${name}Icon.js`

const RESERVED_HUGEICON_SOURCES = new Set(["ours"])
const RESERVED_MARK_SOURCES = new Set(["ours", "brand", "lucide", "simple-icons", "octicons"])

const rustIdent = (name: string) => name.replaceAll("-", "_").toUpperCase()

const scalarString = (map: YAMLMap, key: string, context: string): string => {
  const node = map.get(key, true)

  if (!isScalar(node) || node.value === null || node.value === undefined) {
    throw new Error(`${context}.${key} must be a scalar value`)
  }

  return String(node)
}

const optionalScalarString = (map: YAMLMap, key: string, context: string): string | undefined => {
  const node = map.get(key, true)

  if (node === undefined) return undefined

  if (!isScalar(node) || node.value === null || node.value === undefined) {
    throw new Error(`${context}.${key} must be a scalar value`)
  }

  return String(node)
}

const optionalScalarBool = (map: YAMLMap, key: string, context: string): boolean => {
  const value = optionalScalarString(map, key, context)

  if (value === undefined || value === "false") return false

  if (value === "true") return true

  throw new Error(`${context}.${key} must be true or false`)
}

const optionalStringList = (map: YAMLMap, key: string, context: string): readonly string[] => {
  const node = map.get(key, true)

  if (node === undefined) return []

  if (!isSeq(node)) throw new Error(`${context}.${key} must be a list`)

  return node.items.map((item, idx) => {
    if (!isScalar(item) || item.value === null || item.value === undefined) {
      throw new Error(`${context}.${key}[${idx}] must be a scalar value`)
    }

    return String(item)
  })
}

export const parseIcons = (source: string): IconIndex => {
  const doc = parseDocument(source)

  if (doc.errors.length > 0) {
    throw new Error(`Invalid ${ICONS_INDEX}: ${doc.errors.map((err) => err.message).join("; ")}`)
  }

  const root = doc.contents

  if (!isMap(root)) throw new Error(`${ICONS_INDEX} must be a YAML mapping`)

  const hugeicons = scalarString(root, "hugeicons", ICONS_INDEX)
  const actionsNode = root.get("actions", true)

  if (!isMap(actionsNode)) throw new Error(`${ICONS_INDEX} must have an actions mapping`)

  const actions: ActionEntry[] = []

  for (const { key, value } of actionsNode.items) {
    const name = String(key)
    const context = `actions.${name}`

    if (!isMap(value)) throw new Error(`${context} must be a mapping`)

    actions.push({
      name,
      meaning: scalarString(value, "meaning", context),
      hugeicon: scalarString(value, "hugeicon", context),
      note: optionalScalarString(value, "note", context),
      ios: optionalScalarString(value, "ios", context),
      android: optionalScalarString(value, "android", context),
    })
  }

  const thingsNode = root.get("things", true)

  if (!isMap(thingsNode)) throw new Error(`${ICONS_INDEX} must have a things mapping`)

  const things: ThingEntry[] = []

  for (const { key, value } of thingsNode.items) {
    const name = String(key)
    const context = `things.${name}`

    if (!isMap(value)) throw new Error(`${context} must be a mapping`)

    things.push({
      name,
      label: scalarString(value, "label", context),
      mark: scalarString(value, "mark", context),
      tile: scalarString(value, "tile", context),
      ink: scalarString(value, "ink", context),
      full: optionalScalarBool(value, "full", context),
      harness: optionalScalarBool(value, "harness", context),
      commands: optionalStringList(value, "commands", context),
      names: optionalStringList(value, "names", context),
      extensions: optionalStringList(value, "extensions", context),
    })
  }

  return { hugeicons, actions, things }
}

const SKIP_HUGEICON_ATTRS = new Set(["key", "stroke", "strokeWidth", "strokeLinecap", "strokeLinejoin", "fill"])

const toKebabAttr = (attr: string) => attr.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

export const parseHugeiconModule = (source: string): string => {
  const start = source.indexOf("[")
  const exportAt = source.indexOf("export")
  const end = source.lastIndexOf("]", exportAt > start ? exportAt : source.length)

  if (start < 0 || end <= start) throw new Error("Hugeicons module has no icon element array")

  const arrayText = source.slice(start, end + 1).replace(/,(\s*[\]}])/g, "$1")
  const doc = parseDocument(arrayText)

  if (doc.errors.length > 0 || !isSeq(doc.contents)) {
    throw new Error(`Could not parse Hugeicons module: ${doc.errors.map((err) => err.message).join("; ")}`)
  }

  const lines: string[] = []

  for (const item of doc.contents.items) {
    if (!isSeq(item) || item.items.length < 2) throw new Error("Invalid Hugeicons element entry")

    const [tagNode, attrsNode] = item.items

    if (!isScalar(tagNode) || !isMap(attrsNode)) throw new Error("Invalid Hugeicons element tuple")

    const tag = String(tagNode)
    const attrs: string[] = []
    let strokeLinecap: string | undefined
    let strokeLinejoin: string | undefined
    let fill: string | undefined

    for (const { key, value } of attrsNode.items) {
      if (!isScalar(value)) continue

      const attrName = String(key)
      const attrValue = String(value)

      if (attrName === "strokeLinecap") {
        strokeLinecap = attrValue
        continue
      }

      if (attrName === "strokeLinejoin") {
        strokeLinejoin = attrValue
        continue
      }

      if (attrName === "fill") {
        fill = attrValue
        continue
      }

      if (SKIP_HUGEICON_ATTRS.has(attrName)) continue

      attrs.push(`${toKebabAttr(attrName)}="${attrValue}"`)
    }

    if (fill !== undefined && fill !== "none") attrs.push(`fill="${fill}"`)

    if (tag === "path" && strokeLinecap === undefined) {
      attrs.push('stroke-linecap="butt"')
    } else if (strokeLinecap !== undefined && strokeLinecap !== "round") {
      attrs.push(`stroke-linecap="${strokeLinecap}"`)
    }

    if (strokeLinejoin !== undefined && strokeLinejoin !== "round") {
      attrs.push(`stroke-linejoin="${strokeLinejoin}"`)
    }

    lines.push(`  <${tag} ${attrs.join(" ")} />`)
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${STROKE_WIDTH}" stroke-linecap="round" stroke-linejoin="round">\n${lines.join("\n")}\n</svg>\n`
}

export const fetchMissingHugeicons = async (root: string): Promise<readonly string[]> => {
  const index = parseIcons(fs.readFileSync(path.join(root, ICONS_INDEX), "utf8"))
  const fetched: string[] = []

  for (const action of index.actions) {
    if (RESERVED_HUGEICON_SOURCES.has(action.hugeicon)) continue

    const target = path.join(root, ICONS_DIR, "lines", `${action.name}.svg`)

    if (fs.existsSync(target)) continue

    const url = HUGEICONS_CDN(index.hugeicons, action.hugeicon)
    const response = await fetch(url)

    if (!response.ok) {
      throw new Error(`Failed to fetch ${action.name} (${action.hugeicon}) from ${url}: HTTP ${response.status}`)
    }

    const svg = parseHugeiconModule(await response.text())

    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, svg)
    fetched.push(action.name)
  }

  return fetched
}

const collapseSvg = (raw: string) =>
  raw
    .replace(/<\?xml[^>]*\?>/g, "")
    .replace(/<title>[\s\S]*?<\/title>/g, "")
    .replace(/\s+/g, " ")
    .replace(/>\s+</g, "><")
    .replace(/\s+\/>/g, "/>")
    .trim()

const normalizeThingSvg = (raw: string) => {
  const compact = collapseSvg(raw)

  if (compact.includes("<mask")) return compact

  const openEnd = compact.indexOf(">")

  if (openEnd < 0) return compact

  const openTag = compact.slice(0, openEnd + 1)
  const body = compact.slice(openEnd + 1)
  const isStroked = openTag.includes('fill="none"') && compact.includes('stroke="currentColor"')

  const cleanedOpen = openTag
    .replace(/\s+(?:width|height|style|role|class)="[^"]*"/g, "")
    .replace(/\s+fill="(?!none")[^"]*"/g, "")
    .replace(/\s+/g, " ")
    .replace(" >", ">")

  if (isStroked) return `${cleanedOpen}${body}`

  const withFill = cleanedOpen.includes("fill=") ? cleanedOpen : cleanedOpen.replace(">", ' fill="currentColor">')
  const cleanedBody = body.replace(/\s+fill="(?!none")[^"]*"/g, "")

  return `${withFill}${cleanedBody}`
}

export const thingMarkPath = (thing: ThingEntry): string =>
  thing.mark.startsWith("program:") ? `programs/${thing.mark.slice("program:".length)}.svg` : `marks/${thing.name}.svg`

export const thingSvgPath = (thing: ThingEntry): string => `${ICONS_DIR}/${thingMarkPath(thing)}`

const formatTs = (root: string, file: string, source: string): string =>
  childProcess.execFileSync(path.join(root, "node_modules/.bin/oxfmt"), [`--stdin-filepath=${file}`], {
    cwd: root,
    input: source,
    encoding: "utf8",
  })

const renderRustIcons = (index: IconIndex): string => {
  const entries = index.actions.map((action) => `    ${rustIdent(action.name)} ${JSON.stringify(action.name)}`)

  return `${GENERATED_RUST}
//!
//! Action and navigation line icons. They take the colour they are drawn in.

use rune::Icon;

macro_rules! icons {
    ($($name:ident $file:literal)+) => {
        $(pub static $name: Icon = Icon::svg(
            $file,
            include_str!(concat!("../../../../ui/icons/lines/", $file, ".svg")),
        );)+
    };
}

icons! {
${entries.join("\n")}
}
`
}

const formatRustSlice = (items: readonly string[]): string =>
  items.length === 0 ? "&[]" : `&[${items.map((item) => JSON.stringify(item)).join(", ")}]`

const renderRustThings = (index: IconIndex): string => {
  const entries = index.things.map((thing) => {
    const glyph = thing.mark.startsWith("program:")
      ? `program_mark!(${JSON.stringify(thing.mark.slice("program:".length))})`
      : `mark!(${JSON.stringify(thing.name)})`

    return `    ${rustIdent(thing.name)} (${JSON.stringify(thing.name)}, ${JSON.stringify(thing.label)}, ${formatRustSlice(thing.commands)}, ${glyph}, ${JSON.stringify(thing.tile)}, ${JSON.stringify(thing.ink)}, ${thing.full})`
  })

  const harnesses = index.things.flatMap((thing) => (thing.harness ? [`&${rustIdent(thing.name)}`] : []))

  const fileRules = index.things.flatMap((thing) => {
    if (thing.names.length === 0 && thing.extensions.length === 0) return []

    const names = formatRustSlice(thing.names)
    const extensions = formatRustSlice(thing.extensions)

    return [
      `    FileRule {
        names: ${names},
        extensions: ${extensions},
        thing: &${rustIdent(thing.name)},
    },`,
    ]
  })

  return `${GENERATED_RUST}
//!
//! Things shown as a mark on a coloured tile: Vibest's own kinds, harnesses, file kinds and GitHub items.

use rune::Icon;

use crate::apps::Row;

macro_rules! mark {
    ($file:literal) => {
        Icon::svg(
            concat!("marks/", $file),
            include_str!(concat!("../../../../ui/icons/marks/", $file, ".svg")),
        )
    };
}

macro_rules! program_mark {
    ($file:literal) => {
        Icon::svg(
            concat!("programs/", $file),
            include_str!(concat!("../../../../ui/icons/programs/", $file, ".svg")),
        )
    };
}

macro_rules! things {
    ($(
        $name:ident (
            $id:literal,
            $label:literal,
            $commands:expr,
            $glyph:expr,
            $tile:literal,
            $ink:literal,
            $full:literal
        )
    )+) => {
        $(pub static $name: Row = Row::thing($id, $label, $commands, $glyph, $tile, $ink, $full);)+
    };
}

things! {
${entries.join("\n")}
}

/// The harnesses and the shell.
pub static HARNESSES: [&Row; ${harnesses.length}] = [
${harnesses.map((item) => `    ${item},`).join("\n")}
];

/// A file name or extension rule that maps a path to its thing tile.
pub struct FileRule {
    pub names: &'static [&'static str],
    pub extensions: &'static [&'static str],
    pub thing: &'static Row,
}

pub static FILE_RULES: &[FileRule] = &[
${fileRules.join("\n")}
];

/// The thing tile for a file path, by file name or extension, else [\`FILE\`].
pub fn for_file(path: &str) -> &'static Row {
    let name = path.rsplit('/').next().unwrap_or(path);
    if let Some(rule) = FILE_RULES
        .iter()
        .find(|rule| rule.names.iter().any(|known| known.eq_ignore_ascii_case(name)))
    {
        return rule.thing;
    }
    if let Some((_, ext)) = name.rsplit_once('.').filter(|(stem, _)| !stem.is_empty())
        && let Some(rule) = FILE_RULES
            .iter()
            .find(|rule| rule.extensions.iter().any(|known| known.eq_ignore_ascii_case(ext)))
    {
        return rule.thing;
    }
    &FILE
}
`
}

const renderTsThings = (
  index: IconIndex,
  interfaceName: "ThingTile" | "ThingIcon",
  svgs?: ReadonlyMap<string, string>,
): string => {
  const entries = index.things.map((thing) => {
    const props = [`label: ${JSON.stringify(thing.label)}`]

    if (svgs === undefined) props.push(`mark: ${JSON.stringify(thingMarkPath(thing))}`)

    props.push(`tile: ${JSON.stringify(thing.tile)}`, `ink: ${JSON.stringify(thing.ink)}`)

    if (thing.full) props.push("full: true")

    if (thing.commands.length > 0) props.push(`commands: ${JSON.stringify(thing.commands)}`)

    if (thing.names.length > 0) props.push(`names: ${JSON.stringify(thing.names)}`)

    if (thing.extensions.length > 0) props.push(`extensions: ${JSON.stringify(thing.extensions)}`)

    const svg = svgs?.get(thing.name)

    if (svg !== undefined) props.push(`svg: ${JSON.stringify(svg)}`)

    return `${JSON.stringify(thing.name)}: { ${props.join(", ")} },`
  })

  const namePairs = index.things.flatMap((thing) =>
    thing.names.map((name) => `[${JSON.stringify(name.toLowerCase())}, ${JSON.stringify(thing.name)}],`),
  )

  const extPairs = index.things.flatMap((thing) =>
    thing.extensions.map((ext) => `[${JSON.stringify(ext.toLowerCase())}, ${JSON.stringify(thing.name)}],`),
  )

  const markField = svgs === undefined ? "readonly mark: string\n" : ""
  const svgField = svgs === undefined ? "" : "readonly svg: string\n"

  const harnesses = `export const HARNESSES: readonly ThingId[] = [${index.things
    .flatMap((thing) => (thing.harness ? [JSON.stringify(thing.name)] : []))
    .join(", ")}]`

  const herdrExtras =
    svgs === undefined
      ? `\n\nexport const markPath = (id: ThingId): string => \`mods/vibest-sidebar/\${THINGS[id].mark}\``
      : ""

  return `export interface ${interfaceName} {
  readonly label: string
  ${markField}readonly tile: \`#\${string}\`
  readonly ink: \`#\${string}\`
  readonly full?: true
  readonly commands?: readonly string[]
  readonly names?: readonly string[]
  readonly extensions?: readonly string[]
  ${svgField}
}

export const THINGS = {
  ${entries.join("\n")}
} as const satisfies Record<string, ${interfaceName}>

export type ThingId = keyof typeof THINGS

${harnesses}${herdrExtras}

const FILE_NAMES = new Map<string, ThingId>([
  ${namePairs.join("\n")}
])

const FILE_EXTENSIONS = new Map<string, ThingId>([
  ${extPairs.join("\n")}
])

export const thingForFile = (filePath: string): ThingId => {
  const slash = filePath.lastIndexOf("/")
  const base = (slash >= 0 ? filePath.slice(slash + 1) : filePath).toLowerCase()
  const byName = FILE_NAMES.get(base)

  if (byName !== undefined) return byName

  const dot = base.lastIndexOf(".")

  if (dot > 0) {
    const byExt = FILE_EXTENSIONS.get(base.slice(dot + 1))

    if (byExt !== undefined) return byExt
  }

  return "file"
}`
}

const renderTsIcons = (
  root: string,
  file: string,
  header: string,
  index: IconIndex,
  interfaceName: "ThingTile" | "ThingIcon",
  svgs?: ReadonlyMap<string, string>,
): string => formatTs(root, file, `${header}\n\n${renderTsThings(index, interfaceName, svgs)}\n`)

export const programGlyphIds = (root: string): readonly string[] => {
  const source = fs.readFileSync(path.join(root, DESKTOP_PROGRAMS_RS), "utf8")

  return [...source.matchAll(/glyph!\("([a-z0-9-]+)"\)/g)].map((match) => match[1] ?? "")
}

const renderLicenses = (root: string, index: IconIndex): string => {
  const hugeiconActions = index.actions
    .flatMap((action) =>
      RESERVED_HUGEICON_SOURCES.has(action.hugeicon) ? [] : [`\`${action.name}\` ${action.hugeicon}`],
    )
    .join(", ")

  const ownActions = index.actions
    .flatMap((action) => (action.hugeicon === "ours" && action.note === undefined ? [`\`${action.name}\``] : []))
    .join(", ")

  const notedActions = index.actions
    .flatMap((action) => (action.note === undefined ? [] : [`\`${action.name}\` (${action.note})`]))
    .join(", ")

  const hugeiconMarks = index.things
    .flatMap((thing) =>
      RESERVED_MARK_SOURCES.has(thing.mark) || thing.mark.startsWith("program:")
        ? []
        : [`\`${thing.name}\` ${thing.mark}`],
    )
    .join(", ")

  const ownMarks = index.things.flatMap((thing) => (thing.mark === "ours" ? [`\`${thing.name}\``] : [])).join(", ")
  const brandMarks = index.things.flatMap((thing) => (thing.mark === "brand" ? [`\`${thing.name}\``] : [])).join(", ")
  const lucideMarks = index.things.flatMap((thing) => (thing.mark === "lucide" ? [`\`${thing.name}\``] : [])).join(", ")

  const simpleIconMarks = index.things
    .flatMap((thing) => (thing.mark === "simple-icons" ? [`\`${thing.name}\``] : []))
    .join(", ")

  const octiconMarks = index.things
    .flatMap((thing) => (thing.mark === "octicons" ? [`\`${thing.name}\``] : []))
    .join(", ")

  const reusedPrograms = index.things
    .flatMap((thing) =>
      thing.mark.startsWith("program:") ? [`\`${thing.name}\` (\`${thing.mark.slice("program:".length)}\`)`] : [],
    )
    .join(", ")

  const programs = programGlyphIds(root)
    .map((id) => `\`${id}\``)
    .join(", ")

  return `# Icons

Generated from [icons.yaml](icons.yaml); \`pnpm --filter @vibest/ui design\` writes it again.

## Line icons (\`lines/\`)

Each on a square of 24 with a line of ${STROKE_WIDTH}, which is 1.4 at 16.

- Hugeicons (https://hugeicons.com), stroke rounded, from \`@hugeicons/core-free-icons\` ${index.hugeicons}, MIT. Changed: the line is ${STROKE_WIDTH} where it was 1.5. Full notice: [LICENSE-Hugeicons.txt](LICENSE-Hugeicons.txt). Each file and its name there:

  ${hugeiconActions}.

- Derived from Hugeicons (same notice, line ${STROKE_WIDTH}): ${notedActions}.

- Drawn for Vibest in its manner, for what it has not: ${ownActions}.

## Marks (\`marks/\`)

- Hugeicons (https://hugeicons.com), from \`@hugeicons/core-free-icons\` ${index.hugeicons}, MIT, filled from the same pictures as the line icons. Full notice: [LICENSE-Hugeicons.txt](LICENSE-Hugeicons.txt). Each file and its name there:

  ${hugeiconMarks}.

- Drawn for Vibest: ${ownMarks}.

- Simple Icons (https://simpleicons.org), CC0 1.0: ${simpleIconMarks}.

- GitHub Octicons (https://primer.style/octicons), MIT. Full notice: [LICENSE-Octicons.txt](LICENSE-Octicons.txt): ${octiconMarks}.

- Harness marks, copied from herdr-app (\`defaults/icons\`, Apache-2.0): Simple Icons (CC0 1.0), LobeHub icons (MIT, [LICENSE-LobeHub.txt](LICENSE-LobeHub.txt)), and the agents' own marks. Some are reduced to one shape (\`antigravity\`, \`codex\`, \`crush\`, \`kiro\`) and some view boxes are cut to their shapes (\`kiro\`, \`pi\`, \`shell\`): ${brandMarks}.

- Lucide (https://lucide.dev), ISC, with MIT-licensed Feather-derived icons. Full notice: [LICENSE-Lucide.txt](LICENSE-Lucide.txt): ${lucideMarks}.

## Terminal programs (\`programs/\`)

Copied from herdr-app (\`defaults/icons\`, Apache-2.0).

- Brand icons: Simple Icons (https://simpleicons.org), CC0 1.0. Brands are their owners' trademarks.
- Glyphs (\`htop\`, \`lazygit\`, \`less\`, \`make\`, \`nano\`, \`program\`, \`rg\`, \`ssh\`): Lucide (https://lucide.dev), ISC, with MIT-licensed Feather-derived icons. Full notice: [LICENSE-Lucide.txt](LICENSE-Lucide.txt).
- Agent icons (\`command-code\`, \`dsh-tui\`, \`hermes\`, \`mastracode\`, \`muse\`, \`pig\`, \`prime-agent\`): from LobeHub icons (MIT) and the agents' own marks. Full notice: [LICENSE-LobeHub.txt](LICENSE-LobeHub.txt). \`pig\` lost its colours and \`prime-agent\` the name beside its mark.
- \`omp\`: a silhouette of the oh-my-pi project's own mark (https://github.com/can1357/oh-my-pi, MIT). Full notice: [LICENSE-oh-my-pi.txt](LICENSE-oh-my-pi.txt).
- Language file kinds reusing marks from \`programs/\`: ${reusedPrograms}.
- All ${programGlyphIds(root).length} program marks: ${programs}.

Trademark rights are not granted by these licenses.
`
}

export const renderIcons = (root: string) => {
  const index = parseIcons(fs.readFileSync(path.join(root, ICONS_INDEX), "utf8"))

  const thingSvgs = new Map(
    index.things.map((thing) => [
      thing.name,
      normalizeThingSvg(fs.readFileSync(path.join(root, thingSvgPath(thing)), "utf8")),
    ]),
  )

  const herdrHeader = `export const ACTION_ICONS = [${index.actions.map((action) => JSON.stringify(action.name)).join(", ")}] as const

export type ActionIcon = (typeof ACTION_ICONS)[number]`

  const mobileActions = index.actions.flatMap((action) =>
    action.ios !== undefined && action.android !== undefined
      ? [
          `${JSON.stringify(action.name)}: { ios: ${JSON.stringify(action.ios)}, android: ${JSON.stringify(action.android)}, web: ${JSON.stringify(action.android)} },`,
        ]
      : [],
  )

  const mobileHeader = `import type { SymbolViewProps } from "expo-symbols"

export type SystemIcon = SymbolViewProps["name"]

export const ACTION_ICONS = {
  ${mobileActions.join("\n")}
} as const satisfies Record<string, SystemIcon>

export type ActionIcon = keyof typeof ACTION_ICONS`

  const uiActions = new Map(
    index.actions.map((action) => {
      const raw = fs.readFileSync(path.join(root, ICONS_DIR, "lines", `${action.name}.svg`), "utf8")

      return [action.name, collapseSvg(raw)] as const
    }),
  )

  const uiActionEntries = [...uiActions.entries()].map(
    ([name, svg]) => `${JSON.stringify(name)}: ${JSON.stringify(svg)},`,
  )

  const uiHeader = `export const ACTION_ICONS = {
  ${uiActionEntries.join("\n")}
} as const

export type ActionIcon = keyof typeof ACTION_ICONS`

  const thingsByName = new Map(index.things.map((thing) => [thing.name, thing]))

  const websiteActionEntries = WEBSITE_ACTIONS.map((name) => {
    const svg = uiActions.get(name)

    if (svg === undefined) throw new Error(`Missing website action icon ${name} in ${ICONS_INDEX}`)

    return `${JSON.stringify(name)}: ${JSON.stringify(svg)},`
  })

  const websiteThingEntries = WEBSITE_THINGS.map((name) => {
    const thing = thingsByName.get(name)
    const svg = thingSvgs.get(name)

    if (thing === undefined || svg === undefined) throw new Error(`Missing website thing ${name} in ${ICONS_INDEX}`)

    return `${JSON.stringify(name)}: { label: ${JSON.stringify(thing.label)}, tile: ${JSON.stringify(thing.tile)}, ink: ${JSON.stringify(thing.ink)}, svg: ${JSON.stringify(svg)} },`
  })

  const websiteSource = formatTs(
    root,
    WEBSITE_ICONS_TS,
    `export const ACTION_ICONS = {
  ${websiteActionEntries.join("\n")}
} as const

export type ActionIcon = keyof typeof ACTION_ICONS

export interface HarnessTileIcon {
  readonly label: string
  readonly tile: \`#\${string}\`
  readonly ink: \`#\${string}\`
  readonly svg: string
}

export const THINGS = {
  ${websiteThingEntries.join("\n")}
} as const satisfies Record<string, HarnessTileIcon>

export type HarnessId = keyof typeof THINGS

export const HARNESS_ORDER: readonly HarnessId[] = [${WEBSITE_THINGS.map((name) => JSON.stringify(name)).join(", ")}]
`,
  )

  return [
    [DESKTOP_ICONS_RS, renderRustIcons(index)],
    [DESKTOP_THINGS_RS, renderRustThings(index)],
    [HERDR_ICONS_TS, renderTsIcons(root, HERDR_ICONS_TS, herdrHeader, index, "ThingTile")],
    [MOBILE_ICONS_TS, renderTsIcons(root, MOBILE_ICONS_TS, mobileHeader, index, "ThingIcon", thingSvgs)],
    [UI_ICONS_TS, renderTsIcons(root, UI_ICONS_TS, uiHeader, index, "ThingIcon", thingSvgs)],
    [WEBSITE_ICONS_TS, websiteSource],
    [LICENSES_MD, renderLicenses(root, index)],
  ] as const
}
