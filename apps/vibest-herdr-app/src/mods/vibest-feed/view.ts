import { h_flex, Input, type InputState, Textarea, type TextareaState, TextView, v_flex } from "gpui-base"
import { type Color, type Context, div, type Element, svg } from "gpui-kit"
import type { PaneInfo } from "herdr"

import { card, chevronButton, foldRow } from "../../shared/card.ts"
import type { MenuPlace } from "../../shared/context-menu.ts"
import { BUTTON, ICON, icon, iconButton, SMALL_ICON } from "../../shared/icon-button.ts"
import { paneHeader } from "../../shared/pane-header.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CARD_INSET_ACTION,
  CARD_INSET_X,
  CARD_INSET_Y,
  CARD_PART_GAP,
  CARD_ROW_HEIGHT,
  CARD_STACK_GAP,
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS,
  RADIUS_SMALL,
  ROW_HEIGHT,
  SECTION_GAP,
  TAG_INSET_X,
  hoverFill,
} from "../../shared/tokens.ts"
import {
  type FeedRow,
  feedRows,
  replyLine,
  replyTime,
  searchReplies,
  type TurnReply,
} from "../../shared/turn-replies.ts"

export interface FeedUi {
  readonly input: TextareaState
  readonly search: InputState
  clearSearch(cx: Context): void
  readonly sending: boolean
  readonly tall: boolean
  readonly note: string
  markRead(ids: readonly string[], cx: Context): void
  toggleOpen(id: string, cx: Context): void
  toggleRun(key: string, cx: Context): void
  send(cx: Context): void
  select(id: string, text: string | null, end: MenuPlace | null): void
  quote(reply: TurnReply, cx: Context): void
  readonly quotes: readonly string[]
  removeQuote(index: number, cx: Context): void
}

export interface FeedState {
  readonly pane: PaneInfo | null
  readonly home: string
  readonly head: number
  readonly replies: readonly TurnReply[]
  readonly repliesFailed: boolean
  readonly read: ReadonlySet<string>
  readonly open: ReadonlySet<string>
  readonly openRuns: ReadonlySet<string>
  readonly query: string
  readonly here: boolean
  readonly stopped: boolean
  readonly now: number
}

const BAND_INSET_Y = SECTION_GAP / 2
const BODY_INSET_END = CARD_INSET_X - CARD_INSET_ACTION

interface Card {
  readonly reply: TurnReply
  readonly number: number
  readonly unread: boolean
  readonly shown: boolean
  readonly query: string
  readonly now: number
}

const attribute = (text: string, color: Color): Element =>
  div().flex_none().text_size(SMALL()).text_color(color).child(text)

const cardHeader = (t: Theme, item: Card, ui: FeedUi, action: Element): Element =>
  h_flex()
    .h(BUTTON)
    .gap(INLINE_GAP)
    .items_center()
    .child(attribute(`#${item.number}`, t.dim))
    .child(attribute(replyTime(item.reply.created, item.now), t.dim))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_size(TEXT())
        .text_color(t.muted)
        .child(item.shown ? "" : replyLine(item.reply.reply, item.query)),
    )
    .when(item.shown, (el) =>
      el.child(
        iconButton(t, `reply-quote-${item.reply.id}`, "mods/vibest-feed/quote.svg", (cx) => ui.quote(item.reply, cx)),
      ),
    )
    .child(action)

const cardBody = (t: Theme, item: Card, ui: FeedUi): Element =>
  div()
    .text_size(TEXT())
    .text_color(item.unread ? t.foreground : t.muted)
    .child(
      TextView.markdown(`reply-text-${item.reply.id}`, item.reply.reply)
        .selectable(true)
        .on_selection_change((selection) =>
          ui.select(item.reply.id, selection?.text ?? null, selection?.position ?? null),
        ),
    )

const replyCard = (t: Theme, shown: boolean): ReturnType<typeof v_flex> =>
  card(t, v_flex().flex_none(), shown ? "raised" : "quiet")
    .pr(CARD_INSET_ACTION)
    .gap(CARD_PART_GAP)

const unreadReply = (t: Theme, item: Card, ui: FeedUi): Element =>
  replyCard(t, true)
    .child(
      cardHeader(
        t,
        item,
        ui,
        iconButton(t, `reply-read-${item.reply.id}`, "check", (cx) => ui.markRead([item.reply.id], cx)),
      ),
    )
    .child(
      div()
        .pr(BODY_INSET_END)
        .child(cardBody(t, item, ui)),
    )

