//! The dock at the lower edge of a conversation: what the agent asks, the messages it has not taken yet, and the field to
//! write in, with the files that go with the words and what the agent runs with. The start page has the same field for an
//! agent that is still to start.

use std::collections::BTreeMap;
use std::path::PathBuf;

use rune::{ClipboardContent, Cx, El, Key, KeyEvent, Mods, TextEdit, Tx, WakeKey, col, el, row};
use rune_kit::{IconButton, IconButtonVariant, Kit, KitCx as _, TextArea};
use vibest_client::attached::Adding;
use vibest_client::store::STORE;
use vibest_client::work::Work;
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::composer::{Attached, Letter, Unsent, mention};
use vibest_state::identity::{Field, RowId};
use vibest_ui::parts::{faded, working_mark_in};
use vibest_ui::style::{
    BORDER_LINE, BUTTON_SM_HEIGHT, COMPOSER_HEIGHT, COMPOSER_PADDING, COMPOSER_ROUNDED, INLINE_GAP, INLINE_GAP_TIGHT,
    RADIUS_MD, SPACING_1,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, lines};

use crate::conversation::list_key;
use crate::{attach, commands, model, request, waiting};

pub const MAX_ROWS: usize = 12;
/// The lines of the field on the start page, which is about a task.
const TASK_ROWS: usize = 2;
/// The least of the field that is for the words: what the agent runs with gives way to them.
const WORDS_MIN: f32 = 1.0 / 3.0;
/// In a narrower field the words stand over the buttons, as on the start page.
const NARROW: f32 = 380.0;
/// The kit's inset of a text, on both sides of it.
const TEXT_INSET: f32 = 8.0;

/// What was written for a conversation and not sent.
#[derive(Default)]
pub struct Draft {
    pub edit: TextEdit,
    pub files: Vec<Attached>,
    /// What goes to them as soon as it is read.
    pub adding: Adding,
    /// Files are held over the conversation.
    pub is_over: bool,
    /// The place of the marked row in the list of commands or files.
    pub at: usize,
    /// That list was closed, until another command or file is named.
    pub is_shut: bool,
    /// The words were there before the agent asked something, or came back: they stay a message until the field is empty.
    pub is_message: bool,
}

#[derive(Default)]
pub struct Drafts {
    /// By the key of the pane, or of a project's start page.
    pub by_pane: BTreeMap<Field, Draft>,
}

pub static DRAFTS: Slot<Drafts> = Slot::new();

const DRAFT_SAVE_WAKE: WakeKey = WakeKey::new(0x7669_6265_6472_6166);
/// Delay before flushing a typed draft into `Store`, which then settles 400 ms before writing `state.json`.
const SAVE_DELAY: f64 = 0.6;
/// Minimum interval between consecutive draft flushes while typing continuously.
const SAVE_INTERVAL: f64 = 1.0;

#[derive(Default)]
struct DraftSync {
    drafts_version: u64,
    store_version: u64,
    save_at: Option<f64>,
    last_flush: Option<f64>,
}

static DRAFT_SYNC: Slot<DraftSync> = Slot::new();

impl Drafts {
    pub fn of(&mut self, pane: &Field) -> &mut Draft {
        self.by_pane.entry(pane.clone()).or_default()
    }

    fn unsent(&self) -> Vec<Unsent> {
        self.by_pane
            .iter()
            .filter_map(|(field, draft)| {
                if matches!(field, Field::Answer { .. }) {
                    return None;
                }
                let words = if draft.edit.text.trim().is_empty() {
                    String::new()
                } else {
                    draft.edit.text.clone()
                };
                let files: Vec<PathBuf> = draft
                    .files
                    .iter()
                    .filter_map(|file| file.path.clone())
                    .chain(draft.adding.pending_paths().cloned())
                    .collect();
                let item = Unsent {
                    field: field.clone(),
                    words,
                    files,
                };
                (!item.is_empty()).then_some(item)
            })
            .collect()
    }

