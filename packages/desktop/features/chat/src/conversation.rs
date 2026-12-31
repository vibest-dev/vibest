//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/mod.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's list, which follows its end and keeps the reader's place by itself.
//!
//! A session's conversation: the lines of its turns, and over their end what the person answers and writes with.

use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::sync::Arc;
use vibest_state::identity::{Field, RowId};

use rune::{
    Align, Beat, Cx, El, GrowthSpec, Image, LoopSpec, ScrollSpec, Sequence, Spring, Tx, WakeKey, col, el, icon, row,
    text,
};
use rune_kit::{Button, ButtonSkin, ButtonVariant, ControlSize, IconButton, IconButtonVariant, Kit, KitCx as _};
use vibest_api::types::SessionMessagePart;
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Slot};
use vibest_state::chat::{Chat, Doing, Work};
use vibest_state::live::Writing;
use vibest_state::model::{HERE, environment_place};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::motion::{SLOW, fade};
use vibest_ui::parts::{empty_state, faded};
use vibest_ui::style::{
    BUTTON_XS_HEIGHT, CONTROL_INSET_X, INLINE_GAP, OPACITY_JUMP_POPOVER, RADIUS_XS, SIZE_ICON_SM, SIZE_READ,
    SIZE_TILE_LG, SPACING_6, TEXT_SM, TEXT_SM_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::picture;
use vibest_ui::{clock, icons, messages};

use crate::file::shown_in;
use crate::line::{Drawing, to_terminal};
use crate::progress::{self, Todo};
use crate::rows::{Line, NOW, Row, group_of, running_work, turn_rows, worked_key, writes_epoch};
use crate::step::Shown;
use crate::turns::{Item, Sender, turns};
use crate::{field, request};

/// Between the column and the pane's edges. On each side of a narrow pane it is at most this part of the width.
const SIDE: f32 = SPACING_6;
const SIDE_MOST: f32 = 1.0 / 12.0;
/// About the height of most lines.
const LINE: f32 = 32.0;
/// How far from the first line the older messages are asked for.
const NEAR: f32 = 800.0;
/// How far the end may be out of sight without a way back to it.
const AWAY: f32 = 60.0;
/// How deep the lower edge of a line that opens or folds is soft.
const FEATHER: f32 = 10.0;
/// So many lines past those in sight keep their pictures.
const AHEAD: usize = 20;

const WAKE: WakeKey = WakeKey::new(0x7669_6265_6368_6174);

pub static CHATS: Slot<Chats> = Slot::new();

/// The conversations as they are laid out, by the pane of their session.
#[derive(Default)]
pub struct Chats {
    pub pages: HashMap<RowId, Page>,
    /// The version of the store they were laid out of; None once a line was opened or folded since.
    pub(crate) seen: Option<u64>,
    /// When the seconds of what goes on are said again.
    tick: f64,
}

#[derive(Default)]
pub struct Page {
    /// What the conversation has, and after it what the agent is writing and does now.
    pub rows: Vec<Row>,
    /// So many of them are what the conversation has.
    told: usize,
    /// The version of the conversation those were laid out of, and whether the agent worked; None once a line was
    /// opened or folded since.
    laid: Option<(u64, bool)>,
    /// Goes up when the lines are other ones, for the list.
    pub(crate) version: u64,
    /// It follows the store. A story has pages of its own.
    is_read: bool,
    pub is_cut_off: bool,
    sight: Range<usize>,
    /// The width of its column.
    column: f32,
    /// The lines the person opened.
    pub open: HashSet<String>,
    /// The one they opened last, until what it opened to was brought into sight.
    opened: Option<String>,
    /// What the opened steps say that the list has not, by the part it is read from.
    pub shown: HashMap<String, Shown>,
    /// The pictures of the lines, by the part each is read from; None as long as it is being read.
    pub pictures: HashMap<String, Option<Image>>,
    /// The keys of the lines that were there before the conversation had their words, by the keys they would have now.
    kept: HashMap<String, String>,
    /// The turn that goes on.
    running: Option<String>,
    /// What the agent is at in the running turn, from the conversation.
    work: Work,
    /// The to-do the agent is at, as long as one is open.
    pub todo: Option<Todo>,
    is_near_top: bool,
    /// The first message there was when the ones before it were asked for.
    asked: Option<String>,
    /// The end is out of sight.
    is_away: bool,
    /// Something arrived there since.
    has_new: bool,
    pub(crate) to_last_reply: Option<u64>,
}

pub fn register(app: &mut Builder) {
    app.slot(&CHATS)
        .on_start(|app, _| messages::keep_off(app, docks))
        .on_poll(poll);
}

pub fn page_of<'a>(app: &'a mut App, pane: &RowId) -> &'a mut Page {
    app[&CHATS].pages.entry(pane.clone()).or_default()
}

