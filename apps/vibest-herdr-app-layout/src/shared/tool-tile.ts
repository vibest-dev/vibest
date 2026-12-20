import { h_flex } from "gpui-base"
import { type Color, div, type Element, image, svg } from "gpui-kit"

const RADIUS_RATIO = 0.28
const GLYPH_RATIO = 0.6

const FILLS = new Map<string, Color>([
  ["claude", "#d97757"],
  ["codex", "#1f1f1f"],
  ["grok", "#2b2b2e"],
  ["pi", "#6e56cf"],
  ["opencode", "#0f766e"],
  ["antigravity", "#3b6ef6"],
  ["gemini", "#4285f4"],
  ["amp", "#e5484d"],
  ["goose", "#3d3d40"],
  ["kimi", "#1e40af"],
  ["shell", "#1f1f1f"],
])

const GLYPHS = new Map<string, Color>([["shell", "#4ade80"]])

const AGENT = "#64748b"

const toolName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.svg$/, "")

export const tileRadius = (size: number): number => Math.round(size * RADIUS_RATIO)

export const tile = (size: number, fill: Color, content: Element): Element => {
  const radius = tileRadius(size)

  return h_flex()
    .relative()
    .size(size)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(radius)
    .bg(fill)
    .border(1)
    .border_color("#0000001f")
    .shadow_xs()
    .child(content)
    .child(
      div()
        .absolute()
        .top(0)
        .left(0)
        .right(0)
        .h(size / 2)
        .rounded_t(radius - 1)
        .bg("#ffffff2e"),
    )
}

export const toolTile = (path: string, size: number): Element => {
  const glyph = Math.round(size * GLYPH_RATIO)

  if (!path.endsWith(".svg")) return tile(size, "#ffffff", image(path).size(glyph))

  const name = toolName(path)

  return tile(
    size,
    FILLS.get(name) ?? AGENT,
    svg(path)
      .size(glyph)
      .text_color(GLYPHS.get(name) ?? "#ffffff"),
  )
}