    fn restore(&mut self, unsent: Vec<Unsent>, work: Option<&Work>) {
        for Unsent { field, words, files } in unsent {
            let draft = self.of(&field);
            if !words.is_empty() {
                draft.write(words);
            }
            if let Some(work) = work
                && !files.is_empty()
            {
                draft.adding.restore(files, work);
            }
        }
    }
}

impl Draft {
    /// Empties the field, which keeps the keyboard.
    fn take(&mut self) -> Letter {
        let letter = Letter {
            text: self.edit.text.trim().into(),
            files: std::mem::take(&mut self.files),
        };
        self.write(String::new());
        letter
    }

    /// Puts a message that came back before what was written since.
    fn put_back(&mut self, letter: Letter) {
        let Letter { text, files } = letter.before(self.take());
        self.write(text);
        self.files = files;
        self.is_message = true;
    }

    pub fn write(&mut self, words: String) {
        let focused = self.edit.focused;
        self.edit = TextEdit::new(words);
        self.edit.focused = focused;
        self.changed();
    }

    pub fn changed(&mut self) {
        self.at = 0;
        self.is_message &= !self.edit.text.is_empty();
        self.is_shut &= self.edit.text.starts_with('/') || self.mention().is_some();
    }

    /// Hears that the agent asks something.
    pub fn asked(&mut self) {
        self.is_message = !self.edit.text.trim().is_empty();
    }

    /// Hears that an answer went through with these words. They go when nothing was changed since.
    pub fn answered(&mut self, said: &str) {
        if self.edit.text.trim() == said {
            self.write(String::new());
        }
    }

    /// The place of the "@" of the file that is being named, and what of its name is there.
    pub fn mention(&self) -> Option<(usize, &str)> {
        mention(&self.edit.text, self.edit.focus)
    }

    pub fn is_empty(&self) -> bool {
        self.adding.is_empty() && self.files.is_empty() && self.edit.text.trim().is_empty()
    }
}

pub fn register(app: &mut Builder) {
    let drafts = app.slot(&DRAFTS).slot(&DRAFT_SYNC).layer(Layer::Menu, commands::draw);
    drafts.on_start(|app, _| {
        let unsent = app[&STORE].unsent().to_vec();
        let work = app[&STORE].work().clone();
        app[&DRAFTS].restore(unsent, Some(&work));
        let drafts_version = app.version(&DRAFTS);
        let store_version = app.version(&STORE);
        let sync = &mut app[&DRAFT_SYNC];
        sync.drafts_version = drafts_version;
        sync.store_version = store_version;
    });
    drafts.on_poll(|app, now, tx| {
        let is_new = [attach::poll(app, tx), take_returned(app), take_task(app, tx)];
        let changed = is_new.contains(&true);
        if changed {
            schedule_unsent(app, now, tx);
        }
        changed
    });
}

pub fn ready(app: &App) -> bool {
    app[&DRAFTS].by_pane.values().all(|draft| draft.adding.is_empty())
}

/// Has the store keep what was written and not sent. Not at each letter: the whole window would be drawn again for it.
pub fn keep_unsent(app: &mut App) {
    let unsent = app[&DRAFTS].unsent();
    if app[&STORE].unsent() != unsent.as_slice() {
        app[&STORE].set_unsent(unsent);
    }
    let drafts_version = app.version(&DRAFTS);
    let store_version = app.version(&STORE);
    let sync = &mut app[&DRAFT_SYNC];
    sync.drafts_version = drafts_version;
    sync.store_version = store_version;
    sync.save_at = None;
}

/// Prunes drafts of archived conversations and flushes unsent drafts into `Store` at most about once a second while typing.
pub fn follow_unsent(app: &mut App, now: f64, tx: &mut Tx) {
    prune_archived(app);
    if app[&DRAFT_SYNC].save_at.is_some_and(|due| now >= due) {
        app[&DRAFT_SYNC].last_flush = Some(now);
        keep_unsent(app);
        return;
    }
    schedule_unsent(app, now, tx);
}

