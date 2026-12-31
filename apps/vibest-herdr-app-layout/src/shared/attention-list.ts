import type { Waiting } from "@vibest/state/asked"
import { groupByProject } from "@vibest/state/attention"
import type { FileIssue } from "@vibest/state/panel-file"
import type { VibestAttention, VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { environmentPlace, relativeTime, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, Popover, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { answerFor, askKey } from "./attention-selection.ts"
import type { OpenThing } from "./attention-state.ts"
import { iconPlace, sectionLabel } from "./card.ts"
import { environmentName } from "./control-name.ts"
import { button } from "./controls.ts"
import { harnessVisual } from "./harness-visual.ts"
import { CHROME_ICON, icon, inlineIconButton } from "./icon-button.ts"
import { plain } from "./selectable-text.ts"
import type { AskContext } from "./shared-asks.ts"
import { BAR_HEIGHT, BAR_PAD, showSidebarButton } from "./sidebar-toggle.ts"
import { BODY, BODY_LINE, BODY_LINE_PX, META, TITLE } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { BUTTON_SM_HEIGHT, INLINE_GAP, INLINE_GAP_TIGHT, PANE_RADIUS, RADIUS } from "./tokens.ts"
import { thingTile, TILE_SM, TILE_XS } from "./tool-tile.ts"

export const LEAD_TILE = TILE_SM

export interface RowInfo {
  readonly key: string
  readonly id: string
  readonly title: string
  readonly asker: AskContext | null
  readonly askerName: string
  readonly subagent: string | null
  readonly sessionDir: string | null
  readonly disconnected: boolean
  readonly closed: boolean
  readonly busy: boolean
  readonly status: string | null
  readonly drafted: boolean
  readonly target: ReturnType<typeof answerFor>["target"]
  readonly canAnswer: boolean
}

export const leadGlyph = (t: Theme, info: RowInfo, size: number): Element =>
  h_flex()
    .size(size)
    .flex_none()
    .items_center()
    .justify_center()
    .child(
      info.asker !== null
        ? thingTile(harnessVisual(info.asker.harness, []).icon, size)
        : svg(icon("attention")).size(Math.min(CHROME_ICON, size)).flex_none().text_color(t.blocked),
    )

export const questionRow = (
  t: Theme,
  item: Waiting,
  info: RowInfo,
  isSelected: boolean,
  now: number,
  onPress: (cx: Context) => void,
): Element => {
  const sub = h_flex()
    .w_full()
    .gap(6)
    .items_center()
    .child(div().flex_initial().min_w(0).truncate().text_size(META).text_color(t.muted).child(info.askerName))
    .when(info.subagent !== null, (el) =>
      el.child(div().flex_initial().min_w(0).truncate().text_size(META).text_color(t.muted).child(info.subagent!)),
    )
    .child(div().flex_none().text_size(META).text_color(t.muted).child(relativeTime(item.updatedAt, now)))
    .when(info.status !== null, (el) =>
      el.child(
        div()
          .flex_none()
          .text_size(META)
          .text_color(info.closed ? t.blocked : t.muted)
          .child(info.status!),
      ),
    )
    .when(info.drafted, (el) =>
      el.child(div().flex_1()).child(div().flex_none().text_size(META).text_color(t.foreground).child("Draft")),
    )

  const body = v_flex()
    .flex_1()
    .min_w(0)
    .gap(2)
    .child(
      div()
        .w_full()
        .whitespace_normal()
        .text_size(BODY)
        .line_height(BODY_LINE)
        .max_h(BODY_LINE_PX * 2)
        .overflow_hidden()
        .text_color(info.disconnected || info.closed ? t.muted : t.foreground)
        .child(info.title),
    )
    .child(sub)

  return button(`ask-${info.id}`, info.title)
    .selected(isSelected)
    .w_full()
    .px(8)
    .py(6)
    .gap(8)
    .items_start()
    .rounded(RADIUS)
    .cursor_pointer()
    .when(isSelected, (el) => el.bg(t.selected))
    .when(!isSelected, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => onPress(cx))
    .child(leadGlyph(t, info, LEAD_TILE).mt(1))
    .child(body)
}

export const dismissButton = (
  t: Theme,
  item: Waiting,
  info: RowInfo,
  onDismiss: (item: VibestAttention, cx: Context) => void,
): Element | null => {
  if ("agent" in item || info.disconnected || info.closed || info.busy) return null

  return button("attention-dismiss", "Dismiss")
    .flex_none()
    .h(24)
    .px(8)
    .items_center()
    .rounded(RADIUS)
    .text_size(META)
    .font_medium()
    .text_color(t.muted)
    .hover((el) => el.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .tooltip("Close it without an answer")
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      onDismiss(item, cx)
    })
    .child("Dismiss")
}

export const backButton = (t: Theme, label: string, onBack: (cx: Context) => void): Element =>
  button("attention-back", label)
    .flex_none()
    .h(BUTTON_SM_HEIGHT)
    .pl(4)
    .pr(8)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(RADIUS)
    .text_size(BODY)
    .font_medium()
    .text_color(t.muted)
    .hover((el) => el.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .tooltip("Back  Esc")
    .on_click((_e, cx) => onBack(cx))
    .child(svg(icon("chevron-left")).size(CHROME_ICON).flex_none())
    .child(label)

export const listHeadBar = (
  t: Theme,
  opts: {
    readonly isPage: boolean
    readonly from: string | null
    readonly sidebarHidden: boolean
    readonly inset: number
    onBack(cx: Context): void
  },
): Element =>
  h_flex()
    .flex_none()
    .w_full()
    .h(BAR_HEIGHT)
    .pl(opts.from !== null ? 6 : opts.inset > 0 ? opts.inset : 16)
    .pr(8)
    .py(BAR_PAD)
    .items_center()
    .gap(INLINE_GAP)
    .when(opts.isPage && opts.sidebarHidden, (el) => el.child(showSidebarButton(t, "hub-toggle-sidebar")))
    .when(opts.from !== null, (el) => el.child(backButton(t, opts.from!, opts.onBack)))
    .when(opts.from === null, (el) =>
      el.child(
        div().flex_1().min_w(0).truncate().text_size(TITLE).font_semibold().text_color(t.foreground).child("Attention"),
      ),
    )

export const narrowQuestionBar = (
  t: Theme,
  opts: {
    readonly isPage: boolean
    readonly from: string | null
    readonly sidebarHidden: boolean
    readonly inset: number
    readonly index: number
    readonly total: number
    readonly flyoutOpen: boolean
    readonly listWidth: number
    readonly flyoutMaxH: number
    readonly listContent: () => Element
    readonly dismiss: Element | null
    readonly windowButtons: Element | null
    onBack(cx: Context): void
    onToggleFlyout(cx: Context): void
    onSetFlyout(open: boolean, cx: Context): void
    onStep(delta: -1 | 1, cx: Context): void
  },
): Element => {
  const listLabel = `${opts.index + 1} of ${opts.total}`
  const atStart = opts.index === 0
  const atEnd = opts.index + 1 >= opts.total

  const trigger = button("attention-list-toggle", `Questions, ${listLabel}`)
    .flex_none()
    .h(BUTTON_SM_HEIGHT)
    .px(8)
    .gap(6)
    .items_center()
    .rounded(RADIUS)
    .cursor_pointer()
    .when(opts.flyoutOpen, (el) => el.bg(t.selected).text_color(t.foreground))
    .when(!opts.flyoutOpen, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      opts.onToggleFlyout(cx)
    })
    .child(svg(icon("view-list")).size(CHROME_ICON).flex_none())
    .child(div().text_size(META).font_medium().child(listLabel))

  const popover = Popover.new("attention-flyout")
    .anchor("top_left")
    .open(opts.flyoutOpen)
    .on_open_change((next, cx) => opts.onSetFlyout(next, cx))
    .trigger(trigger)
    .when(opts.flyoutOpen, (el) =>
      el.content(
        v_flex()
          .id("attention-flyout-list")
          .w(opts.listWidth)
          .max_h(opts.flyoutMaxH)
          .p(8)
          .rounded(PANE_RADIUS)
          .border(1)
          .border_color(t.border)
          .bg(t.popover)
          .shadow_lg()
          .overflow_y_scrollbar()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(opts.listContent()),
      ),
    )

  return h_flex()
    .id("attention-qbar")
    .flex_none()
    .w_full()
    .h(BAR_HEIGHT)
    .pl(opts.inset > 0 ? opts.inset : 6)
    .pr(8)
    .py(BAR_PAD)
    .items_center()
    .gap(INLINE_GAP_TIGHT)
    .when(opts.isPage && opts.sidebarHidden, (el) => el.child(showSidebarButton(t, "hub-toggle-sidebar")))
    .when(opts.from !== null, (el) => el.child(backButton(t, opts.from!, opts.onBack)))
    .child(popover)
    .child(div().flex_1())
    .child(
      inlineIconButton(t, "attention-prev", "chevron-up", "Previous question", (cx) => opts.onStep(-1, cx))
        .disabled(atStart)
        .when(atStart, (el) => el.opacity(0.4))
        .tooltip("Previous question  ⌥↑"),
    )
    .child(
      inlineIconButton(t, "attention-next", "chevron-down", "Next question", (cx) => opts.onStep(1, cx))
        .disabled(atEnd)
        .when(atEnd, (el) => el.opacity(0.4))
        .tooltip("Next question  ⌥↓"),
    )
    .when(opts.dismiss !== null, (el) => el.child(opts.dismiss!))
    .when(opts.windowButtons !== null, (el) => el.child(opts.windowButtons!))
}

export const listContents = (
  t: Theme,
  opts: {
    readonly isPage: boolean
    readonly groups: readonly ProjectGroup[]
    readonly listed: readonly Waiting[]
    readonly selectedKey: string
    readonly now: number
    infoOf(item: Waiting, group: ProjectGroup | null): RowInfo
    onPick(key: string, cx: Context): void
  },
): Element => {
  const drawRow = (item: Waiting, group: ProjectGroup | null): Element => {
    const key = askKey(item)

    return questionRow(t, item, opts.infoOf(item, group), key === opts.selectedKey, opts.now, (cx) =>
      opts.onPick(key, cx),
    )
  }

  if (opts.isPage) {
    return v_flex()
      .w_full()
      .gap(12)
      .children(
        groupByProject(opts.listed, opts.groups).map((section) =>
          v_flex()
            .w_full()
            .gap(2)
            .child(sectionLabel(section.group?.label ?? section.key, t.muted))
            .children(section.items.map((item) => drawRow(item, section.group))),
        ),
      )
  }

  return v_flex()
    .w_full()
    .gap(2)
    .children(opts.listed.map((item) => drawRow(item, null)))
}

export interface QuestionHeadProps {
  readonly state: VibestState
  readonly item: Waiting
  readonly info: RowInfo
  readonly isPair: boolean
  readonly open: OpenThing | null
  readonly linkedIssue: VibestIssue | null
  readonly openSession: ((cx: Context) => void) | null
  readonly statusRight: Element
  readonly now: number
  readonly windowButtons: Element | null
  onDismiss(item: VibestAttention, cx: Context): void
  onOpenIssue(ref: FileIssue, cx: Context): void
}

export const questionHead = (t: Theme, props: QuestionHeadProps): Element => {
  const { state, item, info, isPair, open, linkedIssue, openSession } = props
  const dismiss = isPair ? dismissButton(t, item, info, props.onDismiss) : null
  const place = environmentPlace(state, item.environmentId)
  const machine = place.label === null ? "this computer" : environmentName(place)

  const who =
    openSession !== null
      ? button("attention-open-session", info.askerName)
          .flex_initial()
          .min_w(0)
          .px(4)
          .rounded(4)
          .items_center()
          .text_size(META)
          .font_medium()
          .text_color(t.foreground)
          .hover((el) => el.bg(t.hover))
          .cursor_pointer()
          .tooltip("Open session")
          .on_click((_e, cx) => {
            cx.stop_propagation()
            openSession(cx)
          })
          .child(div().min_w(0).truncate().child(info.askerName))
      : div()
          .flex_initial()
          .min_w(0)
          .truncate()
          .text_size(META)
          .font_medium()
          .text_color(info.asker && !info.disconnected ? t.foreground : t.muted)
          .child(info.askerName)

  const issueButton =
    !("agent" in item) && linkedIssue !== null
      ? ((): Element => {
          const ref: FileIssue = {
            issueId: linkedIssue.issueId,
            number: linkedIssue.number,
            environmentId: item.environmentId,
          }

          const isOpen = open?.target.kind === "issue" && open.target.issue.issueId === ref.issueId
          const label = `I-${ref.number}`

          return button("attention-issue-link", label)
            .flex_none()
            .px(4)
            .rounded(4)
            .items_center()
            .text_size(META)
            .text_color(isOpen ? t.foreground : t.muted)
            .when(isOpen, (el) => el.bg(t.selected))
            .when(!isOpen, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
            .cursor_pointer()
            .tooltip(`${label} ${linkedIssue.title}`)
            .on_click((_e, cx) => {
              cx.stop_propagation()
              props.onOpenIssue(ref, cx)
            })
            .child(label)
        })()
      : null

  return v_flex()
    .id("attention-head")
    .w_full()
    .flex_none()
    .pl(16)
    .pr(8)
    .py(8)
    .gap(2)
    .child(
      h_flex()
        .w_full()
        .min_h(24)
        .items_start()
        .gap(12)
        .child(
          div()
            .flex_1()
            .min_w(0)
            .text_size(TITLE)
            .font_semibold()
            .text_color(t.foreground)
            .child(plain(`attention-title-${info.id}`, info.title)),
        )
        .when(dismiss !== null, (el) => el.child(dismiss!))
        .when(isPair && props.windowButtons !== null, (el) => el.child(props.windowButtons!)),
    )
    .child(
      h_flex()
        .w_full()
        .min_h(24)
        .items_center()
        .gap(12)
        .child(
          h_flex()
            .flex_wrap()
            .flex_initial()
            .min_w(0)
            .items_center()
            .gap(8)
            .child(
              h_flex()
                .flex_initial()
                .min_w(0)
                .items_center()
                .gap(6)
                .child(iconPlace(leadGlyph(t, info, TILE_XS)))
                .child(who),
            )
            .when(info.subagent !== null, (el) =>
              el.child(
                div().flex_initial().min_w(0).truncate().text_size(META).text_color(t.muted).child(info.subagent!),
              ),
            )
            .child(div().flex_none().text_size(META).text_color(t.muted).child(`on ${machine}`))
            .when(issueButton !== null, (el) => el.child(issueButton!))
            .child(
              div().flex_none().text_size(META).text_color(t.muted).child(relativeTime(item.updatedAt, props.now)),
            ),
        )
        .child(props.statusRight),
    )
}
