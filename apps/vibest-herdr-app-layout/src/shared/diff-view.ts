import type { Diff, DiffRow } from "@vibest/state/changes"
import { h_flex, Scrollbar } from "gpui-base"
import { type Color, div, type Element, list } from "gpui-kit"

import { button, readable } from "./controls.ts"
import { monoFont, terminalFontSize } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { CONTROL_INSET_X, INLINE_GAP } from "./tokens.ts"

const LINE_HEIGHT = 1.8
const DIGIT_WIDTH = 0.64
const GUTTER_GAP = 10

const lineNumber = (t: Theme, value: number | undefined, width: number): Element =>
  div()
    .w(width)
    .flex_none()
    .text_right()
    .text_color(t.dim)
    .child(value === undefined ? "" : String(value))

const TINTS: Partial<Record<DiffRow["kind"], (t: Theme) => Color>> = {
  "+": (t) => `${t.ansi2}18`,
  "-": (t) => `${t.ansi1}18`,
}

const wrappedLine = (row: DiffRow): Element =>
  button("line", `${row.kind} ${row.text}`)
    .role("label")
    .tab_stop(false)
    .flex_1()
    .min_w(0)
    .line_height(LINE_HEIGHT)
    .child(div().flex_1().min_w(0).whitespace_normal().child(row.text))

const diffRow = (t: Theme, row: DiffRow, numbers: number): Element => {
  if (row.kind === "file")
    return readable("file", row.text)
      .w_full()
      .px(CONTROL_INSET_X)
      .line_height(LINE_HEIGHT)
      .truncate()
      .bg(t.selected)
      .font_medium()
      .text_color(t.foreground)

  if (row.kind === "@")
    return readable("hunk", row.text)
      .w_full()
      .pl(numbers * 2 + GUTTER_GAP * 2)
      .line_height(LINE_HEIGHT)
      .truncate()
      .bg(t.raised)
      .text_color(t.dim)

  const tint = TINTS[row.kind]

  return h_flex()
    .w_full()
    .items_start()
    .gap(GUTTER_GAP)
    .pr(INLINE_GAP)
    .line_height(LINE_HEIGHT)
    .when(tint !== undefined, (el) => el.bg(tint!(t)))
    .child(lineNumber(t, row.before, numbers))
    .child(lineNumber(t, row.after, numbers))
    .child(wrappedLine(row))
}

export const diffView = (t: Theme, id: string, diff: Diff): Element => {
  const size = terminalFontSize()
  const numbers = Math.ceil(diff.digits * size * DIGIT_WIDTH) + 2

  return div()
    .flex_1()
    .min_h(0)
    .w_full()
    .relative()
    .font_family(monoFont())
    .text_size(size)
    .child(list(id, diff.rows.length, String, (index) => diffRow(t, diff.rows[index]!, numbers)).size_full())
    .child(Scrollbar.vertical(id).absolute().inset_0())
}
