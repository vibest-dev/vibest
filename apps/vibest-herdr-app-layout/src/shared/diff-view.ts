import type { Diff, DiffRow } from "@vibest/state/changes"
import { h_flex, Scrollbar, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, list } from "gpui-kit"

import { button, readableLine } from "./controls.ts"
import { monoFont, terminalFontSize } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { CLEAR, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS } from "./tokens.ts"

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

export interface LineMarks {
  readonly marked: number | null
  readonly notes: ReadonlyMap<number, readonly string[]>
}

export interface DiffLines extends LineMarks {
  readonly press: (index: number, cx: Context) => void
}

const diffRow = (t: Theme, row: DiffRow, numbers: number, marked = false): Element => {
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

  const tint = marked ? t.selected : (TINTS[row.kind]?.(t) ?? CLEAR)

  return h_flex()
    .w_full()
    .items_start()
    .gap(GUTTER_GAP)
    .pr(INLINE_GAP)
    .line_height(LINE_HEIGHT)
    .bg(tint)
    .child(lineNumber(t, row.before, numbers))
    .child(lineNumber(t, row.after, numbers))
    .child(wrappedLine(row))
}

const note = (t: Theme, text: string, inset: number): Element =>
  div()
    .ml(inset)
    .mr(INLINE_GAP)
    .my(INLINE_GAP_TIGHT)
    .px(CONTROL_INSET_X)
    .py(INLINE_GAP_TIGHT)
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .bg(t.raised)
    .child(
      button("note", text)
        .role("label")
        .tab_stop(false)
        .w_full()
        .min_w(0)
        .child(div().flex_1().min_w(0).whitespace_normal().child(text)),
    )

export const diffView = (t: Theme, id: string, diff: Diff, lines?: DiffLines): Element => {
  const size = terminalFontSize()
  const numbers = Math.ceil(diff.digits * size * DIGIT_WIDTH) + 2

  const line = (index: number, { marked, notes }: LineMarks): Element => {
    const row = diff.rows[index]!
    const drawn = diffRow(t, row, numbers, marked === index)

    if (row.before === undefined && row.after === undefined) return drawn

    return v_flex()
      .w_full()
      .cursor_pointer()
      .child(drawn.id("row").hover((s) => s.bg(t.hover)))
      .children((notes.get(index) ?? []).map((text) => note(t, text, numbers * 2 + GUTTER_GAP * 2)))
  }

  const rows = list(id, diff.rows.length, String, (index) =>
    lines ? line(index, lines) : diffRow(t, diff.rows[index]!, numbers),
  ).size_full()

  return div()
    .flex_1()
    .min_h(0)
    .w_full()
    .relative()
    .font_family(monoFont())
    .text_size(size)
    .child(lines ? rows.on_item_click((key, cx) => lines.press(Number(key), cx)) : rows)
    .child(Scrollbar.vertical(id).absolute().inset_0())
}
