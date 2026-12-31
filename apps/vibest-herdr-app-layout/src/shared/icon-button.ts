import { h_flex } from "gpui-base"
import { type Context, type Element, svg } from "gpui-kit"

import { button } from "./controls.ts"
import type { ActionIcon, ThingId } from "./icons.ts"
import { pressedColor, type Theme } from "./theme-colors.ts"
import { BUTTON_ICON_SM, BUTTON_ICON_XS, CARD_RADIUS, RADIUS } from "./tokens.ts"
import { thingTile, TILE_SM } from "./tool-tile.ts"

export const HIT_BOX = BUTTON_ICON_SM
export const INLINE_HIT_BOX = BUTTON_ICON_XS
export const CHROME_ICON = 16
export const INLINE_ICON = 14
export const BADGE_ICON = 12
export const EMPTY_STATE_ICON = 20

export const icon = (name: ActionIcon): string => `mods/vibest-sidebar/${name}.svg`

const HARNESS_SLOT = 20

export const harnessRowIcon = (id: ThingId, enabled: boolean, picture?: string): Element =>
  h_flex()
    .w(HARNESS_SLOT)
    .flex_none()
    .items_center()
    .justify_center()
    .child(thingTile(id, TILE_SM, picture).when(!enabled, (el) => el.opacity(0.45)))

const makeIconButton = (
  t: Theme,
  id: string,
  name: ActionIcon,
  label: string,
  action: (cx: Context) => void,
  size: number,
  radius: number,
  glyph: number,
  on: boolean,
): Element =>
  button(id, label)
    .size(size)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(radius)
    .when(on, (el) => el.bg(pressedColor(t)))
    .text_color(on ? t.foreground : t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      action(cx)
    })
    .child(svg(icon(name)).size(glyph))

export const iconButton = (
  t: Theme,
  id: string,
  name: ActionIcon,
  label: string,
  action: (cx: Context) => void,
  { on = false }: { readonly on?: boolean } = {},
): Element => makeIconButton(t, id, name, label, action, BUTTON_ICON_SM, CARD_RADIUS, CHROME_ICON, on)

export const inlineIconButton = (
  t: Theme,
  id: string,
  name: ActionIcon,
  label: string,
  action: (cx: Context) => void,
  { on = false }: { readonly on?: boolean } = {},
): Element => makeIconButton(t, id, name, label, action, BUTTON_ICON_XS, RADIUS, INLINE_ICON, on)
