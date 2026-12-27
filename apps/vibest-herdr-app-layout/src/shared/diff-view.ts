import type { Diff, DiffRow } from "@vibest/state/changes"
import { h_flex, Scrollbar } from "gpui-base"
import { type Color, type Context, div, type Element, list } from "gpui-kit"

import { button, readableLine } from "./controls.ts"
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
    return readableLine("file", row.text)
      .w_full()
      .px(CONTROL_INSET_X)
      .line_height(LINE_HEIGHT)
      .bg(t.selected)
      .font_medium()
      .text_color(t.foreground)

  if (row.kind === "@")
    return readableLine("hunk", row.text)
      .w_full()
      .pl(numbers * 2 + GUTTER_GAP * 2)
      .line_height(LINE_HEIGHT)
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

export interface DiffLines {
  readonly marked: (index: number) => boolean
  readonly press: (index: number, extend: boolean, cx: Context) => void
}

const DRAG = 4
const pointer = { x: 0, y: 0, shift: false, dragged: false }

export const diffView = (t: Theme, id: string, diff: Diff, lines?: DiffLines): Element => {
  const size = terminalFontSize()
  const numbers = Math.ceil(diff.digits * size * DIGIT_WIDTH) + 2

  const draw = (index: number): Element => {
    const row = diff.rows[index]!
    const drawn = diffRow(t, row, numbers)

    if (!lines || (row.before === undefined && row.after === undefined)) return drawn

    return drawn
      .cursor_pointer()
      .when(lines.marked(index), (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
  }

  const rows = list(id, diff.rows.length, String, draw).size_full()

  return div()
    .flex_1()
    .min_h(0)
    .w_full()
    .relative()
    .font_family(monoFont())
    .text_size(size)
    .when(lines !== undefined, (el) =>
      el
        .on_mouse_down("left", ({ position, modifiers }) => {
          Object.assign(pointer, { x: position.x, y: position.y, shift: modifiers.shift, dragged: false })
        })
        .on_mouse_move(({ position, pressed_button }) => {
          if (pressed_button === "left" && Math.hypot(position.x - pointer.x, position.y - pointer.y) > DRAG)
            pointer.dragged = true
        }),
    )
    .child(
      lines
        ? rows.on_item_click((key, cx) => {
            if (!pointer.dragged) lines.press(Number(key), pointer.shift, cx)
          })
        : rows,
    )
    .child(Scrollbar.vertical(id).absolute().inset_0())
}
