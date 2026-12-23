import { Text } from "@vibest/schema/text"
import { libraryRoots } from "@vibest/state/file-meta"
import {
  fileSize,
  folderKey,
  type LibraryColumn,
  libraryEntries,
  type LibraryEntry,
  libraryRows,
  type LibrarySort,
  modifiedDate,
  recentFiles,
  sortBy,
} from "@vibest/state/library"
import { markdownDocument } from "@vibest/state/markdown"
import { LOADING, type ProjectBundle } from "@vibest/state/panel-data"
import { fileName } from "@vibest/state/panel-file"
import type { ProjectMember } from "@vibest/state/project-groups"
import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg } from "gpui-kit"
import { exec, readTextFile } from "herdr"

import { button } from "../../shared/controls.ts"
import { fileBadge } from "../../shared/file-badge.ts"
import { isMarkdown } from "../../shared/file-editor.ts"
import { icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { showPanelFile } from "../../shared/panel-tabs.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CARD_INSET_X, panelDivider, RADIUS } from "../../shared/tokens.ts"
import { noProject, paneText } from "./panel-parts.ts"

const listLibrary = `set -e
[ -e "$1" ] || exit 0
cd "$1"
shift
for path do
  if [ -e "$path" ]; then
    if [ "$(uname)" = Darwin ]; then
      find "$path" -type d -exec stat -f 'd %z %m %N' {} + -o -type f -exec stat -f 'f %z %m %N' {} +
    else
      find "$path" -type d -exec stat -c 'd %s %Y %n' {} + -o -type f -exec stat -c 'f %s %Y %n' {} +
    fi
  fi
done`

interface Location {
  readonly directory: string
  readonly on: string | null
}

const thumbnails = async (where: Location, entries: readonly LibraryEntry[]) => {
  const previews = new Map<string, string>()
  await Promise.all(
    recentFiles(entries).map(async (entry) => {
      if (!isMarkdown(entry.path) || entry.size > 1024 * 1024) return
      const text = await readTextFile(where.directory + "/" + entry.path, { on: where.on }).catch((): null => null)

      if (text) {
        const { title, body } = markdownDocument(text)
        previews.set(entry.path, title || Text.cut(body.trim(), 120))
      }
    }),
  )

  return previews
}

const metadata = (t: Theme, size: string | Element, date: string | Element): Element =>
  h_flex()
    .flex_none()
    .text_size(META)
    .text_color(t.muted)
    .child(div().w(76).child(size))
    .child(div().w(80).text_right().child(date))

export class Library {
  where?: Location
  entries: LibraryEntry[] = []
  previews = new Map<string, string>()
  sort: LibrarySort = { column: "name", descending: false }
  message = ""

  follow(directory: string | undefined, on: string | null | undefined, cx: AsyncContext): void {
    if (!directory || on === undefined) {
      this.where = undefined

      return
    }

    if (this.where?.directory === directory && this.where.on === on) return
    const where = { directory, on }
    this.where = where
    this.entries = []
    this.previews.clear()
    this.message = LOADING
    cx.spawn(async (task) => {
      try {
        const r = await exec("sh", ["-c", listLibrary, "library", directory, ...libraryRoots], { on })

        if (r.code !== 0) throw new Error("Couldn't read the project folder")
        const entries = libraryEntries(r.stdout)

        if (this.where !== where) return
        this.entries = entries
        this.message = entries.length === 0 ? "No project files yet." : ""
        task.notify()
        const previews = await thumbnails(where, entries)

        if (this.where === where) this.previews = previews
      } catch {
        if (this.where === where) this.message = "Couldn't read the project folder"
      }

      task.notify()
    })
  }

  heading(column: LibraryColumn, label: string): Element {
    const active = this.sort.column === column
    const arrow = this.sort.descending ? " ↓" : " ↑"

    return button("library-" + column, "Sort by", label)
      .selected(active)
      .when(column === "name", (el) => el.flex_1().min_w(0))
      .cursor_pointer()
      .on_click((_e, cx) => {
        this.sort = sortBy(this.sort, column)
        cx.notify()
      })
      .child(label + (active ? arrow : ""))
  }

  card(t: Theme, entry: LibraryEntry, open: (path: string) => void): Element {
    const name = fileName(entry.path)
    const preview = this.previews.get(entry.path)
    const kind = isMarkdown(name) ? "Markdown" : name.split(".").pop()?.toUpperCase()

    return button("recent-" + entry.path, "Open recent", entry.path)
      .v_flex()
      .items_stretch()
      .w(168)
      .flex_none()
      .gap(6)
      .cursor_pointer()
      .tooltip(entry.path)
      .on_click(() => open(entry.path))
      .child(
        v_flex()
          .h(144)
          .p(10)
          .rounded(RADIUS)
          .bg(t.hover)
          .hover((s) => s.bg(t.border))
          .overflow_hidden()
          .child(
            v_flex()
              .size_full()
              .p(10)
              .bg(t.background)
              .rounded(RADIUS)
              .overflow_hidden()
              .text_size(META)
              .when(preview !== undefined, (el) => el.child(preview ?? ""))
              .when(!preview, (el) => el.justify_center().items_center().child(fileBadge(t, name))),
          ),
      )
      .child(div().truncate().child(name))
      .child(
        div()
          .text_color(t.muted)
          .text_size(META)
          .truncate()
          .child(kind + " · " + modifiedDate(entry.modified)),
      )
  }

  body(
    t: Theme,
    label: string | undefined,
    member: ProjectMember | null,
    bundle: ProjectBundle | null,
    flipped: ReadonlySet<string>,
    toggle: (key: string, cx: Context) => void,
  ): Element {
    if (!member) return noProject(t)
    const where = this.where

    if (!where)
      return paneText(t, member.machine === undefined || bundle?.loadFailed ? "Project folder unavailable" : LOADING)
    const project = { directory: where.directory, label: label ?? "Project" }
    const open = (path: string) => showPanelFile({ path: where.directory + "/" + path, on: where.on, project })
    const rows = libraryRows(this.entries, flipped, this.sort)
    const recent = recentFiles(this.entries)

    return v_flex()
      .id("library")
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .p(CARD_INSET_X)
      .gap(12)
      .text_size(BODY)
      .text_color(t.foreground)
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .child(div().flex_1().font_semibold().child("Recent files"))
          .child(
            iconButton(t, "library-refresh", "mods/vibest-agents/refresh-cw.svg", "Refresh library", (cx) => {
              this.where = undefined
              cx.notify()
            }).tooltip("Refresh library"),
          ),
      )
      .when(this.message !== "", (el) => el.child(paneText(t, this.message)))
      .when(recent.length > 0, (el) =>
        el.child(
          h_flex()
            .id("library-recent")
            .w_full()
            .flex_none()
            .gap(12)
            .overflow_x_scroll()
            .pb(8)
            .children(recent.map((e) => this.card(t, e, open))),
        ),
      )
      .when(rows.length > 0, (el) =>
        el.child(
          v_flex()
            .flex_none()
            .child(
              h_flex()
                .h(36)
                .px(10)
                .items_center()
                .bg(t.hover)
                .rounded(RADIUS)
                .map((row) => panelDivider(t, row))
                .child(this.heading("name", "Name"))
                .child(metadata(t, this.heading("size", "Size"), this.heading("modified", "Modified"))),
            )
            .children(
              rows.map((entry) => {
                const key = folderKey(entry.path)
                const expanded = flipped.has(key)
                const depth = entry.path.split("/").length - 1

                return button(key, entry.dir ? (expanded ? "Collapse" : "Expand") : "Open", entry.path)
                  .h(40)
                  .flex_none()
                  .pl(10 + depth * 16)
                  .pr(10)
                  .gap(6)
                  .items_center()
                  .rounded(RADIUS)
                  .hover((s) => s.bg(t.hover))
                  .cursor_pointer()
                  .tooltip(entry.path)
                  .on_click((_e, cx) => (entry.dir ? toggle(key, cx) : open(entry.path)))
                  .when(entry.dir, (row) =>
                    row
                      .child(
                        svg(icon(expanded ? "chevron-down" : "chevron-right"))
                          .size(INLINE_ICON)
                          .text_color(t.dim),
                      )
                      .child(svg(icon("folder")).size(INLINE_ICON).text_color(t.muted)),
                  )
                  .when(!entry.dir, (row) => row.child(fileBadge(t, entry.path, true)))
                  .child(div().flex_1().min_w(0).truncate().child(fileName(entry.path)))
                  .child(metadata(t, entry.dir ? "" : fileSize(entry.size), modifiedDate(entry.modified)))
              }),
            ),
        ),
      )
  }
}