/// Lays out the conversations that were read, and says the seconds of a turn that goes on.
fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut is_new = false;
    let version = app.version(&STORE);
    if app[&CHATS].seen != Some(version) {
        app[&CHATS].seen = Some(version);
        let shown: Vec<_> = app[&STORE].shown_chats().cloned().collect();
        for pane in &shown {
            is_new |= follow(app, pane)
                | show_opened(app, pane, tx)
                | crate::show_pending_reply(app, pane, tx)
                | request::follow(app, &Field::Message { row: pane.clone() }, tx).0;
        }
        let_go(app, &shown);
    }
    let pages = &app[&CHATS].pages;
    let goes_on = |pane: &RowId| pages.get(pane).is_some_and(|page| page.running.is_some());
    if app[&STORE].visible() && app[&STORE].shown_chats().any(goes_on) {
        if app[&CHATS].tick <= now {
            app[&CHATS].tick = now + 1.0;
            is_new = true;
        }
        tx.wake_at_key(WAKE, app[&CHATS].tick);
    }
    is_new
}

/// Lets go of the pictures of what is off the screen, and of the pages of conversations that the store let go of.
fn let_go(app: &mut App, shown: &[RowId]) {
    let mut pages = std::mem::take(&mut app[&CHATS].pages);
    for (_, page) in pages
        .iter_mut()
        .filter(|(pane, page)| page.is_read && !shown.contains(pane))
    {
        page.pictures.clear();
    }
    let is_gone = |pane: &RowId, page: &Page| page.is_read && app[&STORE].chat(pane).is_none();
    let gone: Vec<_> = pages.extract_if(|pane, page| is_gone(pane, page)).collect();
    app[&CHATS].pages = pages;
    for (pane, _) in gone {
        request::let_go(app, &Field::Message { row: pane });
    }
}

/// Lays out the conversation of a pane as it is now; false when it looks as before.
fn follow(app: &mut App, pane: &RowId) -> bool {
    if app[&STORE].chat(pane).is_none() {
        return false;
    }
    let mut page = app[&CHATS].pages.remove(pane).unwrap_or_default();
    let store = &app[&STORE];
    let Some(chat) = store.chat(pane) else { return false };
    page.is_read = true;
    page.is_cut_off = store.is_cut_off(pane);
    let session_id = pane.session_ids().map(|(_, id)| id);
    let is_new = page.lay(chat, store.chat_live(pane), store.doing(pane), session_id);
    let wants_older = page.wants_older(chat);
    // What was read before is still there when a step is opened again; the store reads it again itself when it changes.
    let mut unread = page.unread_parts();
    unread.retain(|part| store.chat_part(pane, part).is_none());
    let has_part = page.take_parts(|part| store.chat_part(pane, part));
    app[&CHATS].pages.insert(pane.clone(), page);
    if wants_older {
        app[&STORE].read_older_chat(pane);
    }
    for part in unread {
        app[&STORE].read_chat_part(pane, &part);
    }
    is_new | has_part | show_pictures(app, pane)
}

/// Brings what the person just opened into sight, once it is there: at the lower end only the line's head would be.
fn show_opened(app: &mut App, pane: &RowId, tx: &mut Tx) -> bool {
    let opened = app[&CHATS].pages.get_mut(pane).and_then(Page::take_opened);
    let is_new = opened.is_some();
    if let Some(line) = opened {
        tx.scroll_into_view_in(list_key(pane), line);
    }
    is_new
}

