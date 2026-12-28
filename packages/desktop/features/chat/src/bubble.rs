//! How a line of the conversation with a bot looks: bubbles, those of the bot at the left with its face, those of the person
//! at the right. Sizes and distances are those of the chat of coss ui (packages/ui/src/chat at 30e2d2bc).

use std::f32::consts::PI;

use rune::{Align, Color, El, Icon, Tx, col, el, icon, row, text};
use rune_kit::{Button, ButtonVariant, ControlSize};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::bot::clock;
use vibest_state::identity::Field;
use vibest_ui::feedback::copy_button;
use vibest_ui::icons;
use vibest_ui::parts::{pill, writing_mark};
use vibest_ui::prose::selectable;
use vibest_ui::style::{
    BORDER_LINE, BUTTON_XS_PADDING, CHAT_BUBBLE_CORNER, CHAT_BUBBLE_PADDING_X, CHAT_BUBBLE_PADDING_Y,
    CHAT_BUBBLE_ROUNDED, CHAT_DATE_PILL_HEIGHT, CHAT_DATE_PILL_PADDING, CHAT_DATE_PILL_TYPOGRAPHY, CHAT_MESSAGE_AVATAR,
    CHAT_MESSAGE_GAP, CHAT_TYPING_INDICATOR_PADDING_X, CHAT_TYPING_INDICATOR_PADDING_Y, CONTROL_INSET_X, INLINE_GAP,
    OPACITY_BUBBLE, SIZE_ICON_SM, SIZE_ICON_XS, SPACING_0_5, SPACING_1, SPACING_1_5, SPACING_2, SPACING_3, SPACING_4,
    TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::tile::bot_face;

use crate::bot::{FORM, Line, Says, Way};
use crate::conversation::{head_key, toggle};
use crate::field::choose;
use crate::line::{Drawing, markdown, side_by_side, words};
use crate::turns::{File, Item};

/// A bubble takes at most this part of the room beside the face.
const WIDTH: f32 = 0.83;
/// So many letters of a message show until the rest is asked for, and how high the end of them grows pale.
const PREVIEW: usize = 500;
const FADE: f32 = 48.0;

impl Drawing<'_> {
    pub fn bot(&self, key: &str, line: &Line) -> El {
        let p = self.p;
        let page = col().w_full().px(CONTROL_INSET_X);
        match line {
            Line::Day(day) => {
                let day = text(day.as_str()).font(CHAT_DATE_PILL_TYPOGRAPHY).color(p.foreground);
                let pill = row()
                    .h(CHAT_DATE_PILL_HEIGHT)
                    .px(CHAT_DATE_PILL_PADDING)
                    .center_y()
                    .radius(CHAT_DATE_PILL_HEIGHT / 2.0)
                    .border(BORDER_LINE, p.border)
                    .fill(p.popover)
                    .child(day);
                page.pt(SPACING_4).items_center().child(pill)
            }
            Line::New => {
                let line = || el().h(BORDER_LINE).grow(1.0).fill(p.input);
                let new = text("New messages").font(TEXT_XS_MEDIUM).color(p.foreground);
                let new = row().w_full().gap(SPACING_3).center_y().children([line(), new, line()]);
                page.key("chat-new").pt(SPACING_4).child(new)
            }
            Line::Says(says) => self.says(key, says),
            Line::Writes(name) => {
                let dots = row()
                    .px(CHAT_TYPING_INDICATOR_PADDING_X)
                    .py(CHAT_TYPING_INDICATOR_PADDING_Y)
                    .corners([
                        CHAT_BUBBLE_ROUNDED,
                        CHAT_BUBBLE_ROUNDED,
                        CHAT_BUBBLE_ROUNDED,
                        CHAT_BUBBLE_CORNER,
                    ])
                    .fill(p.accent)
                    .child(writing_mark(p));
                let words = format!("{name} is typing");
                let said = text(words.as_str()).font(TEXT_XS).color(p.muted_foreground);
                let writes = row().key("chat-writes").role("status").label(words);
                let writes = writes.pl(CHAT_MESSAGE_AVATAR + SPACING_2).gap(SPACING_2).center_y();
                page.pt(CHAT_MESSAGE_GAP).child(writes.child(dots).child(said))
            }
            Line::Failed { why, can_try } => {
                let pane = self.pane.clone();
                let again = can_try.then(|| {
                    let again = pill("Try again", false).on_press(move |app: &mut App, _: &mut Tx| {
                        app[&STORE].say_again(&pane);
                    });
                    again.build(self.k).key("chat-try-again")
                });
                let why = text(why.as_str()).font(TEXT_XS).color(p.muted_foreground);
                let why = selectable(why.wrap_anywhere().align(Align::Center));
                let page = page.pt(CHAT_MESSAGE_GAP).gap(INLINE_GAP).items_center();
                page.child(why).children(again)
            }
        }
    }

    /// A message in its bubble. The first one of a group has the name and the face over it, the last one its time under it.
    fn says(&self, key: &str, says: &Says) -> El {
        let is_own = says.from.is_none();
        let beside = CHAT_MESSAGE_AVATAR + SPACING_2;
        let room = if is_own { self.width } else { self.width - beside };
        let form = self.app[&FORM].zip(says.asks.as_ref());
        let (form, buttons) = form
            .map(|(form, asks)| form(self.app, asks, self.k))
            .unwrap_or_default();
        let files = self.files(files_of(&says.item));
        let files = files.map(|files| if is_own { files.justify_end() } else { files });
        let bubble = self.bubble(key, says, room * WIDTH, form);
        let said = col()
            .grow(1.0)
            .min_w(0.0)
            .gap(SPACING_1)
            .children(files)
            .children(bubble)
            .children(buttons)
            .children(self.foot(says));
        let message = col()
            .key(format!("chat-message-{key}"))
            .role("group")
            .label(says.from.as_deref().unwrap_or("You"))
            .hover_group()
            .w_full()
            .px(CONTROL_INSET_X)
            .pt(if says.is_first { CHAT_MESSAGE_GAP } else { SPACING_1 })
            .gap(SPACING_1);
        let Some(name) = &says.from else {
            return message.child(said.w_full().items_end());
        };
        let head = says.is_first.then(|| {
            let name = text(name.as_str()).font(TEXT_XS_MEDIUM).color(self.p.muted_foreground);
            row().w_full().pl(beside + SPACING_1).child(name.truncate())
        });
        let face = match says.is_first {
            true => bot_face(name, CHAT_MESSAGE_AVATAR),
            false => el().w(CHAT_MESSAGE_AVATAR),
        };
        let line = row().w_full().gap(SPACING_2).items_start();
        message.children(head).child(line.child(face).child(said.items_start()))
    }

    /// The words of a message and what copies them, with the form of what it asks; None for one of files alone.
    fn bubble(&self, key: &str, says: &Says, widest: f32, form: Option<El>) -> Option<El> {
        let p = self.p;
        let is_own = says.from.is_none();
        let (said, all) = self.words_of(key, &says.item)?;
        let first = if says.is_first {
            CHAT_BUBBLE_CORNER
        } else {
            CHAT_BUBBLE_ROUNDED
        };
        let (left, right, fill) = match is_own {
            true => (CHAT_BUBBLE_ROUNDED, first, p.foreground.alpha(OPACITY_BUBBLE)),
            false => (first, CHAT_BUBBLE_ROUNDED, p.accent),
        };
        let bubble = col()
            .max_w(widest)
            .min_w(0.0)
            .shrink()
            .px(CHAT_BUBBLE_PADDING_X)
            .py(CHAT_BUBBLE_PADDING_Y)
            .gap(SPACING_2)
            .corners([left, right, CHAT_BUBBLE_ROUNDED, CHAT_BUBBLE_ROUNDED])
            .fill(fill)
            .children(said);
        let line = row().w_full().gap(SPACING_2).center_y();
        if let Some(form) = form {
            return Some(line.child(bubble.w_full().child(form)));
        }
        let copy = copy_button(self.app, &format!("chat-copy-{key}"), "Copy message", all, self.k);
        let copy = row().group_opacity(0.0, 1.0).child(copy);
        Some(match is_own {
            true => line.justify_end().child(copy).child(bubble),
            false => line.child(bubble).child(copy),
        })
    }

    /// The words of a message, of a long one the beginning until the rest is asked for, and all of them as they were
    /// written.
    fn words_of(&self, key: &str, item: &Item) -> Option<(Vec<El>, String)> {
        let all = match item {
            Item::Message(message) => message.text.as_str(),
            Item::Text { text, .. } => text.as_str(),
            _ => return None,
        };
        if all.is_empty() {
            return None;
        }
        let (beginning, is_open) = (preview(all), self.is_open(key));
        let shown = beginning.filter(|_| !is_open).unwrap_or(all);
        let said = match item {
            Item::Text { id, .. } => {
                let said = markdown(self.app, self.pane, key, shown, self.p.foreground, false, self.k);
                selectable(self.with_named(said, id, shown).build(self.k))
            }
            _ => words(shown).color(self.p.foreground),
        };
        let said = match beginning.is_some() && !is_open {
            true => col().clip_fade(0.0, 0.0, 0.0, FADE).child(said),
            false => said,
        };
        let more = beginning.is_some().then(|| {
            let (pane, of) = (self.pane.clone(), key.to_owned());
            let turn = if is_open { PI } else { 0.0 };
            Button::new(if is_open { "Show less" } else { "Show more" })
                .variant(ButtonVariant::GhostMuted)
                .control_size(ControlSize::Small)
                .trailing_with(move |ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink).rotate(turn))
                .on_press(move |app: &mut App, tx: &mut Tx| toggle(app, &pane, &of, tx))
                .build(self.k)
                .key(head_key(key))
                .ml(-BUTTON_XS_PADDING)
                .self_start()
        });
        Some((std::iter::once(said).chain(more).collect(), all.to_owned()))
    }

    /// When a group ended, and for the person's whether vibestd has it. One that did not get there says why, wherever it
    /// stands, and can be sent again or changed.
    fn foot(&self, says: &Says) -> Option<El> {
        let p = self.p;
        if let Way::Unsent { id, why } = &says.way {
            return Some(self.unsent(*id, why));
        }
        let at = says.at.filter(|_| says.is_last)?;
        let time = text(clock(at)).font(TEXT_XS).color(p.muted_foreground);
        let sign = says.from.is_none().then(|| match says.way {
            Way::Sending => sign(&icons::CLOCK, "Sending", p.muted_foreground),
            _ => sign(&icons::CHECK, "Sent", p.muted_foreground),
        });
        let foot = row().px(SPACING_1).pt(SPACING_0_5).gap(SPACING_1_5).center_y();
        Some(foot.child(time).children(sign))
    }

    fn unsent(&self, id: i64, why: &str) -> El {
        let p = self.p;
        let words = text(format!("Not sent: {why}"))
            .font(TEXT_XS)
            .color(p.destructive_foreground);
        let says = row().gap(SPACING_1_5).center_y();
        let says = says
            .child(sign(&icons::STATUS_BLOCKED, "Not sent", p.destructive_foreground))
            .child(words.wrap_anywhere().shrink().min_w(0.0));
        let button = |name: &str, words: &str| {
            let button = Button::new(words).variant(ButtonVariant::Ghost);
            (button.control_size(ControlSize::Small), format!("chat-{name}-{id}"))
        };
        let (again, again_key) = button("retry", "Retry");
        let pane = self.pane.clone();
        let again = again.on_press(move |app: &mut App, _: &mut Tx| app[&STORE].send_again(&pane, id));
        let (change, change_key) = button("edit", "Edit");
        let pane = self.pane.clone();
        let change = change.on_press(move |app: &mut App, tx: &mut Tx| {
            app[&STORE].take_back(&pane, id);
            choose(&Field::Message { row: pane.clone() }, tx);
        });
        let buttons = [again.build(self.k).key(again_key), change.build(self.k).key(change_key)];
        // What comes next stands clear of it.
        side_by_side([says].into_iter().chain(buttons))
            .justify_end()
            .px(SPACING_1)
            .pb(SPACING_2)
            .gap(SPACING_1_5)
    }
}

