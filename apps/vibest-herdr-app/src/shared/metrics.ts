import { findNode, type LayoutNode } from "./layout-tree.ts"

export const CONTROL = 32
export const INSET = 8
export const EDGE = 4
export const CONTENT = 4
export const PANE_INSET = 4
export const ROW_X = 8
export const ROW_Y = 4
export const COMPACT_ROW = 24
export const PANE_TEXT_X = PANE_INSET + ROW_X
export const PANE_TEXT_Y = PANE_INSET + ROW_Y
export const HEADER_X = 8
export const LIGHTS_X = 13
export const LIGHTS_INSET = 74
const LIGHTS_SIZE = 15
const BAR = 36
const PANE_HEADER = 24
const BARS = ["topbar", "sidebar-header", "right-tabs"]
export const LEFT_GUTTER = "left-gutter"

export interface Metrics {
  readonly bar: number
  readonly pad: number
  readonly head: number
  readonly searchTop: number
  readonly lights: readonly [number, number]
}

const vertical = (padding: LayoutNode["padding"]): number =>
  Array.isArray(padding) ? (padding[0] ?? 0) : Number(padding ?? 0)

const center = (band: number, size: number): number => Math.floor((band - size) / 2)

export const metrics = (layout: LayoutNode | null | undefined): Metrics => {
  const root = layout ?? undefined
  const pad = vertical(findNode(root, "workspace-body")?.padding)
  const border = findNode(root, "terminals")?.content?.pane?.border?.width ?? 0
  const bar = BAR
  const head = PANE_HEADER + 2 * CONTENT

  return {
    bar,
    pad,
    head,
    searchTop: pad + border + center(head, CONTROL),
    lights: [LIGHTS_X, center(bar + pad, LIGHTS_SIZE)],
  }
}

interface MutableLayoutNode {
  id?: string
  hidden?: boolean
  active?: string
  padding?: number | readonly number[]
  size?: { readonly px?: number; readonly weight?: number }
  traffic_lights?: readonly number[]
  terminal_padding?: readonly number[]
  content?: LayoutNode["content"]
  children?: readonly LayoutNode[]
}

const resize = (node: LayoutNode, m: Metrics, sidebarHidden: boolean): LayoutNode => {
  const pane = node.content?.pane
  const next: MutableLayoutNode = { ...node }

  if (node.id && BARS.includes(node.id)) {
    next.size = { ...node.size, px: m.bar }
  }

  if (pane?.header) {
    next.content = { ...node.content, pane: { ...pane, header: { ...pane.header, height: m.head - CONTENT } } }
  }

  if (node.id === LEFT_GUTTER) {
    next.hidden = !sidebarHidden
  }

  if (node.children) {
    next.children = node.children.map((c) => resize(c, m, sidebarHidden))
  }

  return next
}

export const fitLayout = (layout: LayoutNode | null | undefined, m: Metrics): LayoutNode | null => {
  if (!layout?.children) return null

  const next = {
    ...resize(layout, m, Boolean(findNode(layout, "sidebar")?.hidden)),
    traffic_lights: m.lights,
    terminal_padding: [CONTENT, CONTENT],
  }

  return JSON.stringify(next) === JSON.stringify(layout) ? null : next
}
