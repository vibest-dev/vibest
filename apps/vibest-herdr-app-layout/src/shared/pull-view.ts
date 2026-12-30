import type { Diff } from "@vibest/state/changes"
import { PULL_LABELS, type PullState } from "@vibest/state/github-pull"
import { countsDropped, type PullDetail, shownOf } from "@vibest/state/pulls"
import { relativeTime } from "@vibest/state/vibest-model"
import { h_flex, HoverCard, TextView, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { backButton, listToggleButton, type PageEdge } from "./beside.ts"
import { actionPill, iconPlace, tintedBadge } from "./card.ts"
import { lineCounts as rowLineCounts } from "./changed-file.ts"
import { type CommentsUi, commentsView, hasComments } from "./comments-ui.ts"
import { controlName } from "./control-name.ts"
import { button, readable, tabItem } from "./controls.ts"
import { type DiffLines, diffView } from "./diff-view.ts"
import { BADGE_ICON, icon, iconButton, INLINE_ICON } from "./icon-button.ts"
import { lineCounts, pullIcon } from "./pull-chrome.ts"
import { BODY, META, monoFont, TITLE } from "./text-size.ts"
import {
  destructiveColor,
  destructiveFill,
  pullToneColor,
  successIconColor,
  type Theme,
  warningIconColor,
} from "./theme-colors.ts"
import {
  CARD_INSET_Y,
  cardTab,
  CONTROL_INSET_X,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS,
  SECTION_GAP,
  TOOLBAR_HEIGHT,
} from "./tokens.ts"

export type PullSection = "description" | "changes" | "commits" | "checks" | "reviews"

export interface PullPatch {
  readonly reading: boolean
  readonly diff: Diff | null
}

export interface PullStep {
  readonly label: string
  readonly note?: true
  readonly press?: (cx: Context) => void
}

export interface PullUi {
  readonly now: number
  readonly url: string
  readonly number: number
  readonly state: PullState
  readonly detail: PullDetail | null
  readonly notice: string
  readonly step: PullStep | null
  readonly follow: PullStep | null
  readonly refused: string | null
  readonly startAgent: (() => void) | null
  readonly section: PullSection
  readonly patch: PullPatch
  readonly lines?: DiffLines
  readonly comments: CommentsUi | null
  readonly width: number
  readonly edge: PageEdge | null
  readonly resize: (width: number, cx: Context) => void
  readonly select: (section: PullSection, cx: Context) => void
  readonly refresh: (cx: Context) => void
}

const CARD_DELAY = 300
const HEADER_START_MIN = 420

const copy = (t: Theme, id: string, label: string, text: string, color = t.muted): Element =>
  button(id, controlName("Copy", label))
    .flex_none()
    .min_w(0)
    .px(INLINE_GAP_TIGHT)
    .rounded(RADIUS)
    .text_color(color)
    .cursor_pointer()
    .hover((el) => el.bg(t.hover).text_color(t.foreground))
    .tooltip("Copy " + label)
    .on_click((_, cx) => cx.write_to_clipboard(text))
    .child(div().truncate().child(text))

const partial =
  (t: Theme, id: string, text: string) =>
  (el: Element): Element =>
    text ? el.child(readable(id, text).px(CONTROL_INSET_X).text_size(BODY).text_color(t.muted)) : el

const fileRows = (t: Theme, detail: PullDetail, id: string): Element[] =>
  detail.files.map((file) =>
    rowLineCounts(
      t,
      h_flex()
        .id(`${id}-${file.path}`)
        .w_full()
        .min_w(0)
        .h(HEADING_HEIGHT)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP)
        .items_center()
        .tooltip(file.path)
        .child(iconPlace(svg(icon("file-text")).size(INLINE_ICON).flex_none().text_color(t.muted)))
        .child(div().flex_1().min_w(0).truncate().text_size(BODY).text_color(t.foreground).child(file.path)),
      file.additions,
      file.deletions,
    ),
  )

const changedFilesCard = (t: Theme, detail: PullDetail): Element =>
  v_flex()
    .w(320)
    .max_h(320)
    .p(PANEL_INSET)
    .rounded(RADIUS)
    .border_1()
    .border_color(t.border)
    .shadow_md()
    .bg(t.popover)
    .text_size(BODY)
    .child(
      readable("pull-files-title", "Changed Files")
        .px(CONTROL_INSET_X)
        .py(CARD_INSET_Y)
        .text_size(META)
        .font_medium()
        .text_color(t.muted),
    )
    .child(
      v_flex()
        .id("pull-files-card")
        .min_h(0)
        .overflow_y_scrollbar()
        .children(fileRows(t, detail, "pull-card-file")),
    )
    .map(partial(t, "pull-card-more", shownOf(detail.files.length, detail.fileCount, "files")))