fn sign(glyph: &'static Icon, name: &str, ink: Color) -> El {
    icon(glyph, SIZE_ICON_XS).color(ink).label(name)
}

fn files_of(item: &Item) -> &[File] {
    match item {
        Item::Message(message) => &message.files,
        Item::Files { files, .. } => files,
        _ => &[],
    }
}

/// The beginning of a long message, up to a paragraph or else a word; None for one that shows whole.
fn preview(message: &str) -> Option<&str> {
    let (limit, _) = message.char_indices().nth(PREVIEW)?;
    let head = &message[..limit];
    let paragraph = head.rfind("\n\n").filter(|at| *at > limit / 2);
    let at = paragraph.or_else(|| head.rfind(char::is_whitespace));
    Some(head[..at.unwrap_or(limit)].trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_message_shows_up_to_a_paragraph_or_a_word() {
        assert_eq!(preview(&"a".repeat(PREVIEW)), None);
        let word = "word ".repeat(PREVIEW / 5);
        assert_eq!(preview(&format!("{word}more")), Some(word.trim_end()));
        let first = "a ".repeat(PREVIEW / 3);
        assert_eq!(preview(&format!("{first}\n\n{word}")), Some(first.trim_end()));
        let short = format!("Hi.\n\n{word}");
        assert!(preview(&short).is_some_and(|shown| shown.ends_with("word")));
        assert_eq!(
            preview(&"\u{5b57}".repeat(PREVIEW + 1)).map(|shown| shown.chars().count()),
            Some(PREVIEW)
        );
    }
}
