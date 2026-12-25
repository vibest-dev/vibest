//! The dock at the lower edge of a conversation: what the agent does, what it asks, the messages it has not taken yet, and
//! the field to write in.

use std::collections::HashMap;

use rune::{Cx, El, Key, KeyEvent, Mods, TextEdit, Tx, col, el, row, text};
use rune_kit::{IconButton, IconButtonVariant, Kit, KitCx as _, TextArea};
use vibest_api::types::SessionTranscriptWaiting;
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Slot};
use vibest_state::attention::one_line;
use vibest_state::chat::Doing;
use vibest_ui::apps::harness_label;
use vibest_ui::icons;
use vibest_ui::parts::{card, pill, tone, working_mark};
use vibest_ui::style::{BODY, CARD_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, META, ROW_HEIGHT};
use vibest_ui::theme::Palette;

/// The conversation is at most so wide, with this at each side.
const WIDTH: f32 = 760.0;
const SIDE: f32 = 24.0;
const BELOW: f32 = 12.0;
/// The field with one line. More lines keep its corners.
const HEIGHT: f32 = 44.0;
const BUTTON: f32 = 28.0;
const BUTTON_INSET: f32 = (HEIGHT - BUTTON) / 2.0;
/// The kit's inset of a text and one line of it leave this above and below.
const TEXT_INSET: f32 = 4.0;
const MAX_ROWS: usize = 12;
/// Milliseconds between two looks at how long the agent works.
const SECOND: i64 = 1000;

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

/// The line of work, what the agent asks, the messages that wait and the field to write in.
pub fn dock(app: &App, cx: &mut Cx<App>, pane: &str) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let column = col()
        .w_full()
        .max_w(WIDTH)
        .gap(INLINE_GAP)
        .children(work(app, cx, pane, &k, &p))
        .children(crate::card(app, cx, pane))
        .children(queue(app, pane, &k, &p))
        .child(field(app, pane, &k, &p));
    col().w_full().px(SIDE).pb(BELOW).items_center().child(column)
}

/// What the agent does, and the way to its terminal when only that has what it asks.
fn work(app: &App, cx: &Cx<App>, pane: &str, k: &Kit, p: &Palette) -> Option<El> {
    let store = &app[&STORE];
    let (doing, status) = store.doing(pane).zip(store.status_of(pane))?;
    let now = cx.unix_ms();
    if matches!(doing, Doing::Works { since: Some(_) }) {
        cx.wake_at_unix(now + SECOND);
    }
    let harness = store.session_at(pane)?.session.harness.as_str();
    let words = text(doing.words(harness_label(harness), now));
    let mark = matches!(doing, Doing::Works { .. }).then(|| working_mark(p));
    let shown = pane.to_string();
    let terminal = (doing == Doing::WaitsInTerminal).then(|| {
        let button = pill("Show terminal", false).on_press(move |app: &mut App| app[&STORE].switch_chat(&shown, false));
        button.build(k).key(format!("chat-show-terminal-{pane}"))
    });
    let line = row()
        .key(format!("chat-doing-{pane}"))
        .h(ROW_HEIGHT)
        .px(CARD_INSET_X)
        .gap(INLINE_GAP)
        .center_y()
        .children(mark)
        .child(words.font(META).color(tone(status, p)).truncate().shrink().min_w(0.0))
        .children(terminal);
    Some(line)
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

/// One that was not delivered says why, and goes back into the field.
fn message(pane: &str, message: &SessionTranscriptWaiting, k: &Kit, p: &Palette) -> El {
    let id = message.message_id;
    let words = text(one_line(&message.text)).font(BODY).color(p.muted).truncate();
    let line = row()
        .w_full()
        .h(ROW_HEIGHT)
        .gap(INLINE_GAP)
        .center_y()
        .child(words.grow(1.0).shrink().min_w(0.0));
    let whole = col().key(format!("chat-message-{id}")).w_full();
    let Some(why) = &message.failed else {
        return whole.child(line.child(text("Waiting").font(META).color(p.dim)));
    };
    let pane = pane.to_string();
    let edit = pill("Edit", false).on_press(move |app: &mut App, tx: &mut Tx| edit_again(app, &pane, id, tx));
    let edit = edit.build(k).key(format!("chat-edit-{id}"));
    let why = text(format!("Not delivered: {why}")).font(META).color(p.blocked).wrap();
    whole.child(line.child(edit)).child(why.w_full())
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
        .on_submit(move |app: &mut App, _: &mut Tx| send(app, &submits))
        .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            if event.key != Key::Escape || event.mods != Mods::default() {
                return false;
            }
            let stops = app[&STORE].is_busy(&hears);
            match stops {
                true => app[&STORE].stop_turn(&hears),
                // It closes what is open over the page, else it would take the keyboard from the field.
                false => choose(&hears, tx),
            }
            stops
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
                send(app, &pressed);
                choose(&pressed, tx);
            }),
    };
    let button = button.variant(IconButtonVariant::Contrast).side(BUTTON).build(k);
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

/// Sends what is in the field. It stays there when there is no session to send it to.
fn send(app: &mut App, pane: &str) {
    let words = app[&DRAFTS].of(pane).text.trim().to_string();
    if !words.is_empty() && app[&STORE].send_chat(pane, words) {
        app[&DRAFTS].write(pane, String::new());
    }
}