const sectionTab = (t: Theme, ui: PullUi, section: PullSection, label: string, extra?: Element): Element =>
  tabItem("pull-section-" + section, label, ui.section === section)
    .flex_none()
    .on_click((_, cx) => ui.select(section, cx))
    .child(
      h_flex()
        .h(HEADING_HEIGHT)
        .px(INLINE_GAP_TIGHT)
        .gap(INLINE_GAP_TIGHT)
        .items_center()
        .text_size(BODY)
        .font_medium()
        .map((el) => cardTab(t, el, ui.section === section))
        .cursor_pointer()
        .child(label)
        .when(!!extra, (el) => el.child(extra!)),
    )

const SECTIONS: readonly { readonly section: PullSection; readonly label: string }[] = [
  { section: "description", label: "Description" },
  { section: "changes", label: "Changes" },
  { section: "commits", label: "Commits" },
  { section: "checks", label: "Checks" },
  { section: "reviews", label: "Reviews" },
]

const DROPPED_FIRST: readonly PullSection[] = ["commits", "reviews", "changes", "checks"]
const DIGIT_WIDTH = BODY * 0.6
const LETTER_WIDTH = BODY * 0.52

const countWords = (section: PullSection, detail: PullDetail): readonly string[] => {
  if (section === "changes") return [`+${detail.additions}`, `-${detail.deletions}`]

  if (section === "commits") return [String(detail.commitCount)]

  if (section === "checks") return [`${detail.passed}/${detail.checkCount}`]

  return section === "reviews" && detail.reviewCount > 0 ? [String(detail.reviewCount)] : []
}

const countWidth = (section: PullSection, detail: PullDetail): number =>
  countWords(section, detail).reduce((width, words) => width + INLINE_GAP_TIGHT + words.length * DIGIT_WIDTH, 0)

const sections = (t: Theme, ui: PullUi, detail: PullDetail): Element => {
  const wide = SECTIONS.reduce(
    (width, { section, label }) =>
      width + INLINE_GAP_TIGHT * 2 + label.length * LETTER_WIDTH + countWidth(section, detail) + INLINE_GAP_TIGHT,
    0,
  )

  const dropped = DROPPED_FIRST.slice(
    0,
    countsDropped(
      Math.max(0, ui.width - 2 * PANEL_INSET),
      wide,
      DROPPED_FIRST.map((section) => countWidth(section, detail)),
    ),
  )

  const counts = (section: PullSection): Element | undefined => {
    const words = countWords(section, detail)

    if (words.length === 0 || dropped.includes(section)) return undefined

    return section === "changes"
      ? lineCounts(t, detail.additions, detail.deletions)
      : div().text_size(META).text_color(t.muted).child(words.join(" "))
  }

  const tab = ({ section, label }: (typeof SECTIONS)[number]): Element => {
    const el = sectionTab(t, ui, section, label, counts(section))

    return section === "changes" && ui.section !== "changes" && detail.files.length > 0
      ? HoverCard.new("pull-changes-card")
          .anchor("top_left")
          .open_delay(CARD_DELAY)
          .close_delay(0)
          .trigger(el)
          .content(changedFilesCard(t, detail))
      : el
  }

  return h_flex()
    .id("pull-sections")
    .w_full()
    .pl(CONTROL_INSET_X)
    .flex_none()
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .overflow_x_scroll()
    .children(SECTIONS.map(tab))
}

const markdown = (id: string, text: string): Element =>
  TextView.markdown(id, text)
    .selectable(true)
    .on_link_click((url, cx) => cx.open_url(url))

const listRow = (t: Theme, id: string) =>
  h_flex().id(id).min_w(0).min_h(HEADING_HEIGHT).px(CONTROL_INSET_X).gap(INLINE_GAP).items_center()

const empty = (t: Theme, text: string): Element => readable("pull-empty", text).px(CONTROL_INSET_X).text_color(t.muted)

const checkTone = (t: Theme, state: "pass" | "fail" | "pending") =>
  ({ pass: successIconColor(), fail: destructiveFill(t), pending: warningIconColor() })[state]

const CHECK_ICONS = {
  pass: "check",
  fail: "x",
  pending: "minus",
} as const

const sectionNote = (section: PullSection, detail: PullDetail): string => {
  if (section === "changes") return shownOf(detail.files.length, detail.fileCount, "files")

  if (section === "commits") return shownOf(detail.commits.length, detail.commitCount, "commits")

  if (section === "checks") return shownOf(detail.checks.length, detail.checkCount, "checks")

  return section === "reviews" ? shownOf(detail.reviews.length, detail.reviewCount, "reviews") : ""
}

