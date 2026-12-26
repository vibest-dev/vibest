//! The dock at the lower edge of a conversation: what the agent asks, the messages it has not taken yet, and the field to
//! write in.

use std::collections::HashMap;

use rune::{Cx, El, Key, KeyEvent, Mods, TextEdit, Tx, col, el, row, text};
use rune_kit::{IconButton, IconButtonVariant, Kit, KitCx as _, TextArea};
use vibest_api::types::SessionInboxMessage;
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Slot};
use vibest_state::attention::one_line;
use vibest_ui::icons;
use vibest_ui::parts::{card, faded, pill};
use vibest_ui::style::{INLINE_GAP, INLINE_GAP_TIGHT, ROW_HEIGHT, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::conversation::list_key;
use crate::request;
use crate::turns::{Sender, sender};

/// The field with one line. More lines keep its corners.
const HEIGHT: f32 = 44.0;
const BUTTON: f32 = 28.0;
const BUTTON_INSET: f32 = (HEIGHT - BUTTON) / 2.0;
/// The kit's inset of a text and one line of it leave this above and below.
const TEXT_INSET: f32 = 4.0;
const MAX_ROWS: usize = 12;

/// What was typed for a conversation and not sent, by the key of its pane.
#[derive(Default)]
struct Drafts(HashMap<String, TextEdit>);

static DRAFTS: Slot<Drafts> = Slot::new();

impl Drafts {
    fn of(&mut self, pane: &str) -> &mut TextEdit {
        self.0.entry(pane.into()).or_default()
    }

    /// Puts words in the field in place of what is there. It keeps the keyboard.
    fn write(&mut self, pane: &str, words: String) {
        let edit = self.of(pane);
        let focused = edit.focused;
        *edit = TextEdit::new(words);
        edit.focused = focused;
    }
}

pub fn register(app: &mut Builder) {
    app.slot(&DRAFTS);
}

fn key(pane: &str) -> String {
    format!("chat-field-{pane}")
}

/// Gives the keyboard to the field of a conversation, as soon as it is drawn.
pub fn choose(pane: &str, tx: &mut Tx) {
    tx.focus_when_shown(key(pane), false);
}

/// What the agent asks, the messages that wait and the field to write in, as wide as the conversation.
pub fn dock(app: &App, cx: &mut Cx<App>, pane: &str) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    col()
        .w_full()
        .gap(INLINE_GAP)
        .children(crate::card(app, cx, pane))
        .children(queue(app, pane, &k, &p))
        .child(field(app, pane, &k, &p))
}

/// The messages that the agent has not taken yet, the next one on top.
fn queue(app: &App, pane: &str, k: &Kit, p: &Palette) -> Option<El> {
    let waiting = &app[&STORE].chat(pane)?.waiting;
    let rows = waiting.iter().map(|each| message(pane, each, k, p));
    let list = card(p)
        .key(format!("chat-waiting-{pane}"))
        .w_full()
        .gap(INLINE_GAP_TIGHT);
    (!waiting.is_empty()).then(|| list.children(rows))
}

/// One of somebody else says whose it is. One that was not delivered says why, and the person's own goes back into the
/// field.
fn message(pane: &str, message: &SessionInboxMessage, k: &Kit, p: &Palette) -> El {
    let id = message.message_id;
    let words = text(one_line(&message.text))
        .font(TEXT_SM)
        .color(p.muted_foreground)
        .truncate();
    let line = row()
        .w_full()
        .h(ROW_HEIGHT)
        .gap(INLINE_GAP)
        .center_y()
        .child(words.grow(1.0).shrink().min_w(0.0));
    let whole = col().key(format!("chat-message-{id}")).w_full();
    let from = match sender(message.sender.as_ref()) {
        Sender::Person => None,
        Sender::Session { title, .. } | Sender::System(title) => Some(title),
    };
    let fact = |words: String| text(words).font(TEXT_XS).color(p.dim);
    let Some(why) = &message.failed else {
        let waits = from.map_or("Waiting".into(), |from| format!("{from} · Waiting"));
        return whole.child(line.child(fact(waits)));
    };
    let end = from.map_or_else(
        || {
            let pane = pane.to_string();
            let edit = pill("Edit", false);
            let edit = edit.on_press(move |app: &mut App, tx: &mut Tx| edit_again(app, &pane, id, tx));
            edit.build(k).key(format!("chat-edit-{id}"))
        },
        fact,
    );
    let why = text(format!("Not delivered: {why}"))
        .font(TEXT_XS)
        .color(p.blocked)
        .wrap();
    whole.child(line.child(end)).child(why.w_full())
}

