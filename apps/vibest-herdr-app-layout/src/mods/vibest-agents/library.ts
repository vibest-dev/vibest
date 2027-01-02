import { Text } from "@vibest/schema/text"
import { relativeFilePath } from "@vibest/state/file-meta"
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
import { fileName, type PanelFile } from "@vibest/state/panel-file"
import type { ProjectMember } from "@vibest/state/project-groups"
import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, type MouseButtonEvent } from "gpui-kit"
import { exec, readTextFile } from "herdr"

import { besideLayout, isNarrowList, LIBRARY_SIDE, listBounds, WIDE_LIST_ROWS } from "../../shared/beside.ts"
import { chevron, iconPlace } from "../../shared/card.ts"
import { controlName } from "../../shared/control-name.ts"
import { button } from "../../shared/controls.ts"
import { type DocCommentContext, DocViewer } from "../../shared/doc-viewer.ts"
import { isMarkdown } from "../../shared/file-editor.ts"
import { CHROME_ICON, iconButton } from "../../shared/icon-button.ts"
import { listBackPanel, panelOpen, toggleListPanel, updatePanel } from "../../shared/panel-tabs.ts"
import { RowList } from "../../shared/row-list.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CARD_INSET_X, CONTROL_INSET_X, INLINE_GAP, panelDivider, RADIUS, raisedSurface } from "../../shared/tokens.ts"
import { fileTile, TILE_LG, TILE_SM } from "../../shared/tool-tile.ts"
import { libraryColumns, SIZE_COLUMN } from "./library-columns.ts"
import { LibraryFiles, type Location } from "./library-files.ts"
import { noProject, paneText } from "./panel-parts.ts"

const HEAD_HEIGHT = 28
const ROW_HEIGHT = 28
const LEAST_ROWS = 4

const thumbnails = async (where: Location, recent: readonly LibraryEntry[]) => {
  const previews = new Map<string, string>()
  await Promise.all(
    recent.map(async (entry) => {
      if (!isMarkdown(entry.path) || entry.size > 1024 * 1024) return
      const text = await readTextFile(where.directory + "/" + entry.path, { on: where.on }).catch((): null => null)

      if (text) {
        const { title, body } = markdownDocument(text)
        previews.set(entry.path, title || Text.cut(body.trim(), 280))
      }
    }),
  )

  return previews
}

const ROW_FIXED = 2 * CARD_INSET_X + 2 * CONTROL_INSET_X + CHROME_ICON + 2 * INLINE_GAP

type Columns = ReturnType<typeof libraryColumns>

const metadata = (t: Theme, size: string | Element | null, date: string | Element, dateWidth: number): Element =>
  h_flex()
    .flex_none()
    .text_size(META)
    .text_color(t.muted)
    .when(size !== null, (el) => el.child(div().w(SIZE_COLUMN).child(size!)))
    .child(div().w(dateWidth).text_right().child(date))

export class Library {
  files?: LibraryFiles
  previews = new Map<string, string>()
  sort: LibrarySort = { column: "name", descending: false }
  listWidth = LIBRARY_SIDE
  revealedPath: string | null = null
  readonly viewer = new DocViewer()
  readonly list: RowList<LibraryEntry>

  constructor(handle: FocusHandle) {
    this.list = new RowList(handle, (entry) => entry.path)
  }

  init(cx: AsyncContext, onFocus: (focused: boolean) => void): void {
    this.viewer.init(cx, onFocus)
  }

  close(): void {
    this.viewer.close()
    this.list.close()
  }

  get focused(): boolean {
    return this.list.focused || this.viewer.focused
  }