const sectionBody = (t: Theme, ui: PullUi, detail: PullDetail): Element[] => {
  switch (ui.section) {
    case "description":
      return [
        detail.body.trim()
          ? div().w_full().px(CONTROL_INSET_X).child(markdown("pull-body", detail.body))
          : empty(t, "No description provided."),
      ]
    case "changes":
      if (ui.patch.reading) return [empty(t, "Loading changes…")]

      return detail.files.length
        ? [empty(t, "Cannot preview this diff"), ...fileRows(t, detail, "pull-file")]
        : [empty(t, "No changed files.")]
    case "commits":
      return detail.commits.length
        ? detail.commits.map((commit) =>
            listRow(t, "pull-commit-" + commit.oid)
              .child(div().flex_none().font_family(monoFont()).text_size(META).text_color(t.muted).child(commit.oid))
              .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(commit.headline))
              .when(!!commit.author, (el) =>
                el.child(div().flex_none().text_size(META).text_color(t.muted).child(commit.author!)),
              )
              .child(
                div()
                  .flex_none()
                  .min_w(36)
                  .text_right()
                  .text_size(META)
                  .text_color(t.muted)
                  .child(relativeTime(commit.at, ui.now)),
              ),
          )
        : [empty(t, "No commits.")]
    case "checks":
      return detail.checks.length
        ? detail.checks.map((check, i) =>
            listRow(t, "pull-check-" + i)
              .child(
                iconPlace(
                  svg(icon(CHECK_ICONS[check.state]))
                    .size(INLINE_ICON)
                    .flex_none()
                    .text_color(checkTone(t, check.state)),
                ),
              )
              .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(check.name)),
          )
        : [empty(t, "No checks.")]
    case "reviews":
      return detail.reviews.length
        ? detail.reviews.map((review, i) =>
            v_flex()
              .id("pull-review-" + i)
              .gap(INLINE_GAP_TIGHT)
              .px(CONTROL_INSET_X)
              .py(CARD_INSET_Y)
              .child(
                h_flex()
                  .gap(INLINE_GAP)
                  .items_center()
                  .child(
                    div()
                      .font_medium()
                      .text_color(t.foreground)
                      .child(review.author ?? "ghost"),
                  )
                  .child(div().text_size(META).text_color(t.muted).child(review.state))
                  .child(div().text_size(META).text_color(t.muted).child(relativeTime(review.at, ui.now))),
              )
              .when(!!review.body.trim(), (el) => el.child(markdown("pull-review-body-" + i, review.body))),
          )
        : [empty(t, "No reviews yet.")]
  }
}

const sectionPart = (t: Theme, ui: PullUi, detail: PullDetail): Element =>
  ui.section === "changes" && ui.patch.diff !== null
    ? diffView(t, `pull-diff-${ui.url}`, ui.patch.diff, ui.lines)
    : v_flex()
        .id("pull-section-body")
        .flex_1()
        .min_h(0)
        .overflow_y_scrollbar()
        .children(sectionBody(t, ui, detail))
        .map(partial(t, "pull-more", sectionNote(ui.section, detail)))

const stepPart = (t: Theme, id: string, step: PullStep, primary: boolean): Element =>
  step.note
    ? readable(id, step.label).text_color(t.muted)
    : actionPill(t, id, step.label, step.label, primary, !step.press, (cx) => step.press?.(cx))