/// Takes a message that was not delivered back into the field, before what was typed since.
fn edit_again(app: &mut App, pane: &str, message_id: i64, tx: &mut Tx) {
    let Some(words) = app[&STORE].take_back(pane, message_id) else {
        return;
    };
    let typed = app[&DRAFTS].of(pane).text.trim().to_string();
    let words = if typed.is_empty() {
        words
    } else {
        format!("{words}\n\n{typed}")
    };
    app[&DRAFTS].write(pane, words);
    choose(pane, tx);
}

fn field(app: &App, pane: &str, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    let fresh = TextEdit::default();
    let edit = app[&DRAFTS].0.get(pane).unwrap_or(&fresh);
    let is_empty = edit.text.trim().is_empty();
    let is_new = store
        .chat(pane)
        .is_some_and(|chat| chat.messages.is_empty() && chat.unread.is_none());
    let [edits, submits, hears, pressed] = std::array::from_fn(|_| pane.to_string());
    let words = TextArea::new(edit)
        .label("Message")
        .placeholder(if is_new {
            "Ask, or describe a task"
        } else {
            "Send a follow-up"
        })
        .auto_grow(1, MAX_ROWS)
        .plain()
        .width(None)
        .on_edit(move |app: &mut App| app[&DRAFTS].of(&edits))
        .on_submit(move |app: &mut App, tx: &mut Tx| send(app, &submits, tx))
        .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            if event.mods != Mods::default() {
                return false;
            }
            let store = &app[&STORE];
            match event.key {
                // The card over the field gives the keyboard back with Escape.
                Key::Tab if store.chat(&hears).is_some_and(|chat| !chat.requests.is_empty()) => {
                    tx.focus(request::key(&hears), true);
                    true
                }
                Key::Escape if store.is_busy(&hears) => {
                    app[&STORE].stop_turn(&hears);
                    true
                }
                Key::Escape => {
                    // It closes what is open over the page, else it would take the keyboard from the field.
                    choose(&hears, tx);
                    false
                }
                _ => false,
            }
        })
        .build(k);
    let button = match is_empty && store.is_busy(pane) {
        true => IconButton::new(&icons::SQUARE)
            .help("Stop")
            .on_press(move |app: &mut App, tx: &mut Tx| {
                app[&STORE].stop_turn(&pressed);
                choose(&pressed, tx);
            }),
        false => IconButton::new(&icons::ARROW_UP)
            .help("Send")
            .disabled(is_empty)
            .on_press(move |app: &mut App, tx: &mut Tx| {
                send(app, &pressed, tx);
                choose(&pressed, tx);
            }),
    };
    let button = button
        .variant(IconButtonVariant::Contrast)
        .skin_with(faded)
        .side(BUTTON)
        .build(k);
    let button = button.radius(BUTTON / 2.0).key(format!("chat-button-{pane}"));
    let field = row()
        .w_full()
        .items_end()
        .px(BUTTON_INSET)
        .radius(HEIGHT / 2.0)
        .border(1.0, p.border)
        .fill(p.raised)
        .child(
            el().py(TEXT_INSET)
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .child(words.key(key(pane))),
        )
        .child(el().py(BUTTON_INSET).child(button));
    k.elevate(field, &k.elevation.raised)
}

/// Sends what is in the field, and takes the conversation to its end, where it shows. It stays in the field when there
/// is no session to send it to.
fn send(app: &mut App, pane: &str, tx: &mut Tx) {
    let words = app[&DRAFTS].of(pane).text.trim().to_string();
    if !words.is_empty() && app[&STORE].send_chat(pane, words) {
        app[&DRAFTS].write(pane, String::new());
        tx.scroll_to_bottom(list_key(pane));
    }
}
