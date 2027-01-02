//! The dock at the lower edge of a conversation: what the agent asks, the messages it has not taken yet, and the field to
//! write in, with the files that go with the words and what the agent runs with. The start page has the same field for an
//! agent that is still to start.

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::time::Duration;

use rune::{ClipboardContent, Cx, El, Key, KeyEvent, Mods, TextEdit, Tx, WakeKey, col, el, row, text};
use rune_kit::{ControlSize, IconButton, IconButtonVariant, Kit, KitCx as _, TextArea};
use vibest_client::attached::Adding;
use vibest_client::store::{DraftChange, STORE};
use vibest_client::work::Job;
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::chat::Rewordable;
use vibest_state::composer::{Attached, Letter, Unsent, mention};
use vibest_state::identity::{Field, RowId};
use vibest_ui::parts::{faded, inline_icon_button, working_mark_in};
use vibest_ui::style::{
    BORDER_LINE, COMPOSER_HEIGHT, COMPOSER_PADDING, COMPOSER_ROUNDED, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT,
    SPACING_1, TEXT_SM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, lines};

use crate::conversation::list_key;
use crate::{attach, commands, model, progress, request, waiting};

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
    /// The words change an earlier message.
    pub rewording: Option<Rewording>,
}

#[derive(Default)]
pub struct Drafts {
    /// Editors for fields that have been opened or edited; `Store` owns the list of drafts.
    pub by_pane: BTreeMap<Field, Draft>,
    dirty: BTreeSet<Field>,
    edit_version: u64,
}

pub static DRAFTS: Slot<Drafts> = Slot::new();

const DRAFT_SAVE_WAKE: WakeKey = WakeKey::new(0x7669_6265_6472_6166);
/// Delay before flushing a typed draft into `Store`, which then settles 400 ms before writing `state.json`.
const SAVE_DELAY: f64 = 0.6;
/// Minimum interval between consecutive draft flushes while typing continuously.
const SAVE_INTERVAL: f64 = 1.0;

struct PendingSave {
    due: f64,
    timer: Job<()>,
}

/// An earlier message that is being changed in the field, and what was written there before.
pub struct Rewording {
    message_id: String,
    kept: Letter,
}

#[derive(Default)]
struct DraftSync {
    edit_version: u64,
    pending: Option<PendingSave>,
    last_flush: Option<f64>,
}

static DRAFT_SYNC: Slot<DraftSync> = Slot::new();

impl Drafts {
    pub fn of(&mut self, pane: &Field) -> &mut Draft {
        self.by_pane.entry(pane.clone()).or_default()
    }

    pub fn mark_dirty(&mut self, pane: &Field) {
        if !matches!(pane, Field::Answer { .. }) {
            self.dirty.insert(pane.clone());
            self.edit_version += 1;
        }
    }
}

impl Draft {
    fn unsent(&self, field: &Field) -> Option<Unsent> {
        if matches!(field, Field::Answer { .. }) {
            return None;
        }
        // While an earlier message is changed, what is kept is what was written before.
        let (words, files) = match &self.rewording {
            Some(rewording) => (&rewording.kept.text, &rewording.kept.files),
            None => (&self.edit.text, &self.files),
        };
        let words = if words.trim().is_empty() {
            String::new()
        } else {
            words.clone()
        };
        let files: Vec<PathBuf> = files
            .iter()
            .filter_map(|file| file.path.clone())
            .chain(self.adding.pending_paths().cloned())
            .collect();
        let item = Unsent {
            field: field.clone(),
            words,
            files,
        };
        (!item.is_empty()).then_some(item)
    }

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

