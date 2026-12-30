import {
  type Comment,
  commentLocationLabel,
  commentOnPassage,
  commentOnTextLines,
  docReviewKey,
  documentAgent,
  documentOwner,
  textLineOffsetsForRange,
  textLineRangeForOffsets,
  type TextRange,
  unsentComments,
} from "@vibest/state/comments"
import { isImageFile, relativeFilePath } from "@vibest/state/file-meta"
import { markdownDocument } from "@vibest/state/markdown"
import { fileName, type PanelFile } from "@vibest/state/panel-file"
import type { VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestSession, VibestState } from "@vibest/state/vibest-model"
import { Editor, type EditorState, h_flex, TextareaState, type TextViewSelection, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, image, type MouseButtonEvent } from "gpui-kit"
import { appHome, checking, exec, notify, openOverlay, readTextFile } from "herdr"

import { backButton, listToggleButton, type PageEdge } from "./beside.ts"
import { Breadcrumbs } from "./breadcrumbs.ts"
import { segmentedControl } from "./card.ts"
import { type CommentsUi, commentsView, hasComments, type SelectionPrompt, selectionPromptView } from "./comments-ui.ts"
import { consumeFilesAction, openFileToolbarContextMenu } from "./context-menu.ts"
import { button } from "./controls.ts"
import { DocumentPlaces, FileModes } from "./doc-places.ts"
import { editorState, isMarkdown, type Loaded, type MarkdownHighlight, markdownView } from "./file-editor.ts"
import { iconButton } from "./icon-button.ts"
import { copyPreview, previewCachePath } from "./image-preview.ts"
import { PANE_TEXT_X, PANE_TEXT_Y } from "./metrics.ts"
import { LATE_MS, untilTurned } from "./page-turn.ts"
import { ReviewController } from "./review-controller.ts"
import { sendDocumentComments } from "./send-comments.ts"
import { showSession } from "./session-ui.ts"
import { BODY, META, terminalFont, terminalFontSize } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { INLINE_GAP_TIGHT, PANEL_INSET, TOOLBAR_HEIGHT } from "./tokens.ts"
import { sendMessage } from "./vibest-source.ts"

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

export interface DocCommentContext {
  readonly state: VibestState
  readonly groups: readonly ProjectGroup[]
  readonly currentGroup: ProjectGroup | null
  readonly issues: readonly VibestIssue[]
  readonly openSessionKey: string | null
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
  readonly comments?: DocCommentContext
}

const NO_PAGE: DocPage = { key: "", file: null, loaded: emptyLoaded() }

const environmentFor = (
  state: VibestState,
  groups: readonly ProjectGroup[],
  currentGroup: ProjectGroup | null,
  machine: string | null,
): string | null => {
  if (machine === null) return state.localEnvironmentId

  const ordered = currentGroup ? [currentGroup, ...groups.filter((g) => g.key !== currentGroup.key)] : [...groups]

  return ordered.flatMap((g) => g.members).find((member) => member.machine === machine)?.environmentId ?? null
}

interface PendingSelection {
  readonly fileKey: string
  readonly comment: Comment
  readonly label: string
  readonly copyText: string
}

export class DocViewer {
  private key = ""
  private cx: AsyncContext | null = null
  private onFocus: ((focused: boolean) => void) | null = null
  private reviews: ReviewController | null = null
  private readonly places = new DocumentPlaces()
  private readonly modes = new FileModes()
  private crumbs = new Breadcrumbs()
  private editorPressed = false
  private lastEditorRange: TextRange | null = null
  private pendingSelection: PendingSelection | null = null
  private actionActive = true
  page: DocPage = NO_PAGE
  late = false
  softWrap = true
  editorFocused = false
  commentFocused = false

  get mdSource(): boolean {
    return this.modes.isSource(this.page.file)
  }

  init(cx: AsyncContext, onFocus: (focused: boolean) => void): void {
    this.cx = cx
    this.onFocus = onFocus
    this.reviews?.release()
    this.reviews = new ReviewController(TextareaState.new({ placeholder: "What is wrong here?", rows: 2 }), (on) => {
      this.commentFocused = on
      onFocus(on || this.editorFocused)
    })
  }

  get focused(): boolean {
    return this.editorFocused || this.commentFocused
  }