fn schedule_unsent(app: &mut App, now: f64, tx: &mut Tx) {
    let drafts_version = app.version(&DRAFTS);
    let sync = &app[&DRAFT_SYNC];
    if sync.save_at.is_some() || sync.drafts_version == drafts_version {
        return;
    }
    let changed = app[&DRAFTS].unsent().as_slice() != app[&STORE].unsent();
    let sync = &mut app[&DRAFT_SYNC];
    sync.drafts_version = drafts_version;
    if !changed {
        return;
    }
    let due = match sync.last_flush {
        Some(last) => (now + SAVE_DELAY).max(last + SAVE_INTERVAL),
        None => now + SAVE_DELAY,
    };
    sync.save_at = Some(due);
    tx.wake_at_key(DRAFT_SAVE_WAKE, due);
}

fn prune_archived(app: &mut App) {
    let store_version = app.version(&STORE);
    if app[&DRAFT_SYNC].store_version == store_version {
        return;
    }
    let archived: Vec<Field> = app[&DRAFTS]
        .by_pane
        .keys()
        .filter(|field| {
            field
                .row()
                .and_then(RowId::session_ids)
                .is_some_and(|(env, id)| app[&STORE].is_archived(env, id))
        })
        .cloned()
        .collect();
    if !archived.is_empty() {
        for field in archived {
            app[&DRAFTS].by_pane.remove(&field);
        }
        keep_unsent(app);
        return;
    }
    app[&DRAFT_SYNC].store_version = store_version;
}

/// Puts the messages that came back into their fields. The keyboard stays where it is.
fn take_returned(app: &mut App) -> bool {
    if !app[&STORE].has_returned() {
        return false;
    }
    for (pane, letter) in app[&STORE].take_returned() {
        app[&DRAFTS].of(&pane).put_back(letter);
    }
    true
}

/// Puts what the start page was opened for into its field, which takes the keyboard.
fn take_task(app: &mut App, tx: &mut Tx) -> bool {
    let Some(pane) = app[&STORE].start_field().filter(|_| app[&STORE].has_task()) else {
        return false;
    };
    let written = app[&DRAFTS].of(&pane).edit.text.clone();
    if let Some(words) = app[&STORE].take_task(&written) {
        app[&DRAFTS].of(&pane).write(words);
        choose(&pane, tx);
    }
    true
}

/// The key of a part of a field: of a conversation, or of the start page of a project.
pub fn name(part: &str, pane: &Field) -> String {
    match pane.project() {
        Some(project) => format!("start-{part}-{project}"),
        None => format!("chat-{part}-{pane}"),
    }
}

/// Gives the keyboard to the field of a conversation or of a start page, as soon as it is drawn.
pub fn choose(pane: &Field, tx: &mut Tx) {
    tx.focus_when_shown(name("field", pane), false);
}

/// Whether what is in the field can go: all of it is there, and an agent to take it. One also starts without words.
fn can_go(app: &App, pane: &Field) -> bool {
    let (store, draft) = (&app[&STORE], app[&DRAFTS].by_pane.get(pane));
    let is_read = draft.is_none_or(|draft| draft.adding.is_empty());
    is_read
        && match pane.project() {
            Some(project) => store.starting_in(project).is_none() && store.start_harness(project).is_some(),
            None => draft.is_some_and(|draft| !draft.is_empty()),
        }
}

/// The field for the task of an agent that is still to start.
pub fn task(app: &App, cx: &mut Cx<App>, pane: &Field) -> El {
    let k = cx.kit();
    field(app, cx, pane, true, f32::INFINITY, &k, &k.ext::<Palette>())
}

