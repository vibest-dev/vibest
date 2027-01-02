import type { Waiting } from "@vibest/state/asked"
import { groupByProject } from "@vibest/state/attention"
import type { FileIssue } from "@vibest/state/panel-file"
import type { VibestAttention, VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { environmentPlace, relativeTime, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, Popover, v_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { answerFor, askKey } from "./attention-selection.ts"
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
import {
  BUTTON_SM_HEIGHT,
  CARD_INSET_X,
  CARD_PART_GAP,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  MENU_ITEM_RADIUS,
  PANE_RADIUS,
  RADIUS,
  ROW_HEIGHT,
} from "./tokens.ts"
import { thingTile, TILE_SM, TILE_XS } from "./tool-tile.ts"

export const LEAD_TILE = TILE_SM

export interface RowInfo {
  readonly key: string
  readonly id: string
  readonly title: string
  readonly asker: AskContext | null
  readonly askerName: string | null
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
    .when(info.askerName !== null, (el) =>
      el.child(div().flex_initial().min_w(0).truncate().text_size(META).text_color(t.muted).child(info.askerName!)),
    )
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

export const waitingLine = (
  t: Theme,
  item: Waiting,
  info: RowInfo,
  now: number,
  onPress: (cx: Context) => void,
): Element => {
  const fact = (words: string, color = t.muted): Element =>
    div().flex_none().text_size(META).text_color(color).child(words)

  return button(`ask-${info.id}`, info.title)
    .w_full()
    .h(ROW_HEIGHT)
    .px(CARD_INSET_X - CARD_PART_GAP)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(MENU_ITEM_RADIUS)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => onPress(cx))
    .child(leadGlyph(t, info, LEAD_TILE))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_size(BODY)
        .text_color(info.disconnected || info.closed ? t.muted : t.foreground)
        .child(info.title),
    )
    .when(info.status !== null, (el) => el.child(fact(info.status!, info.closed ? t.blocked : t.muted)))
    .when(info.drafted, (el) => el.child(fact("Draft", t.foreground)))
    .child(fact(relativeTime(item.updatedAt, now)))
}

const dismissButton = (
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

export const listHeadBar = (
  t: Theme,
  opts: {
    readonly sidebarHidden: boolean
    readonly inset: number
  },
): Element =>
  h_flex()
    .flex_none()
    .w_full()
    .h(BAR_HEIGHT)
    .pl(opts.inset > 0 ? opts.inset : 16)
    .pr(8)
    .py(BAR_PAD)
    .items_center()
    .gap(INLINE_GAP)
    .when(opts.sidebarHidden, (el) => el.child(showSidebarButton(t, "hub-toggle-sidebar")))
    .child(
      div().flex_1().min_w(0).truncate().text_size(TITLE).font_semibold().text_color(t.foreground).child("Attention"),
    )

export const questionTitle = (t: Theme, id: string, title: string): Element =>
  div()
    .w_full()
    .text_size(TITLE)
    .font_semibold()
    .text_color(t.foreground)
    .child(plain(`attention-title-${id}`, title))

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

export interface TopBarProps {
  readonly state: VibestState
  readonly item: Waiting
  readonly info: RowInfo
  readonly isPage: boolean
  readonly isPair: boolean
  readonly sidebarHidden: boolean
  readonly inset: number
  readonly index: number
  readonly total: number
  readonly flyoutOpen: boolean
  readonly listWidth: number
  readonly flyoutMaxH: number
  readonly listContent: () => Element
  readonly openLeft: Element | null
  readonly linkedIssue: VibestIssue | null
  readonly openSession: ((cx: Context) => void) | null
  readonly now: number
  readonly windowButtons: Element | null
  onToggleFlyout(cx: Context): void
  onSetFlyout(open: boolean, cx: Context): void
  onStep(delta: -1 | 1, cx: Context): void
  onDismiss(item: VibestAttention, cx: Context): void
  onOpenIssue(ref: FileIssue, cx: Context): void
}

const whoLeft = (t: Theme, props: TopBarProps): Element => {
  const { state, item, info, linkedIssue, openSession } = props
  const place = environmentPlace(state, item.environmentId)
  const machine = place.label === null ? "this computer" : environmentName(place)

  const name = info.askerName

  const who =
    name === null
      ? null
      : openSession !== null
        ? button("attention-open-session", name)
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
            .child(div().min_w(0).truncate().child(name))
        : div()
            .flex_initial()
            .min_w(0)
            .truncate()
            .text_size(META)
            .font_medium()
            .text_color(info.asker && !info.disconnected ? t.foreground : t.muted)
            .child(name)

  const issueButton =
    !("agent" in item) && linkedIssue !== null
      ? ((): Element => {
          const ref: FileIssue = {
            issueId: linkedIssue.issueId,
            number: linkedIssue.number,
            environmentId: item.environmentId,
          }

          const label = `I-${ref.number}`

          return button("attention-issue-link", label)
            .flex_none()
            .px(4)
            .rounded(4)
            .items_center()
            .text_size(META)
            .text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .cursor_pointer()
            .tooltip(`${label} ${linkedIssue.title}`)
            .on_click((_e, cx) => {
              cx.stop_propagation()
              props.onOpenIssue(ref, cx)
            })
            .child(label)
        })()
      : null

  return h_flex()
    .flex_1()
    .min_w(0)
    .overflow_hidden()
    .items_center()
    .gap(8)
    .child(
      h_flex()
        .flex_initial()
        .min_w(0)
        .items_center()
        .gap(6)
        .child(iconPlace(leadGlyph(t, info, TILE_XS)))
        .when(who !== null, (el) => el.child(who!)),
    )
    .when(info.subagent !== null, (el) =>
      el.child(div().flex_initial().min_w(0).truncate().text_size(META).text_color(t.muted).child(info.subagent!)),
    )
    .child(div().flex_none().text_size(META).text_color(t.muted).child(`on ${machine}`))
    .when(issueButton !== null, (el) => el.child(issueButton!))
    .child(div().flex_none().text_size(META).text_color(t.muted).child(relativeTime(item.updatedAt, props.now)))
}

export const topBar = (t: Theme, props: TopBarProps): Element => {
  const { isPage, isPair, sidebarHidden, inset, openLeft } = props
  const dismiss = dismissButton(t, props.item, props.info, props.onDismiss)

  const navRight =
    !isPair && props.total > 1
      ? ((): Element => {
          const listLabel = `${props.index + 1} of ${props.total}`
          const atStart = props.index === 0
          const atEnd = props.index + 1 >= props.total

          const trigger = button("attention-list-toggle", `Questions, ${listLabel}`)
            .flex_none()
            .h(BUTTON_SM_HEIGHT)
            .px(8)
            .gap(6)
            .items_center()
            .rounded(RADIUS)
            .cursor_pointer()
            .when(props.flyoutOpen, (el) => el.bg(t.selected).text_color(t.foreground))
            .when(!props.flyoutOpen, (el) =>
              el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)),
            )
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => {
              cx.stop_propagation()
              props.onToggleFlyout(cx)
            })
            .child(svg(icon("view-list")).size(CHROME_ICON).flex_none())
            .child(div().text_size(META).font_medium().child(listLabel))

          const popover = Popover.new("attention-flyout")
            .anchor("top_right")
            .open(props.flyoutOpen)
            .on_open_change((next, cx) => props.onSetFlyout(next, cx))
            .trigger(trigger)
            .when(props.flyoutOpen, (el) =>
              el.content(
                v_flex()
                  .id("attention-flyout-list")
                  .w(props.listWidth)
                  .max_h(props.flyoutMaxH)
                  .p(8)
                  .rounded(PANE_RADIUS)
                  .border(1)
                  .border_color(t.border)
                  .bg(t.popover)
                  .shadow_lg()
                  .overflow_y_scrollbar()
                  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                  .child(props.listContent()),
              ),
            )

          return h_flex()
            .flex_none()
            .items_center()
            .gap(INLINE_GAP_TIGHT)
            .child(popover)
            .child(
              inlineIconButton(t, "attention-prev", "chevron-up", "Previous question", (cx) => props.onStep(-1, cx))
                .disabled(atStart)
                .when(atStart, (el) => el.opacity(0.4))
                .tooltip("Previous question  ⌥↑"),
            )
            .child(
              inlineIconButton(t, "attention-next", "chevron-down", "Next question", (cx) => props.onStep(1, cx))
                .disabled(atEnd)
                .when(atEnd, (el) => el.opacity(0.4))
                .tooltip("Next question  ⌥↓"),
            )
        })()
      : null

  const leftPad =
    isPage && !isPair
      ? inset > 0
        ? inset
        : sidebarHidden
          ? 8
          : openLeft !== null
            ? 12
            : 16
      : openLeft !== null
        ? 12
        : 16

  return h_flex()
    .id("attention-qbar")
    .flex_none()
    .w_full()
    .h(BAR_HEIGHT)
    .pl(leftPad)
    .pr(8)
    .py(BAR_PAD)
    .items_center()
    .gap(INLINE_GAP)
    .when(isPage && !isPair && sidebarHidden, (el) => el.child(showSidebarButton(t, "hub-toggle-sidebar")))
    .child(openLeft !== null ? openLeft : whoLeft(t, props))
    .child(
      h_flex()
        .flex_none()
        .items_center()
        .gap(INLINE_GAP_TIGHT)
        .when(navRight !== null, (el) => el.child(navRight!))
        .when(dismiss !== null, (el) => el.child(dismiss!))
        .when(props.windowButtons !== null, (el) => el.child(props.windowButtons!)),
    )
}