    /// Leaves the change of an earlier message, and has what was written before in the field again.
    fn drop_rewording(&mut self) -> bool {
        let Some(Rewording { kept, .. }) = self.rewording.take() else {
            return false;
        };
        let added = std::mem::take(&mut self.files);
        self.write(kept.text);
        self.files = kept.files;
        self.files.extend(added);
        true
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
    pub fn answered(&mut self, said: &str) -> bool {
        if self.edit.text.trim() == said {
            self.write(String::new());
            return true;
        }
        false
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
    drafts.on_poll(|app, now, tx| {
        let is_new = [
            attach::poll(app, tx),
            take_returned(app),
            take_resent(app),
            take_task(app, tx),
        ];
        let changed = is_new.contains(&true);
        if changed {
            schedule_unsent(app, now, tx);
        }
        changed
    });
}

pub fn ready(app: &App) -> bool {
    app[&DRAFTS].by_pane.values().all(|draft| draft.adding.is_empty())
        && app[&DRAFTS].dirty.is_empty()
        && app[&DRAFT_SYNC].pending.is_none()
}

/// Loads `pane`'s saved draft from `Store` into its editor once, without marking it dirty.
fn hydrate(app: &mut App, pane: &Field) {
    if app[&DRAFTS].by_pane.contains_key(pane) {
        return;
    }
    let Some(saved) = app[&STORE].draft(pane).cloned() else {
        return;
    };
    let work = app[&STORE].work().clone();
    let draft = app[&DRAFTS].of(pane);
    if !saved.words.is_empty() {
        draft.write(saved.words);
    }
    if !saved.files.is_empty() {
        draft.adding.restore(saved.files, &work);
    }
}

pub(crate) fn editor<'a>(app: &'a mut App, pane: &Field) -> &'a mut Draft {
    hydrate(app, pane);
    app[&DRAFTS].of(pane)
}

pub(crate) fn mark_dirty(app: &mut App, pane: &Field) {
    app[&DRAFTS].mark_dirty(pane);
}

pub(crate) fn write(app: &mut App, pane: &Field, words: String) {
    editor(app, pane).write(words);
    mark_dirty(app, pane);
}

pub(crate) fn answered(app: &mut App, pane: &Field, said: &str) {
    if app[&DRAFTS]
        .by_pane
        .get_mut(pane)
        .is_some_and(|draft| draft.answered(said))
    {
        mark_dirty(app, pane);
    }
}

/// Empties the field when it still holds only these words and no files.
pub(crate) fn clear_if_only(app: &mut App, pane: &Field, words: &str) {
    let cleared = app[&DRAFTS]
        .by_pane
        .get_mut(pane)
        .is_some_and(|draft| draft.files.is_empty() && draft.adding.is_empty() && draft.answered(words));
    if cleared {
        mark_dirty(app, pane);
    }
}

pub(crate) fn asked(app: &mut App, pane: &Field) {
    if let Some(draft) = app[&DRAFTS].by_pane.get_mut(pane) {
        draft.asked();
    }
}

/// Hands dirty drafts over to `Store` after applying any archive or remote changes from `Store`.
pub fn keep_unsent(app: &mut App) {
    reconcile(app);
    flush_dirty(app);
}

/// Reconciles `Store` changes, hydrates visible editors, and flushes typed drafts at most about once a second.
pub fn follow_unsent(app: &mut App, now: f64, tx: &mut Tx) {
    reconcile(app);
    hydrate_visible(app);
    let is_due = app[&DRAFT_SYNC]
        .pending
        .as_mut()
        .is_some_and(|pending| now >= pending.due || pending.timer.take().is_some());
    if is_due {
        app[&DRAFT_SYNC].last_flush = Some(now);
        app[&DRAFT_SYNC].pending = None;
        flush_dirty(app);
        return;
    }
    schedule_unsent(app, now, tx);
}

fn reconcile(app: &mut App) {
    if !app[&STORE].has_draft_changes() {
        return;
    }
    let changes = app[&STORE].take_draft_changes();
    let drafts = &mut app[&DRAFTS];
    for change in changes {
        match change {
            DraftChange::Removed(field) => {
                drafts.by_pane.remove(&field);
                drafts.dirty.remove(&field);
            }
            DraftChange::Moved { from, to } => {
                if let Some(draft) = drafts.by_pane.remove(&from) {
                    drafts.by_pane.entry(to.clone()).or_insert(draft);
                }
                if drafts.dirty.remove(&from) {
                    drafts.dirty.insert(to);
                }
            }
        }
    }
    let version = drafts.edit_version;
    let is_clean = drafts.dirty.is_empty();
    let sync = &mut app[&DRAFT_SYNC];
    sync.edit_version = version;
    if is_clean {
        sync.pending = None;
    }
}

