import { v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { META } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { INLINE_GAP } from "./tokens.ts"

export const part = (t: Theme, label: string, body: Element): Element =>
  v_flex().gap(INLINE_GAP).child(div().text_size(META).font_medium().text_color(t.muted).child(label)).child(body)