  follow(
    directory: string | undefined,
    on: string | null | undefined,
    flipped: ReadonlySet<string>,
    openDoc: PanelFile | null,
    panelKey: string,
    cx: AsyncContext,
    onFocus: (focused: boolean) => void,
  ): void {
    this.viewer.follow(directory ? openDoc : null, cx, {
      actionActive: directory !== undefined && openDoc !== null && panelOpen("agents"),
      onFocus,
    })

    if (!directory || on === undefined) {
      this.files = undefined
      this.revealedPath = null

      return
    }

    const nextOpenPath = openDoc?.path ?? null

    if (nextOpenPath !== this.revealedPath) {
      this.revealedPath = nextOpenPath

      if (openDoc !== null) {
        const rel = relativeFilePath(openDoc, null)

        if (rel && rel.includes("/")) {
          const segments = rel.split("/").slice(0, -1)
          const next = new Set(flipped)
          let changed = false
          let prefix = ""

          for (const segment of segments) {
            prefix = prefix ? `${prefix}/${segment}` : segment
            const key = folderKey(prefix)

            if (!next.has(key)) {
              next.add(key)
              changed = true
            }
          }

          if (changed) updatePanel({ flipped: [...next] }, panelKey)
        }
      }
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

  card(t: Theme, entry: LibraryEntry, open: (path: string, keep: boolean) => void): Element {
    const name = fileName(entry.path)
    const preview = this.previews.get(entry.path)
    const kind = isMarkdown(name) ? "Markdown" : name.split(".").pop()?.toUpperCase()

    return raisedSurface(
      t,
      button("recent-" + entry.path, "Open recent", entry.path)
        .v_flex()
        .items_stretch(),
    )
      .w(168)
      .flex_none()
      .p(CARD_INSET_X)
      .gap(INLINE_GAP)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(entry.path)
      .on_click((event) => open(entry.path, event.click_count === 2))
      .child(
        v_flex()
          .w_full()
          .h(144)
          .overflow_hidden()
          .when(preview !== undefined, (el) =>
            el.child(
              div()
                .w_full()
                .whitespace_normal()
                .text_size(META)
                .text_color(t.muted)
                .child(preview ?? ""),
            ),
          )
          .when(!preview, (el) => el.justify_center().items_center().child(fileTile(name, TILE_LG))),
      )
      .child(div().w_full().truncate().text_size(BODY).text_color(t.foreground).child(name))
      .child(
        div()
          .w_full()
          .text_color(t.muted)
          .text_size(META)
          .truncate()
          .child(`${kind} · ${modifiedDate(entry.modified)}`),
      )
  }

  row(t: Theme, entry: LibraryEntry, expanded: boolean, columns: Columns): Element {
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
      .when(entry.dir, (row) => row.child(iconPlace(chevron(expanded).text_color(t.muted))))
      .when(!entry.dir, (row) => row.child(iconPlace(fileTile(entry.path, TILE_SM))))
      .child(div().flex_1().min_w(0).truncate().child(fileName(entry.path)))
      .when(columns.date !== null, (row) =>
        row.child(
          metadata(
            t,
            columns.size ? (entry.dir ? "" : fileSize(entry.size)) : null,
            modifiedDate(entry.modified),
            columns.date!,
          ),
        ),
      )
  }

  private listPane(
    t: Theme,
    label: string | undefined,
    files: LibraryFiles,
    flipped: ReadonlySet<string>,
    toggle: (key: string, cx: Context) => void,
    small: boolean,
    room: number,
    openDoc: PanelFile | null,
    openFile: (file: PanelFile, keep: boolean) => void,
  ): Element {
    const { where } = files
    const project = { directory: where.directory, label: label ?? "Project" }

    const open = (path: string, keep: boolean) =>
      openFile({ path: where.directory + "/" + path, on: where.on, project }, keep)

    const { rows, recent, message } = files
    const openRel = openDoc ? relativeFilePath(openDoc, null) : null

    const columns = libraryColumns(rows, room, !small || room >= WIDE_LIST_ROWS, {
      body: BODY,
      meta: META,
      fixed: ROW_FIXED,
    })

    return v_flex()
      .id("library")
      .size_full()
      .min_h(0)
      .overflow_y_scroll()
      .px(CARD_INSET_X)
      .pb(CARD_INSET_X)
      .gap(12)
      .text_size(BODY)
      .text_color(t.foreground)
      .when(!small, (el) =>
        el.child(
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
        ),
      )
      .when(message !== "", (el) => el.child(paneText(t, message)))
      .when(!small && recent.length > 0, (el) =>
        el.child(
          h_flex()
            .id("library-recent")
            .w_full()
            .flex_none()
            .gap(INLINE_GAP)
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
                .px(INLINE_GAP)
                .items_center()
                .text_size(META)
                .font_medium()
                .text_color(t.muted)
                .rounded(RADIUS)
                .child(this.heading("name", "Name"))
                .when(columns.date !== null, (el) =>
                  el.child(
                    metadata(
                      t,
                      columns.size ? this.heading("size", "Size") : null,
                      this.heading("modified", "Modified"),
                      columns.date!,
                    ),
                  ),
                ),
            )
            .child(
              this.list.view(t, {
                id: "library-files",
                label: "Project files",
                rows,
                height: ROW_HEIGHT,
                isOpen: (entry) => !entry.dir && openRel !== null && entry.path === openRel,
                draw: (entry) => this.row(t, entry, flipped.has(folderKey(entry.path)), columns),
                activate: (entry, cx, doubleClick) => {
                  if (entry.dir) toggle(folderKey(entry.path), cx)
                  else open(entry.path, doubleClick)
                },
              }),
            ),
        ),
      )
  }

  body(
    t: Theme,
    label: string | undefined,
    member: ProjectMember | null,
    bundle: ProjectBundle | null,
    flipped: ReadonlySet<string>,
    toggle: (key: string, cx: Context) => void,
    options: {
      readonly openDoc: PanelFile | null
      readonly listShown: boolean
      readonly width: number
      readonly onFocus: (focused: boolean) => void
      readonly openFile: (file: PanelFile, keep: boolean) => void
      readonly onPress: (event: MouseButtonEvent, cx: Context) => boolean
      readonly comments: DocCommentContext
    },
  ): Element {
    if (!member) return noProject(t)

    const { openDoc, listShown, width, onFocus, openFile, onPress, comments } = options

    if (openDoc !== null) {
      const openSibling = (next: PanelFile) => openFile(next, false)

      if (isNarrowList(width)) {
        return this.viewer.render(
          t,
          openDoc,
          {
            kind: "back",
            onBack: (cx) => {
              listBackPanel("library")
              cx.notify()
            },
          },
          onFocus,
          onPress,
          comments,
          openSibling,
        )
      }

      const room = listBounds(width, this.listWidth).size

      const side =
        listShown && this.files
          ? this.listPane(t, label, this.files, flipped, toggle, true, room, openDoc, openFile)
          : listShown
            ? paneText(t, member.machine === undefined || bundle?.loadFailed ? "Project folder unavailable" : LOADING)
            : null

      const line = side === null ? null : panelDivider(t, div().size_full().min_h(0), "left").child(side)

      const under = (page: Element): Element =>
        besideLayout("library-beside", page, line, width, this.listWidth, (nextWidth, cx) => {
          this.listWidth = nextWidth
          cx.notify()
        })

      return this.viewer.render(
        t,
        openDoc,
        {
          kind: "toggle",
          shown: listShown,
          onToggle: (cx) => {
            toggleListPanel("library")
            cx.notify()
          },
          under,
        },
        onFocus,
        onPress,
        comments,
        openSibling,
      )
    }

    const files = this.files

    if (!files)
      return paneText(t, member.machine === undefined || bundle?.loadFailed ? "Project folder unavailable" : LOADING)

    return this.listPane(t, label, files, flipped, toggle, false, options.width, null, openFile)
  }
}
