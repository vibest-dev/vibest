import { h_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { META } from "./text-size.ts"
import { destructiveColor, type Theme } from "./theme-colors.ts"

export const lineCounts = (t: Theme, el: Element, add: number, del: number): Element =>
  el
    .when(add > 0, (row) => row.child(div().flex_none().text_size(META).text_color(t.done).child(`+${add}`)))
    .when(del > 0, (row) =>
      row.child(div().flex_none().text_size(META).text_color(destructiveColor(t)).child(`−${del}`)),
    )

export const fileLine = (
  t: Theme,
  row: Element,
  path: string,
  add: number,
  del: number,
  mark: Element | null = null,
): Element => {
  const at = path.lastIndexOf("/") + 1

  const words = h_flex()
    .flex_1()
    .min_w(0)
    .child(div().min_w(0).text_color(t.dim).truncate().text_ellipsis_start().child(path.slice(0, at)))
    .child(div().flex_shrink_0().max_w_full().truncate().text_color(t.foreground).child(path.slice(at)))

  return lineCounts(
    t,
    row.child(words).when(mark !== null, (el) => el.child(mark!)),
    add,
    del,
  )
}