/// Reads the pictures in sight; true when one is there now.
fn show_pictures(app: &mut App, pane: &RowId) -> bool {
    let Some(mut page) = app[&CHATS].pages.remove(pane) else {
        return false;
    };
    let store = &app[&STORE];
    let unread = page.unread_pictures(|part| store.chat_file(pane, part).is_some());
    let is_new = page.take_pictures(|part| picture(app, store.chat_file(pane, part)?.clone()));
    let has_read = store.has_chat_files(pane);
    app[&CHATS].pages.insert(pane.clone(), page);
    if has_read {
        app[&STORE].drop_chat_files(pane);
    }
    for part in unread {
        app[&STORE].read_chat_part(pane, &part);
    }
    is_new
}

impl Page {
    /// Lays out the turns when they changed, and under them what the agent is writing and does now; false when it looks
    /// as before.
    pub fn lay<'a>(
        &mut self,
        chat: &Chat,
        live: impl IntoIterator<Item = &'a Writing>,
        doing: Option<Doing>,
        session_id: Option<&str>,
    ) -> bool {
        let last = |rows: &[Row]| rows.iter().rev().find(|row| row.key != NOW).map(|row| row.key.clone());
        let was_last = last(&self.rows);
        let was = self.rows.split_off(self.told);
        let mut is_new = false;
        let laid = Some((chat.version(), doing.is_some() || self.is_cut_off));
        if self.laid != laid {
            let todo = self.todo.take();
            let rows = self.told_rows(chat, laid.is_some_and(|laid| laid.1), &was, session_id);
            is_new = rows != self.rows || todo != self.todo;
            (self.laid, self.told, self.rows) = (laid, rows.len(), rows);
        }
        let live: Vec<&Writing> = live.into_iter().collect();
        let mut now = written_rows(&live, &self.rows, &was);
        let work = live_work(&live, &self.rows, &self.work);
        now.extend(doing.map(|doing| Row {
            key: NOW.into(),
            is_inside: false,
            line: Line::Now(doing.with_work(work)),
        }));
        let has_same_keys = now.iter().map(|row| &row.key).eq(was.iter().map(|row| &row.key));
        if is_new || !has_same_keys {
            self.version += 1;
        }
        is_new |= now != was;
        self.rows.extend(now);
        self.has_new |= self.is_away && last(&self.rows) != was_last;
        is_new
    }

    /// The line that was opened, once there is what it opened to. One that others fold into has nothing of its own.
    fn take_opened(&mut self) -> Option<String> {
        let opened = self.opened.as_ref()?;
        let row = self.rows.iter().find(|row| row.key == *opened)?;
        let is_there = match &row.line {
            Line::Item(Item::Step(step)) if step.is_unread() => self.shown.get(&step.part).is_some_and(Shown::is_read),
            Line::Item(Item::Step(_)) => true,
            Line::Item(Item::Message(message)) => matches!(message.from, Sender::System(_)),
            _ => false,
        };
        self.opened.take_if(|_| is_there)
    }

    /// The lines of what the conversation has. `was` are those of what the agent was writing until now.
    fn told_rows(&mut self, chat: &Chat, works: bool, was: &[Row], session_id: Option<&str>) -> Vec<Row> {
        let turns = turns(&chat.messages, works);
        let running = turns.iter().rev().find(|turn| turn.ended_at.is_none());
        self.work = running.map_or(Work::Any, running_work);
        let running = running.map(|turn| turn.id.clone());
        // A turn that ends while the person reads further up does not fold under their eyes.
        if let Some(ended) = self.running.take_if(|turn| Some(&*turn) != running.as_ref())
            && self.is_away
        {
            self.open.insert(worked_key(&ended));
        }
        self.running = running;
        self.todo = progress::todo(&turns);
        let is_open = |key: &str| self.open.contains(key);
        let mut rows: Vec<Row> = turns
            .iter()
            .flat_map(|turn| turn_rows(turn, session_id, is_open))
            .collect();
        self.keep_keys(&mut rows, was);
        rows
    }

    /// A line whose words were being written goes on as the same line when the conversation has them: nothing moves.
    fn keep_keys(&mut self, rows: &mut [Row], was: &[Row]) {
        for row in rows.iter_mut() {
            if let Some(key) = self.kept.get(&row.key) {
                row.key.clone_from(key);
            }
        }
        let was = was.iter().filter(|was| was.key != NOW);
        let mut was = was.peekable();
        if was.peek().is_none() {
            return;
        }
        let known: HashSet<&str> = self.rows.iter().map(|row| row.key.as_str()).collect();
        let new = rows.iter_mut().filter(|row| !known.contains(row.key.as_str()));
        let mut new: Vec<&mut Row> = new.collect();
        for was in was {
            let became = new.iter().position(|row| match (&was.line, &row.line) {
                (Line::Writes(words, _), Line::Item(Item::Text { text, .. })) => text.starts_with(words.trim()),
                _ => false,
            });
            if let Some(at) = became {
                let key = std::mem::replace(&mut new.remove(at).key, was.key.clone());
                self.kept.insert(key, was.key.clone());
            }
        }
    }

    /// Whether to ask for the messages before the first one, once for each first one.
    fn wants_older(&mut self, chat: &Chat) -> bool {
        let first = chat.messages.first().map(|message| message.id.clone());
        let wants = self.is_near_top && chat.has_older() && self.asked != first;
        if wants {
            self.asked = first;
        }
        wants
    }

    /// The parts of the opened steps that are still to be read.
    pub fn unread_parts(&mut self) -> Vec<String> {
        let open = self.rows.iter().filter(|row| self.open.contains(&row.key));
        let parts = open.filter_map(|row| match &row.line {
            Line::Item(Item::Step(step)) if step.is_unread() => Some(step.part.clone()),
            _ => None,
        });
        let parts: HashSet<String> = parts.collect();
        self.shown.retain(|part, _| parts.contains(part));
        let unread = parts.into_iter().filter(|part| !self.shown.contains_key(part));
        let unread: Vec<String> = unread.collect();
        let shown = unread.iter().map(|part| (part.clone(), Shown::default()));
        self.shown.extend(shown);
        unread
    }

    /// The pictures in sight that are still to be read. Those far from there go.
    pub fn unread_pictures(&mut self, is_read: impl Fn(&str) -> bool) -> Vec<String> {
        let near = self.sight.start.saturating_sub(AHEAD)..self.sight.end + AHEAD;
        let near = self.pictures_of(near);
        self.pictures.retain(|part, _| near.contains(part));
        let mut unread = self.pictures_of(self.sight.clone());
        unread.retain(|part| !self.pictures.contains_key(part));
        self.pictures.extend(unread.iter().map(|part| (part.clone(), None)));
        unread.into_iter().filter(|part| !is_read(part)).collect()
    }

    /// The pictures that these lines show.
    fn pictures_of(&self, lines: Range<usize>) -> HashSet<String> {
        let mut pictures = HashSet::new();
        for row in self.rows.iter().skip(lines.start).take(lines.len()) {
            let files = match &row.line {
                Line::Item(Item::Message(message)) => message.files.as_slice(),
                Line::Item(Item::Files { files, .. }) => files,
                Line::Item(Item::Step(step)) => &step.files,
                Line::Pictures { files, .. } => &files[..shown_in(self.column, files.len())],
                _ => continue,
            };
            let files = files.iter().filter(|file| file.is_picture);
            pictures.extend(files.map(|file| file.part.clone()));
        }
        pictures
    }

    /// Takes the pictures that were read since; false when there are none.
    pub fn take_pictures(&mut self, read: impl Fn(&str) -> Option<Image>) -> bool {
        let mut is_new = false;
        for (part, picture) in self.pictures.iter_mut().filter(|(_, picture)| picture.is_none()) {
            *picture = read(part);
            is_new |= picture.is_some();
        }
        is_new
    }

    /// Shows what was read since; false when that is nothing.
    pub fn take_parts<'a>(&mut self, read: impl Fn(&str) -> Option<&'a Arc<SessionMessagePart>>) -> bool {
        let mut is_new = false;
        for (part, shown) in &mut self.shown {
            is_new |= read(part).is_some_and(|read| shown.take(read));
        }
        is_new
    }
}

