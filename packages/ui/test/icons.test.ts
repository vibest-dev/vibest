import fs from "node:fs"
import path from "node:path"

import { expect, it } from "vitest"

import {
  DESKTOP_ICONS_RS,
  DESKTOP_PROGRAMS_RS,
  DESKTOP_THINGS_RS,
  ICONS_DIR,
  ICONS_INDEX,
  MOBILE_ICONS_TS,
  parseHugeiconModule,
  parseIcons,
  programGlyphIds,
  renderIcons,
  thingSvgPath,
} from "../script/icons.ts"

const ROOT = path.join(import.meta.dirname, "../../..")
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8")
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const HEX6 = /^#[\da-f]{6}$/

const RESERVED_ACTION_SOURCES = new Set(["ours", "lucide"])
const RESERVED_THING_SOURCES = new Set(["ours", "brand", "lucide", "simple-icons", "octicons"])

const KNOWN_LUCIDE_FILES = [
  "apps/vibest-web/src/views/agent.tsx",
  "apps/vibest-web/src/views/attention.tsx",
  "apps/vibest-web/src/views/automation.tsx",
  "apps/vibest-web/src/views/common.tsx",
  "apps/vibest-web/src/views/home.tsx",
  "apps/vibest-web/src/views/project.tsx",
  "apps/vibest-web/src/views/shell.tsx",
  "packages/ui/gallery/gallery.tsx",
  "packages/ui/src/components/breadcrumb.tsx",
  "packages/ui/src/components/dialog.tsx",
  "packages/ui/src/components/menu.tsx",
  "packages/ui/src/components/select.tsx",
  "packages/ui/src/components/sheet.tsx",
  "packages/ui/src/components/sidebar.tsx",
  "packages/ui/src/components/spinner.tsx",
  "packages/ui/src/components/toast.tsx",
  "packages/ui/src/vibest/chat.tsx",
  "packages/ui/src/vibest/composer.tsx",
  "packages/ui/src/vibest/list.tsx",
  "packages/ui/src/vibest/theme-toggle.tsx",
  "packages/ui/test/list.test.tsx",
]

const SKIP_DIRS = new Set(["node_modules", "dist", "target", "vendor", ".turbo", ".git", ".cache"])

const walk = (relDir: string, extensions: readonly string[]): string[] => {
  const fullDir = path.join(ROOT, relDir)

  if (!fs.existsSync(fullDir)) return []

  const results: string[] = []

  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue

    const relPath = `${relDir}/${entry.name}`

    if (entry.isDirectory()) {
      results.push(...walk(relPath, extensions))
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(relPath)
    }
  }

  return results
}

const listSvgStems = (relDir: string): string[] =>
  fs
    .readdirSync(path.join(ROOT, relDir))
    .flatMap((file) => (file.endsWith(".svg") ? [file.slice(0, -4)] : []))
    .toSorted()

