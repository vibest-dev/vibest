import { describe, expect, it } from "vitest"

import { chosenColor } from "./src/shared/chosen-color.ts"
import { THINGS } from "./src/shared/icons.ts"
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

  expect(layout).toMatchObject({ divider: PANE_SPLIT.divider, gap: 0, padding: [0, 4] })
  expect(findNode(layout, "sidebar")).toMatchObject({ size: { px: 260 }, padding: [0, 2] })
  expect(findNode(layout, "sidebar-footer")).toMatchObject({ size: { px: 41 } })

  for (const view of ["project-view", "space-view", "first-view", "hub-view"])
    expect(findNode(layout, view)).toHaveProperty("padding", [6, 2])

  expect(project).toMatchObject(PANE_SPLIT)
  expect(project).not.toHaveProperty("border")
  expect(findNode(project, "workspace-main")).toMatchObject(PANE_CARD)
  expect(findNode(project, RIGHT_PANEL)).toMatchObject(PANE_CARD)
  expect(findNode(layout, "space-card")).toMatchObject(PANE_CARD)

  const design = import.meta.glob(["../../DESIGN.md"], { query: "?raw", import: "default", eager: true })
  const [, rounded] = /^  pane:\n(?:    .*\n)*?    rounded: (\d+)px/m.exec(String(design["../../DESIGN.md"]))!

  expect(PANE_CARD.radius).toBe(Number(rounded))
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
    chrome: "#f4f4f4",
    border: "#00000014",
    blocked: "#bb4d00",
    done: "#007a55",
  })
})

it("gives a chosen row the colour that Vibest's themes give it", () => {
  const themes = import.meta.glob(["./src/themes/vibest-{light,dark}.json"], {
    query: "?raw",
    import: "default",
    eager: true,
  })

  for (const mode of ["light", "dark"]) {
    const { colors } = JSON.parse(themes[`./src/themes/vibest-${mode}.json`]!)

    expect(chosenColor("#123456", "#123456", mode === "light")).toBe(colors.selected)
  }
})

it("uses only the shared text sizes from DESIGN.md in every view", () => {
  const sizes = sources["./src/shared/text-size.ts"] ?? ""

  expect(sizes).toContain("export const TITLE = 16")
  expect(sizes).toContain("export const BODY = 14")
  expect(sizes).toContain("export const META = 12")
  expect(sizes).not.toContain("export const SECTION")

  const literals = Object.entries(sources).flatMap(([file, text]) =>
    file.endsWith(".test.ts")
      ? []
      : [...text.matchAll(/\.text_size\([^)]*(?:\b\d|["']\d)[^)]*\)/g)].map((match) => `${file}: ${match[0]}`),
  )

  expect(literals).toEqual([])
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

  it("has a bundled SVG and license for every action icon and thing mark used in the layout", () => {
    const iconFiles = Object.keys(
      import.meta.glob(
        [
          "../../packages/ui/icons/lines/*.svg",
          "../../packages/ui/icons/marks/*.svg",
          "../../packages/ui/icons/programs/*.svg",
          "../../packages/ui/icons/LICENSES.md",
          "../../packages/ui/icons/LICENSE-*.txt",
        ],
        {
          query: "?raw",
          import: "default",
          eager: true,
        },
      ),
    )

    for (const notice of [
      "LICENSES.md",
      "LICENSE-Hugeicons.txt",
      "LICENSE-LobeHub.txt",
      "LICENSE-Lucide.txt",
      "LICENSE-Octicons.txt",
      "LICENSE-oh-my-pi.txt",
    ]) {
      expect(
        iconFiles.some((file) => file.endsWith(`/${notice}`)),
        notice,
      ).toBe(true)
    }

    const iconSet = new Set(iconFiles)

    const bundled = new Set(
      iconFiles
        .filter((file) => file.includes("/lines/") && file.endsWith(".svg"))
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

    for (const [id, thing] of Object.entries(THINGS)) {
      if (!iconSet.has(`../../packages/ui/icons/${thing.mark}`)) missing.push(`thing:${id} -> ${thing.mark}`)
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
