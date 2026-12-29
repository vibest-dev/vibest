import { v_flex } from "gpui-base"
import { type AsyncContext, div, type Element, type FocusHandle, svg, View } from "gpui-kit"
import { closeOverlay, props, terminals, window } from "herdr"

import { iconPlace } from "../../shared/card.ts"
import { executeContextAction } from "../../shared/context-menu.ts"
import { icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { openMenu, replacedMenu } from "../../shared/menu-overlay.ts"
import { menuHint, menuLabel, menuRow, menuSeparator, menuSurface } from "../../shared/menu.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import {
  CONTEXT_MENU_WIDTH,
  type ContextMenuActionItem,
  type ContextMenuItem,
  type ContextMenuSubmenuItem,
  contextMenuHeight,
  firstActionIndex,
  nextContextIndex,
  terminalContextItems,
} from "./menu-items.ts"

const DOT_SIZE = 8

interface ParentMenuProps {
  readonly items: readonly ContextMenuItem[]
  readonly subject?: string
}

interface ContextMenuProps {
  readonly overlay?: string
  readonly menu?: string
  readonly items?: readonly ContextMenuItem[]
  readonly subject?: string
  readonly parent?: ParentMenuProps
  readonly tab?: string
  readonly target?: { readonly pane?: string; readonly terminal?: string }
}

const terminalMenu = (target: ContextMenuProps["target"]): readonly ContextMenuItem[] => {
  const all = terminals()
  const term = all.find((t) => t.address === target?.terminal)

  if (!term) return []

  const parent = term.parent ? all.find((t) => t.address === term.parent) : undefined

  return terminalContextItems({
    terminal: term.address,
    hasSelection: term.selection !== null,
    toProgram: term.labels?.["herdr.right-click"] === "program",
    parentName: parent ? parent.name || parent.address : null,
    isMac: window()?.platform === "macos",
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

  openSubmenu(item: ContextMenuSubmenuItem, items: readonly ContextMenuItem[], subject?: string): void {
    openMenu({
      mod: "vibest-context-menu",
      kind: "popup",
      width: CONTEXT_MENU_WIDTH,
      height: contextMenuHeight(item.items),
      at: "pointer",
      props: { items: item.items, subject, parent: { items, subject } },
    })
  }

  openParent(parent: ParentMenuProps): void {
    openMenu({
      mod: "vibest-context-menu",
      kind: "popup",
      width: CONTEXT_MENU_WIDTH,
      height: contextMenuHeight(parent.items),
      at: "pointer",
      props: { items: parent.items, subject: parent.subject },
    })
  }

  runItem(item: ContextMenuItem | undefined, items: readonly ContextMenuItem[], subject?: string): void {
    if (!item || item.kind === "separator") return

    if (item.kind === "submenu") return this.openSubmenu(item, items, subject)

    if (item.disabled) return

    this.close()
    executeContextAction(item.action)
  }

  row(
    t: Theme,
    item: ContextMenuActionItem | ContextMenuSubmenuItem,
    index: number,
    hasLead: boolean,
    items: readonly ContextMenuItem[],
    subject?: string,
  ): Element {
    const enabled = item.kind === "submenu" || !item.disabled
    const active = enabled && this.at === index
    const checked = item.kind === "action" && Boolean(item.checked)
    const shortcut = item.kind === "action" ? item.shortcut : undefined

    const lead = (): Element => {
      if (item.kind === "action" && item.dot) return div().size(DOT_SIZE).rounded_full().bg(item.dot)

      if (item.icon) {
        return svg(icon(item.icon))
          .size(INLINE_ICON)
          .flex_none()
          .text_color(!enabled ? t.dim : active ? t.foreground : t.muted)
      }

      return div()
    }

    return menuRow(t, `context-menu-${item.id}`, item.label, active, enabled, subject)
      .when(enabled, (el) =>
        el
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
          .on_click(() => this.runItem(item, items, subject)),
      )
      .when(hasLead, (el) => el.child(iconPlace(lead())))
      .child(menuLabel(item.label))
      .when(item.kind === "submenu", (el) =>
        el.child(iconPlace(svg(icon("chevron-right")).size(INLINE_ICON).flex_none().text_color(t.muted))),
      )
      .when(checked, (el) =>
        el.child(iconPlace(svg(icon("check")).size(INLINE_ICON).flex_none().text_color(t.foreground))),
      )
      .when(shortcut !== undefined, (el) => el.child(menuHint(t, shortcut ?? "")))
  }

  render(): Element {
    const t = themeColors()
    const props = this.menuProps()
    const items = menuItems(props)

    const hasLead = items.some(
      (item) => item.kind !== "separator" && Boolean(item.icon || (item.kind === "action" && item.dot)),
    )

    if (replacedMenu(props.menu)) this.close()

    return menuSurface(t, v_flex().id("vibest-context-menu").w_full().h(contextMenuHeight(items)))
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return this.close()

        if (e.key === "left" && props.parent) return this.openParent(props.parent)

        if (e.key === "right") {
          const current = this.at === null ? undefined : items[this.at]

          if (current?.kind === "submenu") this.openSubmenu(current, items, props.subject)

          return
        }

        if (e.key === "enter") {
          const index = this.at ?? firstActionIndex(items)

          if (index !== null) this.runItem(items[index], items, props.subject)

          return
        }

        if (e.key !== "down" && e.key !== "up") return

        this.at = nextContextIndex(items, this.at, e.key)
        cx.notify()
      })
      .children(
        items.map((item, idx) =>
          item.kind === "separator"
            ? menuSeparator(t, `context-sep-${idx}`)
            : this.row(t, item, idx, hasLead, items, props.subject),
        ),
      )
  }
}
