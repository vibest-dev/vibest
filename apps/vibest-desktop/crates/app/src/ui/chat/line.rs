//! One line of the conversation: a message, the agent's words, a step, or what a turn came to.

use std::sync::Arc;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::clipboard::Clipboard;
use gpui_kit::component::shimmer::ShimmerText;
use gpui_kit::component::text::TextView;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, Context, Div, FontWeight, InteractiveElement, IntoElement, ParentElement, SharedString, Stateful,
    StatefulInteractiveElement, Styled, Window, div, px, relative,
};
use vibest_state::chat::{Item, Line, Message, Outcome, Sender, TurnResult, count, duration, result_parts};
use vibest_state::model::{ThemeColor, relative_time};

use super::{COLUMN, ChatView};
use crate::live::now;
use crate::store::Store;
use crate::style::{
    CARD_INSET_X, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS, ROW_HEIGHT, SECTION_GAP,
    palette, scaled, themed,
};
use crate::theme::Palette;
use crate::ui::parts::{Chevron, color, harness_tile, icon, id, raised};

/// The height of a step, and of a line of text.
const STRIP: f32 = 28.;
pub(super) const TEXT_LINE: f32 = 22.;
/// How far the steps of a group stand under it.
const INSIDE: f32 = 22.;
/// The person's message takes at most this part of the column.
const OWN_WIDTH: f32 = 0.8;
/// The lines a long message folds to: the person's, and another agent's.
const OWN_LINES: usize = 12;
/// How a message sent from here looks until the conversation has it.
const SENDING: f32 = 0.6;
const OTHER_LINES: usize = 6;
/// About as many letters as a line of a message has.
const LETTERS: usize = 80;
const HARNESS_TILE: f32 = 18.;

/// The head of a line that opens.
pub(super) struct Strip {
    pub glyph: AnyElement,
    pub words: AnyElement,
    /// What came of it, at the right end.
    pub end: Option<AnyElement>,
    pub opens: bool,
}

impl ChatView {
    pub(super) fn line(&mut self, at: usize, _: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        // The first line in sight asks for the older ones.
        if at == 0 {
            self.conversation
                .update(cx, |conversation, cx| conversation.read_older(cx));
        }
        let Some(row) = self.rows.all().get(at).cloned() else {
            return div().into_any_element();
        };
        let (p, key) = (palette(cx), row.key.as_str());
        let body = match &row.line {
            Line::Item(item) => self.item(at, key, item, cx),
            Line::Group { title, running, .. } => {
                let words = says(key, title, *running);
                self.fold(at, key, "search", words, cx)
            }
            Line::Worked { title, .. } => self.fold(at, key, "layers", title.clone().into_any_element(), cx),
            Line::Failed(why) => raised(v_flex(), p)
                .my(scaled(INLINE_GAP))
                .px(scaled(CARD_INSET_X))
                .py(scaled(INLINE_GAP))
                .border_color(color(p.blocked))
                .child(div().font_weight(FontWeight::MEDIUM).child("The turn failed"))
                .child(div().text_color(color(p.muted)).child(why.clone()))
                .into_any_element(),
            Line::Ended {
                milliseconds,
                outcome,
                result,
                answer,
            } => ended(key, *milliseconds, *outcome, result, answer.as_deref(), p),
            Line::Working { started_at } => {
                let says = match self.conversation.read(cx).chat().requests.is_empty() {
                    true => ShimmerText::new("Working").id("chat-working").into_any_element(),
                    false => h_flex()
                        .id("chat-asks")
                        .gap(scaled(INLINE_GAP_TIGHT))
                        .text_color(color(p.blocked))
                        .child(icon("mods/chat/lock.svg", INLINE_ICON))
                        .child("Waits for your answer")
                        .test_support()
                        .into_any_element(),
                };
                h_flex()
                    .h(scaled(STRIP))
                    .px(scaled(CONTROL_INSET_X))
                    .gap(scaled(INLINE_GAP_TIGHT))
                    .text_color(color(p.muted))
                    .child(says)
                    .child(format!("· {}", duration(now() - started_at)))
                    .into_any_element()
            }
        };
        let column = div().w_full().min_w_0().max_w(scaled(COLUMN));
        h_flex()
            .w_full()
            .justify_center()
            .child(column.when(row.inside, |el| el.pl(scaled(INSIDE))).child(body))
            .into_any_element()
    }

