import {
  agentCards,
  type FocusItem,
  focusOf,
  projectRows,
  waitsForYou,
  openIssueCount,
} from "@vibest/state/project-focus"
import type { ProjectMember } from "@vibest/state/project-groups"
import { h_flex, v_flex } from "gpui-base"
import { type Color, div, type Element, svg } from "gpui-kit"

import { card, sectionLabel } from "../../shared/card.ts"
import { controlName, sessionName } from "../../shared/control-name.ts"
import { button, readable } from "../../shared/controls.ts"
import { EMPTY_STATE_ICON, icon } from "../../shared/icon-button.ts"
import { showPanelTab } from "../../shared/panel-tabs.ts"
import { peekSession, type Selected } from "../../shared/session-ui.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_X,
  CARD_PART_GAP,
  CARD_STACK_GAP,
  INLINE_GAP,
  PANEL_INSET,
  ROW_HEIGHT,
  SECTION_GAP,
} from "../../shared/tokens.ts"
import { focusCardTarget, overviewUnknown, type ProjectBundle } from "./panel-data.ts"
import { paneText } from "./panel-parts.ts"

const focusCard = (t: Theme, item: FocusItem): Element => {
  const target = focusCardTarget(item)

  const open =
    target === null
      ? null
      : () => {
          if (target === "issues") showPanelTab(target)
          else peekSession(target)
        }

  const name =
    item.session && item.kind !== "issue"
      ? controlName(item.kind === "attention" ? item.title + " for" : "Open session", sessionName(item.session.session))
      : item.title

  return card(t, `focus-${item.id}`, name, open)
    .gap(CARD_PART_GAP)
    .child(
      (target === null || item.kind === "session" ? readable("title", item.title) : div().child(item.title))
        .text_size(BODY)
        .text_color(t.foreground),
    )
    .when(item.detail !== "", (el) => el.child(div().truncate().text_size(META).text_color(t.dim).child(item.detail)))
}

const focusSection = (t: Theme, title: string, color: Color, items: readonly FocusItem[]): Element =>
  v_flex()
    .flex_none()
    .gap(CARD_STACK_GAP)
    .child(sectionLabel(title, color))
    .children(items.map((item) => focusCard(t, item)))

const jump = (t: Theme, tab: "agents" | "issues", label: string): Element =>
  button(`overview-${tab}`, "Show", label)
    .h(ROW_HEIGHT)
    .items_center()
    .text_size(META)
    .text_color(t.dim)
    .hover((el) => el.text_color(t.foreground))
    .cursor_pointer()
    .on_click(() => showPanelTab(tab))
    .child(label)

const elsewhere = (t: Theme, working: number, openIssues: number): Element =>
  h_flex()
    .flex_none()
    .px(CARD_INSET_X)
    .gap(INLINE_GAP)
    .items_center()
    .when(working > 0, (el) => el.child(jump(t, "agents", `${working} working`)))
    .when(working > 0 && openIssues > 0, (el) => el.child(div().text_size(META).text_color(t.dim).child("·")))
    .when(openIssues > 0, (el) =>
      el.child(jump(t, "issues", openIssues === 1 ? "1 open issue" : `${openIssues} open issues`)),
    )

export const overviewBody = (
  t: Theme,
  shown: Selected | null,
  member: ProjectMember | null,
  bundle: ProjectBundle | null,
): Element => {
  const unknown = overviewUnknown(member, bundle)

  if (unknown !== "") return paneText(t, unknown)

  const group = shown?.group
  const issues = bundle?.issues ?? []
  const attention = bundle?.attention ?? []
  const cards = agentCards(projectRows(group), issues)
  const focus = focusOf(cards, issues, attention)

  return v_flex()
    .id("overview")
    .flex_1()
    .min_h(0)
    .p(PANEL_INSET)
    .gap(SECTION_GAP)
    .overflow_y_scrollbar()
    .child(
      waitsForYou(focus.status)
        ? readable("attention", focus.headline).text_size(BODY).font_medium().text_color(t.foreground)
        : v_flex()
            .flex_none()
            .items_center()
            .gap(INLINE_GAP)
            .py(SECTION_GAP)
            .text_size(BODY)
            .text_color(t.muted)
            .child(svg(icon("circle-check")).size(EMPTY_STATE_ICON))
            .child(readable("attention", focus.headline)),
    )
    .when(focus.needsYou.length > 0, (el) => el.child(focusSection(t, "Waiting for you", t.blocked, focus.needsYou)))
    .when(focus.toReview.length > 0, (el) => el.child(focusSection(t, "Ready to review", t.done, focus.toReview)))
    .child(elsewhere(t, focus.working.length, openIssueCount(issues)))
}
