import { v_flex } from "gpui-base"
import { type AsyncContext, div, type Element, type FocusHandle, svg, View } from "gpui-kit"
import { closeOverlay, props, terminals, window } from "herdr"

import { iconPlace } from "../../shared/card.ts"
import { executeContextAction } from "../../shared/context-menu.ts"
import { icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { replacedMenu } from "../../shared/menu-overlay.ts"
import { menuHint, menuLabel, menuRow, menuSeparator, menuSurface } from "../../shared/menu.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import {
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

  runItem(item: ContextMenuItem | undefined): void {
    if (!item || item.kind !== "action" || item.disabled) return

    this.close()
    executeContextAction(item.action)
  }

  row(t: Theme, item: ContextMenuActionItem, index: number, hasIcons: boolean, subject?: string): Element {
    const enabled = !item.disabled
    const active = enabled && this.at === index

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
          .on_click(() => this.runItem(item)),
      )
      .when(hasIcons, (el) =>
        el.child(
          iconPlace(
            item.icon
              ? svg(icon(item.icon))
                  .size(INLINE_ICON)
                  .flex_none()
                  .text_color(!enabled ? t.dim : active ? t.foreground : t.muted)
              : div(),
          ),
        ),
      )
      .child(menuLabel(item.label))
      .when(Boolean(item.shortcut), (el) => el.child(menuHint(t, item.shortcut!)))
  }

  render(): Element {
    const t = themeColors()
    const props = this.menuProps()
    const items = menuItems(props)
    const hasIcons = items.some((item) => item.kind === "action" && Boolean(item.icon))

    if (replacedMenu(props.menu)) this.close()

    return menuSurface(t, v_flex().id("vibest-context-menu").w_full().h(contextMenuHeight(items)))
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
            ? menuSeparator(t, `context-sep-${idx}`)
            : this.row(t, item, idx, hasIcons, props.subject),
        ),
      )
  }
}
