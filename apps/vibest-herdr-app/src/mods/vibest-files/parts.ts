import { h_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"

import { tint } from "../../shared/file-badge.ts"
import { fileName } from "../../shared/file-view.ts"
import { ICON, SMALL_ICON } from "../../shared/icon-button.ts"
import { SMALL } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { RADIUS } from "../../shared/tokens.ts"

const PREVIEW_DIR = "cache/vibest-file-preview"

export const dirOf = (relPath: string): string => {
  const slash = relPath.lastIndexOf("/")

  return slash > 0 ? relPath.slice(0, slash) : ""
}

export const relativeToRoot = (filePath: string, cwd: string | null): string | null => {
  if (!cwd) return null

  const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

  return filePath.startsWith(`${root}/`) ? filePath.slice(root.length + 1) : null
}

export const rootLabelOf = (cwd: string | null): string => {
  if (!cwd) return "Files"

  const clean = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

  return clean.split("/").filter(Boolean).pop() ?? clean
}

export const markColor = (t: Theme, mark: string): Color =>
  mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : (t.ansi3 ?? t.blocked)

export const previewCachePath = (filePath: string): string => {
  const ext = (filePath.split(".").pop() ?? "img").toLowerCase().replace(/[^a-z0-9]/g, "")
  const safe = filePath.replaceAll(/[^A-Za-z0-9]+/g, "_").slice(-80)

  return `${PREVIEW_DIR}/${safe}.${ext || "img"}`
}

export const toolbarIconButton = (
  t: Theme,
  id: string,
  iconPath: string,
  tip: string,
  options: {
    readonly accent?: boolean
    readonly onClick: (cx: Context) => void
  },
): Element => {
  const accent = Boolean(options.accent)
  const accentColor = t.accent ?? t.ansi4

  return h_flex()
    .id(id)
    .size(26)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .tooltip(tip)
    .when(accent, (el) =>
      el
        .bg(tint(accentColor, "1f"))
        .text_color(accentColor)
        .hover((s) => s.bg(tint(accentColor, "33"))),
    )
    .when(!accent, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .on_click((_e, cx) => options.onClick(cx))
    .child(svg(iconPath).size(ICON).flex_none())
}

export const pathColumns = (t: Theme, rel: string, parent: string): Element[] => [
  div()
    .map((el) => (parent === "" ? el.flex_1() : el.flex_initial()))
    .min_w(0)
    .truncate()
    .text_color(t.foreground)
    .child(fileName(rel)),
  ...(parent === "" ? [] : [div().flex_1().min_w(0).truncate().text_size(SMALL()).text_color(t.dim).child(parent)]),
]

export const treeToolButton = (
  t: Theme,
  id: string,
  iconPath: string,
  tip: string,
  onClick: (cx: Context) => void,
): Element =>
  h_flex()
    .id(id)
    .size(26)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(RADIUS)
    .border(1)
    .border_color(t.border)
    .bg(t.hover)
    .text_color(t.muted)
    .hover((s) => s.bg(t.selected).text_color(t.foreground))
    .cursor_pointer()
    .tooltip(tip)
    .on_click((_e, cx) => onClick(cx))
    .child(svg(iconPath).size(SMALL_ICON).flex_none())
