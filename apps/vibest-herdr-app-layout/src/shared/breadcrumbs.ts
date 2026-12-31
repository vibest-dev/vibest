import { breadcrumbMenus, libraryRoots } from "@vibest/state/file-meta"
import { type Entry, folderEntries } from "@vibest/state/file-tree"
import { fileName, type PanelFile } from "@vibest/state/panel-file"
import { h_flex, Popover, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"
import { exec } from "herdr"

import { iconPlace } from "./card.ts"
import { button } from "./controls.ts"
import { icon, INLINE_ICON } from "./icon-button.ts"
import { showPanelFile } from "./panel-tabs.ts"
import { BODY, META } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { INLINE_GAP_TIGHT, RADIUS, ROW_HEIGHT } from "./tokens.ts"
import { fileTile, thingTile, TILE_SM } from "./tool-tile.ts"

const LIST =
  'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"'

export const listDirectory = async (path: string, on: string | null): Promise<Entry[]> => {
  const r = await exec("sh", ["-c", LIST, "files", path], { on })

  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder")

  return folderEntries(r.stdout)
}

interface Menu {
  readonly trigger: string
  readonly path: string
  entries: Entry[]
  message: string
}

export class Breadcrumbs {
  menu: Menu | null = null

  browse(file: PanelFile, trigger: string, path: string, cx: Context): void {
    const menu: Menu = { trigger, path, entries: [], message: "Loading…" }
    this.menu = menu
    cx.notify()
    cx.spawn(async (task) => {
      try {
        const entries = await listDirectory(path, file.on)
        menu.entries = entries
          .filter((e) => path !== file.project?.directory || libraryRoots.includes(e.name))
          .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
        menu.message = menu.entries.length > 0 ? "" : "Empty folder"
      } catch {
        menu.message = "Can't read this folder"
      }

      task.notify()
    })
  }

  list(t: Theme, file: PanelFile, menu: Menu, root: string, openFile: (next: PanelFile) => void): Element {
    const { path, trigger } = menu

    return v_flex()
      .id("siblings-" + path)
      .w(300)
      .max_h(320)
      .overflow_y_scroll()
      .p(4)
      .rounded(RADIUS)
      .bg(t.popover)
      .shadow_lg()
      .text_size(BODY)
      .when(path !== root, (el) =>
        el.child(
          button("crumb-up", "Up one folder")
            .gap(8)
            .items_center()
            .h(28)
            .px(8)
            .rounded(RADIUS)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.browse(file, trigger, path.slice(0, path.lastIndexOf("/")) || "/", cx))
            .child(iconPlace(svg(icon("chevron-left")).size(INLINE_ICON)))
            .child(fileName(path)),
        ),
      )
      .when(menu.message !== "", (el) => el.child(div().p(8).text_color(t.muted).child(menu.message)))
      .children(
        menu.entries.map((entry) => {
          const full = (path === "/" ? "" : path) + "/" + entry.name

          return button("sibling-" + full, entry.name)
            .role("menu_item")
            .h(28)
            .flex_none()
            .gap(8)
            .px(8)
            .items_center()
            .rounded(RADIUS)
            .cursor_pointer()
            .when(full === trigger, (el) => el.bg(t.border))
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => {
              if (entry.dir) return this.browse(file, trigger, full, cx)
              this.menu = null
              openFile({ ...file, path: full })
              cx.notify()
            })
            .child(iconPlace(entry.dir ? thingTile("folder", TILE_SM) : fileTile(entry.name, TILE_SM)))
            .child(div().flex_1().min_w(0).truncate().child(entry.name))
        }),
      )
  }

  view(
    t: Theme,
    file: PanelFile,
    cwd: string | null,
    openFile: (next: PanelFile) => void = (next) => showPanelFile(next),
  ): Element {
    const crumbs = breadcrumbMenus(file, cwd)
    const root = crumbs[0]?.directory ?? "/"

    return h_flex()
      .id("file-breadcrumbs")
      .ml(-INLINE_GAP_TIGHT)
      .flex_1()
      .min_w(0)
      .items_center()
      .overflow_x_scroll()
      .children(
        crumbs.map(({ path, label, directory: parent, isFile }, index) => {
          const menu = this.menu?.trigger === path ? this.menu : null

          const change = (open: boolean, cx: Context) => {
            if (open) return this.browse(file, path, parent, cx)

            if (this.menu?.trigger === path) this.menu = null
            cx.notify()
          }

          const trigger = button("crumb-" + index, label)
            .h(ROW_HEIGHT)
            .px(INLINE_GAP_TIGHT)
            .items_center()
            .min_w(0)
            .rounded(RADIUS)
            .cursor_pointer()
            .tooltip(path)
            .text_size(isFile ? BODY : META)
            .text_color(isFile ? t.foreground : t.muted)
            .hover((s) => s.bg(t.hover))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => change(!menu, cx))
            .child(
              div()
                .flex_initial()
                .min_w(0)
                .max_w(isFile ? 176 : 106)
                .truncate()
                .child(label),
            )

          return h_flex()
            .flex_none()
            .items_center()
            .when(index > 0, (el) => el.child(svg(icon("chevron-right")).size(INLINE_ICON).text_color(t.muted)))
            .child(
              Popover.new("crumb-popup-" + index)
                .anchor("top_left")
                .open(menu !== null)
                .on_open_change(change)
                .trigger(trigger)
                .content(menu ? this.list(t, file, menu, root, openFile) : div()),
            )
        }),
      )
  }
}