const readReply = (t: Theme, item: Card, ui: FeedUi): Element =>
  replyCard(t, item.shown)
    .child(
      div()
        .id(`reply-${item.reply.id}`)
        .cursor_pointer()
        .on_click((_e, cx) => ui.toggleOpen(item.reply.id, cx))
        .child(cardHeader(t, item, ui, chevronButton(item.shown))),
    )
    .when(item.shown, (el) =>
      el.child(
        div()
          .pr(BODY_INSET_END)
          .child(cardBody(t, item, ui)),
      ),
    )

interface Cards {
  readonly numbers: ReadonlyMap<string, number>
  readonly open: ReadonlySet<string>
  readonly query: string
  readonly now: number
}

const cardOf = (cards: Cards, reply: TurnReply, unread: boolean): Card => ({
  reply,
  number: cards.numbers.get(reply.id) ?? 0,
  unread,
  shown: unread || cards.open.has(reply.id),
  query: cards.query,
  now: cards.now,
})

const readRun = (
  t: Theme,
  key: string,
  replies: readonly TurnReply[],
  shown: boolean,
  cards: Cards,
  ui: FeedUi,
): Element =>
  v_flex()
    .flex_none()
    .gap(CARD_STACK_GAP)
    .child(foldRow(t, `replies-${key}`, `${replies.length} read replies`, shown, (cx) => ui.toggleRun(key, cx)))
    .when(shown, (el) =>
      el.child(
        v_flex()
          .gap(CARD_STACK_GAP)
          .children(replies.map((reply) => readReply(t, cardOf(cards, reply, false), ui))),
      ),
    )

const row = (t: Theme, item: FeedRow, cards: Cards, ui: FeedUi): Element => {
  if (item.kind === "read") return readRun(t, item.key, item.replies, item.open, cards, ui)

  return item.read
    ? readReply(t, cardOf(cards, item.reply, false), ui)
    : unreadReply(t, cardOf(cards, item.reply, true), ui)
}

const feedItems = (state: FeedState): FeedRow[] =>
  state.query.trim() === ""
    ? feedRows(state.replies, state.read, state.openRuns)
    : searchReplies(state.replies, state.query).map((reply) => ({
        kind: "reply",
        reply,
        read: state.read.has(reply.id),
      }))

const searchBar = (t: Theme, state: FeedState, ui: FeedUi): Element =>
  h_flex()
    .flex_none()
    .h(CARD_ROW_HEIGHT)
    .mx(PANEL_INSET)
    .mt(BAND_INSET_Y)
    .mb(BAND_INSET_Y)
    .pl(CARD_INSET_X)
    .pr(CARD_INSET_ACTION)
    .gap(INLINE_GAP)
    .items_center()
    .rounded(RADIUS)
    .bg(t.hover)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(svg(icon("search")).size(SMALL_ICON).flex_none().text_color(t.dim))
    .child(Input.new(ui.search).flex_1().min_w(0).h_full().text_size(TEXT()).text_color(t.foreground))
    .when(state.query !== "", (el) => el.child(iconButton(t, "feed-search-clear", "x", (cx) => ui.clearSearch(cx))))

const note = (t: Theme, text: string): Element =>
  div().px(CARD_INSET_X).py(CARD_INSET_Y).text_size(TEXT()).text_color(t.muted).child(text)