const stepLine = (t: Theme, ui: PullUi, startButton: Element | null): Element =>
  v_flex()
    .flex_none()
    .px(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .child(
      h_flex()
        .min_h(HEADING_HEIGHT)
        .flex_wrap()
        .gap(INLINE_GAP)
        .items_center()
        .when(ui.step !== null, (el) => el.child(stepPart(t, "pull-next", ui.step!, true)))
        .when(ui.follow !== null, (el) => el.child(stepPart(t, "pull-follow", ui.follow!, false)))
        .when(startButton !== null, (el) => el.child(startButton!)),
    )
    .when(ui.refused !== null, (el) =>
      el.child(
        div()
          .id("pull-refused")
          .w_full()
          .whitespace_normal()
          .text_size(META)
          .text_color(destructiveColor(t))
          .child(ui.refused!),
      ),
    )

export const pullView = (t: Theme, ui: PullUi): Element => {
  const { detail, startAgent } = ui
  const state = detail?.state ?? ui.state
  const color = pullToneColor(t, state)
  const startInHeader = Boolean(detail && startAgent) && ui.width >= HEADER_START_MIN
  const startInSteps = Boolean(detail && startAgent) && !startInHeader

  const startButton =
    startAgent === null
      ? null
      : actionPill(t, "pull-start-agent", "Start an agent", "Start an agent", false, false, startAgent)

  const header = h_flex()
    .flex_none()
    .w_full()
    .min_h(TOOLBAR_HEIGHT)
    .pl(ui.edge?.kind === "back" ? 0 : CONTROL_INSET_X)
    .flex_wrap()
    .justify_between()
    .gap(INLINE_GAP)
    .items_center()
    .child(
      h_flex()
        .flex_none()
        .gap(INLINE_GAP)
        .items_center()
        .when(ui.edge?.kind === "back", (el) =>
          el.child(backButton(t, "pull-back", (cx) => ui.edge?.kind === "back" && ui.edge.onBack(cx))),
        )
        .child(tintedBadge(t, color, readable("pull-state", PULL_LABELS[state]), pullIcon(t, state, BADGE_ICON)))
        .child(readable("pull-number", `#${ui.number}`).text_size(META).text_color(t.muted)),
    )
    .child(
      h_flex()
        .flex_none()
        .gap(INLINE_GAP)
        .items_center()
        .when(startInHeader && startButton !== null, (el) => el.child(startButton!))
        .child(
          h_flex()
            .flex_none()
            .gap(INLINE_GAP_TIGHT)
            .items_center()
            .child(
              iconButton(t, "pull-copy-link", "files", "Copy link", (cx) => cx.write_to_clipboard(ui.url)).tooltip(
                "Copy link",
              ),
            )
            .child(
              iconButton(t, "pull-open", "external-link", "Open on GitHub", (cx) => cx.open_url(ui.url)).tooltip(
                "Open on GitHub",
              ),
            )
            .child(iconButton(t, "pull-refresh", "refresh-cw", "Refresh", ui.refresh).tooltip("Refresh"))
            .when(ui.edge?.kind === "toggle", (el) =>
              el.child(
                listToggleButton(
                  t,
                  "prs-toggle-list",
                  ui.edge?.kind === "toggle" && ui.edge.shown,
                  (cx) => ui.edge?.kind === "toggle" && ui.edge.onToggle(cx),
                ),
              ),
            ),
        ),
    )

  const page = v_flex()
    .id(ui.edge === null ? "pull-kept" : "pull")
    .size_full()
    .min_h(0)
    .px(PANEL_INSET)
    .pb(PANEL_INSET)
    .gap(SECTION_GAP)
    .text_size(BODY)
    .text_color(t.foreground)
    .on_size_change((size, cx) => ui.resize(size.width, cx))

  if (!detail)
    return page.child(header).child(
      readable("pull-note", ui.notice || "Loading pull request…")
        .px(CONTROL_INSET_X)
        .text_color(t.muted),
    )

  const head = v_flex()
    .flex_none()
    .gap(INLINE_GAP_TIGHT)
    .child(header)
    .child(
      button("pull-title", detail.title)
        .role("label")
        .tab_stop(false)
        .px(CONTROL_INSET_X)
        .text_size(TITLE)
        .font_semibold()
        .child(div().flex_1().min_w(0).whitespace_normal().child(detail.title)),
    )
    .child(
      h_flex()
        .flex_none()
        .w_full()
        .min_w(0)
        .flex_wrap()
        .px(CONTROL_INSET_X - INLINE_GAP_TIGHT)
        .gap(INLINE_GAP_TIGHT)
        .items_center()
        .text_size(META)
        .when(!!detail.author, (el) => el.child(copy(t, "pull-author", "author", detail.author!)))
        .child(copy(t, "pull-head", "head branch", detail.head))
        .child(div().flex_none().text_color(t.muted).child("→"))
        .child(copy(t, "pull-base", "base branch", detail.base)),
    )

  return page
    .child(head)
    .when(ui.step !== null || ui.follow !== null || startInSteps, (el) =>
      el.child(stepLine(t, ui, startInSteps ? startButton : null)),
    )
    .when(!!ui.notice, (el) =>
      el.child(readable("pull-note", ui.notice).px(CONTROL_INSET_X).text_size(BODY).text_color(t.muted)),
    )
    .child(sections(t, ui, detail))
    .child(sectionPart(t, ui, detail))
    .when(ui.comments !== null && hasComments(ui.comments), (el) =>
      el.child(
        div()
          .flex_none()
          .w_full()
          .pt(INLINE_GAP_TIGHT)
          .border_t(1)
          .border_color(t.border)
          .child(commentsView(t, ui.comments!)),
      ),
    )
}
