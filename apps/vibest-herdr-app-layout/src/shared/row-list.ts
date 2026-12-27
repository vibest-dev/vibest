import { Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base"
import { type Context, div, type Element, type FocusHandle, type KeyEvent } from "gpui-kit"

import { button } from "./controls.ts"
import { RowSelection } from "./row-selection.ts"

interface Rows<Row> {
  readonly id: string
  readonly label: string
  readonly rows: readonly Row[]
  readonly height: number
  readonly name: (row: Row) => string
  readonly draw: (row: Row, selected: boolean) => Element
  readonly activate: (row: Row, cx: Context, doubleClick: boolean) => void
  readonly menu?: (row: Row) => void
}

export class RowList<Row> {
  private readonly scroll = VirtualListScrollHandle.new()
  private readonly selection: RowSelection<Row>
  private clicks = 0

  constructor(
    private readonly handle: FocusHandle,
    keyOf: (row: Row) => string,
  ) {
    this.selection = new RowSelection(keyOf)
  }

  get focused(): boolean {
    return this.handle.is_focused()
  }

  close(): void {
    this.handle.release()
    this.scroll.release()
  }

  private onKeyDown(e: KeyEvent, activate: Rows<Row>["activate"], cx: Context): void {
    const { selection } = this
    const { row } = selection

    if (row === undefined || !["up", "down", "enter"].includes(e.keystroke)) return

    cx.stop_propagation()

    if (e.key === "enter") activate(row, cx, false)
    else selection.select(selection.index + (e.key === "down" ? 1 : -1))

    this.scroll.scroll_to_item(selection.index)
    cx.notify()
  }

  view({ id, label, rows, height, name, draw, activate, menu }: Rows<Row>): Element {
    const { selection } = this

    selection.follow(rows)
    const selected = this.focused ? selection.row : undefined

    return div()
      .id(`${id}-rows`)
      .role("list_box")
      .accessibility_label(label)
      .track_focus(this.handle)
      .tab_index(0)
      .on_key_down((e, cx) => this.onKeyDown(e, activate, cx))
      .on_mouse_down("left", (e) => {
        this.clicks = e.click_count
        this.handle.focus()
      })
      .on_mouse_down("right", () => this.handle.focus())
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
              draw(row, row === selected)
                .role("list_box_option")
                .aria_selected(row === selected)
                .when(row === selected, (el) => el.aria_active_descendant())
                .child(
                  button(`${selection.keyOf(row)}-name`, name(row))
                    .role("label")
                    .tab_stop(false)
                    .absolute()
                    .inset_0(),
                ),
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
