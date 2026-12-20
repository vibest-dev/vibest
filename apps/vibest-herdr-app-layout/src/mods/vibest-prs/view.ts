import { relativeTime } from "@vibest/state/vibest-model"
import { h_flex, Scrollbar, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { button, readable } from "../../shared/controls.ts"
import { icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { PANEL_ICONS } from "../../shared/panel-tab-list.ts"
import { BODY, META, SECTION } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_Y,
  CONTROL_INSET_X,
  HEADING_HEIGHT,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS,
  RADIUS_SMALL,
  TAG_INSET_X,
} from "../../shared/tokens.ts"
import type { PullList, PullRow } from "./prs-data.ts"

interface PullUi {
  readonly now: number
  readonly showCurrent: boolean
  readonly lists: readonly PullList[]
  readonly session: (pull: PullRow) => string | undefined
  readonly links: ReadonlyMap<string, number>
  readonly expanded: ReadonlySet<string>
  readonly notice: string
  readonly refresh: (cx: Context) => void
  readonly toggle: (name: string, cx: Context) => void
}

const review = { APPROVED: "Approved", CHANGES_REQUESTED: "Changes requested", REVIEW_REQUIRED: "Review required" }

const status = (t: Theme, pull: PullRow) => {
  if (pull.state === "MERGED") return { color: t.ansi5, label: "Merged" }

  if (pull.state === "CLOSED") return { color: t.ansi1, label: "Closed" }

  if (pull.isDraft) return { color: t.muted, label: "Draft" }

  return { color: t.ansi2, label: "Open" }
}

const checks = (t: Theme, value: PullRow["checks"]) => {
  if (value === "SUCCESS") return { color: t.ansi2, label: "✓ Passed" }

  if (value === "FAILURE" || value === "ERROR") return { color: t.ansi1, label: "× Failed" }

  return { color: t.ansi3, label: "◷ Pending" }
}

const chip = (t: Theme, label: string): Element =>
  div().min_w(0).max_w(180).px(TAG_INSET_X).rounded(RADIUS_SMALL).bg(t.border).truncate().child(label)

const row = (t: Theme, ui: PullUi, pull: PullRow, current = false): Element => {
  const state = status(t, pull)
  const ci = checks(t, pull.checks)
  const session = ui.session(pull)
  const issue = ui.links.get(pull.key)
  const title = `#${pull.number} ${pull.title}`
  const refs = `${pull.headRefName} → ${pull.baseRefName}`
  const id = `${current ? "branch" : "pull"}-${pull.key}`

  return button(id, "Open on GitHub", title)
    .flex_col()
    .items_stretch()
    .w_full()
    .min_w(0)
    .flex_none()
    .gap(INLINE_GAP_TIGHT)
    .rounded(RADIUS)
    .px(CONTROL_INSET_X)
    .py(CARD_INSET_Y)
    .text_size(META)
    .when(current, (el) => el.bg(t.surface).border_1().border_color(t.border))
    .hover((el) => el.bg(t.hover))
    .cursor_pointer()
    .tooltip(`${title} · ${refs} · Open on GitHub`)
    .on_click((_, cx) => cx.open_url(pull.url))
    .child(
      h_flex()
        .items_center()
        .gap(INLINE_GAP)
        .min_w(0)
        .child(svg(PANEL_ICONS.prs).size(INLINE_ICON).flex_none().text_color(state.color))
        .child(div().flex_1().min_w(0).text_size(BODY).font_semibold().truncate().child(title))
        .child(
          div()
            .flex_none()
            .text_color(t.muted)
            .child(relativeTime(Date.parse(pull.updatedAt), ui.now)),
        ),
    )
    .child(
      h_flex()
        .items_center()
        .min_w(0)
        .gap(INLINE_GAP_TIGHT)
        .child(div().flex_1().min_w(0).text_color(t.muted).truncate().child(refs))
        .child(div().flex_none().text_color(t.ansi2).child(`+${pull.additions}`))
        .child(div().flex_none().text_color(t.ansi1).child(`−${pull.deletions}`)),
    )
    .child(
      h_flex()
        .items_center()
        .flex_wrap()
        .gap(INLINE_GAP)
        .text_color(t.muted)
        .child(div().text_color(state.color).child(state.label))
        .when(!!pull.checks, (el) => el.child(div().text_color(ci.color).child(ci.label)))
        .when(!!pull.reviewDecision, (el) => el.child(div().child(review[pull.reviewDecision])))
        .when(pull.mergeable === "CONFLICTING", (el) => el.child(div().text_color(t.ansi1).child("Conflicts")))
        .when(!!pull.author, (el) => el.child(div().child(`@${pull.author.login}`)))
        .when(!!session, (el) => el.child(chip(t, session)))
        .when(!!issue, (el) => el.child(chip(t, `I-${issue}`))),
    )
}

const heading = (label: string): Element =>
  h_flex().h(HEADING_HEIGHT).items_center().px(CONTROL_INSET_X).text_size(SECTION).font_semibold().child(label)

const repository = (t: Theme, ui: PullUi, list: PullList) => {
  const expanded = ui.expanded.has(list.name)
  const count = list.total > list.open.length ? `${list.open.length} of ${list.total}` : String(list.total)

  return v_flex()
    .id(list.name)
    .w_full()
    .flex_none()
    .gap(INLINE_GAP_TIGHT)
    .when(ui.lists.length > 1, (el) => el.child(heading(list.name).text_color(t.accent)))
    .when(ui.showCurrent, (panel) =>
      panel.child(heading("This branch")).child(
        list.current
          ? row(t, ui, list.current, true)
          : readable("no-pull", list.branch ? `No pull request for ${list.branch}` : "Detached HEAD")
              .text_color(t.muted)
              .px(CONTROL_INSET_X)
              .truncate(),
      ),
    )
    .child(heading(`Open · ${count}`))
    .when(!list.open.length, (el) =>
      el.child(readable("no-open", "No open pull requests").px(CONTROL_INSET_X).text_color(t.muted)),
    )
    .children(list.open.map((pull) => row(t, ui, pull)))
    .when(list.merged.length > 0, (el) =>
      el.child(
        button("recent-" + list.name, expanded ? "Collapse recently merged" : "Expand recently merged", list.name)
          .h(HEADING_HEIGHT)
          .items_center()
          .gap(INLINE_GAP_TIGHT)
          .px(CONTROL_INSET_X)
          .rounded(RADIUS)
          .text_size(SECTION)
          .font_semibold()
          .cursor_pointer()
          .hover((item) => item.bg(t.hover))
          .on_click((_, cx) => ui.toggle(list.name, cx))
          .child(svg(icon(expanded ? "chevron-down" : "chevron-right")).size(INLINE_ICON))
          .child("Recently merged"),
      ),
    )
    .when(expanded, (el) => el.children(list.merged.map((pull) => row(t, ui, pull))))
}

export const pullsView = (t: Theme, ui: PullUi): Element =>
  v_flex()
    .id("prs")
    .size_full()
    .min_h(0)
    .overflow_hidden()
    .bg(t.background)
    .text_color(t.foreground)
    .text_size(BODY)
    .child(
      h_flex()
        .flex_none()
        .items_center()
        .h(36)
        .px(PANEL_INSET)
        .gap(INLINE_GAP)
        .child(
          div()
            .flex_1()
            .min_w(0)
            .px(CONTROL_INSET_X)
            .truncate()
            .font_semibold()
            .child(ui.lists.length === 1 ? ui.lists[0].name : "Pull requests"),
        )
        .child(
          iconButton(
            t,
            "prs-refresh",
            "mods/vibest-agents/refresh-cw.svg",
            "Refresh pull requests",
            ui.refresh,
          ).tooltip("Refresh pull requests"),
        ),
    )
    .when(!!ui.notice, (el) =>
      el.child(
        readable("prs-note", ui.notice)
          .flex_none()
          .px(PANEL_INSET + CONTROL_INSET_X)
          .py(CARD_INSET_Y)
          .text_color(t.muted),
      ),
    )
    .child(
      div()
        .flex_1()
        .min_h(0)
        .relative()
        .child(
          v_flex()
            .id("prs-list")
            .absolute()
            .inset_0()
            .overflow_y_scroll()
            .p(PANEL_INSET)
            .gap(INLINE_GAP)
            .children(ui.lists.map((list) => repository(t, ui, list))),
        )
        .child(Scrollbar.vertical("prs-list").absolute().inset_0()),
    )