const normalizeSvgForCompare = (svg: string): string =>
  svg
    .replace(/<\?xml[^>]*\?>/g, "")
    .replace(/<title>[\s\S]*?<\/title>/g, "")
    .replace(/\bid="[^"]*"/g, 'id=""')
    .replace(/url\(#[^)]*\)/g, "url(#)")
    .replace(/\s+/g, " ")
    .replace(/>\s+</g, "><")
    .trim()

it.each(renderIcons(ROOT))(
  "%s holds the values of packages/ui/icons/icons.yaml (pnpm --filter @vibest/ui design rewrites it)",
  (file, text) => {
    expect(read(file)).toBe(text)
  },
)

it("converts a Hugeicons CDN module to a 2.1-stroke SVG", () => {
  const moduleSource = `const SampleIcon = [
  ["path", { d: "M12 4V20", stroke: "currentColor", strokeWidth: "1.5", strokeLinecap: "round", strokeLinejoin: "round", key: "0" }],
  ["path", { d: "M12 20V21", stroke: "currentColor", strokeWidth: "1.5", key: "1" }],
  ["circle", { cx: "12", cy: "12", r: "3", stroke: "currentColor", strokeWidth: "1.5", fillRule: "evenodd", key: "2" }],
];
export { SampleIcon as default };`

  expect(parseHugeiconModule(moduleSource)).toBe(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
  <path d="M12 4V20" />
  <path d="M12 20V21" stroke-linecap="butt" />
  <circle cx="12" cy="12" r="3" fill-rule="evenodd" />
</svg>
`,
  )
})

it("matches every SVG in lines/, marks/ and programs/ 1-to-1 with icons.yaml and programs.rs", () => {
  const index = parseIcons(read(ICONS_INDEX))

  const actionNames = index.actions.map((action) => action.name).toSorted()

  expect(listSvgStems(`${ICONS_DIR}/lines`)).toStrictEqual(actionNames)

  const markNames = index.things.flatMap((thing) => (thing.mark.startsWith("program:") ? [] : [thing.name])).toSorted()

  expect(listSvgStems(`${ICONS_DIR}/marks`)).toStrictEqual(markNames)

  const programIds = [...new Set(programGlyphIds(ROOT))].toSorted()

  expect(listSvgStems(`${ICONS_DIR}/programs`)).toStrictEqual(programIds)

  const programSet = new Set(programIds)

  for (const thing of index.things) {
    if (!thing.mark.startsWith("program:")) continue

    const target = thing.mark.slice("program:".length)

    expect(programSet.has(target), `things.${thing.name} references unknown program:${target}`).toBe(true)
  }
})

it("has valid entries and no duplicate pictures or file rules within a list", () => {
  const index = parseIcons(read(ICONS_INDEX))
  const seenActionNames = new Set<string>()
  const seenActionHugeicons = new Map<string, string>()
  const seenActionSvgs = new Map<string, string>()

  for (const action of index.actions) {
    expect(action.name).toMatch(KEBAB)
    expect(action.meaning.trim().length, `actions.${action.name}.meaning`).toBeGreaterThan(0)
    expect(seenActionNames.has(action.name), `duplicate action ${action.name}`).toBe(false)
    seenActionNames.add(action.name)

    expect(
      (action.ios === undefined) === (action.android === undefined),
      `actions.${action.name} must define both ios and android or neither`,
    ).toBe(true)

    if (!RESERVED_ACTION_SOURCES.has(action.hugeicon)) {
      const prior = seenActionHugeicons.get(action.hugeicon)

      expect(prior, `actions.${action.name} duplicates Hugeicons ${action.hugeicon} already used by ${prior}`).toBe(
        undefined,
      )

      seenActionHugeicons.set(action.hugeicon, action.name)
    }

    const normalized = normalizeSvgForCompare(read(`${ICONS_DIR}/lines/${action.name}.svg`))
    const priorSvg = seenActionSvgs.get(normalized)

    expect(priorSvg, `actions.${action.name} has the same SVG as actions.${priorSvg}`).toBe(undefined)
    seenActionSvgs.set(normalized, action.name)
  }

  const seenThingNames = new Set<string>()
  const seenThingMarks = new Map<string, string>()
  const seenThingSvgs = new Map<string, string>()
  const seenCommands = new Map<string, string>()
  const seenFileNames = new Map<string, string>()
  const seenExtensions = new Map<string, string>()

  for (const thing of index.things) {
    expect(thing.name).toMatch(KEBAB)
    expect(thing.label.trim().length, `things.${thing.name}.label`).toBeGreaterThan(0)
    expect(thing.tile, `things.${thing.name}.tile`).toMatch(HEX6)
    expect(thing.ink, `things.${thing.name}.ink`).toMatch(HEX6)
    expect(seenThingNames.has(thing.name), `duplicate thing ${thing.name}`).toBe(false)
    seenThingNames.add(thing.name)

    if (!RESERVED_THING_SOURCES.has(thing.mark)) {
      const prior = seenThingMarks.get(thing.mark)

      expect(prior, `things.${thing.name} duplicates mark ${thing.mark} already used by ${prior}`).toBe(undefined)
      seenThingMarks.set(thing.mark, thing.name)
    }

    const normalized = normalizeSvgForCompare(read(thingSvgPath(thing)))
    const priorSvg = seenThingSvgs.get(normalized)

    expect(priorSvg, `things.${thing.name} has the same SVG as things.${priorSvg}`).toBe(undefined)
    seenThingSvgs.set(normalized, thing.name)

    if (thing.harness) {
      for (const command of [thing.name, ...thing.commands]) {
        const key = command.toLowerCase()
        const prior = seenCommands.get(key)

        expect(prior, `things.${thing.name} duplicates command ${command} already claimed by ${prior}`).toBe(undefined)
        seenCommands.set(key, thing.name)
      }
    }

    for (const fileName of thing.names) {
      const key = fileName.toLowerCase()
      const prior = seenFileNames.get(key)

      expect(prior, `things.${thing.name} duplicates file name ${fileName} already claimed by ${prior}`).toBe(undefined)
      seenFileNames.set(key, thing.name)
    }

    for (const ext of thing.extensions) {
      const key = ext.toLowerCase()
      const prior = seenExtensions.get(key)

      expect(prior, `things.${thing.name} duplicates extension .${ext} already claimed by ${prior}`).toBe(undefined)
      seenExtensions.set(key, thing.name)
    }
  }
})

it("blocks new lucide-react imports across apps and packages", () => {
  const candidates = [
    ...walk("apps", [".ts", ".tsx", ".js", ".jsx"]),
    ...walk("packages", [".ts", ".tsx", ".js", ".jsx"]),
  ]

  const lucidePattern = /\b(?:from|import)\s+["']lucide-react["']|require\(\s*["']lucide-react["']\s*\)/

  const found = candidates.flatMap((file) => (lucidePattern.test(read(file)) ? [file] : [])).toSorted()

  expect(found).toStrictEqual(KNOWN_LUCIDE_FILES)
})

it("keeps mobile system symbol names inside the icon index modules", () => {
  const allowed = new Set([MOBILE_ICONS_TS, "apps/vibest-mobile/src/icon.tsx"])

  const files = [...walk("apps/vibest-mobile/app", [".ts", ".tsx"]), ...walk("apps/vibest-mobile/src", [".ts", ".tsx"])]

  const symbolPattern = /\bexpo-symbols\b|\bSymbolView\b/

  const violations = files
    .flatMap((file) => (!allowed.has(file) && symbolPattern.test(read(file)) ? [file] : []))
    .toSorted()

  expect(violations).toStrictEqual([])
})

it("keeps desktop SVG icon embeds inside the generated and program tables", () => {
  const allowed = new Set([DESKTOP_ICONS_RS, DESKTOP_THINGS_RS, DESKTOP_PROGRAMS_RS])
  const files = walk("packages/desktop", [".rs"])
  const embedPattern = /\bIcon::svg\(|include_str!\([^)]*\.svg"/

  const violations = files
    .flatMap((file) => (!allowed.has(file) && embedPattern.test(read(file)) ? [file] : []))
    .toSorted()

  expect(violations).toStrictEqual([])
})

it("uses only indexed action icons in the Herdr layout with no stray mod SVGs", () => {
  const strayModSvgs = walk("apps/vibest-herdr-app-layout/src/mods", [".svg"]).toSorted()

  expect(strayModSvgs).toStrictEqual([])

  const index = parseIcons(read(ICONS_INDEX))
  const validActions = new Set(index.actions.map((action) => action.name))
  const files = walk("apps/vibest-herdr-app-layout/src", [".ts", ".js"])
  const unknown: string[] = []

  for (const file of files) {
    if (file.endsWith(".test.ts")) continue

    for (const match of read(file).matchAll(/\bicon\(\s*"([^"]+)"\s*\)/g)) {
      const name = match[1] ?? ""

      if (!validActions.has(name)) unknown.push(`${file}: ${name}`)
    }
  }

  expect(unknown).toStrictEqual([])
})