/// What the agent asks, the messages that wait and the field to write in, as wide as the conversation and at most this
/// `high`.
pub fn dock(app: &App, cx: &mut Cx<App>, row_id: &RowId, high: f32) -> El {
    let pane = &Field::Message { row: row_id.clone() };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let is_narrow = cx.layout_with(&name("frame", pane), |[_, _, wide, _]| wide < NARROW);
    let is_narrow = is_narrow.unwrap_or_default();
    let is_stacked = is_narrow || wraps(app, cx, pane);
    // Where there is no room for all of it, what is asked and what waits scroll, and so do the words in half of it.
    let buttons = if is_stacked {
        2.0 * COMPOSER_HEIGHT
    } else {
        COMPOSER_HEIGHT
    };
    let files = cx.layout_size(&name("files", pane)).map_or(0.0, |size| size[1]);
    let words = (high / 2.0 - buttons - files).max(1.0);
    col()
        .w_full()
        .shrink()
        .min_h(0.0)
        .gap(INLINE_GAP)
        .children(request::card(app, cx, pane, None))
        .children(waiting::view(app, row_id, &k, &p))
        .child(
            col()
                .w_full()
                .gap(INLINE_GAP_TIGHT)
                .child(field(app, cx, pane, is_stacked, words, &k, &p))
                .child(model::context(app, row_id, &k, &p)),
        )
}

/// Whether the words need a second line between the buttons. What an input method is still composing counts.
fn wraps(app: &App, cx: &Cx<App>, pane: &Field) -> bool {
    let Some(draft) = app[&DRAFTS].by_pane.get(pane) else {
        return false;
    };
    let frame = name("frame", pane);
    let between = cx.layout_size(&frame).map(|[wide, _]| {
        let beside = |part: &str| cx.layout_size_in(&frame, part).map(|[wide, _]| wide + INLINE_GAP_TIGHT);
        let inside = wide - 2.0 * (COMPOSER_PADDING + BORDER_LINE);
        let between = inside - ["add", "runs", "go"].into_iter().filter_map(beside).sum::<f32>();
        between.max(inside * WORDS_MIN) - 2.0 * TEXT_INSET
    });
    lines::wraps(&draft.edit.text_with_preedit(), between, cx.kit().ty.ui)
}

