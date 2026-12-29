import { Text } from "@vibest/schema/text"
import { type ContentHit, hitRange } from "@vibest/state/content-search"
import { filterRepoFiles, isMutedTreeEntry, libraryRoots, relativeFilePath } from "@vibest/state/file-meta"
import { PER_FOLDER, REPO_FILES_LIMIT, TOTAL } from "@vibest/state/file-tree"
import { fileName, type PanelFile } from "@vibest/state/panel-file"
import { visibleFile } from "@vibest/state/panel-state"
import { hasRepositories } from "@vibest/state/project-groups"
import { sessionKey } from "@vibest/state/vibest-model"
import { h_flex, h_resizable, Input, InputState, resizable_panel, v_flex } from "gpui-base"
import {
  type AsyncContext,
  type Color,
  type Context,
  div,
  type Element,
  type FocusHandle,
  type KeyEvent,
  svg,
  View,
} from "gpui-kit"
import { checking, exec, nextCommand, panes } from "herdr"

import { iconPlace } from "../../shared/card.ts"
import { openFileToolbarContextMenu, openFileTreeContextMenu } from "../../shared/context-menu.ts"
import { button, readable } from "../../shared/controls.ts"
import { type DocCommentContext, DocViewer } from "../../shared/doc-viewer.ts"
import { fileGlyph } from "../../shared/file-badge.ts"
import { isMarkdown } from "../../shared/file-editor.ts"
import { searchContents } from "../../shared/git-search.ts"
import { CHROME_ICON, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { PANE_TEXT_X, PANE_TEXT_Y, ROW_X, ROW_Y } from "../../shared/metrics.ts"
import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import {
  closeActivePanelTab,
  FILE_CHILD,
  panelOpen,
  panelShows,
  readPanel,
  showPanelChanges,
  showPanelFile,
  updatePanel,
} from "../../shared/panel-tabs.ts"
import { panelProject } from "../../shared/project-selection.ts"
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { RowList } from "../../shared/row-list.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import { destructiveColor, type Theme, themeColors } from "../../shared/theme-colors.ts"
import { panelDivider, RADIUS, INLINE_GAP } from "../../shared/tokens.ts"
import { Breadcrumbs } from "./breadcrumbs.ts"
import { Folder, REFRESH_MS } from "./folder.ts"
import { hitRow, hitRows, pathRow, type Found, type SearchRow, searchKey, takesMark } from "./hit-rows.ts"
import { TREE_ROW_H, type TreeRow } from "./rows.ts"
import { ContentSearch } from "./search.ts"

const TOOLBAR_H = 36
const TREE_INDENT = 16
const FILTER_LIMIT = 80

const dirOf = (relPath: string): string => {
  const slash = relPath.lastIndexOf("/")

  return slash > 0 ? relPath.slice(0, slash) : ""
}

const markColor = (t: Theme, mark: string): Color =>
  mark === "A" ? t.done : mark === "D" || mark === "U" ? destructiveColor(t) : t.muted

const tool = (t: Theme, id: string, name: string, label: string, click: (cx: Context) => void, on = false): Element =>
  iconButton(t, id, name, label, click, { on }).tooltip(label)

export default class Files extends View {
  folder: Folder
  handle: FocusHandle
  tree: RowList<TreeRow>
  results: RowList<SearchRow>
  filterInput: InputState
  inputFocused = false
  filter = ""
  searching = false
  contents = false
  search: ContentSearch
  goTo: (ContentHit & { readonly keepsField: boolean }) | null = null
  crumbs = new Breadcrumbs()
  doc = new DocViewer()

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.folder = new Folder()
    this.handle = cx.focus_handle()
    this.tree = new RowList(cx.focus_handle(), (row) => row.path)
    this.results = new RowList(cx.focus_handle(), searchKey, takesMark)
    this.inputFocused = false
    this.filter = ""
    this.contents = false
    this.search = new ContentSearch((cwd, on, words, roots) => searchContents(exec, cwd, on, words, roots))
    this.goTo = null
    this.doc = new DocViewer()
    this.doc.init(cx, this.onEditorFocus)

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
      setPanelFocus("files", this.listFocused() || this.doc.focused)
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
    setPanelFocus("files", false)
    this.doc.close()
    this.filterInput.release()
    this.handle.release()
    this.tree.close()
    this.results.close()
  }

  listFocused(): boolean {
    return this.handle.is_focused() || this.tree.focused || this.results.focused
  }

  onEditorFocus = (focused: boolean): void => {
    setPanelFocus("files", focused || this.listFocused() || this.inputFocused)
  }

  setTreeOpen(open: boolean, cx: Context): void {
    updatePanel({ filesTreeOpen: open })
    cx.notify()
  }

  openHit(hit: ContentHit, cx: Context, keep: boolean, keepsField: boolean): void {
    const file = this.folder.standing(this.fullPath(hit.path))

    this.goTo = { ...hit, path: file.path, keepsField }

    if (isMarkdown(file.path) && !this.doc.mdSource) this.doc.toggleMarkdown(file, cx, this.onEditorFocus)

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
    const { file, loaded } = this.doc.page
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
    const { loaded } = this.doc.page
    const isMd = file !== null && isMarkdown(file.path) && loaded.rawText !== null
    const hasEditor = loaded.state !== null && (!isMd || this.doc.mdSource)
    const machine = file ? file.on : folder.where.on
    const git = hasRepositories(panelProject().member)

    return h_flex()
      .id("files-toolbar")
      .h(TOOLBAR_H)
      .w_full()
      .flex_none()
      .pl(16)
      .pr(8)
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
              .gap(INLINE_GAP)
              .items_center()
              .child(svg(icon("folder")).size(CHROME_ICON).text_color(t.muted)),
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
      .when(isMd && file !== null, (el) => el.child(this.doc.markdownToggle(t, "files-md", file!, this.onEditorFocus)))
      .when(file !== null || (git && folder.changed.shown.length === 0), (el) =>
        el.child(
          file
            ? tool(t, "files-more-actions", "ellipsis", "File actions", () =>
                openFileToolbarContextMenu({
                  fullPath: file.path,
                  relPath: relativeFilePath(file, folder.where.cwd),
                  on: file.on,
                  isMarkdown: isMd,
                  mdSource: this.doc.mdSource,
                  hasEditor,
                  softWrap: this.doc.softWrap,
                  git,
                }),
              )
            : tool(t, "files-show-changes", "git-compare", "Show changes", () => showPanelChanges()),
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
      .pl(8 + depth * TREE_INDENT)
      .pr(ROW_X)
      .gap(8)
      .items_center()
      .rounded(RADIUS)
      .cursor_pointer()
      .text_color(muted ? t.muted : t.foreground)
      .child(
        dir
          ? iconPlace(
              svg(icon(folder.open.has(path) ? "chevron-down" : "chevron-right"))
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
      .gap(INLINE_GAP)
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
      .p(INLINE_GAP)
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
      .child(
        h_flex()
          .px(8)
          .h(36)
          .gap(4)
          .flex_none()
          .items_center()
          .when(!this.searching, (el) =>
            el.child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(META)
                .font_medium()
                .text_color(t.muted)
                .pl(8)
                .child("workspace"),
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
            .p(INLINE_GAP)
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
    const { shown: changed, more } = folder.changed
    const total = changed.length + more
    const counted = folder.marksMore > 0 ? `${total}+` : `${total}`

    if (changed.length > 0) {
      return v_flex()
        .id("files-empty-changed")
        .size_full()
        .min_h(0)
        .overflow_y_scrollbar()
        .p(INLINE_GAP)
        .gap(INLINE_GAP)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(8)
            .child(
              h_flex()
                .gap(INLINE_GAP)
                .items_center()
                .child(svg(icon("git-compare")).size(CHROME_ICON).flex_none().text_color(t.muted))
                .child(
                  div()
                    .font_medium()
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
                .on_click(() => showPanelChanges())
                .child("Open diff →"),
            ),
        )
        .child(
          v_flex().children(
            changed.map((item) => {
              const parent = dirOf(item.rel)

              return button(`changed-${item.rel}`, "Open changed file", item.rel)
                .h(TREE_ROW_H)
                .px(8)
                .gap(INLINE_GAP)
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
                  div().flex_none().text_size(META).font_medium().text_color(markColor(t, item.mark)).child(item.mark),
                )
            }),
          ),
        )
        .when(more > 0 || folder.marksMore > 0, (el) =>
          el.child(
            div()
              .px(8)
              .text_size(META)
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
      .child(div().font_semibold().text_size(TITLE).text_color(t.foreground).child("No file open"))
      .child(readable("file-hint", "Pick or filter a file on the right").text_size(BODY))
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

    this.doc.follow(file, cx, {
      actionActive: panelOpen(FILE_CHILD),
      onFocus: this.onEditorFocus,
      onOpen: (next) => {
        this.crumbs.menu = null

        if (next) this.folder.reveal(next.path, cx)
      },
      onTurn: () => this.showLine(),
    })

    if (!checking()) setPanelFocus("files", this.listFocused() || this.inputFocused || this.doc.focused)

    const state = this.folder.feed.state
    const { chosen, groups, sessions } = panelProject(state)
    const focus = focusedVibestSession(groups, sessions, panes())

    const docComments: DocCommentContext = {
      state,
      groups,
      currentGroup: chosen?.group ?? null,
      issues: this.folder.feed.issues,
      openSessionKey: focus === null ? null : sessionKey(focus.session.session),
    }

    const treeVisible = panel.filesTreeOpen || file === null
    const viewer = this.doc.view(t, "file", { empty: () => this.emptyViewer(t), comments: docComments })

    return v_flex()
      .id("files")
      .size_full()
      .min_h(0)
      .overflow_hidden()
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
      .child(this.toolbar(this.doc.page.file, treeVisible, t))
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