/// The lines of what the agent is writing. What the conversation has already is not said twice, and reasoning has no
/// line of its own while a turn runs.
fn written_rows(live: &[&Writing], rows: &[Row], was: &[Row]) -> Vec<Row> {
    let lines = live.iter().filter_map(|writing| {
        if writing.is_thought || writing.text.trim().is_empty() {
            return None;
        }
        let key = format!("live-{}", writing.id);
        (!rows.iter().any(|row| row.key == key)).then(|| Row {
            line: Line::Writes(writing.text.clone(), writes_epoch(was, &key, &writing.text)),
            key,
            is_inside: false,
        })
    });
    lines.collect()
}

/// What the agent is at now: an unrecorded live stream takes precedence over what the conversation last had.
fn live_work(live: &[&Writing], rows: &[Row], told: &Work) -> Work {
    let Some(last) = live.last() else {
        return told.clone();
    };
    let key = format!("live-{}", last.id);
    if rows.iter().any(|row| row.key == key) {
        return told.clone();
    }
    if last.is_thought { Work::Thinking } else { Work::Any }
}

/// Opens or folds a line, whose head stays where it is.
pub fn toggle(app: &mut App, pane: &RowId, key: &str, tx: &mut Tx) {
    let page = page_of(app, pane);
    page.opened = (!page.open.remove(key)).then(|| key.into());
    page.open.extend(page.opened.clone());
    page.laid = None;
    app[&CHATS].seen = None;
    tx.keep_on_screen(head_key(key));
}

