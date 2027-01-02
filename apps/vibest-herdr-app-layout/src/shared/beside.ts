import { h_resizable, resizable_panel } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { LIST_MAX, LIST_MIN, listBounds } from "./beside-bounds.ts"
import { iconButton } from "./icon-button.ts"
import type { Theme } from "./theme-colors.ts"

export {
  CONTENT_MIN,
  DOUBLE_MS,
  DOUBLE_SLOP,
  isNarrowList,
  LIBRARY_SIDE,
  LIST_DEFAULT,
  LIST_MAX,
  LIST_MIN,
  listBounds,
  NARROW_LIST,
  type Point2,
  RecentListOpen,
  WIDE_LIST_ROWS,
} from "./beside-bounds.ts"

export type PageEdge =
  | { readonly kind: "back"; readonly onBack: (cx: Context) => void }
  | {
      readonly kind: "toggle"
      readonly shown: boolean
      readonly onToggle: (cx: Context) => void
      readonly under?: (page: Element) => Element
    }

export const backButton = (t: Theme, id: string, onBack: (cx: Context) => void): Element =>
  iconButton(t, id, "chevron-left", "Back to the list", onBack).tooltip("Back to the list")

export const listToggleButton = (t: Theme, id: string, shown: boolean, onToggle: (cx: Context) => void): Element => {
  const label = shown ? "Hide list" : "Show list"

  return iconButton(t, id, shown ? "panel-right-shown" : "panel-right", label, onToggle, { on: shown }).tooltip(label)
}

export const besideLayout = (
  id: string,
  detail: Element,
  list: Element | null,
  room: number,
  wanted: number,
  onResize: (width: number, cx: Context) => void,
): Element => {
  if (list === null) return div().flex_1().min_h(0).size_full().child(detail)

  const { size, min, max } = listBounds(room, wanted)

  return h_resizable(id)
    .flex_1()
    .min_h(0)
    .on_resize((sizes, cx) => {
      const next = sizes[1]

      if (next !== undefined && next > 0) onResize(Math.max(LIST_MIN, Math.min(LIST_MAX, next)), cx)
    })
    .child(resizable_panel().child(detail))
    .child(resizable_panel().size(size).size_range(min, max).child(list))
}
