import { Text } from "@vibest/schema/text"
import { Editor, type EditorState, h_flex, h_resizable, Input, InputState, resizable_panel, v_flex } from "gpui-base"
import {
  type AsyncContext,
  type Color,
  type Context,
  div,
  type Element,
  type FocusHandle,
  image,
  svg,
  View,
} from "gpui-kit"
import { appHome, checking, exec, nextCommand, readTextFile } from "herdr"

import { consumeFilesAction, openFileToolbarContextMenu, openFileTreeContextMenu } from "../../shared/context-menu.ts"
import { button, readable } from "../../shared/controls.ts"
import { fileGlyph } from "../../shared/file-badge.ts"
import { editorState, isMarkdown, type Loaded, markdownView } from "../../shared/file-editor.ts"
import { dirtyFolderMarks, filterRepoFiles, isImageFile, isMutedTreeEntry } from "../../shared/file-meta.ts"
import { fileName, type PanelFile } from "../../shared/file-view.ts"
import { CHROME_ICON, EMPTY_STATE_ICON, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { markdownDocument } from "../../shared/markdown.ts"
import { PANE_INSET, PANE_TEXT_X, PANE_TEXT_Y, ROW_X, ROW_Y } from "../../shared/metrics.ts"
import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import { visibleFile } from "../../shared/panel-state.ts"
import {
  closeActivePanelTab,
  FILE_CHILD,
  panelShows,
  readPanel,
  updatePanel,
  showPanelFile,
  showPanelTab,
} from "../../shared/panel-tabs.ts"
import { BODY, META, terminalFont, terminalFontSize } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { panelDivider, RADIUS, RADIUS_SMALL } from "../../shared/tokens.ts"
import { Breadcrumbs } from "./breadcrumbs.ts"
import { Folder } from "./folder.ts"
import { PER_FOLDER, REPO_FILES_LIMIT, TOTAL } from "./tree.ts"

const REFRESH_MS = 10_000
const TOOLBAR_H = 44
const TREE_ROW_H = 29
const TREE_INDENT = 16
const FILTER_LIMIT = 80
const CHANGED_LIMIT = 60
const PREVIEW_DIR = "cache/vibest-file-preview"

const COPY_PREVIEW =
  'src=$1; dst=$2; [ -f "$src" ] || exit 1; mkdir -p "${dst%/*}"; cmp -s "$src" "$dst" || cp "$src" "$dst"'

const emptyLoaded = (message = ""): Loaded => ({
  state: null,
  markdown: null,
  rawText: null,
  imagePath: null,
  message,
})

const dirOf = (relPath: string): string => {
  const slash = relPath.lastIndexOf("/")

  return slash > 0 ? relPath.slice(0, slash) : ""
}

const relativeToRoot = (filePath: string, cwd: string | null): string | null => {
  if (!cwd) return null

  const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

  return filePath.startsWith(`${root}/`) ? filePath.slice(root.length + 1) : null
}

const rootLabelOf = (cwd: string | null): string => {
  if (!cwd) return "Files"

  const clean = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

  return clean.split("/").filter(Boolean).pop() ?? clean
}

const markColor = (t: Theme, mark: string): Color =>
  mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : (t.ansi3 ?? t.blocked)

const previewCachePath = (filePath: string): string => {
  const ext = (filePath.split(".").pop() ?? "img").toLowerCase().replace(/[^a-z0-9]/g, "")
  const safe = filePath.replaceAll(/[^A-Za-z0-9]+/g, "_").slice(-80)

  return `${PREVIEW_DIR}/${safe}.${ext || "img"}`
}

const tool = (t: Theme, id: string, name: string, label: string, click: (cx: Context) => void, on = false): Element =>
  iconButton(t, id, name, label, click, { on }).size(28).tooltip(label)

export default class Files extends View {
  folder: Folder
  handle: FocusHandle
  filterInput: InputState
  inputFocused = false
  editorFocused = false
  filter = ""
  searching = false
  crumbs = new Breadcrumbs()
  mdSource = false
  softWrap = true
  key = ""
  loaded: Loaded = emptyLoaded()

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.folder = new Folder()
    this.handle = cx.focus_handle()
    this.inputFocused = false
    this.editorFocused = false
    this.filter = ""
    this.mdSource = false
    this.softWrap = true
    this.key = ""
    this.loaded = emptyLoaded()

    this.filterInput = InputState.new({ placeholder: "Filter files…" })
    this.filterInput.on("focus", (_e, focused) => {
      this.inputFocused = true
      setPanelFocus("files", true)
      focused.notify()
    })
    this.filterInput.on("blur", (_e, blurred) => {
      this.inputFocused = false
      setPanelFocus("files", this.handle.is_focused() || this.editorFocused)
      blurred.notify()
    })
    this.filterInput.on("change", (_e, changed) => {
      this.filter = this.filterInput.value()
      changed.notify()
    })
    this.filterInput.on("submit", () => {
      const cwd = this.folder.where.cwd

      if (!cwd || this.filter.trim() === "") return

      const first = filterRepoFiles(this.folder.allFiles, this.filter, 1)[0]

      if (!first) return

      const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

      showPanelFile({ path: `${root}/${first}`, on: this.folder.where.on })
    })

    if (checking()) return

    cx.spawn(async () => {
      for (;;) {
        if ((await nextCommand()) === "focus") {
          this.handle.focus()
          setPanelFocus("files", true)
        }
      }
    })

    cx.timer.every(REFRESH_MS, (ticked) => {
      if (panelShows(FILE_CHILD)) this.folder.refresh(ticked)
    })
  }

  close(): void {
    this.inputFocused = false
    this.editorFocused = false
    setPanelFocus("files", false)
    this.loaded.state?.release()
    this.filterInput.release()
    this.handle.release()
  }

  attachEditor(state: EditorState): EditorState {
    state.on("focus", (_e, focused) => {
      this.editorFocused = true
      setPanelFocus("files", true)
      focused.notify()
    })
    state.on("blur", (_e, blurred) => {
      this.editorFocused = false
      setPanelFocus("files", this.handle.is_focused() || this.inputFocused)
      blurred.notify()
    })

    return state
  }

  setTreeOpen(open: boolean, cx: Context): void {
    updatePanel({ filesTreeOpen: open })
    cx.notify()
  }

  toggleMarkdownMode(file: PanelFile, cx: Context): void {
    this.mdSource = !this.mdSource
    updatePanel({ mdSource: this.mdSource })

    if (this.mdSource && this.loaded.state === null && this.loaded.rawText !== null) {
      this.loaded.state = this.attachEditor(
        editorState(file.path, this.loaded.rawText, {
          softWrap: this.softWrap,
          languageOverride: "markdown",
        }),
      )
    }

    cx.notify()
  }

  toggleSoftWrap(cx: Context): void {
    this.softWrap = !this.softWrap
    this.loaded.state?.set_soft_wrap(this.softWrap)
    cx.notify()
  }

  follow(file: PanelFile | null, cx: Context): void {
    const key = file ? `${file.on ?? ""}:${file.path}:${file.shownAt ?? ""}` : ""

    if (key === this.key || checking()) return

    this.key = key
    this.crumbs.menu = null
    this.editorFocused = false
    this.loaded.state?.release()

    if (file === null) {
      this.loaded = emptyLoaded()

      return
    }

    this.folder.reveal(file.path, cx)

    if (isImageFile(file.path)) {
      if (file.on !== null) {
        this.loaded = emptyLoaded("Remote image preview is not available")

        return
      }

      const loaded = emptyLoaded("Loading image…")

      this.loaded = loaded
      const relCache = previewCachePath(file.path)
      const dest = `${appHome()}/${relCache}`

      cx.spawn(async (spawned) => {
        try {
          const result = await exec("sh", ["-c", COPY_PREVIEW, "preview", file.path, dest])

          if (this.loaded !== loaded) return

          if (result.code === 0) {
            loaded.imagePath = relCache
            loaded.message = ""
          } else {
            loaded.message = "Unable to load image preview"
          }
        } catch {
          if (this.loaded === loaded) loaded.message = "Unable to load image preview"
        } finally {
          spawned.notify()
        }
      })

      return
    }

    const loaded = emptyLoaded("Loading file…")

    this.loaded = loaded

    cx.spawn(async (spawned) => {
      try {
        const text = await readTextFile(file.path, { on: file.on })

        if (this.loaded !== loaded) return

        if (text === null) {
          loaded.message = "This file is no longer available"
        } else if (text.includes("\0")) {
          loaded.message = "Binary file · no text preview"
        } else if (isMarkdown(file.path)) {
          loaded.rawText = text
          loaded.markdown = markdownDocument(text).body
          loaded.message = ""

          if (this.mdSource) {
            loaded.state = this.attachEditor(
              editorState(file.path, text, {
                softWrap: this.softWrap,
                languageOverride: "markdown",
              }),
            )
          }
        } else {
          loaded.rawText = text
          loaded.message = ""
          loaded.state = this.attachEditor(editorState(file.path, text, { softWrap: this.softWrap }))
        }
      } catch {
        if (this.loaded === loaded) loaded.message = "Cannot preview this file (binary, too large, or unreadable)"
      } finally {
        spawned.notify()
      }
    })
  }

  toolbar(file: PanelFile | null, treeVisible: boolean, t: Theme): Element {
    const folder = this.folder
    const isMd = file !== null && isMarkdown(file.path) && this.loaded.rawText !== null
    const hasEditor = this.loaded.state !== null && (!isMd || this.mdSource)
    const machine = file ? file.on : folder.where.on

    return h_flex()
      .id("files-toolbar")
      .h(TOOLBAR_H)
      .w_full()
      .flex_none()
      .px(10)
      .gap(4)
      .items_center()
      .bg(t.background)
      .map((el) => panelDivider(t, el))
      .child(
        file
          ? this.crumbs.view(t, file, folder.where.cwd)
          : h_flex()
              .flex_1()
              .min_w(0)
              .gap(6)
              .items_center()
              .child(svg(icon("folder")).size(CHROME_ICON).text_color(t.muted))
              .child(div().truncate().font_medium().child(rootLabelOf(folder.where.cwd))),
      )
      .when(machine !== null, (el) =>
        el.child(
          div()
            .max_w(80)
            .truncate()
            .text_size(META)
            .text_color(t.muted)
            .child(machine ?? ""),
        ),
      )
      .when(isMd, (el) =>
        el.child(
          h_flex()
            .flex_none()
            .items_center()
            .children(
              ["Preview", "Source"].map((label) => {
                const active = this.mdSource === (label === "Source")

                return button("files-md-" + label, label)
                  .selected(active)
                  .h(26)
                  .px(8)
                  .rounded_full()
                  .items_center()
                  .text_size(BODY)
                  .cursor_pointer()
                  .when(active, (row) => row.bg(t.border))
                  .when(!active, (row) => row.text_color(t.muted).hover((s) => s.bg(t.hover)))
                  .on_click((_e, cx) => {
                    if (file && !active) this.toggleMarkdownMode(file, cx)
                  })
                  .child(label)
              }),
            ),
        ),
      )
      .child(
        file
          ? tool(t, "files-more-actions", "mods/vibest-files/ellipsis.svg", "File actions", () =>
              openFileToolbarContextMenu({
                fullPath: file.path,
                relPath: relativeToRoot(file.path, file.project?.directory ?? folder.where.cwd),
                on: file.on,
                isMarkdown: isMd,
                mdSource: this.mdSource,
                hasEditor,
                softWrap: this.softWrap,
              }),
            )
          : tool(t, "files-show-changes", "git-compare", "Show changes", () => showPanelTab("changes")),
      )
      .child(
        tool(t, "files-search", "search", "Search files", (cx) => {
          this.setTreeOpen(true, cx)
          this.searching = true
          this.filterInput.focus()
        }),
      )
      .when(file !== null, (el) =>
        el.child(
          tool(
            t,
            "files-toggle-tree",
            "sidebar",
            treeVisible ? "Hide files" : "Show files",
            (cx) => this.setTreeOpen(!treeVisible, cx),
            treeVisible,
          ),
        ),
      )
  }

  rows(
    prefix: string,
    depth: number,
    out: Element[],
    t: Theme,
    shown: PanelFile | null,
    folderMarks: Readonly<Record<string, string>>,
  ): Element[] {
    if (out.length >= TOTAL || depth > 40) return out
    const folder = this.folder
    const cwd = folder.where.cwd ?? ""
    const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

    for (const entry of folder.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      const open = folder.open.has(path)
      const full = `${root}/${path}`
      const mark = folder.marks[full]
      const dirMark = entry.dir ? folderMarks[path] : undefined
      const on = !entry.dir && shown?.path === full && shown.on === folder.where.on
      const muted = !on && isMutedTreeEntry(entry.name)

      out.push(
        button(`file-${path}`, path)
          .selected(on)
          .h(TREE_ROW_H)
          .flex_none()
          .pl(10 + depth * TREE_INDENT)
          .pr(ROW_X)
          .gap(8)
          .items_center()
          .rounded(RADIUS)
          .cursor_pointer()
          .when(on, (el) => el.bg(t.border).text_color(t.foreground))
          .when(!on, (el) => el.text_color(muted ? t.dim : t.foreground).hover((s) => s.bg(t.hover)))
          .on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation()
            openFileTreeContextMenu({ fullPath: full, relPath: path, on: folder.where.on, isDir: entry.dir })
          })
          .on_click((event, cx) =>
            entry.dir
              ? folder.toggle(path, cx)
              : showPanelFile({ path: full, on: folder.where.on }, event.click_count === 2),
          )
          .child(
            entry.dir
              ? svg(icon(open ? "chevron-down" : "folder"))
                  .size(INLINE_ICON)
                  .flex_none()
                  .text_color(muted ? t.dim : t.muted)
              : fileGlyph(t, entry.name),
          )
          .child(div().flex_1().min_w(0).truncate().child(entry.name))
          .when(Boolean(mark), (el) =>
            el.child(
              div()
                .flex_none()
                .text_size(META)
                .font_semibold()
                .text_color(markColor(t, mark ?? ""))
                .child(mark ?? ""),
            ),
          )
          .when(!mark && Boolean(dirMark), (el) =>
            el.child(
              div()
                .size(6)
                .flex_none()
                .rounded_full()
                .bg(markColor(t, dirMark ?? "")),
            ),
          ),
      )

      if (entry.dir && open) this.rows(path, depth + 1, out, t, shown, folderMarks)
    }

    return out
  }

  filteredRows(t: Theme, shown: PanelFile | null): Element[] {
    const folder = this.folder
    const cwd = folder.where.cwd ?? ""
    const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

    const { shown: matches, more } = Text.cap(
      filterRepoFiles(folder.allFiles, this.filter, FILTER_LIMIT + 1),
      FILTER_LIMIT,
    )

    const notes = [
      ...(more > 0 ? [`Showing the first ${FILTER_LIMIT} matches; type more to narrow them`] : []),
      ...(folder.allFilesMore > 0
        ? [`Search covers the first ${REPO_FILES_LIMIT.toLocaleString("en-US")} files of this folder`]
        : []),
    ].map((note) => div().px(ROW_X).py(ROW_Y).text_size(META).text_color(t.dim).child(note))

    if (folder.allFilesLoading && folder.allFiles.length === 0) {
      return [div().px(ROW_X).py(ROW_Y).text_size(META).text_color(t.dim).child("Indexing files…")]
    }

    if (matches.length === 0) {
      return [
        readable("files-no-match", "No matching files").px(ROW_X).py(ROW_Y).text_size(META).text_color(t.dim),
        ...notes,
      ]
    }

    const rows = matches.map((relPath) => {
      const full = `${root}/${relPath}`
      const parent = dirOf(relPath)
      const mark = folder.marks[full]
      const on = shown?.path === full && shown.on === folder.where.on

      return button(`filter-${relPath}`, relPath)
        .selected(on)
        .h(TREE_ROW_H)
        .flex_none()
        .px(ROW_X)
        .gap(6)
        .items_center()
        .rounded(RADIUS)
        .cursor_pointer()
        .tooltip(relPath)
        .when(on, (el) => el.bg(t.border).text_color(t.foreground))
        .when(!on, (el) => el.text_color(t.foreground).hover((s) => s.bg(t.hover)))
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation()
          openFileTreeContextMenu({ fullPath: full, relPath, on: folder.where.on, isDir: false })
        })
        .on_click((event) => showPanelFile({ path: full, on: folder.where.on }, event.click_count === 2))
        .child(fileGlyph(t, relPath))
        .child(div().flex_none().child(fileName(relPath)))
        .when(parent !== "", (el) =>
          el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.dim).child(parent)),
        )
        .when(parent === "", (el) => el.child(div().flex_1().min_w(0)))
        .when(Boolean(mark), (el) =>
          el.child(
            div()
              .flex_none()
              .text_size(META)
              .font_semibold()
              .text_color(markColor(t, mark ?? ""))
              .child(mark ?? ""),
          ),
        )
    })

    return [...rows, ...notes]
  }

  treePanel(t: Theme, file: PanelFile | null): Element {
    const folder = this.folder
    const filtering = this.filter.trim() !== ""
    const folderMarks = filtering ? {} : dirtyFolderMarks(folder.marks, folder.where.cwd)
    const empty = folder.error || (folder.loading ? "Loading files…" : folder.where.cwd ? "No files" : "No folder")
    const listChildren = filtering ? this.filteredRows(t, file) : this.rows("", 0, [], t, file, folderMarks)

    return v_flex()
      .size_full()
      .min_h(0)
      .map((el) => panelDivider(t, el, "left"))
      .child(
        h_flex()
          .px(8)
          .h(36)
          .gap(4)
          .flex_none()
          .items_center()
          .when(!this.searching, (el) =>
            el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.muted).child("workspace")),
          )
          .when(this.searching, (el) =>
            el.child(
              h_flex()
                .flex_1()
                .min_w(0)
                .h(28)
                .pl(6)
                .items_center()
                .rounded(RADIUS)
                .bg(t.hover)
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .child(
                  Input.new(this.filterInput)
                    .accessibility_label("Search files")
                    .flex_1()
                    .min_w(0)
                    .h_full()
                    .text_size(META)
                    .text_color(t.foreground),
                )
                .child(
                  tool(t, "files-filter-clear", "x", "Close search", (cx) => {
                    this.filterInput.set_value("")
                    this.filter = ""
                    this.searching = false
                    cx.notify()
                  }),
                ),
            ),
          )
          .when(!filtering && folder.open.size > 0, (el) =>
            el.child(tool(t, "files-collapse-all", "minus", "Collapse all folders", (cx) => folder.collapseAll(cx))),
          )
          .child(
            tool(t, "files-refresh", "mods/vibest-agents/refresh-cw.svg", "Refresh files", (cx) => folder.refresh(cx)),
          ),
      )
      .child(
        v_flex()
          .id("files-tree")
          .role("list")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(PANE_INSET)
          .children(listChildren)
          .when(!filtering && (Boolean(folder.error) || !folder.entries.get("")?.length), (el) =>
            el.child(readable("files-empty", empty).px(ROW_X).py(ROW_Y).text_size(BODY).text_color(t.dim)),
          )
          .when(!filtering && folder.limited, (el) =>
            el.child(
              div()
                .px(ROW_X)
                .py(ROW_Y)
                .text_size(META)
                .text_color(t.dim)
                .child(
                  `File list limited to ${PER_FOLDER} entries per folder and ${TOTAL.toLocaleString("en-US")} total`,
                ),
            ),
          ),
      )
  }

  emptyViewer(t: Theme): Element {
    const folder = this.folder
    const cwd = folder.where.cwd
    const root = cwd ? (cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd) : ""
    const prefix = root ? `${root}/` : ""

    const { shown: changed, more } = Text.cap(
      root
        ? Object.entries(folder.marks)
            .filter(([full]) => full.startsWith(prefix))
            .map(([full, mark]) => ({ full, rel: full.slice(prefix.length), mark }))
            .sort((a, b) => a.rel.localeCompare(b.rel))
        : [],
      CHANGED_LIMIT,
    )

    const total = changed.length + more
    const counted = folder.marksMore > 0 ? `${total}+` : `${total}`

    if (changed.length > 0) {
      return v_flex()
        .id("files-empty-changed")
        .size_full()
        .min_h(0)
        .overflow_y_scrollbar()
        .p(20)
        .gap(10)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(8)
            .child(
              h_flex()
                .gap(6)
                .items_center()
                .child(svg(icon("git-compare")).size(CHROME_ICON).flex_none().text_color(t.muted))
                .child(
                  div().font_semibold().text_size(BODY).text_color(t.foreground).child(`Changed files (${counted})`),
                ),
            )
            .child(
              button("files-empty-open-changes", "Open diff")
                .text_size(META)
                .text_color(t.accent ?? t.ansi4)
                .hover((s) => s.text_color(t.foreground))
                .cursor_pointer()
                .on_click(() => showPanelTab("changes"))
                .child("Open diff →"),
            ),
        )
        .child(
          v_flex()
            .gap(2)
            .children(
              changed.map((item) => {
                const parent = dirOf(item.rel)

                return button(`changed-${item.rel}`, "Open changed file", item.rel)
                  .h(TREE_ROW_H)
                  .px(8)
                  .gap(6)
                  .items_center()
                  .rounded(RADIUS)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click(() => showPanelFile({ path: item.full, on: folder.where.on }))
                  .child(fileGlyph(t, item.rel))
                  .child(div().flex_none().text_color(t.foreground).child(fileName(item.rel)))
                  .when(parent !== "", (el) =>
                    el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.dim).child(parent)),
                  )
                  .when(parent === "", (el) => el.child(div().flex_1().min_w(0)))
                  .child(
                    div()
                      .flex_none()
                      .text_size(META)
                      .font_semibold()
                      .text_color(markColor(t, item.mark))
                      .child(item.mark),
                  )
              }),
            ),
        )
        .when(more > 0 || folder.marksMore > 0, (el) =>
          el.child(
            div()
              .px(8)
              .text_size(META)
              .text_color(t.dim)
              .child(`Showing ${changed.length} of ${counted}; Open diff shows them all`),
          ),
        )
    }

    return v_flex()
      .size_full()
      .gap(8)
      .items_center()
      .justify_center()
      .px(20)
      .text_color(t.dim)
      .child(svg("mods/files/folder.svg").size(EMPTY_STATE_ICON).text_color(t.muted))
      .child(div().font_semibold().text_size(BODY).text_color(t.foreground).child(rootLabelOf(cwd)))
      .child(readable("file-hint", "Pick or filter a file on the right").text_size(META))
  }

  viewer(file: PanelFile | null, t: Theme): Element {
    if (file === null) return this.emptyViewer(t)

    if (this.loaded.imagePath !== null) {
      return v_flex()
        .id(`image-${this.key}`)
        .size_full()
        .min_h(0)
        .overflow_y_scrollbar()
        .p(20)
        .gap(12)
        .items_center()
        .justify_center()
        .child(
          div()
            .p(8)
            .rounded(RADIUS)
            .bg(t.hover)
            .child(image(this.loaded.imagePath).max_w_full().max_h(480).rounded(RADIUS_SMALL)),
        )
        .child(
          v_flex()
            .gap(2)
            .items_center()
            .child(div().font_semibold().text_size(BODY).text_color(t.foreground).child(fileName(file.path)))
            .child(div().text_size(META).text_color(t.dim).child(file.path)),
        )
    }

    if (this.loaded.markdown !== null && !this.mdSource) {
      return markdownView(`file-${this.key}`, this.loaded.markdown, t.foreground, terminalFontSize())
    }

    if (this.loaded.state !== null) {
      return div()
        .size_full()
        .on_mouse_down("left", (_e, clicked) => clicked.stop_propagation())
        .child(
          Editor.new(this.loaded.state)
            .font_family(terminalFont() || "JetBrains Mono")
            .text_size(terminalFontSize())
            .size_full(),
        )
    }

    return div().size_full().px(PANE_TEXT_X).py(PANE_TEXT_Y).text_color(t.dim).child(this.loaded.message)
  }

  render(cx: Context): Element {
    const folder = this.folder

    if (!checking() && panelShows(FILE_CHILD)) {
      if (folder.moved() || folder.stale(REFRESH_MS)) folder.refresh(cx)

      if (this.filter.trim() !== "") folder.ensureAllFiles(cx)
    }

    const t = themeColors()
    const panel = readPanel()
    const file = visibleFile(panel)
    this.mdSource = panel.mdSource

    this.follow(file, cx)

    if (!checking()) {
      setPanelFocus("files", this.handle.is_focused() || this.inputFocused || this.editorFocused)

      const action = consumeFilesAction()

      if (action === "files-toggle-md" && file !== null) this.toggleMarkdownMode(file, cx)
      else if (action === "files-toggle-wrap") this.toggleSoftWrap(cx)
    }

    const treeVisible = panel.filesTreeOpen || file === null

    return v_flex()
      .id("files")
      .size_full()
      .min_h(0)
      .overflow_hidden()
      .bg(t.background)
      .text_color(t.foreground)
      .text_size(BODY)
      .track_focus(this.handle)
      .on_mouse_down("left", (_e, clicked) => {
        this.handle.focus()
        setPanelFocus("files", true)
        clicked.notify()
      })
      .on_key_down((e, keyed) => {
        if (e.keystroke !== "cmd-w") return

        keyed.stop_propagation()

        if (closeActivePanelTab()) {
          markPanelClosedNow()
          this.handle.focus()
          keyed.notify()
        }
      })
      .child(this.toolbar(file, treeVisible, t))
      .when(treeVisible, (el) =>
        el.child(
          h_resizable("vibest-files-body")
            .flex_1()
            .min_h(0)
            .child(resizable_panel().child(this.viewer(file, t)))
            .child(resizable_panel().size(211).size_range(176, 420).child(this.treePanel(t, file))),
        ),
      )
      .when(!treeVisible, (el) => el.child(div().flex_1().min_h(0).size_full().child(this.viewer(file, t))))
  }
}
