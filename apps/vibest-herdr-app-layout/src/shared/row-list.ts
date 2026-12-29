import { Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base"
import { type Context, div, type Element, type FocusHandle, type KeyEvent } from "gpui-kit"

import { RowSelection } from "./row-selection.ts"
import type { Theme } from "./theme-colors.ts"

interface Rows<Row> {
  readonly id: string
  readonly label: string
  readonly rows: readonly Row[]
  readonly height: number
  readonly draw: (row: Row) => Element
  readonly isOpen?: (row: Row) => boolean
  readonly activate: (row: Row, cx: Context, doubleClick: boolean) => void
  readonly menu?: (row: Row) => void
  readonly marked?: boolean
}

export class RowList<Row> {
  private readonly scroll = VirtualListScrollHandle.new()
  private readonly selection: RowSelection<Row>
  private clicks = 0

  constructor(
    private readonly handle: FocusHandle,
    keyOf: (row: Row) => string,
    takes?: (row: Row) => boolean,
  ) {
    this.selection = new RowSelection(keyOf, takes)
  }

  get row(): Row | undefined {
    return this.selection.row
  }

  restart(): void {
    this.selection.restart()
  }

  get focused(): boolean {
    return this.handle.is_focused()
  }

  close(): void {
    this.handle.release()
    this.scroll.release()
  }

  onKeyDown(e: KeyEvent, activate: Rows<Row>["activate"], cx: Context): void {
    const { selection } = this
    const { row } = selection

    if (row === undefined || !["up", "down", "enter"].includes(e.keystroke)) return

    cx.stop_propagation()

    if (e.key === "enter") activate(row, cx, false)
    else selection.select(selection.index + (e.key === "down" ? 1 : -1))

    this.scroll.scroll_to_item(selection.index)
    cx.notify()
  }

  view(t: Theme, { id, label, rows, height, draw, isOpen, activate, menu, marked }: Rows<Row>): Element {
    const { selection } = this
    const fresh = selection.rows.length === 0 && rows.length > 0

    selection.follow(rows)

    if (fresh) this.scroll.scroll_to_item(0)

    const selected = marked || this.focused ? selection.row : undefined

    return div()
      .id(`${id}-rows`)
      .role("list_box")
      .accessibility_label(label)
      .track_focus(this.handle)
      .tab_index(0)
      .on_key_down((e, cx) => this.onKeyDown(e, activate, cx))
      .on_mouse_down("left", (e) => {
        this.clicks = e.click_count
      })
      .relative()
      .flex_1()
      .min_h(0)
      .child(
        v_virtual_list(
          id,
          rows.length,
          height,
          (index) => selection.keyOf(rows[index]!),
          ({ start, end }) =>
            rows.slice(start, end).map((row) =>
              draw(row)
                .map((el) =>
                  !selection.takes(row)
                    ? el
                    : isOpen?.(row)
                      ? el.bg(t.selected)
                      : el.when(row === selected, (on) => on.bg(t.hover)).hover((s) => s.bg(t.hover)),
                )
                .role("list_box_option")
                .aria_selected(row === selected)
                .when(row === selected, (el) => el.aria_active_descendant()),
            ),
        )
          .size_full()
          .track_scroll(this.scroll)
          .on_item_click((key, cx) => {
            const row = selection.pick(key)

            if (row === undefined) return
            this.handle.focus()
            activate(row, cx, this.clicks === 2)
            cx.notify()
          })
          .when(menu !== undefined, (el) =>
            el.on_item_secondary_click((key, _e, cx) => {
              const row = selection.pick(key)

              if (row === undefined) return
              cx.stop_propagation()
              menu!(row)
            }),
          ),
      )
      .child(Scrollbar.vertical(id).absolute().inset_0())
  }
}