/// Opens a line, and the groups in it.
pub fn open_all(app: &mut App, pane: &RowId, key: &str, groups: &[String], tx: &mut Tx) {
    toggle(app, pane, key, tx);
    page_of(app, pane).open.extend(groups.iter().cloned());
}

/// Shows a step, opened, also out of the line it is `folded` into. The page stays there while the agent goes on.
pub fn show_step(app: &mut App, pane: &RowId, step: &str, folded: Option<&str>, tx: &mut Tx) {
    let group = app[&STORE].chat(pane).and_then(|chat| {
        let works = app[&STORE].doing(pane).is_some() || app[&STORE].is_cut_off(pane);
        group_of(&turns(&chat.messages, works), step)
    });
    let page = page_of(app, pane);
    page.open.extend(
        [step]
            .into_iter()
            .chain(folded)
            .chain(group.as_deref())
            .map(String::from),
    );
    page.laid = None;
    follow(app, pane);
    tx.release_stick_bottom(list_key(pane));
    tx.scroll_center_in(list_key(pane), step);
}

/// The key of the element that opens a line.
pub fn head_key(line: &str) -> String {
    format!("chat-{line}")
}

fn dock_key(pane: &RowId) -> String {
    format!("chat-dock-{pane}")
}

fn docks(app: &App) -> Vec<String> {
    app[&STORE].shown_chats().map(dock_key).collect()
}

pub fn view(app: &App, cx: &mut Cx<App>, pane: &RowId, (width, height): (f32, f32)) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    if let Some(needs) = app[&STORE].chat_needs(pane) {
        let needs = text(needs)
            .font(TEXT_SM)
            .color(p.foreground)
            .wrap()
            .w_full()
            .align(Align::Center);
        let page = col().size(width, height).center().gap(INLINE_GAP).px(SIDE);
        return page
            .child(vibest_ui::prose::selectable(needs))
            .child(to_terminal(pane, &k));
    }
    let column = SIZE_READ.min(width - 2.0 * SIDE.min(width * SIDE_MOST));
    let dock_key = dock_key(pane);
    // The conversation ends where the dock begins, so that nothing of it shows between the parts of the dock.
    let room = cx.layout_size(&dock_key).map_or(0.0, |size| size[1]) + SIDE;
    let highest = height - SIDE;
    let dock = col()
        .key(dock_key)
        .w(column)
        .max_h(highest)
        .gap(INLINE_GAP)
        .children(progress::view(app, pane, column, &k))
        .child(field::dock(app, cx, pane, highest));
    let along_the_end = |bottom: f32, part: El| {
        let along = row().pin(Some(0.0), None, Some(0.0), Some(bottom));
        along.justify_center().child(part)
    };
    let page = app[&CHATS].pages.get(pane).filter(|page| !page.rows.is_empty());
    let body = match (app[&STORE].chat_unread(pane), page) {
        (Some(why), _) => empty_state("This conversation cannot be shown", &why, &p).pb(room),
        (None, Some(page)) => {
            let to_end = page
                .is_away
                .then(|| along_the_end(room, to_end(pane, page.has_new, &k)));
            let above = (height - room + SIDE / 2.0).max(0.0);
            let lines = el().size(width, above).child(lines(pane, page, column, above, &k));
            el().size(width, height).child(lines).children(to_end)
        }
        (None, None) if app[&STORE].chat(pane).is_none() => opening(column, &p),
        (None, None) => empty(app, pane, &k, &p).pb(room),
    };
    let page = el()
        .size(width, height)
        .child(body)
        .child(along_the_end(SIDE / 2.0, dock));
    crate::attach::drops(page, &Field::Message { row: pane.clone() })
}

