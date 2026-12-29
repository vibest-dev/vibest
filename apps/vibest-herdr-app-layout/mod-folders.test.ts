import { describe, expect, it } from "vitest"

import { findNode, type LayoutNode, RIGHT_PANEL } from "./src/shared/layout-tree.ts"
import { PANE_CARD, PANE_SPLIT } from "./src/shared/tokens.ts"

declare global {
  interface ImportMeta {
    glob(pattern: readonly string[], options: { query: "?raw"; import: "default"; eager: true }): Record<string, string>
  }
}

const sources = import.meta.glob(["./src/mods/*/*.{ts,js}", "./src/shared/*.{ts,js}"], {
  query: "?raw",
  import: "default",
  eager: true,
})

const manifests = import.meta.glob(["./src/mods/*/mod.json"], {
  query: "?raw",
  import: "default",
  eager: true,
})

const folderOf = (file: string): string => file.split("/").slice(0, -1).join("/")
const files = Object.keys(sources)

const resolve = (from: string, specifier: string): string => {
  const parts = folderOf(from).split("/")

  for (const part of specifier.split("/")) {
    if (part === "..") parts.pop()
    else if (part !== ".") parts.push(part)
  }

  return parts.join("/")
}

const imports = (file: string): string[] =>
  [...(sources[file] ?? "").matchAll(/from "(\.[^"]+)"/g)].map((match) => resolve(file, match[1] ?? ""))

it("frames the terminal and right panel like the space card, with a draggable gap", () => {
  const files = import.meta.glob(["./src/layouts/vibest.json"], { query: "?raw", import: "default", eager: true })
  const layout: LayoutNode = JSON.parse(files["./src/layouts/vibest.json"]!)
  const project = findNode(layout, "project-view")

  expect(layout).toMatchObject(PANE_SPLIT)
  expect(project).toMatchObject(PANE_SPLIT)
  expect(project).not.toHaveProperty("border")
  expect(findNode(project, "workspace-main")).toMatchObject(PANE_CARD)
  expect(findNode(project, RIGHT_PANEL)).toMatchObject(PANE_CARD)
  expect(findNode(layout, "space-card")).toMatchObject(PANE_CARD)
})

it("keeps a copy of each mod with shortcuts shown whatever view or panel is hidden", () => {
  const files = import.meta.glob(["./src/layouts/vibest.json"], { query: "?raw", import: "default", eager: true })
  const layout: LayoutNode = JSON.parse(files["./src/layouts/vibest.json"]!)
  const frame = layout.children?.find((node) => node.id === "workspace-frame")

  expect(frame?.children).toMatchObject([
    { id: "workspace" },
    { size: { px: 0 }, content: { mod: "vibest-sidebar", props: { keys: true } } },
    { size: { px: 0 }, content: { mod: "vibest-topbar", props: { keys: true } } },
  ])
})

it("gives the light theme the darker sidebar chrome and 4.5:1 status tones from #1975", () => {
  const themes = import.meta.glob(["./src/themes/vibest-light.json"], { query: "?raw", import: "default", eager: true })
  const light = JSON.parse(themes["./src/themes/vibest-light.json"]!)

  expect(light.colors).toMatchObject({
    canvas: "#fafafa",
    chrome: "#eeeeee",
    border: "#00000014",
    blocked: "#ba3e0c",
    done: "#007650",
  })
})

it("uses only the shared text sizes from DESIGN.md in every view", () => {
  const sizes = sources["./src/shared/text-size.ts"] ?? ""

  expect(sizes).toContain("export const TITLE = 16")
  expect(sizes).toContain("export const BODY = 14")
  expect(sizes).toContain("export const META = 12")
  expect(sizes).not.toContain("export const SECTION")

  const allowed = new Set(["TITLE", "BODY", "META", "terminalFontSize()", "size", "titleSize"])
  const invalid: string[] = []

  for (const [file, text] of Object.entries(sources)) {
    if (file.endsWith(".test.ts") || file === "./src/shared/mark-tile.ts") continue

    for (const match of text.matchAll(/\.text_size\(\s*(terminalFontSize\(\)|[^)]+?)\s*\)/g)) {
      const expr = match[1]!.trim()

      const parts = expr.includes("?")
        ? expr
            .split(/[?:]/)
            .slice(1)
            .map((part) => part.trim())
        : [expr]

      if (parts.some((part) => !allowed.has(part))) invalid.push(`${file}: .text_size(${expr})`)
    }
  }

  expect(invalid).toEqual([])
})

describe("mod folders", () => {
  it("gives every mod folder an index.ts entry and a mod.json", () => {
    const withEntry = files.filter((file) => file.endsWith("/index.ts")).map(folderOf)

    expect(withEntry.sort()).toEqual(Object.keys(manifests).map(folderOf).sort())
  })

  it("lets a mod import only its own folder and shared/, and shared/ only itself", () => {
    const crossings = files.flatMap((file) =>
      imports(file)
        .filter((target) => folderOf(target) !== folderOf(file) && folderOf(target) !== "./src/shared")
        .map((target) => `${file} -> ${target}`),
    )

    expect(crossings).toEqual([])
  })

  it("has a bundled Hugeicons SVG and license for every short icon name used in the layout", () => {
    const desktopIcons = Object.keys(
      import.meta.glob(
        [
          "../../packages/desktop/crates/ui/assets/icons/*.svg",
          "../../packages/desktop/crates/ui/assets/icons/LICENSE-Hugeicons.txt",
        ],
        { query: "?raw", import: "default", eager: true },
      ),
    )

    expect(desktopIcons.some((file) => file.endsWith("/LICENSE-Hugeicons.txt"))).toBe(true)

    const bundled = new Set(
      desktopIcons
        .filter((file) => file.endsWith(".svg"))
        .map((file) =>
          file
            .split("/")
            .at(-1)!
            .replace(/\.svg$/, ""),
        ),
    )

    const missing: string[] = []

    for (const [file, text] of Object.entries(sources)) {
      if (file.endsWith(".test.ts")) continue

      for (const match of text.matchAll(/\bicon\(\s*"([a-z0-9_-]+)"\s*\)/g)) {
        const name = match[1]!

        if (!bundled.has(name)) missing.push(`${file}: ${name}`)
      }
    }

    expect(missing).toEqual([])
  })

  it("has no import cycles", () => {
    const cycles: string[] = []

    const visit = (file: string, path: readonly string[]): void => {
      if (path.includes(file)) {
        cycles.push([...path.slice(path.indexOf(file)), file].join(" -> "))

        return
      }

      for (const target of imports(file)) visit(target, [...path, file])
    }

    for (const file of files) visit(file, [])

    expect(cycles).toEqual([])
  })
})
