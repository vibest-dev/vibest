import { cleanup, render, screen } from "@testing-library/react"
import { View } from "react-native"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { THINGS } from "../src/icons.ts"
import { HarnessIcon, ThingTile, TILE_LG, TILE_SM } from "../src/marks.tsx"
import { ThemeProvider } from "../src/theme.ts"
import { svgDraws, svgParses } from "./native.tsx"

beforeEach(() => {
  svgParses.length = 0
  svgDraws.length = 0
})

afterEach(cleanup)

describe("program and thing tiles", () => {
  it("parses a program picture once across many rows and tile sizes", () => {
    const first = render(
      <ThemeProvider>
        <ThingTile id="pi" size={TILE_LG} />
      </ThemeProvider>,
    )

    const parsesAfterFirst = svgParses.length

    expect(parsesAfterFirst).toBeLessThanOrEqual(1)
    first.unmount()

    render(
      <ThemeProvider>
        <View>
          {Array.from({ length: 50 }, (_, index) => (
            <ThingTile id="pi" key={index} size={TILE_LG} />
          ))}
          <ThingTile id="pi" size={TILE_SM} />
        </View>
      </ThemeProvider>,
    )

    expect(svgParses.length).toBe(parsesAfterFirst)
    expect(svgDraws).toHaveLength(52)
    expect(new Set(svgDraws.map((draw) => draw.ast)).size).toBe(1)
    expect(svgDraws[0]).toMatchObject({ color: THINGS.pi.ink, width: 22, height: 22 })
    expect(svgDraws.at(-1)).toMatchObject({ color: THINGS.pi.ink, width: 11, height: 11 })
  })

  it("draws two tiles of the same masked mark beside each other from one parsed tree", () => {
    render(
      <ThemeProvider>
        <View style={{ flexDirection: "row" }}>
          <ThingTile id="issue" size={TILE_SM} />
          <ThingTile id="issue" size={TILE_SM} />
        </View>
      </ThemeProvider>,
    )

    expect(svgParses.filter((xml) => xml.includes("mark-issue"))).toHaveLength(1)
    expect(svgDraws).toHaveLength(2)
    expect(svgDraws[0]?.ast).toBe(svgDraws[1]?.ast)
    expect(svgDraws[0]?.ast.xml).toContain('id="mark-issue"')
    expect(svgDraws[0]?.ast.xml).toContain('mask="url(#mark-issue)"')
    expect(svgDraws[0]?.ast.xml).not.toContain("currentColor")
  })

  it("keeps the state dot clear of the mark on a compact harness card", () => {
    render(
      <ThemeProvider>
        <HarnessIcon harness="pi" size={TILE_SM} tone="working" />
        <HarnessIcon harness="opencode" size={TILE_LG} tone="done" />
      </ThemeProvider>,
    )

    const compactTile = screen.getByTestId("tile-pi")
    const compactBadge = compactTile.nextElementSibling

    expect(compactBadge).not.toBeNull()

    const compactStyle = getComputedStyle(compactBadge!)
    const badgeWidth = Number.parseFloat(compactStyle.width)
    const badgeHeight = Number.parseFloat(compactStyle.height)
    const right = Number.parseFloat(compactStyle.right)
    const bottom = Number.parseFloat(compactStyle.bottom)
    const height = TILE_SM * 0.8
    const glyph = Math.round(TILE_SM * 0.55)
    const centerX = TILE_SM - badgeWidth / 2 - right
    const centerY = height - badgeHeight / 2 - bottom

    expect(badgeWidth).toBeGreaterThan(0)
    expect(badgeHeight).toBe(badgeWidth)
    expect(Math.hypot(centerX - (TILE_SM + glyph) / 2, centerY - (height + glyph) / 2)).toBeGreaterThanOrEqual(
      badgeWidth / 2,
    )

    const largeTile = screen.getByTestId("tile-opencode")
    const largeBadge = largeTile.nextElementSibling

    expect(largeBadge).not.toBeNull()
    expect(Number.parseFloat(getComputedStyle(largeBadge!).width)).toBe(15)
  })
})