/// The words stand over the buttons where it is stacked, else between them. They scroll where they are higher than this.
fn field(app: &App, cx: &Cx<App>, pane: &Field, is_stacked: bool, highest: f32, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    let fresh = Draft::default();
    let draft = app[&DRAFTS].by_pane.get(pane).unwrap_or(&fresh);
    let is_new = pane
        .row()
        .and_then(|row| store.chat(row))
        .is_some_and(|chat| chat.messages.is_empty() && chat.unread.is_none());
    let (label, asks, rows) = match request::takes_words(app, pane) {
        Some(asks) => (asks, asks, 1),
        None if pane.project().is_some() => ("Task", "What should the agent do?", TASK_ROWS),
        None if is_new => ("Message", "Ask, or describe a task", 1),
        None => ("Message", "Send a follow-up", 1),
    };
    let [edits, changes, submits, hears, pastes, pressed] = std::array::from_fn(|_| pane.clone());
    let area = TextArea::new(&draft.edit)
        .label(label)
        .placeholder(asks)
        .active_descendant(commands::marked(app, pane))
        .auto_grow(rows, MAX_ROWS)
        .max_height(highest)
        .plain()
        .width(None)
        .on_edit(move |app: &mut App| &mut app[&DRAFTS].of(&edits).edit)
        .on_change(move |app: &mut App, _: &mut Tx| changed(app, &changes))
        .on_input_paste(move |app: &mut App, content: &ClipboardContent, tx: &mut Tx| {
            attach::paste(app, &pastes, content, tx)
        })
        .on_submit(move |app: &mut App, tx: &mut Tx| send(app, &submits, tx))
        .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            if event.mods != Mods::default() {
                return false;
            }
            if commands::hear(app, &hears, event, tx) {
                return true;
            }
            let store = &app[&STORE];
            match event.key {
                // The card over the field gives the keyboard back with Escape.
                Key::Tab if hears.row().is_some_and(|row| store.asked(row).is_some()) => {
                    tx.focus(request::entry(app, &hears), true);
                    true
                }
                Key::Escape => {
                    if let Some(row) = hears.row().filter(|row| store.is_busy(row)) {
                        app[&STORE].stop_turn(row);
                        return true;
                    }
                    // It closes what is open over the page, else it would take the keyboard from the field.
                    choose(&hears, tx);
                    false
                }
                _ => false,
            }
        })
        .build(k)
        .key(name("field", pane));
    let starting = pane.project().and_then(|project| store.starting_in(project));
    let go = match starting {
        Some(_) => IconButton::from_el_with(working_mark_in),
        None => IconButton::new(&icons::ARROW_UP),
    };
    let button = match pane.row().filter(|row| draft.is_empty() && store.is_busy(row)).cloned() {
        Some(row) => IconButton::new(&icons::SQUARE)
            .help("Stop")
            .on_press(move |app: &mut App, tx: &mut Tx| {
                app[&STORE].stop_turn(&row);
                choose(&pressed, tx);
            }),
        None => go
            .help("Send")
            .disabled(!can_go(app, pane))
            .on_press(move |app: &mut App, tx: &mut Tx| {
                send(app, &pressed, tx);
                choose(&pressed, tx);
            }),
    };
    let button = button
        .variant(IconButtonVariant::Contrast)
        .skin_with(faded)
        .side(BUTTON_SM_HEIGHT)
        .build(k);
    let button = button.radius(RADIUS_MD).key(name("button", pane));
    // With the kit's inset of a text, one line of it is as high as the field.
    let words = el().key("words").py(SPACING_1).child(area);
    let runs = model::button(app, cx, pane, k, p);
    let line = |beside: El| {
        row()
            .w_full()
            .items_end()
            .gap(INLINE_GAP_TIGHT)
            .child(el().key("add").py(COMPOSER_PADDING).child(attach::button(pane, k)))
            .child(beside)
            .children(runs.map(|runs| row().key("runs").py(COMPOSER_PADDING).shrink().min_w(0.0).child(runs)))
            .child(el().key("go").py(COMPOSER_PADDING).child(button))
    };
    // The words are below the same keys in both, so that they keep the keyboard when the pane gets narrow.
    let body = match is_stacked {
        true => col()
            .w_full()
            .child(words.w_full())
            .child(line(el().key("between").grow(1.0)).key("buttons")),
        // From no width of their own, so that what the agent runs with keeps its width however long they are.
        false => line(words.w(0.0).grow(1.0).shrink().min_w_frac(WORDS_MIN)),
    };
    let files = attach::files(app, pane, &draft.files, k, p);
    let field = col()
        .key(name("frame", pane))
        .w_full()
        .px(COMPOSER_PADDING)
        .radius(COMPOSER_ROUNDED)
        .border(BORDER_LINE, if draft.is_over { p.ring } else { p.border })
        .fill(p.raised)
        .children(files.map(|files| files.pt(COMPOSER_PADDING)))
        .child(body.key("body"));
    k.elevate(field, &k.elevation.raised)
}

/// Hears that the person wrote. The files of the agent's folder are read as soon as one is to be named.
fn changed(app: &mut App, pane: &Field) {
    let draft = app[&DRAFTS].of(pane);
    draft.changed();
    let is_first = draft.mention().map(|(_, typed)| typed.is_empty());
    if is_first.is_some_and(|is_first| is_first || app[&STORE].files_beside(pane).is_empty()) {
        app[&STORE].read_files_beside(pane);
    }
    if words(app, pane).is_some() {
        request::wrote(app, pane);
    }
}

/// The words in the field, where they answer what the agent asks. A file goes only with a message.
pub fn words(app: &App, pane: &Field) -> Option<String> {
    let draft = app[&DRAFTS].by_pane.get(pane).filter(|draft| draft.files.is_empty())?;
    let words = Some(draft.edit.text.trim()).filter(|words| !words.is_empty())?;
    request::takes_words(app, pane).map(|_| words.into())
}

/// Takes them out of the field.
pub fn take_words(app: &mut App, pane: &Field) -> Option<String> {
    let words = words(app, pane)?;
    app[&DRAFTS].of(pane).write(String::new());
    Some(words)
}

