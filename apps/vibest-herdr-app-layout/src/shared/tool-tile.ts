import { h_flex } from "gpui-base"
import { type Color, div, type Element, image, svg } from "gpui-kit"

const RADIUS_RATIO = 0.28
const GLYPH_RATIO = 0.6

const FILLS = new Map<string, Color>([
  ["claude", "#d97757"],
  ["codex", "#000000"],
  ["grok", "#000000"],
  ["pi", "#000000"],
  ["opencode", "#000000"],
  ["antigravity", "#3186ff"],
  ["gemini", "#4893fc"],
  ["amp", "#f34e3f"],
  ["goose", "#000000"],
  ["kimi", "#1783ff"],
  ["copilot", "#000000"],
  ["cursor", "#000000"],
  ["kiro", "#9046ff"],
  ["qoder", "#000000"],
  ["crush", "#ff388b"],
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
