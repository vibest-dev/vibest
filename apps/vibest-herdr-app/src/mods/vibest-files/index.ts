import { Editor, h_flex, h_resizable, resizable_panel, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg, View } from "gpui-kit"
import { checking, readTextFile } from "herdr"

import { editorState, isMarkdown, type Loaded, markdownView } from "../../shared/file-editor.ts"
import { type PanelFile, shownFile } from "../../shared/file-view.ts"
import { ICON, SMALL_ICON } from "../../shared/icon-button.ts"
import { COMPACT_ROW, PANE_INSET, PANE_TEXT_X, PANE_TEXT_Y, ROW_X, ROW_Y } from "../../shared/metrics.ts"
import { FILE_CHILD, panelShows, replaceFilesTab, showPanelFile } from "../../shared/panel-tabs.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { Folder } from "./folder.ts"
import { PER_FOLDER, TOTAL } from "./tree.ts"

const REFRESH_MS = 10_000

export default class Files extends View {
  folder: Folder
  key = ""
  loaded: Loaded = { state: null, markdown: null, message: "" }

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.folder = new Folder()

    if (checking()) return

    cx.timer.every(REFRESH_MS, (ticked) => {
      if (panelShows(FILE_CHILD)) this.folder.refresh(ticked)
    })
  }

  open(path: string, on: string | null): void {
    if (shownFile() === null) replaceFilesTab({ path, on })
    else showPanelFile({ path, on })
  }

  close(): void {
    this.loaded.state?.release()
  }

  follow(file: PanelFile | null, cx: Context): void {
    const key = file ? `${file.on ?? ""}:${file.path}` : ""

    if (key === this.key || checking()) return

    this.key = key
    this.loaded.state?.release()

    const loaded: Loaded = { state: null, markdown: null, message: "Loading file…" }

    this.loaded = loaded

    if (file === null) return

    cx.spawn(async (spawned) => {
      try {
        const text = await readTextFile(file.path, { on: file.on })

        if (this.loaded !== loaded) return

        if (text === null) loaded.message = "This file is no longer available"
        else if (text.includes("\0")) loaded.message = "Binary file · no text preview"
        else if (isMarkdown(file.path)) loaded.markdown = text
        else loaded.state = editorState(file.path, text)
      } catch {
        loaded.message = "Cannot preview this file (binary, too large, or unreadable)"
      } finally {
        spawned.notify()
      }
    })
  }

  rows(prefix: string, depth: number, out: Element[], t: Theme, shown: PanelFile | null): Element[] {
    if (out.length >= TOTAL || depth > 40) return out
    const folder = this.folder

    for (const entry of folder.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      const open = folder.open.has(path)
      const mark = folder.marks[`${folder.where.cwd}/${path}`]
      const full = `${folder.where.cwd}/${path}`
      const on = !entry.dir && shown?.path === full

      out.push(
        h_flex()
          .id(`file-${path}`)
          .h(COMPACT_ROW)
          .flex_none()
          .pl(ROW_X + depth * ICON)
          .pr(ROW_X)
          .gap(4)
          .items_center()
          .rounded(8)
          .cursor_pointer()
          .when(on, (el) => el.bg(t.hover))
          .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => (entry.dir ? folder.toggle(path, cx) : this.open(full, folder.where.on)))
          .child(
            h_flex()
              .size(ICON)
              .flex_none()
              .items_center()
              .justify_center()
              .when(entry.dir, (el) =>
                el.child(
                  svg(`mods/files/chevron-${open ? "down" : "right"}.svg`)
                    .size(SMALL_ICON)
                    .text_color(t.dim),
                ),
              ),
          )
          .child(
            svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`)
              .size(ICON)
              .flex_none()
              .text_color(t.muted),
          )
          .child(div().flex_1().min_w(0).truncate().child(entry.name))
          .when(Boolean(mark), (el) =>
            el.child(
              div()
                .text_size(SMALL())
                .text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked)
                .child(mark),
            ),
          ),
      )

      if (entry.dir && open) this.rows(path, depth + 1, out, t, shown)
    }

    return out
  }

  viewer(file: PanelFile | null, t: Theme): Element {
    if (file === null) {
      return v_flex()
        .size_full()
        .gap(8)
        .items_center()
        .justify_center()
        .text_color(t.dim)
        .child(svg("mods/files/file.svg").size(16))
        .child(div().text_size(TEXT()).child("Pick a file on the right"))
    }

    if (this.loaded.markdown !== null) {
      return markdownView(`file-${this.key}`, this.loaded.markdown, t.foreground)
    }

    if (this.loaded.state) return Editor.new(this.loaded.state).size_full()

    return div().size_full().px(PANE_TEXT_X).py(PANE_TEXT_Y).text_color(t.dim).child(this.loaded.message)
  }

  render(cx: Context): Element {
    const folder = this.folder

    if (!checking() && (folder.moved() || folder.stale(REFRESH_MS)) && panelShows(FILE_CHILD)) folder.refresh(cx)
    const t = themeColors()
    const file = shownFile()

    this.follow(file, cx)

    const empty = folder.error || (folder.loading ? "Loading files…" : folder.where.cwd ? "No files" : "No folder")

    const tree = v_flex()
      .id("files-tree")
      .size_full()
      .overflow_y_scrollbar()
      .p(PANE_INSET)
      .children(this.rows("", 0, [], t, file))
      .when(Boolean(folder.error) || !folder.entries.get("")?.length, (el) =>
        el.child(div().px(ROW_X).py(ROW_Y).text_size(TEXT()).text_color(t.dim).child(empty)),
      )
      .when(folder.limited, (el) =>
        el.child(
          div()
            .px(ROW_X)
            .py(ROW_Y)
            .text_size(TEXT())
            .text_color(t.dim)
            .child(`File list limited to ${PER_FOLDER} entries per folder and ${TOTAL.toLocaleString("en-US")} total`),
        ),
      )

    return v_flex()
      .id("files")
      .size_full()
      .min_h(0)
      .rounded(8)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .text_color(t.foreground)
      .text_size(TEXT())
      .child(
        h_resizable("vibest-files-body")
          .flex_1()
          .min_h(0)
          .child(resizable_panel().child(this.viewer(file, t)))
          .child(resizable_panel().size(160).size_range(120, 480).child(tree)),
      )
  }
}