  close(): void {
    this.page.loaded.state?.release()
    this.reviews?.release()
    this.reviews = null
    this.places.clear()
    this.modes.clear()
    this.onFocus = null
    this.page = NO_PAGE
    this.key = ""
    this.editorPressed = false
    this.lastEditorRange = null
    this.pendingSelection = null
    this.editorFocused = false
    this.commentFocused = false
  }

  private attachEditor(state: EditorState, onFocus: (focused: boolean) => void): EditorState {
    state.on("focus", (_e, focused) => {
      this.editorFocused = true
      onFocus(true)
      focused.notify()
    })
    state.on("blur", (_e, blurred) => {
      this.editorFocused = false
      onFocus(this.commentFocused)
      blurred.notify()
    })

    return state
  }

  private turn(page: DocPage, onTurn?: () => void): void {
    this.page.loaded.state?.release()
    this.places.clear()
    this.editorPressed = false
    this.lastEditorRange = null
    this.pendingSelection = null
    this.editorFocused = false
    this.late = false
    this.page = page
    onTurn?.()
  }

  reload(cx: Context, onFocus: (focused: boolean) => void): void {
    const file = this.page.file

    if (file === null || checking()) return

    const key = this.key
    const isImage = isImageFile(file.path)

    cx.spawn(async (spawned) => {
      const loaded = isImage ? await this.readImage(file) : await this.readText(file, onFocus)

      if (this.key === key) this.turn({ key, file, loaded })
      else loaded.state?.release()

      spawned.notify()
    })
  }

