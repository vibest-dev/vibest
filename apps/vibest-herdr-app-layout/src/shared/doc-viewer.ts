import { isImageFile, relativeFilePath } from "@vibest/state/file-meta"
import { markdownDocument } from "@vibest/state/markdown"
import { fileName, type PanelFile } from "@vibest/state/panel-file"
import { Editor, type EditorState, h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, image, type MouseButtonEvent } from "gpui-kit"
import { appHome, checking, exec, openOverlay, readTextFile } from "herdr"

import { backButton, listToggleButton, type PageEdge } from "./beside.ts"
import { consumeFilesAction, openFileToolbarContextMenu } from "./context-menu.ts"
import { button } from "./controls.ts"
import { fileGlyph } from "./file-badge.ts"
import { editorState, isMarkdown, type Loaded, markdownView } from "./file-editor.ts"
import { iconButton } from "./icon-button.ts"
import { copyPreview, previewCachePath } from "./image-preview.ts"
import { PANE_TEXT_X, PANE_TEXT_Y } from "./metrics.ts"
import { LATE_MS, untilTurned } from "./page-turn.ts"
import { readPanel, updatePanel } from "./panel-tabs.ts"
import { BODY, META, terminalFont, terminalFontSize } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { CONTROL_INSET_X, HEADING_HEIGHT, INLINE_GAP_TIGHT, PANEL_INSET } from "./tokens.ts"

const emptyLoaded = (message = ""): Loaded => ({
  state: null,
  markdown: null,
  rawText: null,
  imagePath: null,
  message,
})

export interface DocPage {
  readonly key: string
  readonly file: PanelFile | null
  readonly loaded: Loaded
}

export interface FollowDocOptions {
  readonly actionActive: boolean
  readonly onFocus: (focused: boolean) => void
  readonly onOpen?: (file: PanelFile | null) => void
  readonly onTurn?: () => void
}

export interface DocViewOptions {
  readonly empty?: () => Element
  readonly onPress?: (event: MouseButtonEvent, cx: Context) => boolean
}

const NO_PAGE: DocPage = { key: "", file: null, loaded: emptyLoaded() }

export class DocViewer {
  private key = ""
  page: DocPage = NO_PAGE
  late = false
  mdSource = false
  softWrap = true
  editorFocused = false

  close(): void {
    this.page.loaded.state?.release()
    this.page = NO_PAGE
    this.key = ""
    this.editorFocused = false
  }

  private attachEditor(state: EditorState, onFocus: (focused: boolean) => void): EditorState {
    state.on("focus", (_e, focused) => {
      this.editorFocused = true
      onFocus(true)
      focused.notify()
    })
    state.on("blur", (_e, blurred) => {
      this.editorFocused = false
      onFocus(false)
      blurred.notify()
    })

    return state
  }

  private turn(page: DocPage, onTurn?: () => void): void {
    this.page.loaded.state?.release()
    this.editorFocused = false
    this.late = false
    this.page = page
    onTurn?.()
  }

  private async readImage(file: PanelFile): Promise<Loaded> {
    const cached = previewCachePath(file)

    try {
      const message = await copyPreview(exec, file, `${appHome()}/${cached}`)

      return { ...emptyLoaded(message), imagePath: message === "" ? cached : null }
    } catch {
      return emptyLoaded("Unable to load image preview")
    }
  }

  private async readText(file: PanelFile, onFocus: (focused: boolean) => void): Promise<Loaded> {
    try {
      const text = await readTextFile(file.path, { on: file.on })

      if (text === null) return emptyLoaded("This file is no longer available")

      if (text.includes("\0")) return emptyLoaded("Binary file · no text preview")

      const markdown = isMarkdown(file.path) ? markdownDocument(text).body : null

      const state =
        markdown === null || this.mdSource
          ? this.attachEditor(editorState(file.path, text, { softWrap: this.softWrap }), onFocus)
          : null

      return { ...emptyLoaded(), rawText: text, markdown, state }
    } catch {
      return emptyLoaded("Cannot preview this file (binary, too large, or unreadable)")
    }
  }

  follow(file: PanelFile | null, cx: Context, options: FollowDocOptions): void {
    this.mdSource = readPanel().mdSource

    if (!checking() && options.actionActive) {
      const action = consumeFilesAction()
      const shown = this.page.file

      if (action === "files-toggle-md" && shown !== null) {
        cx.spawn((spawned) => spawned.sleep(0).then(() => this.toggleMarkdown(shown, spawned, options.onFocus)))
      } else if (action === "files-toggle-wrap") {
        this.toggleWrap(cx)
      }
    }

    const key = file ? `${file.on ?? ""}:${file.path}:${file.shownAt ?? ""}` : ""

    if (key === this.key || checking()) return

    this.key = key
    options.onOpen?.(file)

    if (file === null) {
      this.turn(NO_PAGE, options.onTurn)

      return
    }

    const isImage = isImageFile(file.path)

    if (this.page.file === null || isImage) {
      this.turn({ key, file, loaded: emptyLoaded(isImage ? "Loading image…" : "Loading file…") }, options.onTurn)
    }

    cx.timer.after(LATE_MS, (later) => {
      if (this.key !== key || this.page.key === key) return
      this.late = true
      later.notify()
    })

    cx.spawn(async (spawned) => {
      const loaded = isImage ? await this.readImage(file) : await this.readText(file, options.onFocus)

      if (this.key === key) this.turn({ key, file, loaded }, options.onTurn)
      else loaded.state?.release()

      spawned.notify()
    })
  }