fn hydrate_visible(app: &mut App) {
    let store = &app[&STORE];
    let missing: Vec<Field> = store
        .shown_chats()
        .map(|row| Field::Message { row: row.clone() })
        .chain(store.shown_start_fields())
        .filter(|pane| !app[&DRAFTS].by_pane.contains_key(pane) && store.draft(pane).is_some())
        .collect();
    for pane in missing {
        hydrate(app, &pane);
    }
}

fn flush_dirty(app: &mut App) {
    if app[&DRAFTS].dirty.is_empty() {
        let version = app[&DRAFTS].edit_version;
        let sync = &mut app[&DRAFT_SYNC];
        sync.edit_version = version;
        sync.pending = None;
        return;
    }
    for field in std::mem::take(&mut app[&DRAFTS].dirty) {
        if matches!(field, Field::Answer { .. }) {
            continue;
        }
        let next = app[&DRAFTS].by_pane.get(&field).and_then(|draft| draft.unsent(&field));
        if app[&STORE].draft(&field) != next.as_ref() {
            match next {
                Some(unsent) => app[&STORE].keep_draft(unsent),
                None => app[&STORE].forget_draft(&field),
            }
        }
    }
    let version = app[&DRAFTS].edit_version;
    let sync = &mut app[&DRAFT_SYNC];
    sync.edit_version = version;
    sync.pending = None;
}

fn schedule_unsent(app: &mut App, now: f64, tx: &mut Tx) {
    let version = app[&DRAFTS].edit_version;
    let has_dirty = !app[&DRAFTS].dirty.is_empty();
    let sync = &app[&DRAFT_SYNC];
    if sync.pending.is_some() || sync.edit_version == version {
        return;
    }
    let sync = &mut app[&DRAFT_SYNC];
    sync.edit_version = version;
    if !has_dirty {
        return;
    }
    let work = app[&STORE].work().clone();
    let sync = &mut app[&DRAFT_SYNC];
    let due = match sync.last_flush {
        Some(last) => (now + SAVE_DELAY).max(last + SAVE_INTERVAL),
        None => now + SAVE_DELAY,
    };
    let delay = Duration::from_secs_f64((due - now).max(0.0));
    let timer = work.after(delay);
    sync.pending = Some(PendingSave { due, timer });
    tx.wake_at_key(DRAFT_SAVE_WAKE, due);
}

/// Puts the messages that came back into their fields. The keyboard stays where it is.
fn take_returned(app: &mut App) -> bool {
    if !app[&STORE].has_returned() {
        return false;
    }
    for (pane, letter) in app[&STORE].take_returned() {
        editor(app, &pane).put_back(letter);
        mark_dirty(app, &pane);
    }
    true
}

/// Gives the fields whose changed message went through what was written in them before.
fn take_resent(app: &mut App) -> bool {
    if !app[&STORE].has_resent() {
        return false;
    }
    for pane in app[&STORE].take_resent() {
        drop_rewording(app, &pane);
    }
    true
}

/// Puts an earlier message into the field to change it.
pub(crate) fn reword(app: &mut App, pane: &Field, said: Rewordable, tx: &mut Tx) {
    let draft = editor(app, pane);
    let kept = match draft.rewording.take() {
        Some(rewording) => rewording.kept,
        None => draft.take(),
    };
    draft.write(said.text);
    draft.rewording = Some(Rewording {
        message_id: said.message_id,
        kept,
    });
    mark_dirty(app, pane);
    choose(pane, tx);
}

