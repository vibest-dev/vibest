import { Text } from "@vibest/schema/text"
import { type ContentHit, hitRange } from "@vibest/state/content-search"
import { filterRepoFiles, isImageFile, isMutedTreeEntry, libraryRoots, relativeFilePath } from "@vibest/state/file-meta"
import { PER_FOLDER, REPO_FILES_LIMIT, TOTAL } from "@vibest/state/file-tree"
import { markdownDocument } from "@vibest/state/markdown"
import { fileName, type PanelFile } from "@vibest/state/panel-file"
import { visibleFile } from "@vibest/state/panel-state"
import { hasRepositories } from "@vibest/state/project-groups"
import { Editor, type EditorState, h_flex, h_resizable, Input, InputState, resizable_panel, v_flex } from "gpui-base"
import {
  type AsyncContext,
  type Color,
  type Context,
  div,
  type Element,
  type FocusHandle,
  image,
  type KeyEvent,
  svg,
  View,
} from "gpui-kit"
import { appHome, checking, exec, nextCommand, openOverlay, readTextFile } from "herdr"

import { iconPlace } from "../../shared/card.ts"
import { consumeFilesAction, openFileToolbarContextMenu, openFileTreeContextMenu } from "../../shared/context-menu.ts"
import { button, readable } from "../../shared/controls.ts"
import { fileGlyph } from "../../shared/file-badge.ts"
import { editorState, isMarkdown, type Loaded, markdownView } from "../../shared/file-editor.ts"
import { searchContents } from "../../shared/git-search.ts"
import { CHROME_ICON, EMPTY_STATE_ICON, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { copyPreview, previewCachePath } from "../../shared/image-preview.ts"
import { PANE_INSET, PANE_TEXT_X, PANE_TEXT_Y, ROW_X, ROW_Y } from "../../shared/metrics.ts"
import { LATE_MS, untilTurned } from "../../shared/page-turn.ts"
import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import {
  closeActivePanelTab,
  FILE_CHILD,
  panelOpen,
  panelShows,
  readPanel,
  updatePanel,
  showPanelFile,
  showPanelTab,
} from "../../shared/panel-tabs.ts"
import { panelProject } from "../../shared/project-selection.ts"
import { RowList } from "../../shared/row-list.ts"
import { BODY, META, terminalFont, terminalFontSize, TITLE } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { panelDivider, RADIUS } from "../../shared/tokens.ts"
import { Breadcrumbs } from "./breadcrumbs.ts"
import { Folder, REFRESH_MS } from "./folder.ts"
import { hitRow, hitRows, pathRow, type Found, type SearchRow, searchKey, takesMark } from "./hit-rows.ts"
import { TREE_ROW_H, type TreeRow } from "./rows.ts"
import { ContentSearch } from "./search.ts"

const TOOLBAR_H = 44
const TREE_INDENT = 16
const FILTER_LIMIT = 80

const emptyLoaded = (message = ""): Loaded => ({
  state: null,
  markdown: null,
  rawText: null,
  imagePath: null,
  message,
})

interface Page {
  readonly key: string
  readonly file: PanelFile | null
  readonly loaded: Loaded
}

const NO_PAGE: Page = { key: "", file: null, loaded: emptyLoaded() }

const dirOf = (relPath: string): string => {
  const slash = relPath.lastIndexOf("/")

  return slash > 0 ? relPath.slice(0, slash) : ""
}

const rootLabelOf = (cwd: string | null): string => {
  if (!cwd) return "Files"

  const clean = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

  return clean.split("/").filter(Boolean).pop() ?? clean
}

const markColor = (t: Theme, mark: string): Color =>
  mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : (t.ansi3 ?? t.blocked)

const tool = (t: Theme, id: string, name: string, label: string, click: (cx: Context) => void, on = false): Element =>
  iconButton(t, id, name, label, click, { on }).size(28).tooltip(label)

export default class Files extends View {
  folder: Folder
  handle: FocusHandle
  tree: RowList<TreeRow>
  results: RowList<SearchRow>
  filterInput: InputState
  inputFocused = false
  editorFocused = false
  filter = ""
  searching = false
  contents = false
  search: ContentSearch
  goTo: (ContentHit & { readonly keepsField: boolean }) | null = null
  crumbs = new Breadcrumbs()
  mdSource = false
  softWrap = true
  key = ""
  page = NO_PAGE
  late = false

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.folder = new Folder()
    this.handle = cx.focus_handle()
    this.tree = new RowList(cx.focus_handle(), (row) => row.path)
    this.results = new RowList(cx.focus_handle(), searchKey, takesMark)
    this.inputFocused = false
    this.editorFocused = false
    this.filter = ""
    this.contents = false
    this.search = new ContentSearch((cwd, on, words, roots) => searchContents(exec, cwd, on, words, roots))
    this.goTo = null
    this.mdSource = false
    this.softWrap = true
    this.key = ""
    this.page = NO_PAGE
    this.late = false

    this.filterInput = this.input("")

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

  input(value: string): InputState {
    const input = InputState.new({ placeholder: this.contents ? "Find text…" : "Filter files…", value })
    input.on("focus", (_e, focused) => {
      this.inputFocused = true
      setPanelFocus("files", true)
      focused.notify()
    })
    input.on("blur", (_e, blurred) => {
      this.inputFocused = false
      setPanelFocus("files", this.listFocused() || this.editorFocused)
      blurred.notify()
    })
    input.on("change", (_e, changed) => {
      this.filter = input.value()
      this.results.restart()
      changed.notify()
    })
    input.on("submit", (_e, submitted) => {
      const { row } = this.results

      if (row && this.filter.trim() !== "") this.openRow(row, submitted, false, readPanel().filesTreeOpen)
    })

    return input
  }

  searchIn(contents: boolean): void {
    const used = this.filterInput

    this.contents = contents
    this.results.restart()
    this.filterInput = this.input(used.value())
    this.filterInput.focus()
    used.release()
  }

  close(): void {
    this.inputFocused = false
    this.editorFocused = false
    setPanelFocus("files", false)
    this.page.loaded.state?.release()
    this.filterInput.release()
    this.handle.release()
    this.tree.close()
    this.results.close()
  }

  listFocused(): boolean {
    return this.handle.is_focused() || this.tree.focused || this.results.focused
  }

  attachEditor(state: EditorState): EditorState {
    state.on("focus", (_e, focused) => {
      this.editorFocused = true
      setPanelFocus("files", true)
      focused.notify()
    })
    state.on("blur", (_e, blurred) => {
      this.editorFocused = false
      setPanelFocus("files", this.listFocused() || this.inputFocused)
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

    const { loaded } = this.page

    if (this.mdSource && loaded.state === null && loaded.rawText !== null) {
      loaded.state = this.attachEditor(
        editorState(file.path, loaded.rawText, {
          softWrap: this.softWrap,
          languageOverride: "markdown",
        }),
      )
    }

    cx.notify()
  }

  toggleSoftWrap(cx: Context): void {
    this.softWrap = !this.softWrap
    this.page.loaded.state?.set_soft_wrap(this.softWrap)
    cx.notify()
  }

  follow(file: PanelFile | null, cx: Context): void {
    const key = file ? `${file.on ?? ""}:${file.path}:${file.shownAt ?? ""}` : ""

    if (key === this.key || checking()) return

    this.key = key
    this.crumbs.menu = null

    if (file === null) return this.turn(NO_PAGE)

    this.folder.reveal(file.path, cx)

    const isImage = isImageFile(file.path)

    if (this.page.file === null || isImage)
      this.turn({ key, file, loaded: emptyLoaded(isImage ? "Loading image…" : "Loading file…") })

    cx.timer.after(LATE_MS, (later) => {
      if (this.key !== key || this.page.key === key) return

      this.late = true
      later.notify()
    })

    cx.spawn(async (spawned) => {
      const loaded = isImage ? await this.readImage(file) : await this.readText(file)

      if (this.key === key) this.turn({ key, file, loaded })
      else loaded.state?.release()

      spawned.notify()
    })
  }

  turn(page: Page): void {
    this.page.loaded.state?.release()
    this.editorFocused = false
    this.late = false
    this.page = page
    this.showLine()
  }

  async readImage(file: PanelFile): Promise<Loaded> {
    const cached = previewCachePath(file)

    try {
      const message = await copyPreview(exec, file, `${appHome()}/${cached}`)

      return { ...emptyLoaded(message), imagePath: message === "" ? cached : null }
    } catch {
      return emptyLoaded("Unable to load image preview")
    }
  }

  async readText(file: PanelFile): Promise<Loaded> {
    try {
      const text = await readTextFile(file.path, { on: file.on })

      if (text === null) return emptyLoaded("This file is no longer available")

      if (text.includes("\0")) return emptyLoaded("Binary file · no text preview")

      const markdown = isMarkdown(file.path) ? markdownDocument(text).body : null

      const state =
        markdown === null || this.mdSource
          ? this.attachEditor(editorState(file.path, text, { softWrap: this.softWrap }))
          : null

      return { ...emptyLoaded(), rawText: text, markdown, state }
    } catch {
      return emptyLoaded("Cannot preview this file (binary, too large, or unreadable)")
    }
  }

  openHit(hit: ContentHit, cx: Context, keep: boolean, keepsField: boolean): void {
    const file = this.folder.standing(this.fullPath(hit.path))

    this.goTo = { ...hit, path: file.path, keepsField }

    if (isMarkdown(file.path) && !this.mdSource) this.toggleMarkdownMode(file, cx)

    this.showLine()
    showPanelFile(file, keep)
    cx.notify()
  }

  openRow(row: SearchRow, cx: Context, keep = false, keepsField = false): void {
    if (row.kind === "hit") this.openHit(row.hit, cx, keep, keepsField)
    else showPanelFile(this.folder.file(this.fullPath(row.path)), keep)
  }

  onSearchKey(e: KeyEvent, cx: Context): void {
    if (e.key === "escape") {
      cx.stop_propagation()
      this.filterInput.set_value("")
      this.filter = ""
      this.results.restart()
      cx.notify()
    } else if (e.key === "up" || e.key === "down") {
      this.results.onKeyDown(e, (row, at) => this.openRow(row, at), cx)
    }
  }

  showLine(): void {
    const { file, loaded } = this.page
    const { state, rawText } = loaded

    if (!this.goTo || file?.path !== this.goTo.path || state === null || rawText === null) return

    state.set_selected_range(hitRange(rawText, this.goTo))

    if (!this.goTo.keepsField) state.focus()

    this.goTo = null
  }

  choices(t: Theme): Element {
    return h_flex()
      .px(8)
      .pb(4)
      .gap(2)
      .flex_none()
      .items_center()
      .children(
        ["Names", "Contents"].map((label) => {
          const active = this.contents === (label === "Contents")

          return button("files-search-" + label, label)
            .selected(active)
            .h(26)
            .px(8)
            .rounded_full()
            .items_center()
            .text_size(BODY)
            .font_medium()
            .cursor_pointer()
            .when(active, (el) => el.bg(t.border))
            .when(!active, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover)))
            .on_click((_e, cx) => {
              if (!active) this.searchIn(label === "Contents")
              else this.filterInput.focus()

              cx.notify()
            })
            .child(label)
        }),
      )
  }

  toolbar(file: PanelFile | null, treeVisible: boolean, t: Theme): Element {
    const folder = this.folder
    const { loaded } = this.page
    const isMd = file !== null && isMarkdown(file.path) && loaded.rawText !== null
    const hasEditor = loaded.state !== null && (!isMd || this.mdSource)
    const machine = file ? file.on : folder.where.on
    const git = hasRepositories(panelProject().member)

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
                  .font_medium()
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
      .when(file !== null || (git && folder.changed.shown.length === 0), (el) =>
        el.child(
          file
            ? tool(t, "files-more-actions", "ellipsis", "File actions", () =>
                openFileToolbarContextMenu({
                  fullPath: file.path,
                  relPath: relativeFilePath(file, folder.where.cwd),
                  on: file.on,
                  isMarkdown: isMd,
                  mdSource: this.mdSource,
                  hasEditor,
                  softWrap: this.softWrap,
                  git,
                }),
              )
            : tool(t, "files-show-changes", "git-compare", "Show changes", () => showPanelTab("changes")),
        ),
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
            "panel-right",
            treeVisible ? "Hide files" : "Show files",
            (cx) => this.setTreeOpen(!treeVisible, cx),
            treeVisible,
          ),
        ),
      )
  }

  isShown({ path, dir }: Pick<TreeRow, "path" | "dir">, shown: PanelFile | null): boolean {
    return !dir && shown?.path === this.fullPath(path) && shown.on === this.folder.where.on
  }

  row(t: Theme, row: TreeRow, shown: PanelFile | null): Element {
    const { path, name, dir, depth } = row
    const { folder } = this
    const mark = folder.marks[this.fullPath(path)]
    const dirMark = dir ? folder.folderMarks[path] : undefined
    const muted = !this.isShown(row, shown) && isMutedTreeEntry(name)

    return h_flex()
      .id(`file-${path}`)
      .accessibility_label(path)
      .w_full()
      .h(TREE_ROW_H)
      .flex_none()
      .pl(10 + depth * TREE_INDENT)
      .pr(ROW_X)
      .gap(8)
      .items_center()
      .rounded(RADIUS)
      .cursor_pointer()
      .text_color(muted ? t.dim : t.foreground)
      .child(
        dir
          ? iconPlace(
              svg(icon(folder.open.has(path) ? "chevron-down" : "folder"))
                .size(INLINE_ICON)
                .flex_none()
                .text_color(muted ? t.dim : t.muted),
            )
          : fileGlyph(t, name),
      )
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(Boolean(mark), (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(META)
            .font_medium()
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
      )
  }

  fullPath(path: string): string {
    return `${(this.folder.where.cwd ?? "").replace(/\/+$/, "")}/${path}`
  }

  foundNames(): Found {
    const folder = this.folder

    const { shown: matches, more } = Text.cap(
      filterRepoFiles(folder.allFiles, this.filter, FILTER_LIMIT + 1),
      FILTER_LIMIT,
    )

    const below = [
      ...(more > 0 ? [`Showing the first ${FILTER_LIMIT} matches; type more to narrow them`] : []),
      ...(folder.allFilesMore > 0
        ? [`Search covers the first ${REPO_FILES_LIMIT.toLocaleString("en-US")} files of this folder`]
        : []),
    ]

    if (folder.allFilesLoading && folder.allFiles.length === 0) return { above: "Indexing files…", rows: [], below: [] }

    return {
      above: matches.length === 0 ? "No matching files" : "",
      rows: matches.map((path) => ({ kind: "file", path })),
      below,
    }
  }

  fileRow(t: Theme, relPath: string): Element {
    const full = this.fullPath(relPath)
    const parent = dirOf(relPath)
    const mark = this.folder.marks[full]

    return h_flex()
      .id(`filter-${relPath}`)
      .accessibility_label(relPath)
      .h(TREE_ROW_H)
      .flex_none()
      .px(ROW_X)
      .gap(6)
      .items_center()
      .rounded(RADIUS)
      .cursor_pointer()
      .tooltip(relPath)
      .child(fileGlyph(t, relPath))
      .child(div().flex_none().child(fileName(relPath)))
      .when(parent !== "", (el) =>
        el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.muted).child(parent)),
      )
      .when(parent === "", (el) => el.child(div().flex_1().min_w(0)))
      .when(Boolean(mark), (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(META)
            .font_medium()
            .text_color(markColor(t, mark ?? ""))
            .child(mark ?? ""),
        ),
      )
  }

  resultRow(t: Theme, row: SearchRow): Element {
    if (row.kind === "hit") return hitRow(t, row.hit, row.at)

    return row.kind === "path" ? pathRow(t, row.path) : this.fileRow(t, row.path)
  }

  found(t: Theme, shown: PanelFile | null): Element {
    const { above, rows, below = [] } = this.contents ? hitRows(this.search) : this.foundNames()

    if (rows.length === 0) this.results.restart()

    const note = (text: string) =>
      readable(`files-search-note-${text}`, text).px(ROW_X).py(ROW_Y).text_size(BODY).text_color(t.muted)

    return v_flex()
      .flex_1()
      .min_h(0)
      .p(PANE_INSET)
      .when(above !== "", (el) => el.child(note(above)))
      .when(rows.length > 0, (el) =>
        el.child(
          this.results.view(t, {
            id: "files-found",
            label: "Search results",
            rows,
            height: TREE_ROW_H,
            marked: true,
            draw: (row) => this.resultRow(t, row),
            isOpen: (row) => row.kind === "file" && this.isShown({ path: row.path, dir: false }, shown),
            activate: (row, cx, doubleClick) => this.openRow(row, cx, doubleClick),
            menu: (row) => {
              if (row.kind === "file")
                openFileTreeContextMenu({
                  file: this.folder.file(this.fullPath(row.path)),
                  relPath: row.path,
                  isDir: false,
                })
            },
          }),
        ),
      )
      .children(below.map(note))
  }

  treePanel(t: Theme, file: PanelFile | null): Element {
    const folder = this.folder
    const filtering = this.filter.trim() !== "" && folder.where.cwd !== null
    const empty = folder.error || (folder.loading ? "Loading files…" : folder.where.cwd ? "No files" : "No folder")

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
            el.child(
              div().flex_1().min_w(0).truncate().text_size(META).font_medium().text_color(t.muted).child("workspace"),
            ),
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
                .on_key_down((e, cx) => this.onSearchKey(e, cx))
                .child(
                  Input.new(this.filterInput)
                    .accessibility_label("Search files")
                    .flex_1()
                    .min_w(0)
                    .h_full()
                    .text_size(BODY)
                    .text_color(t.foreground),
                )
                .child(
                  tool(t, "files-filter-clear", "x", "Close search", (cx) => {
                    this.filterInput.set_value("")
                    this.filter = ""
                    this.searching = false

                    if (this.contents) this.searchIn(false)
                    cx.notify()
                  }),
                ),
            ),
          )
          .when(!filtering && folder.open.size > 0, (el) =>
            el.child(tool(t, "files-collapse-all", "minus", "Collapse all folders", (cx) => folder.collapseAll(cx))),
          )
          .child(
            tool(t, "files-refresh", "refresh-cw", "Refresh files", (cx) => {
              folder.changes += 1
              folder.refresh(cx)
              cx.notify()
            }),
          ),
      )
      .when(this.searching, (el) => el.child(this.choices(t)))
      .when(filtering, (el) => el.child(this.found(t, file)))
      .when(!filtering && (folder.error !== null || folder.rows.length === 0), (el) =>
        el.child(readable("files-empty", empty).px(PANE_TEXT_X).py(PANE_TEXT_Y).text_size(BODY).text_color(t.dim)),
      )
      .when(!filtering && folder.rows.length > 0, (el) =>
        el.child(
          v_flex()
            .flex_1()
            .min_h(0)
            .p(PANE_INSET)
            .child(
              this.tree.view(t, {
                id: "files-tree",
                label: "Files",
                rows: folder.rows,
                height: TREE_ROW_H,
                draw: (row) => this.row(t, row, file),
                isOpen: (row) => this.isShown(row, file),
                activate: ({ path, dir }, cx, doubleClick) =>
                  dir ? folder.toggle(path, cx) : showPanelFile(folder.file(this.fullPath(path)), doubleClick),
                menu: ({ path, dir }) =>
                  openFileTreeContextMenu({ file: folder.file(this.fullPath(path)), relPath: path, isDir: dir }),
              }),
            ),
        ),
      )
      .when(!filtering && folder.limited, (el) =>
        el.child(
          div()
            .flex_none()
            .px(PANE_TEXT_X)
            .py(ROW_Y)
            .text_size(BODY)
            .text_color(t.muted)
            .child(`File list limited to ${PER_FOLDER} entries per folder and ${TOTAL.toLocaleString("en-US")} total`),
        ),
      )
  }

  emptyViewer(t: Theme): Element {
    const folder = this.folder
    const cwd = folder.where.cwd
    const { shown: changed, more } = folder.changed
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
                  div()
                    .font_semibold()
                    .text_size(BODY)
                    .text_color(t.foreground)
                    .child(`Uncommitted changes (${counted})`),
                ),
            )
            .child(
              button("files-empty-open-changes", "Open diff")
                .text_size(BODY)
                .font_medium()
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
                  .on_click(() => showPanelFile(folder.file(item.full)))
                  .child(fileGlyph(t, item.rel))
                  .child(div().min_w(0).truncate().text_color(t.foreground).child(fileName(item.rel)))
                  .when(parent !== "", (el) =>
                    el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.muted).child(parent)),
                  )
                  .when(parent === "", (el) => el.child(div().flex_1().min_w(0)))
                  .child(
                    div()
                      .flex_none()
                      .text_size(META)
                      .font_medium()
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
              .text_size(BODY)
              .text_color(t.muted)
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
      .text_color(t.muted)
      .child(svg(icon("folder")).size(EMPTY_STATE_ICON).text_color(t.muted))
      .child(div().font_semibold().text_size(TITLE).text_color(t.foreground).child(rootLabelOf(cwd)))
      .child(readable("file-hint", "Pick or filter a file on the right").text_size(BODY))
  }

  viewer({ key, file, loaded }: Page, t: Theme): Element {
    if (file === null) return this.emptyViewer(t)

    const shown = loaded.imagePath

    if (shown !== null) {
      return button(`image-${key}`, "Open image")
        .size_full()
        .p(12)
        .flex()
        .items_center()
        .justify_center()
        .cursor_pointer()
        .on_click(() =>
          openOverlay({
            mod: "vibest-image",
            kind: "dialog",
            width: 0.92,
            height: 0.92,
            props: { image: shown, title: fileName(file.path) },
          }),
        )
        .child(image(shown).max_w_full().max_h_full())
    }

    if (loaded.markdown !== null && !this.mdSource) {
      return markdownView(`file-${key}`, loaded.markdown, t.foreground, terminalFontSize())
    }

    if (loaded.state !== null) {
      return div()
        .size_full()
        .on_mouse_down("left", (_e, clicked) => clicked.stop_propagation())
        .child(
          Editor.new(loaded.state)
            .font_family(terminalFont() || "JetBrains Mono")
            .text_size(terminalFontSize())
            .size_full(),
        )
    }

    return div().size_full().px(PANE_TEXT_X).py(PANE_TEXT_Y).text_color(t.dim).child(loaded.message)
  }

  render(cx: Context): Element {
    const folder = this.folder

    if (!checking() && panelShows(FILE_CHILD)) {
      if (folder.moved() || folder.due()) folder.refresh(cx)

      if (!this.contents && this.filter.trim() !== "") folder.ensureAllFiles(cx)

      this.search.want(
        cx,
        this.contents ? this.filter : "",
        folder.where,
        folder.changes,
        folder.where.project ? libraryRoots : undefined,
      )
    }

    const t = themeColors()
    const panel = readPanel()
    const file = visibleFile(panel)
    this.mdSource = panel.mdSource

    this.follow(file, cx)

    if (!checking()) {
      setPanelFocus("files", this.listFocused() || this.inputFocused || this.editorFocused)

      if (panelOpen(FILE_CHILD)) {
        const action = consumeFilesAction()

        const shown = this.page.file

        if (action === "files-toggle-md" && shown !== null)
          cx.spawn((spawned) => spawned.sleep(0).then(() => this.toggleMarkdownMode(shown, spawned)))
        else if (action === "files-toggle-wrap") this.toggleSoftWrap(cx)
      }
    }

    const treeVisible = panel.filesTreeOpen || file === null
    const viewer = untilTurned(this.viewer(this.page, t), this.late)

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
      .child(this.toolbar(this.page.file, treeVisible, t))
      .when(treeVisible, (el) =>
        el.child(
          h_resizable("vibest-files-body")
            .flex_1()
            .min_h(0)
            .child(resizable_panel().child(viewer))
            .child(resizable_panel().size(211).size_range(176, 420).child(this.treePanel(t, file))),
        ),
      )
      .when(!treeVisible, (el) => el.child(div().flex_1().min_h(0).size_full().child(viewer)))
  }
}