    fn item(&mut self, at: usize, key: &str, item: &Item, cx: &mut Context<Self>) -> AnyElement {
        let p = palette(cx);
        match item {
            Item::Message(message) => match &message.from {
                Sender::Person => self.own_message(at, key, message, cx),
                Sender::Session {
                    environment_id,
                    session_id,
                    title,
                } => self.agents_message(at, key, message, [environment_id, session_id, title], cx),
                Sender::System { name } => self.system_message(at, key, message, name, cx),
            },
            Item::Text { text, .. } => {
                let last = self.rows.turn_of(at) + 1 == self.conversation.read(cx).chat().turns.len();
                let live = last && self.conversation.read(cx).chat().working();
                markdown(key, text)
                    .stream_fade(live)
                    .py(scaled(INLINE_GAP_TIGHT + 2.))
                    .into_any_element()
            }
            Item::Reasoning { text, .. } => {
                let chat = self.conversation.read(cx).chat();
                let turn = &chat.turns[self.rows.turn_of(at)];
                let thinking = turn.ended_at.is_none() && turn.items.last().is_some_and(|last| last.id() == key);
                let words = if thinking { "Thinking…" } else { "Thought" };
                let strip = Strip {
                    glyph: sign("mods/chat/lightbulb.svg", p),
                    words: says(key, words, thinking),
                    end: None,
                    opens: text.is_some(),
                };
                let detail = text.as_ref().map(|text| {
                    div()
                        .pl(scaled(CONTROL_INSET_X + INSIDE))
                        .pb(scaled(INLINE_GAP))
                        .text_color(color(p.muted))
                        .child(markdown(key, text))
                        .into_any_element()
                });
                self.opening(at, key, strip, detail, cx)
            }
            Item::Step(step) => self.step(at, key, step, cx),
            Item::Note { text, .. } => {
                let rule = || div().flex_1().h(px(1.)).bg(color(p.border));
                h_flex()
                    .my(scaled(SECTION_GAP * 2.))
                    .gap(scaled(CARD_INSET_X))
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(rule())
                    .child(text.clone())
                    .child(rule())
                    .into_any_element()
            }
        }
    }

    /// The line that others fold into.
    fn fold(&self, at: usize, key: &str, glyph: &str, words: AnyElement, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let strip = Strip {
            glyph: sign(glyph, p),
            words,
            end: None,
            opens: true,
        };
        self.strip(at, key, strip, cx)
            .text_color(color(p.muted))
            .test_support()
            .into_any_element()
    }