/// Sends what is in the field, and takes the conversation to its end, where it shows. It stays in the field when there
/// is no session to send it to, and when it is a command that only the terminal takes. While the agent asks something, the
/// words are the answer.
fn send(app: &mut App, pane: &Field, tx: &mut Tx) {
    if !can_go(app, pane) {
        return;
    }
    if words(app, pane).is_some() {
        request::answer(app, pane, tx);
        return;
    }
    let text = app[&DRAFTS].of(pane).edit.text.trim().to_string();
    if let Some(row) = pane.row()
        && let Some(command) = app[&STORE].only_in_terminal(row, &text)
    {
        commands::refuse(app, row, command, tx);
        return;
    }
    let letter = app[&DRAFTS].of(pane).take();
    match app[&STORE].send_chat(pane, letter) {
        Ok(()) => {
            keep_unsent(app);
            if let Some(row) = pane.row() {
                tx.scroll_to_bottom(list_key(row));
            }
        }
        Err(letter) => app[&DRAFTS].of(pane).put_back(letter),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_that_were_there_before_the_agent_asked_stay_a_message() {
        let mut draft = Draft::default();
        draft.write("Then open a pull request".into());
        draft.asked();
        assert!(draft.is_message);
        draft.write("Then open a pull request.".into());
        assert!(draft.is_message);
        assert_eq!(draft.take().text, "Then open a pull request.");
        draft.write("Not that file".into());
        assert!(!draft.is_message);
    }

    #[test]
    fn a_message_that_was_taken_back_while_the_agent_asks_stays_a_message() {
        let mut draft = Draft::default();
        draft.asked();
        let letter = Letter {
            text: "Then open a pull request".into(),
            files: vec![],
        };
        draft.put_back(letter);
        assert!(draft.is_message);
        draft.take();
        draft.write("Not that file".into());
        assert!(!draft.is_message);
    }

    #[test]
    fn the_words_of_an_answer_go_once_it_went_through_and_other_ones_stay() {
        let mut draft = Draft::default();
        draft.write("No ".into());
        draft.answered("No");
        assert!(draft.is_empty());
        draft.write("Now run the tests".into());
        draft.answered("No");
        assert_eq!(draft.edit.text, "Now run the tests");
    }

    #[test]
    fn the_words_that_were_not_sent_are_in_their_fields_again_after_a_restart() {
        use serde_json::json;
        use std::sync::Arc;

        let mut drafts = Drafts::default();
        let one = Field::Message {
            row: RowId::session("here", "one"),
        };
        let two = Field::Message {
            row: RowId::session("here", "two"),
        };
        let start = Field::Start {
            project: vibest_state::identity::ProjectKey::repository("shop"),
        };
        drafts.of(&one).write("Look at @src".into());
        drafts.of(&two).files.push(Attached {
            name: "poster.png".into(),
            bytes: Arc::default(),
            path: Some(PathBuf::from("/tmp/poster.png")),
        });
        drafts.of(&two).files.push(Attached {
            name: "picture-2.png".into(),
            bytes: Arc::default(),
            path: None,
        });
        drafts
            .of(&Field::Message {
                row: RowId::session("there", "one"),
            })
            .write(" ".into());
        drafts.of(&start).write("Fix the tests".into());
        drafts
            .of(&Field::Answer {
                row: RowId::session("here", "one"),
            })
            .write("Only print it".into());
        let kept = json!(drafts.unsent());
        assert_eq!(
            kept,
            json!([
                { "field": one, "words": "Look at @src" },
                { "field": two, "files": ["/tmp/poster.png"] },
                { "field": start, "words": "Fix the tests" }
            ])
        );
        let mut after = Drafts::default();
        let parsed: Vec<Unsent> = serde_json::from_value(kept).unwrap_or_default();
        after.restore(parsed, None);
        assert_eq!(after.of(&one).edit.text, "Look at @src");
        assert_eq!(after.of(&start).edit.text, "Fix the tests");
    }
}
