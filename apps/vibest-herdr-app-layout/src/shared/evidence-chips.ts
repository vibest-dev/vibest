import { hasForm, layout, rawTextsOf } from "@vibest/a2ui/surface"
import type { Waiting } from "@vibest/state/asked"
import { type Evidence, extractEvidence } from "@vibest/state/evidence"
import type { VibestIssue } from "@vibest/state/project-focus"
import type { PullRow } from "@vibest/state/pulls"
import { type IssueUpdate, sameSession } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import type { ShownUi } from "./attention-card.ts"
import { button, oneLine } from "./controls.ts"
import { fileGlyph } from "./file-badge.ts"
import { icon, INLINE_ICON } from "./icon-button.ts"
import { pullIcon } from "./pull-chrome.ts"
import type { QuestionAnswer } from "./question-answer.ts"
import type { AskContext } from "./shared-asks.ts"
import { BODY, META } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { BUTTON_SM_HEIGHT, CONTROL_INSET_X, INLINE_GAP_TIGHT, RADIUS } from "./tokens.ts"

const CHIP_MAX_W = 300

export interface WaitingEvidenceInput {
  readonly item: Waiting
  readonly shown: ShownUi | null | undefined
  readonly draft: QuestionAnswer | undefined
  readonly asker: AskContext | null
  readonly issue: VibestIssue | null
  readonly projectIssues: readonly VibestIssue[]
  readonly feedIssues: readonly IssueUpdate[]
  readonly pulls: readonly PullRow[]
}

export const waitingEvidence = ({
  item,
  shown,
  draft,
  asker,
  issue,
  projectIssues,
  feedIssues,
  pulls,
}: WaitingEvidenceInput): Evidence[] => {
  if ("agent" in item) {
    const request = draft?.request
    const agentForm = request && "fields" in request ? request : null
    const projectId = item.agent.session.projectId

    const linkedIssues = [
      ...projectIssues,
      ...feedIssues.filter((each) => each.environmentId === item.environmentId),
    ].filter(
      (each, index, list) =>
        each.projectId === projectId &&
        each.sessions.some((s) => sameSession(s, item.agent.session)) &&
        list.findIndex((other) => other.issueId === each.issueId) === index,
    )

    const texts = [item.summary, item.more ?? "", agentForm?.description ?? "", item.agent.session.task ?? ""].filter(
      (value) => value !== "",
    )

    return extractEvidence(texts, linkedIssues, pulls)
  }

  const tree = shown?.state === "drawn" ? layout(shown.surface, shown.data) : null
  const withForm = hasForm(shown?.state ?? null, tree)

  const texts = [
    item.summary,
    ...(tree !== null ? rawTextsOf(tree) : []),
    ...(!withForm && asker?.task ? [asker.task] : []),
  ]

  return extractEvidence(texts, issue ? [issue] : [], pulls)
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
    .h(BUTTON_SM_HEIGHT)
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

export const evidenceSection = (
  t: Theme,
  items: readonly Evidence[],
  pulls: readonly PullRow[],
  isActive: (ev: Evidence) => boolean,
  onPress: (ev: Evidence, cx: Context) => void,
): Element | null => {
  if (items.length === 0) return null

  return v_flex()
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
        .children(items.map((ev) => evidenceChip(t, ev, pulls, isActive(ev), (cx) => onPress(ev, cx)))),
    )
}