/// The key of what scrolls.
pub fn list_key(pane: &RowId) -> String {
    format!("chat-{pane}")
}

/// The lines of the conversation, of which only those in sight are built.
fn lines(pane: &RowId, page: &Page, column: f32, height: f32, k: &std::rc::Rc<Kit>) -> El {
    let [keys, draws, sees, fits, near_top, away] = std::array::from_fn(|_| pane.to_owned());
    let kit = k.clone();
    let lines = col()
        .key(format!("chat-lines-{pane}"))
        .label("Conversation")
        .w_full()
        .py(SIDE / 2.0)
        .growth(GrowthSpec::default())
        .virtual_rows(
            page.rows.len(),
            LINE,
            move |app: &App, at| {
                let row = app[&CHATS].pages.get(&keys).and_then(|page| page.rows.get(at));
                row.map_or("", |row| &row.key).into()
            },
            move |app: &App, at| {
                clock::in_frame(app, || {
                    let page = app[&CHATS].pages.get(&draws);
                    let Some((page, line)) = page.and_then(|page| Some((page, page.rows.get(at)?))) else {
                        return el();
                    };
                    let drawing = Drawing {
                        app,
                        pane: &draws,
                        page,
                        width: column,
                        height,
                        k: &kit,
                        p: &kit.ext::<Palette>(),
                    };
                    row()
                        .w_full()
                        .justify_center()
                        // A list places its lines at once: beside something that slides they travel with the page.
                        .hold_landing_width()
                        .fold_glide(Spring::new(SLOW, 0.0))
                        .fold_feather(FEATHER)
                        .child(drawing.line(line).w(column + 2.0 * CONTROL_INSET_X))
                })
            },
        )
        .virtual_rows_version(page.version)
        .on_visible_rows(move |app: &mut App, sight| {
            let page = page_of(app, &sees);
            (page.sight, page.column) = (sight, column);
            show_pictures(app, &sees)
        })
        .whole_rows();
    let list = col()
        .key(list_key(pane))
        .w_full()
        .h_full()
        .scroll(ScrollSpec { stick_bottom: true })
        // A wider column has room for more of the small pictures.
        .on_layout(move |app: &mut App, _| {
            page_of(app, &fits).column = column;
            show_pictures(app, &fits);
        })
        .on_near_top_if(NEAR, move |app: &mut App, is_near| {
            let page = page_of(app, &near_top);
            page.is_near_top = is_near;
            page.asked = None;
            app[&CHATS].seen = None;
            is_near
        })
        .on_scroll_tail_gap_if(AWAY, move |app: &mut App, is_away| {
            let page = page_of(app, &away);
            page.is_away = is_away;
            page.has_new &= is_away;
            true
        })
        .child(lines);
    k.scroll_bar(list)
}

