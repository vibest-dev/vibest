import { h_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { BODY, META } from "./text-size.ts"
import { destructiveColor, type Theme } from "./theme-colors.ts"
import { INLINE_GAP } from "./tokens.ts"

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
  const slash = path.lastIndexOf("/")
  const name = slash >= 0 ? path.slice(slash + 1) : path
  const folder = slash > 0 ? path.slice(0, slash) : ""

  const words = h_flex()
    .flex_1()
    .min_w(0)
    .items_center()
    .gap(INLINE_GAP)
    .child(div().flex_initial().min_w(0).truncate().text_size(BODY).text_color(t.foreground).child(name))
    .when(folder !== "", (el) =>
      el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.muted).child(folder)),
    )
    .when(folder === "", (el) => el.child(div().flex_1().min_w(0)))

  return lineCounts(
    t,
    row.child(words).when(mark !== null, (el) => el.child(mark!)),
    add,
    del,
  )
}
