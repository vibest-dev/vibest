import { v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { INLINE_GAP } from "../../shared/tokens.ts"

export const part = (t: Theme, label: string, body: Element): Element =>
  v_flex().gap(INLINE_GAP).child(div().text_size(META).font_semibold().text_color(t.dim).child(label)).child(body)