    pub(super) fn strip(&self, at: usize, key: &str, strip: Strip, cx: &Context<Self>) -> Stateful<Div> {
        let p = palette(cx);
        let (hover, ring) = (color(p.hover), color(p.accent));
        let open = self.is_open(key);
        h_flex()
            .id(id(format!("chat-{key}")))
            .w_full()
            .min_w_0()
            .h(scaled(STRIP))
            .px(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(ring.alpha(0.))
            .child(strip.glyph)
            .child(
                h_flex()
                    .flex_initial()
                    .min_w_0()
                    .gap(scaled(INLINE_GAP))
                    .child(strip.words),
            )
            .when(strip.opens, |el| {
                el.child(Chevron { open })
                    .cursor_pointer()
                    .tab_index(0)
                    .focus_visible(move |s| s.border_color(ring))
                    .hover(move |s| s.bg(hover))
                    .on_click(cx.listener(move |this, _, _, cx| this.toggle(at, cx)))
            })
            .child(div().flex_1())
            .children(strip.end.map(|end| {
                h_flex()
                    .flex_none()
                    .gap(scaled(INLINE_GAP_TIGHT))
                    .text_size(scaled(META))
                    .text_color(color(p.muted))
                    .child(end)
            }))
    }

    fn own_message(&self, at: usize, key: &str, message: &Message, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let group = SharedString::from(format!("chat-message-{key}"));
        let below = h_flex()
            .h(scaled(ROW_HEIGHT))
            .gap(scaled(INLINE_GAP_TIGHT))
            .text_size(scaled(META))
            .text_color(color(p.dim))
            .invisible()
            .group_hover(group.clone(), |s| s.visible())
            .child(relative_time(Some(message.sent_at), now()))
            .child(Clipboard::new(id(format!("chat-copy-{key}"))).value(shared(&message.text)));
        v_flex()
            .id(id(format!("chat-{key}")))
            .group(group)
            .w_full()
            .items_end()
            .pt(scaled(SECTION_GAP))
            .when(message.sending, |el| el.opacity(SENDING))
            .child(
                raised(v_flex(), p)
                    .max_w(relative(OWN_WIDTH))
                    .px(scaled(CARD_INSET_X))
                    .py(scaled(INLINE_GAP))
                    .bg(color(p.hover))
                    .children(self.folded_text(at, key, &message.text, OWN_LINES, cx)),
            )
            .child(below)
            .test_support()
            .into_any_element()
    }

    /// A message of another agent: who sent it leads to that session.
    fn agents_message(
        &self,
        at: usize,
        key: &str,
        message: &Message,
        [environment_id, session_id, title]: [&String; 3],
        cx: &Context<Self>,
    ) -> AnyElement {
        let p = palette(cx);
        let mut sessions = self.store.read(cx).snapshot().state.sessions.iter();
        let session = sessions.find(|session| session.is(environment_id, session_id));
        let harness = session.map_or("", |session| session.session.harness.as_str());
        let (environment_id, session_id) = (environment_id.clone(), session_id.clone());
        let open = Store::on(&self.store, move |store, cx| {
            store.open_session(&environment_id, &session_id, cx)
        });
        let head = h_flex()
            .gap(scaled(INLINE_GAP))
            .child(harness_tile(harness, HARNESS_TILE, None, color(p.background)))
            .child(
                div()
                    .id(id(format!("chat-sender-{key}")))
                    .min_w_0()
                    .truncate()
                    .font_weight(FontWeight::MEDIUM)
                    .cursor_pointer()
                    .hover(|s| s.underline())
                    .on_click(open)
                    .child(title.clone())
                    .test_support(),
            )
            .child(div().flex_1().text_color(color(p.dim)).child("to this agent"))
            .child(
                div()
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(relative_time(Some(message.sent_at), now())),
            );
        v_flex()
            .w_full()
            .my(scaled(INLINE_GAP))
            .px(scaled(CARD_INSET_X))
            .py(scaled(INLINE_GAP))
            .gap(scaled(INLINE_GAP_TIGHT))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .child(head)
            .children(self.folded_text(at, key, &message.text, OTHER_LINES, cx))
            .into_any_element()
    }

    /// A message of Vibest or a plugin: one quiet line that opens.
    fn system_message(&self, at: usize, key: &str, message: &Message, name: &str, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let first = message.text.lines().next().unwrap_or_default();
        let words = div()
            .min_w_0()
            .truncate()
            .text_color(color(p.muted))
            .child(format!("{name} · {first}"));
        let strip = Strip {
            glyph: sign("layers", p),
            words: words.into_any_element(),
            end: None,
            opens: true,
        };
        let detail = div()
            .pl(scaled(CONTROL_INSET_X + INSIDE))
            .pb(scaled(INLINE_GAP))
            .text_color(color(p.muted))
            .child(shared(&message.text));
        self.opening(at, key, strip, Some(detail.into_any_element()), cx)
    }

    /// A message's text, folded to so many lines until it is opened.
    fn folded_text(&self, at: usize, key: &str, text: &Arc<str>, lines: usize, cx: &Context<Self>) -> Vec<AnyElement> {
        let p = palette(cx);
        let (open, long) = (self.is_open(key), is_long(text, lines));
        let more = long.then(|| {
            div()
                .id(id(format!("chat-more-{key}")))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .cursor_pointer()
                .hover(|s| s.underline())
                .on_click(cx.listener(move |this, _, _, cx| this.toggle(at, cx)))
                .child(if open { "Show less" } else { "Show all" })
                .test_support()
                .into_any_element()
        });
        let text = div()
            .min_w_0()
            .line_height(scaled(TEXT_LINE))
            .when(long && !open, |el| el.line_clamp(lines))
            .child(shared(text));
        [text.into_any_element()].into_iter().chain(more).collect()
    }
}

/// Whether a text takes more lines than these in a message.
fn is_long(text: &str, lines: usize) -> bool {
    let taken = text.lines().map(|line| 1 + line.chars().count() / LETTERS);
    taken.sum::<usize>() > lines
}

/// Without a copy, so that the text on screen is known to be the same one.
fn shared(text: &Arc<str>) -> SharedString {
    text.clone().into()
}

pub(super) fn sign(glyph: &str, p: &Palette) -> AnyElement {
    icon(glyph, INLINE_ICON).text_color(color(p.muted)).into_any_element()
}

/// Words in one line; a light runs over them while what they tell goes on.
pub(super) fn says(key: &str, words: &str, goes_on: bool) -> AnyElement {
    match goes_on {
        true => ShimmerText::new(words.to_string())
            .id(id(format!("chat-light-{key}")))
            .into_any_element(),
        false => div().min_w_0().truncate().child(words.to_string()).into_any_element(),
    }
}

fn markdown(key: &str, text: &Arc<str>) -> TextView {
    TextView::markdown(id(format!("chat-text-{key}")), shared(text))
        .selectable(true)
        .code_block_actions(|block, _: &mut Window, _: &mut App| Clipboard::new("chat-copy-code").value(block.code()))
        .line_height(scaled(TEXT_LINE))
}

/// Lines that went and lines that came, in the colours of a diff.
/// Nothing is said of the lines that went when nobody knows them.
pub(super) fn line_counts(added: usize, removed: Option<usize>, p: &Palette) -> Vec<AnyElement> {
    let part = |many: usize, text: String, tone| {
        let text = div().text_color(themed(tone, p)).child(text);
        (many > 0).then(|| text.into_any_element())
    };
    let added = part(added, format!("+{added}"), ThemeColor::Ansi2);
    let removed = removed.and_then(|removed| part(removed, format!("−{removed}"), ThemeColor::Ansi1));
    added.into_iter().chain(removed).collect()
}

/// What a turn came to: "4m 12s · 3 files +48 −6 · 5 commands, 1 failed".
fn ended(
    key: &str,
    milliseconds: i64,
    outcome: Outcome,
    result: &TurnResult,
    answer: Option<&Item>,
    p: &Palette,
) -> AnyElement {
    let took = duration(milliseconds);
    let took = match outcome {
        Outcome::Done => took,
        Outcome::Failed => format!("Failed after {took}"),
        Outcome::Stopped => format!("Stopped after {took}"),
    };
    let files = (result.files > 0).then(|| {
        h_flex()
            .gap(scaled(INLINE_GAP_TIGHT))
            .child(format!("· {}", count(result.files, "file", "files")))
            .children(line_counts(result.added, result.removed, p))
    });
    let copy = answer.and_then(|answer| match answer {
        Item::Text { text, .. } => Some(Clipboard::new(id(format!("chat-copy-{key}"))).value(shared(text))),
        _ => None,
    });
    h_flex()
        .h(scaled(ROW_HEIGHT))
        .mb(scaled(SECTION_GAP))
        .gap(scaled(INLINE_GAP_TIGHT))
        .text_size(scaled(META))
        .text_color(color(p.muted))
        .child(took)
        .children(files)
        .children(result_parts(result).into_iter().map(|part| format!("· {part}")))
        .children(copy)
        .into_any_element()
}