fn drop_rewording(app: &mut App, pane: &Field) -> bool {
    let is_dropped = editor(app, pane).drop_rewording();
    if is_dropped {
        mark_dirty(app, pane);
    }
    is_dropped
}

/// What says that the field changes an earlier message, and leaves that.
fn rewording_line(app: &App, pane: &Field, k: &Kit, p: &Palette) -> Option<El> {
    app[&DRAFTS].by_pane.get(pane)?.rewording.as_ref()?;
    let pane = pane.clone();
    let stop = inline_icon_button(&icons::X, "Stop editing", false)
        .on_press(move |app: &mut App| {
            drop_rewording(app, &pane);
        })
        .build(k)
        .key("stop-editing");
    let words = text("Sending goes on from this message. Files stay as they are.")
        .font(TEXT_SM)
        .color(p.muted_foreground);
    Some(
        row()
            .w_full()
            .px(CONTROL_INSET_X)
            .gap(INLINE_GAP)
            .center_y()
            .child(words.wrap().grow(1.0).shrink().min_w(0.0))
            .child(stop),
    )
}

/// Puts what the start page was opened for into its field, which takes the keyboard.
fn take_task(app: &mut App, tx: &mut Tx) -> bool {
    let Some(pane) = app[&STORE].start_field().filter(|_| app[&STORE].has_task()) else {
        return false;
    };
    let written = editor(app, &pane).edit.text.clone();
    if let Some(words) = app[&STORE].take_task(&written) {
        editor(app, &pane).write(words);
        mark_dirty(app, &pane);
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
        && pane.row().is_none_or(|row| !store.is_resending(row))
        && match pane.project() {
            Some(project) => store.starting_in(project).is_none() && store.start_harness(project).is_some(),
            None => match draft {
                Some(draft) => !draft.is_empty(),
                None => store.draft(pane).is_some_and(|saved| saved.files.is_empty()),
            },
        }
}

/// The field for the task of an agent that is still to start.
pub fn task(app: &App, cx: &mut Cx<App>, pane: &Field) -> El {
    let k = cx.kit();
    field(app, cx, pane, true, f32::INFINITY, &k, &k.ext::<Palette>())
}

/// What the agent asks, the pills and messages that wait, and the field to write in, as wide as the conversation and at
/// most this `high`.
pub fn dock(app: &App, cx: &mut Cx<App>, row_id: &RowId, width: f32, high: f32) -> El {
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
    let chat = app[&STORE].chat(row_id);
    let (own, others) = chat.map_or_else(|| (Vec::new(), Vec::new()), |chat| waiting::split(&chat.waiting));
    let own_waiting = waiting::own_rows(
        row_id,
        &own,
        |id| chat.is_some_and(|chat| chat.is_delivered(id)),
        &k,
        &p,
    );
    col()
        .w_full()
        .shrink()
        .min_h(0.0)
        .gap(INLINE_GAP)
        .children(request::card(app, cx, pane, None))
        .children(progress::view(app, row_id, others.len(), width, &k))
        .children(own_waiting)
        .children(rewording_line(app, pane, &k, &p))
        .child(
            col()
                .w_full()
                .gap(INLINE_GAP)
                .child(field(app, cx, pane, is_stacked, words, &k, &p))
                .child(model::context(app, row_id, &k, &p)),
        )
}

/// Whether the words need a second line between the buttons. What an input method is still composing counts.
fn wraps(app: &App, cx: &Cx<App>, pane: &Field) -> bool {
    let written = match app[&DRAFTS].by_pane.get(pane) {
        Some(draft) => draft.edit.text_with_preedit(),
        None => match app[&STORE].draft(pane) {
            Some(saved) => std::borrow::Cow::Borrowed(saved.words.as_str()),
            None => return false,
        },
    };
    let frame = name("frame", pane);
    let between = cx.layout_size(&frame).map(|[wide, _]| {
        let beside = |part: &str| cx.layout_size_in(&frame, part).map(|[wide, _]| wide + INLINE_GAP_TIGHT);
        let inside = wide - 2.0 * (COMPOSER_PADDING + BORDER_LINE);
        let between = inside - ["add", "runs", "go"].into_iter().filter_map(beside).sum::<f32>();
        between.max(inside * WORDS_MIN) - 2.0 * TEXT_INSET
    });
    lines::wraps(&written, between, cx.kit().ty.ui)
}

/// The words stand over the buttons where it is stacked, else between them. They scroll where they are higher than this.
fn field(app: &App, cx: &Cx<App>, pane: &Field, is_stacked: bool, highest: f32, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    let fresh = match app[&DRAFTS].by_pane.get(pane) {
        Some(_) => Draft::default(),
        None => store
            .draft(pane)
            .map(|saved| Draft {
                edit: TextEdit::new(saved.words.clone()),
                ..Draft::default()
            })
            .unwrap_or_default(),
    };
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
        .on_edit(move |app: &mut App| &mut editor(app, &edits).edit)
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
            match event.key {
                // The card over the field gives the keyboard back with Escape.
                Key::Tab if hears.row().is_some_and(|row| app[&STORE].asked(row).is_some()) => {
                    tx.focus(request::entry(app, &hears), true);
                    true
                }
                Key::Escape => {
                    if drop_rewording(app, &hears) {
                        return true;
                    }
                    if hears.row().is_some_and(|row| waiting::close(app, row)) {
                        return true;
                    }
                    if let Some(row) = hears.row().filter(|row| app[&STORE].is_busy(row)) {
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
        .control_size(ControlSize::ExtraLarge)
        .skin_with(faded)
        .build(k)
        .key(name("button", pane));
    // With the kit's inset of a text, one line of it is as high as the field.
    let words = el().key("words").py(SPACING_1).child(area);
    let runs = model::button(app, cx, pane, k, p);
    let line = |beside: El| {
        row()
            .w_full()
            .items_end()
            .gap(INLINE_GAP_TIGHT)
            .children(
                // A changed message takes no files.
                draft
                    .rewording
                    .is_none()
                    .then(|| el().key("add").py(COMPOSER_PADDING).child(attach::button(pane, k))),
            )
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
    let draft = editor(app, pane);
    draft.changed();
    let is_first = draft.mention().map(|(_, typed)| typed.is_empty());
    mark_dirty(app, pane);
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
    editor(app, pane).write(String::new());
    mark_dirty(app, pane);
    Some(words)
}

/// Sends what is in the field, and takes the conversation to its end, where it shows. It stays in the field when there
/// is no session to send it to, and when it is a command that only the terminal takes. While the agent asks something, the
/// words are the answer.
fn send(app: &mut App, pane: &Field, tx: &mut Tx) {
    if !can_go(app, pane) {
        return;
    }
    let rewording = app[&DRAFTS]
        .by_pane
        .get(pane)
        .and_then(|draft| draft.rewording.as_ref());
    if let Some((row, id)) = pane.row().zip(rewording.map(|rewording| rewording.message_id.clone())) {
        // The words stay in the field until the agent has gone back.
        let words = editor(app, pane).edit.text.trim().to_string();
        if !words.is_empty() {
            app[&STORE].resend(row, id, words);
        }
        return;
    }
    if words(app, pane).is_some() {
        request::answer(app, pane, tx);
        return;
    }
    let text = editor(app, pane).edit.text.trim().to_string();
    if let Some(row) = pane.row()
        && let Some(command) = app[&STORE].only_in_terminal(row, &text)
    {
        commands::refuse(app, row, command, tx);
        return;
    }
    let letter = editor(app, pane).take();
    mark_dirty(app, pane);
    match app[&STORE].send_chat(pane, letter) {
        Ok(()) => {
            keep_unsent(app);
            if let Some(row) = pane.row() {
                tx.scroll_to_bottom(list_key(row));
            }
        }
        Err(letter) => {
            editor(app, pane).put_back(letter);
            mark_dirty(app, pane);
        }
    }
}