const quoteToken = (t: Theme, label: string, selected: boolean): Element =>
  h_flex()
    .px(TAG_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(RADIUS_SMALL)
    .bg(selected ? hoverFill(t) : t.hover)
    .text_size(SMALL())
    .text_color(t.muted)
    .child(svg("mods/vibest-feed/quote.svg").size(SMALL_ICON).flex_none().text_color(t.dim))
    .child(label)

const quoteChip = (t: Theme, quoted: string, index: number, ui: FeedUi): Element =>
  h_flex()
    .h(ROW_HEIGHT)
    .pl(CONTROL_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(RADIUS_SMALL)
    .bg(t.hover)
    .child(svg("mods/vibest-feed/quote.svg").size(SMALL_ICON).flex_none().text_color(t.dim))
    .child(
      div().flex_1().min_w(0).truncate().text_size(SMALL()).text_color(t.muted).child(quoted.replaceAll(/\s+/g, " ")),
    )
    .child(iconButton(t, `feed-quote-remove-${index}`, "x", (cx) => ui.removeQuote(index, cx)))

const composer = (t: Theme, ui: FeedUi): Element => {
  const tall = ui.tall

  return v_flex()
    .flex_none()
    .px(PANEL_INSET)
    .pt(BAND_INSET_Y)
    .pb(PANEL_INSET)
    .gap(CARD_PART_GAP)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(
      v_flex()
        .py(CARD_INSET_Y)
        .gap(CARD_PART_GAP)
        .rounded(RADIUS)
        .border(1)
        .border_color(t.border)
        .bg(t.background)
        .when(ui.quotes.length > 0, (el) =>
          el.child(
            v_flex()
              .pl(CARD_INSET_Y)
              .pr(CARD_INSET_Y)
              .gap(CARD_STACK_GAP)
              .children(ui.quotes.map((quoted, index) => quoteChip(t, quoted, index, ui))),
          ),
        )
        .child(
          h_flex()
            .pl(CARD_INSET_X)
            .pr(tall ? 0 : CARD_INSET_Y)
            .gap(tall ? INLINE_GAP_TIGHT : INLINE_GAP)
            .items_end()
            .when(tall, (el) => el.flex_col())
            .child(
              h_flex()
                .min_w(0)
                .min_h(BUTTON)
                .items_center()
                .when(tall, (el) => el.w_full())
                .when(!tall, (el) => el.flex_1())
                .child(
                  Textarea.new(ui.input)
                    .w_full()
                    .text_size(TEXT())
                    .text_color(t.foreground)
                    .token((quoted) =>
                      quoteToken(t, quoted.token.label ?? quoted.token.text, quoted.selected).h(quoted.line_height),
                    ),
                ),
            )
            .child(
              h_flex()
                .id("feed-send")
                .size(BUTTON)
                .flex_none()
                .items_center()
                .justify_center()
                .rounded(RADIUS)
                .when(tall, (el) => el.mr(CARD_INSET_Y))
                .bg(ui.sending ? t.hover : t.foreground)
                .text_color(ui.sending ? t.dim : t.background)
                .when(!ui.sending, (el) =>
                  el
                    .cursor_pointer()
                    .hover((s) => s.opacity(0.85))
                    .on_click((_e, cx) => ui.send(cx)),
                )
                .child(svg("mods/vibest-feed/arrow-up.svg").size(ICON)),
            ),
        ),
    )
    .when(ui.note !== "", (el) =>
      el.child(div().px(CARD_INSET_X).text_size(SMALL()).text_color(t.blocked).child(ui.note)),
    )
}

export const feedView = (t: Theme, state: FeedState, ui: FeedUi): Element => {
  const unread = state.replies.filter((reply) => !state.read.has(reply.id))
  const items = feedItems(state)
  const searching = state.query.trim() !== ""

  const cards: Cards = {
    numbers: new Map(state.replies.map((reply, index) => [reply.id, index + 1])),
    open: state.open,
    query: state.query,
    now: state.now,
  }

  return v_flex()
    .id("feed")
    .size_full()
    .min_h(0)
    .bg(t.background)
    .when(state.pane !== null, (el) =>
      el.child(
        div()
          .flex_none()
          .h(state.head)
          .child(state.pane === null ? div() : paneHeader(t, state.pane, state.home)),
      ),
    )
    .when(state.here && state.replies.length > 0, (el) => el.child(searchBar(t, state, ui)))
    .child(
      v_flex()
        .id("feed-replies")
        .flex_1()
        .min_h(0)
        .px(PANEL_INSET)
        .py(BAND_INSET_Y)
        .gap(CARD_STACK_GAP)
        .overflow_y_scrollbar()
        .when(!state.here, (el) => el.child(note(t, "Replies show here for conversations on this machine.")))
        .when(state.here && state.replies.length === 0, (el) =>
          el.child(note(t, state.repliesFailed ? "Couldn't load replies" : "No replies yet.")),
        )
        .when(searching && items.length === 0, (el) => el.child(note(t, "No replies match.")))
        .children(items.map((item) => row(t, item, cards, ui)))
        .when(!searching && unread.length > 1, (el) =>
          el.child(
            h_flex()
              .flex_none()
              .justify_end()
              .pt(BAND_INSET_Y)
              .child(
                div()
                  .id("feed-read-all")
                  .px(CONTROL_INSET_X)
                  .h(ROW_HEIGHT)
                  .flex()
                  .items_center()
                  .rounded(RADIUS)
                  .text_size(SMALL())
                  .text_color(t.muted)
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .cursor_pointer()
                  .on_click((_e, cx) =>
                    ui.markRead(
                      unread.map((reply) => reply.id),
                      cx,
                    ),
                  )
                  .child(`Mark all ${unread.length} read`),
              ),
          ),
        ),
    )
    .when(state.stopped, (el) =>
      el.child(div().flex_none().px(PANEL_INSET).child(note(t, "This agent stopped. Send a message to resume it."))),
    )
    .child(composer(t, ui))
}
