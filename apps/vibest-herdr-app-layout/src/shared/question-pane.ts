import { ago } from "@vibest/state/automations"
import type { Evidence } from "@vibest/state/evidence"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { PullRow } from "@vibest/state/pulls"
import { h_flex, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"
import { settings } from "herdr"

import { asksForm } from "./attention-selection.ts"
import { controlName } from "./control-name.ts"
import { button, oneLine } from "./controls.ts"
import { fileGlyph } from "./file-badge.ts"
import { harnessVisual } from "./harness-visual.ts"
import { icon, iconButton, INLINE_ICON } from "./icon-button.ts"
import { pullIcon } from "./pull-chrome.ts"
import { BODY, BODY_LINE, META, TITLE } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import {
  CARD_INSET_X,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANE_RADIUS,
  RADIUS,
  ROW_HEIGHT,
  TAB_HEIGHT,
} from "./tokens.ts"
import { toolTile } from "./tool-tile.ts"

const WAIT_ROW_H = 32
const LEAD_TILE = 18
const AGE_MIN = 32
const READ_MAX = 760
const CHIP_MAX_W = 300
const PANE_PAD_X = 12
const PANE_PAD_Y = 8

export const dismissOrResolveButton = (t: Theme, item: VibestAttention, onPress: (cx: Context) => void): Element => {
  const dismiss = asksForm(item)
  const verb = dismiss ? "Dismiss" : "Resolve"

  return iconButton(
    t,
    `attention-resolve-${item.attentionId}`,
    dismiss ? "x" : "check",
    controlName(verb, item.summary),
    onPress,
  ).tooltip(verb)
}

export interface WaitRowProps {
  readonly id: string
  readonly summary: string
  readonly harness: string | null
  readonly sender: string | null
  readonly status: string | null
  readonly updatedAt: number
  readonly now: number
  readonly selected: boolean
  readonly muted: boolean
  readonly resolveButton: Element | null
  readonly onHover?: (hovered: boolean, cx: Context) => void
  readonly onPress: (cx: Context) => void
}

export const waitRow = (t: Theme, props: WaitRowProps): Element => {
  const tone = props.muted ? t.muted : t.foreground

  const lead =
    props.harness !== null
      ? toolTile(harnessVisual(props.harness, []).icon, LEAD_TILE)
      : h_flex()
          .w(LEAD_TILE)
          .h(LEAD_TILE)
          .flex_none()
          .items_center()
          .justify_center()
          .child(svg(icon("attention")).size(INLINE_ICON).flex_none().text_color(t.blocked))

  return button(`ask-${props.id}`, props.summary || "Attention")
    .selected(props.selected)
    .w_full()
    .h(WAIT_ROW_H)
    .px(CARD_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .when(props.selected, (el) => el.bg(t.selected))
    .when(!props.selected, (el) => el.hover((s) => s.bg(t.hover)))
    .when(Boolean(props.onHover), (el) => el.on_hover((over, cx) => props.onHover?.(over, cx)))
    .on_click((_e, cx) => props.onPress(cx))
    .child(lead)
    .child(oneLine(props.summary).flex_1().min_w(0).text_size(BODY).text_color(tone))
    .when(props.sender !== null && props.sender !== "", (el) =>
      el.child(div().flex_none().max_w(140).truncate().text_size(META).text_color(t.muted).child(props.sender!)),
    )
    .when(props.status !== null, (el) =>
      el.child(div().flex_none().text_size(META).text_color(t.muted).child(props.status!)),
    )
    .when(props.resolveButton !== null, (el) => el.child(props.resolveButton!))
    .child(
      h_flex()
        .min_w(AGE_MIN)
        .flex_none()
        .justify_end()
        .child(div().text_size(META).text_color(t.muted).child(ago(props.updatedAt, props.now))),
    )
}

export interface FactsLineProps {
  readonly project: string | null
  readonly askerHarness: string | null
  readonly askerTitle: string | null
  readonly updatedAt: number
  readonly now: number
  readonly machine: string | null
  readonly issue: {
    readonly id: string
    readonly number: number
    readonly title: string
    readonly active: boolean
    readonly disabled: boolean
    readonly onPress: (cx: Context) => void
  } | null
  readonly openSession: { readonly id: string; readonly onPress: (cx: Context) => void } | null
  readonly disconnected: boolean
  readonly closed: boolean
}

export const askFactsLine = (t: Theme, props: FactsLineProps): Element =>
  h_flex()
    .w_full()
    .flex_wrap()
    .items_center()
    .gap(INLINE_GAP)
    .when(props.project !== null && props.project !== "", (el) =>
      el.child(div().text_size(META).font_medium().text_color(t.muted).child(props.project!)),
    )
    .when(props.askerHarness !== null && props.askerTitle !== null, (el) =>
      el
        .child(
          svg(icon(harnessVisual(props.askerHarness!, []).icon))
            .size(INLINE_ICON)
            .flex_none()
            .text_color(t.muted),
        )
        .child(div().text_size(META).text_color(t.muted).child(props.askerTitle!)),
    )
    .child(div().text_size(META).text_color(t.muted).child(ago(props.updatedAt, props.now)))
    .when(props.machine !== null, (el) =>
      el.child(div().text_size(META).text_color(t.muted).child(`on ${props.machine}`)),
    )
    .when(props.issue !== null, (el) => {
      const issue = props.issue!
      const label = `I-${issue.number}`

      if (issue.disabled) return el.child(div().text_size(META).text_color(t.muted).child(label))

      return el.child(
        button(issue.id, label)
          .selected(issue.active)
          .px(6)
          .h(ROW_HEIGHT)
          .items_center()
          .rounded(RADIUS)
          .text_size(META)
          .font_medium()
          .text_color(issue.active ? t.foreground : t.muted)
          .when(issue.active, (b) => b.bg(t.selected))
          .when(!issue.active, (b) => b.hover((s) => s.bg(t.hover).text_color(t.foreground)))
          .cursor_pointer()
          .tooltip(`I-${issue.number} ${issue.title}`)
          .on_click((_e, cx) => {
            cx.stop_propagation()
            issue.onPress(cx)
          })
          .child(label),
      )
    })
    .when(props.openSession !== null, (el) =>
      el.child(
        button(props.openSession!.id, "Open session")
          .text_size(BODY)
          .font_medium()
          .text_color(t.muted)
          .hover((s) => s.text_color(t.foreground))
          .cursor_pointer()
          .on_click((_e, cx) => {
            cx.stop_propagation()
            props.openSession!.onPress(cx)
          })
          .child("Open session"),
      ),
    )
    .when(props.disconnected, (el) => el.child(div().text_size(META).text_color(t.muted).child("disconnected")))
    .when(props.closed, (el) => el.child(div().text_size(META).text_color(t.muted).child("closed elsewhere")))

export interface QuestionMeasurements {
  head: number
  facts: number
  words: number
  controls: number
  look: number
  answer: number
}

export const emptyMeasurements = (): QuestionMeasurements => ({
  head: 0,
  facts: 0,
  words: 0,
  controls: 0,
  look: 0,
  answer: 0,
})

export const naturalPaneHeight = (m: QuestionMeasurements, hasWords: boolean, hasMore: boolean): number => {
  const parts = [
    m.head,
    m.facts,
    hasWords ? m.words : 0,
    hasMore ? ROW_HEIGHT : 0,
    m.controls,
    m.look,
    m.answer,
  ].filter((h) => h > 0)

  if (parts.length === 0) return 0

  return PANE_PAD_Y * 2 + parts.reduce((sum, h) => sum + h, 0) + Math.max(0, parts.length - 1) * INLINE_GAP + 4
}

export const pinnedPaneHeight = (m: QuestionMeasurements): number => {
  const parts = [m.head, m.facts, m.look, m.answer].filter((h) => h > 0)

  return PANE_PAD_Y * 2 + parts.reduce((sum, h) => sum + h, 0) + parts.length * INLINE_GAP + 4
}

export interface QuestionPaneProps {
  readonly id: string
  readonly isPage: boolean
  readonly title: string
  readonly tone: Color
  readonly total: number
  readonly hasPrev: boolean
  readonly hasNext: boolean
  readonly onPrev: (cx: Context) => void
  readonly onNext: (cx: Context) => void
  readonly resolveButton: Element | null
  readonly onPutAway: (cx: Context) => void
  readonly facts: Element
  readonly words: Element | null
  readonly wordsCut: boolean
  readonly expanded: boolean
  readonly onToggleExpanded: (cx: Context) => void
  readonly controls: readonly Element[]
  readonly evidence: readonly Evidence[]
  readonly pulls: readonly PullRow[]
  readonly isEvidenceActive: (ev: Evidence) => boolean
  readonly onToggleEvidence: (ev: Evidence, cx: Context) => void
  readonly onStepEvidence: (delta: 1 | -1, cx: Context) => void
  readonly closedNotice: string | null
  readonly awayNotice: string | null
  readonly answer: Element | null
  readonly scrollAll: boolean
  readonly maxHeight: number | null
  readonly onMeasure?: (part: keyof QuestionMeasurements, height: number, cx: Context) => void
}

const evidenceChip = (
  t: Theme,
  ev: Evidence,
  pulls: readonly PullRow[],
  active: boolean,
  onPress: (cx: Context) => void,
): Element => {
  const mark =
    ev.kind.kind === "pull"
      ? (() => {
          const { repository, number } = ev.kind

          const known = pulls.find(
            (row) => row.number === number && row.repository.toLowerCase() === repository.toLowerCase(),
          )

          return known
            ? pullIcon(t, known.state)
            : svg(icon("pull-request")).size(INLINE_ICON).flex_none().text_color(t.muted)
        })()
      : fileGlyph(t, ev.kind.path)

  return button(`ev-${ev.id}`, ev.label)
    .selected(active)
    .h(TAB_HEIGHT)
    .max_w(CHIP_MAX_W)
    .px(CONTROL_INSET_X)
    .gap(6)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .tooltip(ev.detail)
    .when(active, (el) => el.bg(t.selected))
    .when(!active, (el) =>
      el
        .bg(t.background)
        .border(1)
        .border_color(t.input)
        .hover((s) => s.bg(t.hover)),
    )
    .on_click((_e, cx) => {
      cx.stop_propagation()
      onPress(cx)
    })
    .child(mark)
    .child(oneLine(ev.label).flex_initial().min_w(0).text_size(BODY).text_color(t.foreground))
}

const evidenceSection = (
  t: Theme,
  items: readonly Evidence[],
  pulls: readonly PullRow[],
  isActive: (ev: Evidence) => boolean,
  onToggle: (ev: Evidence, cx: Context) => void,
): Element =>
  v_flex()
    .id("question-to-look-at")
    .flex_none()
    .w_full()
    .gap(INLINE_GAP_TIGHT)
    .child(div().text_size(META).font_medium().text_color(t.muted).child("To look at"))
    .child(
      h_flex()
        .w_full()
        .flex_wrap()
        .gap(INLINE_GAP_TIGHT)
        .children(items.map((ev) => evidenceChip(t, ev, pulls, isActive(ev), (cx) => onToggle(ev, cx)))),
    )

const paneHeader = (t: Theme, props: QuestionPaneProps): Element =>
  h_flex()
    .flex_none()
    .w_full()
    .items_start()
    .gap(INLINE_GAP)
    .child(
      div()
        .flex_1()
        .min_w(0)
        .whitespace_normal()
        .text_size(TITLE)
        .font_semibold()
        .text_color(props.tone)
        .child(props.title),
    )
    .child(
      h_flex()
        .flex_none()
        .h(ROW_HEIGHT)
        .items_center()
        .gap(INLINE_GAP_TIGHT)
        .child(div().text_size(META).text_color(t.muted).child(`${props.total} left`))
        .when(props.total > 1, (el) =>
          el
            .child(
              iconButton(t, "attention-prev", "chevron-left", "Previous waiting item", props.onPrev, {
                disabled: !props.hasPrev,
              }).tooltip("Previous waiting item"),
            )
            .child(
              iconButton(t, "attention-next", "chevron-right", "Next waiting item", props.onNext, {
                disabled: !props.hasNext,
              }).tooltip("Next waiting item"),
            ),
        )
        .when(props.resolveButton !== null, (el) => el.child(props.resolveButton!))
        .child(iconButton(t, "attention-put-away", "chevron-down", "Put away", props.onPutAway).tooltip("Put away")),
    )

const measurePart = (
  el: Element,
  part: keyof QuestionMeasurements,
  onMeasure?: (part: keyof QuestionMeasurements, height: number, cx: Context) => void,
): Element => {
  if (!onMeasure) return el

  return el.on_size_change((size, cx) => {
    onMeasure(part, size.height / Number(settings().zoom ?? 1), cx)
  })
}

export const surfaceCard = (t: Theme, el: ReturnType<typeof v_flex>): ReturnType<typeof v_flex> =>
  el.rounded(PANE_RADIUS).border(1).border_color(t.input).bg(t.background).shadow_sm()

export const questionPane = (t: Theme, props: QuestionPaneProps): Element => {
  const head = measurePart(paneHeader(t, props), "head", props.onMeasure)
  const facts = measurePart(div().flex_none().w_full().child(props.facts), "facts", props.onMeasure)

  const look =
    props.evidence.length > 0
      ? measurePart(
          evidenceSection(t, props.evidence, props.pulls, props.isEvidenceActive, props.onToggleEvidence),
          "look",
          props.onMeasure,
        )
      : null

  const moreButton = props.wordsCut
    ? button("question-show-more", props.expanded ? "Show less" : "Show more")
        .flex_none()
        .h(ROW_HEIGHT)
        .px(0)
        .items_center()
        .text_size(BODY)
        .font_medium()
        .text_color(t.muted)
        .hover((s) => s.text_color(t.foreground))
        .cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation()
          props.onToggleExpanded(cx)
        })
        .child(props.expanded ? "Show less" : "Show more")
    : null

  const controlsBlock =
    props.controls.length > 0
      ? measurePart(
          v_flex()
            .id(`question-controls-${props.id}`)
            .flex_none()
            .w_full()
            .max_w(READ_MAX)
            .gap(INLINE_GAP)
            .children([...props.controls]),
          "controls",
          props.onMeasure,
        )
      : null

  const wordsInner =
    props.words !== null
      ? measurePart(div().flex_none().w_full().max_w(READ_MAX).child(props.words), "words", props.onMeasure)
      : null

  const notices =
    props.closedNotice !== null || props.awayNotice !== null
      ? v_flex()
          .flex_none()
          .w_full()
          .gap(INLINE_GAP_TIGHT)
          .when(props.closedNotice !== null, (el) =>
            el.child(
              div()
                .w_full()
                .whitespace_normal()
                .text_size(BODY)
                .line_height(BODY_LINE)
                .text_color(t.blocked)
                .child(props.closedNotice!),
            ),
          )
          .when(props.awayNotice !== null, (el) =>
            el.child(
              div()
                .w_full()
                .whitespace_normal()
                .text_size(BODY)
                .line_height(BODY_LINE)
                .text_color(t.blocked)
                .child(props.awayNotice!),
            ),
          )
      : null

  const answerFooter =
    notices !== null || props.answer !== null
      ? measurePart(
          v_flex()
            .id(`question-answer-${props.id}`)
            .flex_none()
            .w_full()
            .pt(INLINE_GAP_TIGHT)
            .gap(INLINE_GAP_TIGHT)
            .when(notices !== null, (el) => el.child(notices!))
            .when(props.answer !== null, (el) => el.child(props.answer!)),
          "answer",
          props.onMeasure,
        )
      : null

  const topCombined = v_flex()
    .flex_none()
    .w_full()
    .gap(INLINE_GAP)
    .child(head)
    .child(facts)
    .when(wordsInner !== null, (el) => el.child(wordsInner!))
    .when(moreButton !== null, (el) => el.child(h_flex().w_full().child(moreButton!)))
    .when(controlsBlock !== null, (el) => el.child(controlsBlock!))
    .when(look !== null, (el) => el.child(look!))

  const content = props.scrollAll
    ? v_flex()
        .id(`question-pane-${props.id}`)
        .w_full()
        .when(props.isPage, (el) => el.flex_initial())
        .when(!props.isPage, (el) => el.flex_1())
        .min_h(0)
        .px(PANE_PAD_X)
        .py(PANE_PAD_Y)
        .gap(INLINE_GAP)
        .child(
          v_flex()
            .id(`question-body-scroll-${props.id}`)
            .w_full()
            .when(props.isPage, (el) => el.flex_initial())
            .when(!props.isPage, (el) => el.flex_1())
            .min_h(0)
            .overflow_y_scrollbar()
            .child(topCombined),
        )
        .when(answerFooter !== null, (el) => el.child(answerFooter!))
    : (() => {
        const wordsScroll =
          wordsInner !== null
            ? v_flex()
                .id(`question-words-scroll-${props.id}`)
                .w_full()
                .when(props.isPage, (el) => el.flex_initial())
                .when(!props.isPage, (el) => el.flex_1())
                .min_h(0)
                .overflow_y_scrollbar()
                .child(wordsInner)
            : null

        const hasMiddle = wordsScroll !== null || moreButton !== null || controlsBlock !== null

        return v_flex()
          .id(`question-pane-${props.id}`)
          .w_full()
          .when(props.isPage, (el) => el.flex_initial())
          .when(!props.isPage, (el) => el.flex_1())
          .min_h(0)
          .px(PANE_PAD_X)
          .py(PANE_PAD_Y)
          .gap(INLINE_GAP)
          .child(head)
          .child(facts)
          .when(hasMiddle, (el) =>
            el.child(
              v_flex()
                .when(props.isPage, (m) => m.flex_initial())
                .when(!props.isPage, (m) => m.flex_1())
                .min_h(0)
                .w_full()
                .gap(INLINE_GAP)
                .when(wordsScroll !== null, (m) => m.child(wordsScroll!))
                .when(moreButton !== null, (m) => m.child(h_flex().flex_none().w_full().child(moreButton!)))
                .when(controlsBlock !== null, (m) => m.child(controlsBlock!)),
            ),
          )
          .when(look !== null, (el) => el.child(look!))
          .when(answerFooter !== null, (el) => el.child(answerFooter!))
      })()

  return v_flex()
    .id("question-pane")
    .w_full()
    .min_w(0)
    .min_h(0)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_key_down((e, cx) => {
      if (props.evidence.length === 0) return

      if (e.key === "left") {
        cx.stop_propagation()
        props.onStepEvidence(-1, cx)
      } else if (e.key === "right") {
        cx.stop_propagation()
        props.onStepEvidence(1, cx)
      }
    })
    .when(props.isPage, (el) =>
      surfaceCard(t, el.flex_none())
        .when(props.maxHeight !== null, (card) => card.max_h(props.maxHeight!))
        .items_center()
        .child(
          v_flex()
            .w_full()
            .max_w(READ_MAX + 2 * PANE_PAD_X)
            .flex_initial()
            .min_h(0)
            .child(content),
        ),
    )
    .when(!props.isPage, (el) => el.size_full().child(content))
}