  selectEditorRange(range: TextRange, focus = false): void {
    const state = this.page.loaded.state

    if (state === null) return

    this.pendingSelection = null
    this.lastEditorRange = { start: Math.min(range.start, range.end), end: Math.max(range.start, range.end) }
    state.set_selected_range(range)

    if (focus) state.focus()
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
        markdown === null || this.modes.isSource(file)
          ? this.attachEditor(editorState(file.path, text, { softWrap: this.softWrap }), onFocus)
          : null

      return { ...emptyLoaded(), rawText: text, markdown, state }
    } catch {
      return emptyLoaded("Cannot preview this file (binary, too large, or unreadable)")
    }
  }

  follow(file: PanelFile | null, cx: Context, options: FollowDocOptions): void {
    this.actionActive = options.actionActive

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
    this.crumbs.menu = null
    this.reviews?.show(file ? docReviewKey(file) : null)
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

  private ensureEditor(file: PanelFile, onFocus: ((focused: boolean) => void) | null): void {
    const { loaded } = this.page

    if (loaded.state === null && loaded.rawText !== null && onFocus !== null) {
      loaded.state = this.attachEditor(
        editorState(file.path, loaded.rawText, {
          softWrap: this.softWrap,
          languageOverride: isMarkdown(file.path) ? "markdown" : undefined,
        }),
        onFocus,
      )
    }
  }

  toggleMarkdown(file: PanelFile, cx: Context, onFocus: (focused: boolean) => void): void {
    const next = this.modes.toggle(file)

    this.pendingSelection = null

    if (next) this.ensureEditor(file, onFocus)

    cx.notify()
  }

  ensurePreview(cx: Context, file: PanelFile | null = this.page.file): void {
    if (file === null || !this.modes.isSource(file)) return

    this.modes.set(file, false)
    this.pendingSelection = null
    cx.notify()
  }

  ensureSource(file: PanelFile, cx: Context): void {
    if (!this.modes.isSource(file)) {
      this.modes.set(file, true)
      this.pendingSelection = null
    }

    if (this.page.file !== null && this.page.file.path === file.path && this.page.file.on === file.on)
      this.ensureEditor(file, this.onFocus)

    cx.notify()
  }

  private ensureModeFor(file: PanelFile, comment: Comment, cx: Context): void {
    if (!isMarkdown(file.path)) return

    if (comment.anchor.kind === "text-lines") this.ensureSource(file, cx)
    else if (comment.anchor.kind === "passage") this.ensurePreview(cx, file)
  }

  private revealComment(file: PanelFile, comment: Comment, cx: Context): void {
    const switchedToSource = isMarkdown(file.path) && comment.anchor.kind === "text-lines" && !this.mdSource

    this.ensureModeFor(file, comment, cx)

    if (comment.anchor.kind !== "text-lines") return

    const { rawText, markdown, state } = this.page.loaded

    if (rawText === null || state === null) return

    this.places.sync(rawText, markdown)
    const place = this.places.placeOf(comment)

    if (place?.kind !== "text-lines") return

    const offsets = textLineOffsetsForRange(state.value(), place)

    if (offsets === null) return

    this.selectEditorRange(offsets, !switchedToSource)

    if (switchedToSource) {
      cx.spawn(async (task) => {
        await task.sleep(0)

        if (this.page.loaded.state === state) {
          state.focus()
          task.notify()
        }
      })
    }
  }

  private captureEditorSelection(file: PanelFile, rawText: string, state: EditorState): boolean {
    if (this.page.loaded.state !== state || this.reviews === null) return false

    if (isMarkdown(file.path) && !this.mdSource) return false

    const raw = state.selected_range()
    const start = Math.min(raw.start, raw.end)
    const end = Math.max(raw.start, raw.end)

    if (start === end) {
      const hadPending = this.pendingSelection !== null

      this.lastEditorRange = null
      this.pendingSelection = null

      return hadPending
    }

    if (this.lastEditorRange !== null && this.lastEditorRange.start === start && this.lastEditorRange.end === end) {
      return false
    }

    const shown = state.value()
    const lines = textLineRangeForOffsets(shown, { start, end })

    if (lines === null) {
      const hadPending = this.pendingSelection !== null

      this.lastEditorRange = { start, end }
      this.pendingSelection = null

      return hadPending
    }

    const comment = commentOnTextLines(fileName(file.path), lines, rawText)

    if (comment === null) return false

    this.lastEditorRange = { start, end }
    this.pendingSelection = {
      fileKey: docReviewKey(file),
      comment,
      label: commentLocationLabel(comment, { kind: "text-lines", start: lines.start, end: lines.end }, true),
      copyText: shown.slice(start, end),
    }

    return true
  }

  private focusCommentInput(cx: Context): void {
    cx.spawn(async (task) => {
      await task.sleep(0)

      if (this.reviews?.review.writing !== null) {
        this.reviews?.words.focus()
        task.notify()
      }
    })
  }

  private openPendingComment(file: PanelFile, pending: PendingSelection, cx: Context): void {
    if (this.reviews === null || pending.fileKey !== docReviewKey(file) || this.reviews.review.writing !== null) return

    this.pendingSelection = null
    this.editorPressed = false
    this.reviews.show(pending.fileKey)
    this.reviews.write(pending.comment, pending.copyText)
    cx.notify()
    this.focusCommentInput(cx)
  }

  private scheduleEditorSelection(file: PanelFile, rawText: string, state: EditorState, cx: Context): void {
    cx.spawn(async (task) => {
      await task.sleep(0)

      if (this.captureEditorSelection(file, rawText, state)) task.notify()
    })
  }

  private onEditorMouseUp(file: PanelFile, rawText: string, state: EditorState, cx: Context): void {
    if (!this.editorPressed && !this.editorFocused) return

    this.editorPressed = false
    this.scheduleEditorSelection(file, rawText, state, cx)
  }

  private onEditorKeyUp(file: PanelFile, rawText: string, state: EditorState, cx: Context): void {
    if (!this.editorFocused) return

    this.scheduleEditorSelection(file, rawText, state, cx)
  }

  toggleWrap(cx: Context): void {
    this.softWrap = !this.softWrap
    this.page.loaded.state?.set_soft_wrap(this.softWrap)
    cx.notify()
  }

  markdownToggle(t: Theme, idPrefix: string, file: PanelFile, onFocus: (focused: boolean) => void): Element {
    return segmentedControl(t, idPrefix, ["Preview", "Source"], this.mdSource ? 1 : 0, (index, cx) => {
      if ((index === 1) !== this.mdSource) this.toggleMarkdown(file, cx, onFocus)
    })
  }

  private onMarkdownSelection(
    file: PanelFile,
    markdown: string,
    selection: TextViewSelection | null,
    cx: Context,
  ): void {
    if (!this.reviews) return

    if (selection === null || !selection.range || selection.text.trim() === "") {
      if (this.pendingSelection !== null) {
        this.pendingSelection = null
        cx.notify()
      }

      return
    }

    const { range } = selection
    const comment = commentOnPassage(fileName(file.path), selection.text, range, markdown)

    if (comment === null) return

    this.pendingSelection = {
      fileKey: docReviewKey(file),
      comment,
      label: commentLocationLabel(comment, { kind: "passage", start: range.start, end: range.end }, true),
      copyText: selection.text,
    }
    cx.notify()
  }

  private markdownHighlights(t: Theme, rawText: string, markdown: string): MarkdownHighlight[] {
    if (!this.reviews) return []

    const { comments, writing } = this.reviews.review

    if (comments.length === 0 && writing === null) return []

    this.places.sync(rawText, markdown)
    const base = (t.accent ?? t.ansi4).slice(1, 7)
    const savedColor = `#${base}24` as const
    const activeColor = `#${base}48` as const
    const writingId = writing?.id ?? null
    const highlights: MarkdownHighlight[] = []

    for (const comment of comments) {
      if (writingId === comment.id || comment.anchor.kind !== "passage") continue

      const place = this.places.placeOf(comment)

      if (place?.kind === "passage") highlights.push({ start: place.start, end: place.end, color: savedColor })
    }

    if (writing !== null && writing.anchor.kind === "passage") {
      const place = this.places.placeOf(writing)

      if (place?.kind === "passage") highlights.push({ start: place.start, end: place.end, color: activeColor })
    }

    return highlights
  }

  private commentsUi(
    file: PanelFile,
    rawText: string,
    markdown: string | null,
    context: DocCommentContext,
  ): CommentsUi | null {
    const reviews = this.reviews

    if (reviews === null) return null

    const reviewKey = docReviewKey(file)

    reviews.show(reviewKey)
    const { comments, writing } = reviews.review

    if (comments.length === 0 && writing === null) return null

    this.places.sync(rawText, markdown)
    const hasSaved = comments.length > 0
    const envId = hasSaved ? environmentFor(context.state, context.groups, context.currentGroup, file.on) : null
    const owner = hasSaved ? documentOwner(context.groups, context.currentGroup, file, envId) : null
    const ownerGroup = owner?.group ?? context.currentGroup
    const ownerProjectId = owner?.member?.project.project.projectId ?? null
    const sessions = hasSaved ? (ownerGroup?.sessions ?? []) : []

    const ownerIssues = !hasSaved
      ? []
      : ownerProjectId === null
        ? context.issues
        : context.issues.filter((issue) => issue.projectId === ownerProjectId)

    const fallbackAgent = hasSaved && ownerGroup ? documentAgent(ownerGroup, ownerIssues, file, envId) : null

    const sendTo = (agent: VibestSession, cx: Context): void => {
      if (reviews.sending || reviews.review.writing !== null || this.cx === null) return

      const went = unsentComments(reviews.review)

      if (went.length === 0) return

      reviews.sending = true
      this.cx.spawn(async (task) => {
        const refused = await sendDocumentComments(
          file.path,
          went,
          () => readTextFile(file.path, { on: file.on }),
          async (message) => {
            await sendMessage(agent.session, message)
            reviews.sent(reviewKey, went)

            if (ownerGroup) showSession(agent, ownerGroup)
          },
        )

        if (refused !== null) notify({ title: refused, level: "error" })

        reviews.sending = false
        task.notify()
      })
      cx.notify()
    }

    return reviews.ui({
      state: context.state,
      sessions,
      fallbackAgent,
      openSessionKey: context.openSessionKey,
      placeOf: (comment: Comment) => this.places.placeOf(comment),
      showEditorInBar: true,
      onOpen: (comment, cx) => this.revealComment(file, comment, cx),
      onEdit: (id, cx) => {
        const found = reviews.review.comments.find((comment) => comment.id === id)

        this.pendingSelection = null

        if (found) this.ensureModeFor(file, found, cx)

        reviews.edit(id)
        cx.notify()
        this.focusCommentInput(cx)
      },
      onSend: sendTo,
    })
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

    if (loaded.markdown !== null && loaded.rawText !== null && !this.mdSource) {
      const md = loaded.markdown

      return markdownView(`${idPrefix}-${key}`, md, t.foreground, terminalFontSize(), 16, {
        highlights: this.markdownHighlights(t, loaded.rawText, md),
        onSelectionChange: options?.comments
          ? (selection, cx) => this.onMarkdownSelection(file, md, selection, cx)
          : undefined,
      })
    }

    if (loaded.state !== null) {
      const editor = loaded.state

      return div()
        .size_full()
        .on_mouse_down("left", (e, clicked) => {
          this.editorPressed = true

          if (e.click_count >= 2) this.lastEditorRange = null

          options?.onPress?.(e, clicked)
          clicked.stop_propagation()
        })
        .on_window_mouse_up("left", (_e, released) => {
          if (options?.comments && loaded.rawText !== null) {
            this.onEditorMouseUp(file, loaded.rawText, editor, released)
          }
        })
        .on_key_up((_e, released) => {
          if (options?.comments && loaded.rawText !== null) {
            this.onEditorKeyUp(file, loaded.rawText, editor, released)
          }
        })
        .child(
          Editor.new(editor)
            .font_family(terminalFont() || "JetBrains Mono")
            .text_size(terminalFontSize())
            .size_full(),
        )
    }

    return div().size_full().px(PANE_TEXT_X).py(PANE_TEXT_Y).text_size(BODY).text_color(t.dim).child(loaded.message)
  }

  view(t: Theme, idPrefix: string, options?: DocViewOptions): Element {
    const { file, loaded } = this.page
    const main = untilTurned(this.body(t, idPrefix, options), this.late)

    const comments =
      file !== null && loaded.rawText !== null && options?.comments
        ? this.commentsUi(file, loaded.rawText, loaded.markdown, options.comments)
        : null

    const reviewKey = file === null ? null : docReviewKey(file)
    const pending = this.pendingSelection

    const prompt: SelectionPrompt | null =
      file !== null &&
      loaded.rawText !== null &&
      options?.comments &&
      pending !== null &&
      pending.fileKey === reviewKey &&
      comments?.writing == null
        ? { label: pending.label, open: (cx) => this.openPendingComment(file, pending, cx) }
        : null

    const showComments = comments !== null && hasComments(comments)

    if (!showComments && prompt === null) return main

    return v_flex()
      .size_full()
      .min_h(0)
      .child(div().flex_1().min_h(0).size_full().child(main))
      .child(
        v_flex()
          .flex_none()
          .w_full()
          .px(PANEL_INSET)
          .py(INLINE_GAP_TIGHT)
          .gap(INLINE_GAP_TIGHT)
          .border_t(1)
          .border_color(t.border)
          .when(prompt !== null, (el) => el.child(selectionPromptView(t, prompt!)))
          .when(showComments, (el) => el.child(commentsView(t, comments!))),
      )
  }

  render(
    t: Theme,
    file: PanelFile,
    edge: PageEdge | null,
    onFocus: (focused: boolean) => void,
    onPress?: (event: MouseButtonEvent, cx: Context) => boolean,
    comments?: DocCommentContext,
    onOpenFile?: (next: PanelFile) => void,
  ): Element {
    const shown = this.page.file ?? file
    const { loaded } = this.page
    const isMd = isMarkdown(shown.path) && loaded.rawText !== null
    const hasEditor = loaded.state !== null && (!isMd || this.mdSource)
    const rel = relativeFilePath(shown, null) ?? fileName(shown.path)

    const header = h_flex()
      .flex_none()
      .h(TOOLBAR_HEIGHT)
      .pl(edge?.kind === "back" ? PANEL_INSET : 16)
      .pr(PANEL_INSET)
      .gap(INLINE_GAP_TIGHT)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .when(edge?.kind === "back", (el) =>
        el.child(backButton(t, "library-back", (cx) => edge!.kind === "back" && edge!.onBack(cx))),
      )
      .child(this.crumbs.view(t, shown, null, onOpenFile))
      .when(shown.on !== null, (el) =>
        el.child(div().max_w(80).truncate().text_size(META).text_color(t.muted).child(shown.on!)),
      )
      .when(isMd, (el) => el.child(this.markdownToggle(t, "library-doc-md", shown, onFocus)))
      .child(
        iconButton(t, "library-doc-actions", "ellipsis", "File actions", () =>
          openFileToolbarContextMenu({
            fullPath: shown.path,
            relPath: rel,
            on: shown.on,
            isMarkdown: this.actionActive && isMd,
            mdSource: this.mdSource,
            hasEditor: this.actionActive && hasEditor,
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
      .child(header)
      .child(
        div()
          .flex_1()
          .min_h(0)
          .size_full()
          .child(this.view(t, "library-doc", { onPress, comments })),
      )
  }
}