  toggleMarkdown(file: PanelFile, cx: Context, onFocus: (focused: boolean) => void): void {
    this.mdSource = !this.mdSource
    updatePanel({ mdSource: this.mdSource })

    const { loaded } = this.page

    if (this.mdSource && loaded.state === null && loaded.rawText !== null) {
      loaded.state = this.attachEditor(
        editorState(file.path, loaded.rawText, { softWrap: this.softWrap, languageOverride: "markdown" }),
        onFocus,
      )
    }

    cx.notify()
  }

  toggleWrap(cx: Context): void {
    this.softWrap = !this.softWrap
    this.page.loaded.state?.set_soft_wrap(this.softWrap)
    cx.notify()
  }

  markdownToggle(t: Theme, idPrefix: string, file: PanelFile, onFocus: (focused: boolean) => void): Element {
    return h_flex()
      .flex_none()
      .items_center()
      .children(
        ["Preview", "Source"].map((label) => {
          const active = this.mdSource === (label === "Source")

          return button(`${idPrefix}-${label}`, label)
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
              if (!active) this.toggleMarkdown(file, cx, onFocus)
            })
            .child(label)
        }),
      )
  }

  private body(t: Theme, idPrefix: string, options?: DocViewOptions): Element {
    const { key, file, loaded } = this.page

    if (file === null) return options?.empty ? options.empty() : div().size_full()

    if (loaded.imagePath !== null) {
      return button(`${idPrefix}-image-${key}`, "Open image")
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
            props: { image: loaded.imagePath!, title: fileName(file.path) },
          }),
        )
        .child(image(loaded.imagePath).max_w_full().max_h_full())
    }

    if (loaded.markdown !== null && !this.mdSource) {
      return markdownView(`${idPrefix}-${key}`, loaded.markdown, t.foreground, terminalFontSize())
    }

    if (loaded.state !== null) {
      return div()
        .size_full()
        .on_mouse_down("left", (e, clicked) => {
          options?.onPress?.(e, clicked)
          clicked.stop_propagation()
        })
        .child(
          Editor.new(loaded.state)
            .font_family(terminalFont() || "JetBrains Mono")
            .text_size(terminalFontSize())
            .size_full(),
        )
    }

    return div().size_full().px(PANE_TEXT_X).py(PANE_TEXT_Y).text_size(BODY).text_color(t.dim).child(loaded.message)
  }

  view(t: Theme, idPrefix: string, options?: DocViewOptions): Element {
    return untilTurned(this.body(t, idPrefix, options), this.late)
  }

  render(
    t: Theme,
    file: PanelFile,
    edge: PageEdge | null,
    onFocus: (focused: boolean) => void,
    onPress?: (event: MouseButtonEvent, cx: Context) => boolean,
  ): Element {
    const shown = this.page.file ?? file
    const { loaded } = this.page
    const isMd = isMarkdown(shown.path) && loaded.rawText !== null
    const hasEditor = loaded.state !== null && (!isMd || this.mdSource)
    const rel = relativeFilePath(shown, null) ?? fileName(shown.path)
    const name = fileName(shown.path)

    const header = h_flex()
      .flex_none()
      .h(HEADING_HEIGHT + PANEL_INSET)
      .px(PANEL_INSET)
      .pb(PANEL_INSET)
      .gap(INLINE_GAP_TIGHT)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .when(edge?.kind === "back", (el) =>
        el.child(backButton(t, "library-back", (cx) => edge!.kind === "back" && edge!.onBack(cx))),
      )
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .px(edge?.kind === "back" ? 0 : CONTROL_INSET_X)
          .gap(INLINE_GAP_TIGHT)
          .items_center()
          .tooltip(rel)
          .child(fileGlyph(t, shown.path))
          .child(div().min_w(0).truncate().text_size(BODY).font_medium().text_color(t.foreground).child(name))
          .when(rel !== name, (el) =>
            el.child(div().flex_1().min_w(0).truncate().text_size(META).text_color(t.muted).child(rel)),
          ),
      )
      .when(isMd, (el) => el.child(this.markdownToggle(t, "library-doc-md", shown, onFocus)))
      .child(
        iconButton(t, "library-doc-actions", "ellipsis", "File actions", () =>
          openFileToolbarContextMenu({
            fullPath: shown.path,
            relPath: rel,
            on: shown.on,
            isMarkdown: isMd,
            mdSource: this.mdSource,
            hasEditor,
            softWrap: this.softWrap,
            git: false,
          }),
        ).tooltip("File actions"),
      )
      .when(edge?.kind === "toggle", (el) =>
        el.child(
          listToggleButton(
            t,
            "library-toggle-list",
            edge!.kind === "toggle" && edge!.shown,
            (cx) => edge!.kind === "toggle" && edge!.onToggle(cx),
          ),
        ),
      )

    return v_flex()
      .id(`library-doc-page-${shown.path}`)
      .size_full()
      .min_h(0)
      .bg(t.background)
      .child(header)
      .child(
        div()
          .flex_1()
          .min_h(0)
          .size_full()
          .child(this.view(t, "library-doc", { onPress })),
      )
  }
}
