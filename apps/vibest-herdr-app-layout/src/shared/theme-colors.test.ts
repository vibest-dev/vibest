import { describe, expect, it } from "vitest"

const raw = import.meta.glob(["./theme-colors.ts", "../../types/herdr-app-0.1.21/herdr.d.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
})

const source = (name: string): string => String(Object.entries(raw).find(([path]) => path.endsWith(name))?.[1] ?? "")

const documented = (): string[] => {
  const doc = source("herdr.d.ts")
  const start = doc.indexOf("Every theme color by name:")
  const text = doc.slice(start, doc.indexOf("Light and dark", start)).replaceAll(/\([^)]*\)|\*/g, " ")
  const names = text.slice(text.indexOf(":") + 1).match(/[a-z_]+[0-9]*/g) ?? []
  const ansi = Array.from({ length: 16 }, (_, i) => `ansi${i}`)

  return [...names.filter((name) => !["and", "ansi0", "ansi15"].includes(name)), ...ansi].sort()
}

describe("theme colors", () => {
  it("types exactly the colors herdr.d.ts documents for theme(), so a mod naming any other color fails typecheck", () => {
    const listed = source("theme-colors.ts")
    const block = listed.slice(listed.indexOf("THEME_COLORS = ["), listed.indexOf("] as const"))
    const typed = [...block.matchAll(/"([a-z_0-9]+)"/g)].map((m) => m[1]!).sort()

    expect(typed).toEqual(documented())
  })
})