/// The way back to the end. It says when something arrived there.
fn to_end(pane: &RowId, has_new: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let list = list_key(pane);
    let press = move |_: &mut App, tx: &mut Tx| tx.scroll_to_bottom(list.as_str());
    let down = |ink| icon(&icons::ARROW_DOWN, SIZE_ICON_SM).color(ink);
    let ground = p.popover.alpha(OPACITY_JUMP_POPOVER);
    let skin = move |skin: ButtonSkin| ButtonSkin {
        fill: ground,
        ..faded(skin)
    };
    let button = match has_new {
        true => Button::new("New")
            .control_size(ControlSize::Small)
            .variant(ButtonVariant::Neutral)
            .skin_with(skin)
            .leading_with(down)
            .label_with(|_, ink| text("New").font(TEXT_SM_MEDIUM).color(ink))
            .on_press(press)
            .build(k)
            .label("To the end, where something is new"),
        false => IconButton::from_el_with(down)
            .control_size(ControlSize::Small)
            .variant(IconButtonVariant::Neutral)
            .skin_with(skin)
            .help("To the end")
            .on_press(press)
            .build(k),
    };
    button
        .radius(BUTTON_XS_HEIGHT / 2.0)
        .key(format!("chat-to-end-{pane}"))
        .transition(fade())
}

/// What a session without a message shows.
fn empty(app: &App, pane: &RowId, k: &Kit, p: &Palette) -> El {
    let page = col().w_full().h_full().center().gap(INLINE_GAP);
    let Some(session) = app[&STORE].session_at(pane) else {
        return page;
    };
    let place = environment_place(&app[&STORE].snapshot().state, session.environment_id());
    let machine = place.label.unwrap_or_else(|| HERE.into());
    let place = format!("{} · {machine}", session.session.directory.as_str());
    page.child(tile(row_of(&session.session.harness), SIZE_TILE_LG, None, k))
        .child(empty_state(&session.session.title, &place, p).h_fit())
}

