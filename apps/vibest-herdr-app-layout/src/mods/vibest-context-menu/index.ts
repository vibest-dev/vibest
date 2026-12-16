import { v_flex } from "gpui-base"
import { type AsyncContext, div, type Element, type FocusHandle, svg, View } from "gpui-kit"
import { closeOverlay, panes, props, terminals } from "herdr"

import { executeContextAction } from "../../shared/context-menu.ts"
import { button } from "../../shared/controls.ts"
import { icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { replacedMenu } from "../../shared/menu-overlay.ts"
import { isProjectTab } from "../../shared/project-space.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { RADIUS } from "../../shared/tokens.ts"
import {
  CONTEXT_ROW_H,
  type ContextMenuActionItem,
  type ContextMenuItem,
  contextMenuHeight,
  firstActionIndex,
  nextContextIndex,
  terminalContextItems,
} from "./menu-items.ts"

interface ContextMenuProps {
  readonly overlay?: string
  readonly menu?: string
  readonly items?: readonly ContextMenuItem[]
  readonly subject?: string
  readonly tab?: string
  readonly target?: { readonly pane?: string; readonly terminal?: string }
}

const terminalMenu = (target: ContextMenuProps["target"]): readonly ContextMenuItem[] => {
  const all = terminals()
  const term = all.find((t) => t.address === target?.terminal)

  if (!term) return []

  const parent = term.parent ? all.find((t) => t.address === term.parent) : undefined
  const tab = panes().find((p) => p.pane === target?.pane)?.tab ?? null

  return terminalContextItems({
    terminal: term.address,
    toProgram: term.labels?.["herdr.right-click"] === "program",
    parentName: parent ? parent.name || parent.address : null,
    spaceTabId: tab !== null && !isProjectTab(tab) ? tab : null,
  })
}

const menuItems = (p: ContextMenuProps): readonly ContextMenuItem[] =>
  p.items ?? (p.tab === "pane" ? terminalMenu(p.target) : [])

export default class VibestContextMenu extends View {
  handle!: FocusHandle
  at: number | null = null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.at = null
    this.handle = cx.focus_handle()
    this.handle.focus()
  }

  menuProps(): ContextMenuProps {
    const raw: ContextMenuProps | null | undefined = props()

    return raw ?? {}
  }

  close(): void {
    const overlay = this.menuProps().overlay

    if (overlay) closeOverlay(overlay)
  }

  runItem(item: ContextMenuItem | undefined): void {
    if (!item || item.kind !== "action") return

    this.close()
    executeContextAction(item.action)
  }

  row(t: Theme, item: ContextMenuActionItem, index: number, subject?: string): Element {
    const active = this.at === index
    const hoverBg = t.border.length === 7 ? (`${t.border}cc` as const) : t.border

    return button(`context-menu-${item.id}`, item.label, subject)
      .role("menu_item")
      .h(CONTEXT_ROW_H)
      .px(8)
      .gap(8)
      .rounded(RADIUS)
      .items_center()
      .flex_none()
      .text_color(t.foreground)
      .cursor_pointer()
      .when(active, (el) => el.bg(hoverBg))
      .hover((s) => s.bg(hoverBg))
      .on_hover((on, cx) => {
        if (on) {
          if (this.at === index) return

          this.at = index
          cx.notify()

          return
        }

        if (this.at !== index) return

        this.at = null
        cx.notify()
      })
      .on_click(() => this.runItem(item))
      .when(Boolean(item.icon), (el) =>
        el.child(
          svg(icon(item.icon!))
            .size(INLINE_ICON)
            .flex_none()
            .text_color(active ? t.foreground : t.muted),
        ),
      )
      .child(div().flex_1().min_w(0).truncate().child(item.label))
      .when(Boolean(item.shortcut), (el) =>
        el.child(div().flex_none().text_size(META).text_color(t.dim).child(item.shortcut!)),
      )
  }

  render(): Element {
    const t = themeColors()
    const props = this.menuProps()
    const items = menuItems(props)

    if (replacedMenu(props.menu)) this.close()

    return v_flex()
      .id("vibest-context-menu")
      .role("menu")
      .w_full()
      .h(contextMenuHeight(items))
      .bg(t.popover)
      .p(5)
      .text_size(BODY)
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return this.close()

        if (e.key === "enter") {
          const index = this.at ?? firstActionIndex(items)

          if (index !== null) this.runItem(items[index])

          return
        }

        if (e.key !== "down" && e.key !== "up") return

        this.at = nextContextIndex(items, this.at, e.key)
        cx.notify()
      })
      .children(
        items.map((item, idx) =>
          item.kind === "separator"
            ? div().id(`context-sep-${idx}`).h(1).mx(4).my(4).flex_none().bg(t.border)
            : this.row(t, item, idx, props.subject),
        ),
      )
  }
}
