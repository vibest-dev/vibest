import { Text } from "@vibest/schema/text"
import {
  fileSize,
  folderKey,
  type LibraryColumn,
  type LibraryEntry,
  type LibrarySort,
  modifiedDate,
  sortBy,
} from "@vibest/state/library"
import { markdownDocument } from "@vibest/state/markdown"
import { LOADING, type ProjectBundle } from "@vibest/state/panel-data"
import { fileName } from "@vibest/state/panel-file"
import type { ProjectMember } from "@vibest/state/project-groups"
import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle } from "gpui-kit"
import { exec, readTextFile } from "herdr"

import { chevron, iconPlace } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button } from "../../shared/controls.ts"
import { fileBadge, fileGlyph } from "../../shared/file-badge.ts"
import { isMarkdown } from "../../shared/file-editor.ts"
import { iconButton } from "../../shared/icon-button.ts"
import { showPanelFile } from "../../shared/panel-tabs.ts"
import { RowList } from "../../shared/row-list.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CARD_INSET_X, CONTROL_INSET_X, INLINE_GAP, panelDivider, RADIUS } from "../../shared/tokens.ts"
import { LibraryFiles, type Location } from "./library-files.ts"
import { noProject, paneText } from "./panel-parts.ts"

const HEAD_HEIGHT = 36
const ROW_HEIGHT = 40
const LEAST_ROWS = 4

const thumbnails = async (where: Location, recent: readonly LibraryEntry[]) => {
  const previews = new Map<string, string>()
  await Promise.all(
    recent.map(async (entry) => {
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
  files?: LibraryFiles
  previews = new Map<string, string>()
  sort: LibrarySort = { column: "name", descending: false }
  readonly list: RowList<LibraryEntry>

  constructor(handle: FocusHandle) {
    this.list = new RowList(handle, (entry) => entry.path)
  }

  follow(
    directory: string | undefined,
    on: string | null | undefined,
    flipped: ReadonlySet<string>,
    cx: AsyncContext,
  ): void {
    if (!directory || on === undefined) {
      this.files = undefined

      return
    }

    if (this.files?.where.directory !== directory || this.files.where.on !== on) {
      this.files = new LibraryFiles(exec, { directory, on }, this.sort)
      this.previews.clear()
      this.showRecent(this.files, cx)
    }

    const files = this.files
    const read = files.follow(flipped)

    if (read) this.show(files, cx, read)
  }

  show(files: LibraryFiles, cx: AsyncContext, read: (task: AsyncContext) => Promise<void>): void {
    cx.spawn(async (task) => {
      await read(task).catch(() => {
        files.message = "Couldn't read the project folder"
      })
      task.notify()
    })
  }

  showRecent(files: LibraryFiles, cx: AsyncContext): void {
    this.show(files, cx, async (task) => {
      await files.readRecent()
      task.notify()
      const previews = await thumbnails(files.where, files.recent)

      if (this.files === files) this.previews = previews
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
        this.files?.sortBy(this.sort)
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

  row(t: Theme, entry: LibraryEntry, expanded: boolean): Element {
    const depth = entry.path.split("/").length - 1

    return h_flex()
      .id(folderKey(entry.path))
      .accessibility_label(controlName(entry.dir ? (expanded ? "Collapse" : "Expand") : "Open", entry.path))
      .w_full()
      .h(ROW_HEIGHT)
      .flex_none()
      .pl(CONTROL_INSET_X + depth * 16)
      .pr(CONTROL_INSET_X)
      .gap(INLINE_GAP)
      .items_center()
      .rounded(RADIUS)
      .cursor_pointer()
      .tooltip(entry.path)
      .when(entry.dir, (row) => row.child(iconPlace(chevron(expanded).text_color(t.dim))))
      .when(!entry.dir, (row) => row.child(fileGlyph(t, entry.path)))
      .child(div().flex_1().min_w(0).truncate().child(fileName(entry.path)))
      .child(metadata(t, entry.dir ? "" : fileSize(entry.size), modifiedDate(entry.modified)))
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
    const files = this.files

    if (!files)
      return paneText(t, member.machine === undefined || bundle?.loadFailed ? "Project folder unavailable" : LOADING)
    const { where } = files
    const project = { directory: where.directory, label: label ?? "Project" }
    const open = (path: string) => showPanelFile({ path: where.directory + "/" + path, on: where.on, project })
    const { rows, recent, message } = files

    return v_flex()
      .id("library")
      .flex_1()
      .min_h(0)
      .overflow_y_scroll()
      .p(CARD_INSET_X)
      .gap(12)
      .text_size(BODY)
      .text_color(t.foreground)
      .child(
        h_flex()
          .flex_none()
          .pl(CONTROL_INSET_X)
          .items_center()
          .gap(INLINE_GAP)
          .child(
            div()
              .flex_1()
              .text_size(META)
              .font_medium()
              .text_color(t.muted)
              .child(recent.length > 0 ? "Recent files" : ""),
          )
          .child(
            iconButton(t, "library-refresh", "refresh-cw", "Refresh library", (cx) => {
              this.files = undefined
              cx.notify()
            }).tooltip("Refresh library"),
          ),
      )
      .when(message !== "", (el) => el.child(paneText(t, message)))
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
            .flex_1()
            .min_h(HEAD_HEIGHT + LEAST_ROWS * ROW_HEIGHT)
            .child(
              h_flex()
                .h(HEAD_HEIGHT)
                .flex_none()
                .px(10)
                .items_center()
                .bg(t.hover)
                .rounded(RADIUS)
                .map((row) => panelDivider(t, row))
                .child(this.heading("name", "Name"))
                .child(metadata(t, this.heading("size", "Size"), this.heading("modified", "Modified"))),
            )
            .child(
              this.list.view(t, {
                id: "library-files",
                label: "Project files",
                rows,
                height: ROW_HEIGHT,
                draw: (entry) => this.row(t, entry, flipped.has(folderKey(entry.path))),
                activate: (entry, cx) => {
                  if (entry.dir) toggle(folderKey(entry.path), cx)
                  else open(entry.path)
                },
              }),
            ),
        ),
      )
  }
}