/// What stands in place of a conversation that is read for longer than a moment.
fn opening(column: f32, p: &Palette) -> El {
    const COMES: &[Beat] = &[
        Beat::new(0.0).opacity(0.0),
        Beat::new(0.2).opacity(0.0),
        Beat::new(0.32),
    ];
    let line = |share: f32| el().w(column * share).h(SIZE_ICON_SM).radius(RADIUS_XS).fill(p.accent);
    let lines = col().w(column).gap(INLINE_GAP).children([0.9, 0.7, 0.8].map(line));
    row()
        .key("chat-opening")
        .label("Opening the conversation")
        .w_full()
        .pt(SIDE)
        .justify_center()
        .looping(LoopSpec::sequence(Sequence::new(COMES)))
        .child(lines)
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};
    use vibest_state::chat::Which;

    use super::*;
    use crate::turns::File;

    #[test]
    fn a_line_that_was_being_written_stays_the_same_when_the_conversation_has_it() {
        let take = |chat: &mut Chat, parts: Value| {
            let metadata = json!({ "harness": "claude", "time": 5 });
            let page = json!({ "data": [{ "id": "a", "role": "assistant", "metadata": metadata, "parts": parts }],
                "cursor": { "previous": null, "next": null } });
            chat.take(&Which::Newest, serde_json::from_value(page).unwrap());
        };
        let writing = |id, is_thought, text: &str| Writing {
            id,
            is_thought,
            text: text.into(),
        };
        let live = |words| [writing(1, true, "Hm"), writing(2, false, words)];
        let works = || {
            Some(Doing::Works {
                since: None,
                at: Work::Any,
            })
        };
        let (mut chat, mut page) = (Chat::default(), Page::default());
        let keys = |page: &Page| page.rows.iter().map(|row| row.key.clone()).collect::<Vec<_>>();
        take(&mut chat, json!([{ "type": "text", "text": "I look." }]));
        page.lay(&chat, &live("The")[..1], works(), None);
        assert_eq!(keys(&page), ["a/0", NOW], "thinking has no line of its own");
        assert_eq!(
            page.rows.last().map(|row| &row.line),
            Some(&Line::Now(Doing::Works {
                since: None,
                at: Work::Thinking,
            }))
        );
        page.lay(&chat, &live("The"), works(), None);
        assert_eq!(keys(&page), ["a/0", "live-2", NOW]);
        assert_eq!(
            page.rows.last().map(|row| &row.line),
            Some(&Line::Now(Doing::Works {
                since: None,
                at: Work::Any,
            }))
        );
        let version = page.version;
        assert!(page.lay(&chat, &live("The wait"), works(), None));
        assert!(!page.lay(&chat, &live("The wait"), works(), None));
        assert_eq!(page.version, version, "the list has the same lines");

        let thought =
            json!({ "type": "reasoning", "text": "", "providerMetadata": { "vibest": { "ref": "r", "size": 2 } } });
        let said = [
            json!({ "type": "text", "text": "I look." }),
            thought,
            json!({ "type": "text", "text": "The wait is in seconds." }),
        ];
        take(&mut chat, json!(said));
        for live in [&live("The wait")[..], &[]] {
            page.lay(&chat, live, works(), None);
            assert_eq!(keys(&page), ["a/0", "live-2", NOW]);
        }
        assert!(matches!(&page.rows[1].line, Line::Item(Item::Text { text, .. }) if text.ends_with("seconds.")));
        page.lay(&chat, &[writing(3, false, "Next")], works(), None);
        assert_eq!(keys(&page), ["a/0", "live-2", "live-3", NOW]);
    }

    #[test]
    fn a_thought_at_the_end_shows_in_the_foot_line_above_a_message_on_its_way() {
        let thought =
            json!({ "type": "reasoning", "text": "", "providerMetadata": { "vibest": { "ref": "r", "size": 2 } } });
        let page_json = json!({
            "data": [
                { "id": "sent:1", "role": "user", "metadata": { "harness": "", "time": 9 }, "parts": [{ "type": "text", "text": "And?" }] },
                { "id": "a", "role": "assistant", "metadata": { "harness": "claude", "time": 5, "executionId": 1 }, "parts": [thought] }
            ],
            "cursor": { "previous": null, "next": null }
        });
        let mut chat = Chat::default();
        chat.take(&Which::Newest, serde_json::from_value(page_json).unwrap());
        let mut page = Page::default();
        let works = Some(Doing::Works {
            since: Some(5),
            at: Work::Any,
        });
        page.lay(&chat, &[], works, None);
        assert_eq!(
            page.rows.iter().map(|row| row.key.as_str()).collect::<Vec<_>>(),
            ["sent:1", NOW]
        );
        assert_eq!(
            page.rows.last().map(|row| &row.line),
            Some(&Line::Now(Doing::Works {
                since: Some(5),
                at: Work::Thinking,
            }))
        );
    }

    fn file(at: usize) -> File {
        File {
            part: at.to_string(),
            name: "logo.png".into(),
            is_picture: true,
        }
    }

    #[test]
    fn a_page_reads_the_small_pictures_it_has_room_for() {
        let row = |line: Line| Row {
            key: String::new(),
            is_inside: false,
            line,
        };
        let pictures = Line::Pictures {
            fold: "a/worked".into(),
            groups: vec![],
            files: (0..12).map(file).collect(),
        };
        let mut page = Page {
            rows: vec![row(pictures)],
            sight: 0..1,
            column: 292.0,
            ..Page::default()
        };
        let mut unread = page.unread_pictures(|_| false);
        unread.sort_unstable();
        assert_eq!(unread, ["0", "1"], "beside them stands +10");
    }

    #[test]
    fn a_page_reads_the_pictures_in_sight_and_keeps_those_about_them() {
        let row = |at: usize| {
            let (id, files) = (format!("a/{at}"), vec![file(at)]);
            Row {
                key: id.clone(),
                is_inside: false,
                line: Line::Item(Item::Files { id, files }),
            }
        };
        let mut page = Page {
            rows: (0..200).map(row).collect(),
            ..Page::default()
        };
        let mut unread = |sight: Range<usize>| {
            page.sight = sight;
            let mut unread: Vec<usize> = page
                .unread_pictures(|_| false)
                .iter()
                .map(|at| at.parse().unwrap())
                .collect();
            unread.sort_unstable();
            (unread.first().copied(), unread.last().copied(), page.pictures.len())
        };
        assert_eq!(unread(190..200), (Some(190), Some(199), 10));
        assert_eq!(unread(185..195), (Some(185), Some(189), 15), "a few lines further");
        assert_eq!(unread(100..110), (Some(100), Some(109), 10), "the others went");
    }
}
