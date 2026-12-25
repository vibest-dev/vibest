//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/mod.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's list, which follows its end and keeps the reader's place by itself.
//!
//! A session's conversation: the lines of its turns, and over their end what the person answers and writes with.

use std::collections::{HashMap, HashSet};

use rune::{Beat, Cx, El, GrowthSpec, LoopSpec, ScrollSpec, Sequence, Spring, Tx, WakeKey, col, el, icon, row, text};
use rune_kit::diff::DiffState;
use rune_kit::{Button, ButtonVariant, ControlSize, IconButton, IconButtonVariant, Kit, KitCx as _, popover};
use vibest_api::types::SessionTranscriptPart;
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Slot};
use vibest_state::chat::Chat;
use vibest_state::model::{AgentStatus, HERE, environment_place};
use vibest_state::project_tabs::session_tab_key;
use vibest_ui::apps::{row_of, tile};
use vibest_ui::icons;
use vibest_ui::motion::{SLOW, fade};
use vibest_ui::parts::empty_state;
use vibest_ui::style::{INLINE_GAP, INLINE_ICON, META, RADIUS_SMALL, TITLE};
use vibest_ui::theme::Palette;

use crate::line::Drawing;
use crate::request;
use crate::rows::{Line, NOW, Now, Row, turn_rows, worked_key};
use crate::step::Shown;
use crate::turns::{Item, StepState, turns};

/// The widest a line of text gets.
const COLUMN: f32 = 760.0;
/// Between the column and the pane's edges.
const SIDE: f32 = 24.0;
/// About the height of most lines.
const LINE: f32 = 32.0;
/// How far from the first line the older messages are asked for.
const NEAR: f32 = 800.0;
/// How far the end may be out of sight without a way back to it.
const AWAY: f32 = 60.0;
/// How deep the lower edge of a line that opens or folds is soft.
const FEATHER: f32 = 10.0;
const EMPTY_TILE: f32 = 36.0;
const TO_END: f32 = 28.0;

const WAKE: WakeKey = WakeKey::new(0x7669_6265_6368_6174);

pub static CHATS: Slot<Chats> = Slot::new();

/// The conversations as they are laid out, by the pane of their session.
#[derive(Default)]
pub struct Chats {
    pub pages: HashMap<String, Page>,
    /// The version of the store they were laid out of; None once a line was opened or folded since.
    seen: Option<u64>,
    /// When the seconds of what goes on are said again.
    tick: f64,
    /// In place of a diff that is gone.
    pub none: DiffState,
}

#[derive(Default)]
pub struct Page {
    pub rows: Vec<Row>,
    /// The lines the person opened.
    pub open: HashSet<String>,
    /// What the opened steps show, by the part it is read from.
    pub shown: HashMap<String, Shown>,
    /// The turn that goes on.
    running: Option<String>,
    is_near_top: bool,
    /// The first message there was when the ones before it were asked for.
    asked: Option<String>,
    /// The end is out of sight.
    is_away: bool,
    /// Something arrived there since.
    has_new: bool,
}

pub fn register(app: &mut Builder) {
    app.slot(&CHATS).on_poll(poll);
}

fn page_of<'a>(app: &'a mut App, pane: &str) -> &'a mut Page {
    app[&CHATS].pages.entry(pane.into()).or_default()
}

/// Lays out the conversations that were read, and says the seconds of a turn that goes on.
fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut is_new = false;
    let version = app.version(&STORE);
    if app[&CHATS].seen != Some(version) {
        app[&CHATS].seen = Some(version);
        let sessions = &app[&STORE].snapshot().state.sessions;
        let panes = sessions
            .iter()
            .map(|session| session_tab_key(session.environment_id(), session.id()));
        for pane in panes.collect::<Vec<_>>() {
            is_new |= follow(app, &pane) | request::follow(app, &pane, tx);
        }
    }
    let goes_on = |page: &Page| page.running.is_some();
    if app[&STORE].visible() && app[&CHATS].pages.values().any(goes_on) {
        if app[&CHATS].tick <= now {
            app[&CHATS].tick = now + 1.0;
            is_new = true;
        }
        tx.wake_at_key(WAKE, app[&CHATS].tick);
    }
    is_new
}

/// Lays out the conversation of a pane as it is now; false when it looks as before.
fn follow(app: &mut App, pane: &str) -> bool {
    if app[&STORE].chat(pane).is_none() {
        return false;
    }
    let mut page = app[&CHATS].pages.remove(pane).unwrap_or_default();
    let store = &app[&STORE];
    let Some(chat) = store.chat(pane) else { return false };
    let is_new = page.lay(chat, store.status_of(pane));
    let wants_older = page.wants_older(chat);
    let unread = page.unread_parts();
    let has_part = page.take_parts(|part| store.chat_part(pane, part));
    app[&CHATS].pages.insert(pane.into(), page);
    if wants_older {
        app[&STORE].read_older_chat(pane);
    }
    for part in unread {
        app[&STORE].read_chat_part(pane, &part);
    }
    is_new || has_part
}

impl Page {
    /// Lays out the turns, and what the agent does now under them; false when it looks as before.
    pub fn lay(&mut self, chat: &Chat, status: Option<AgentStatus>) -> bool {
        let turns = turns(&chat.messages, &chat.turns);
        let running = turns.iter().rev().find(|turn| turn.ended_at.is_none());
        let now = match status {
            _ if !chat.requests.is_empty() => Some(Now::Asks),
            Some(AgentStatus::Blocked) => Some(Now::WaitsInTerminal),
            _ if running.is_some() => Some(Now::Works(running.map(|turn| turn.started_at))),
            Some(AgentStatus::Working) => Some(Now::Works(None)),
            _ => None,
        };
        let running = running.map(|turn| turn.id.clone());
        // A turn that ends while the person reads further up does not fold under their eyes.
        if let Some(ended) = self.running.take_if(|turn| Some(&*turn) != running.as_ref()) {
            if self.is_away {
                self.open.insert(worked_key(&ended));
            }
        }
        self.running = running;
        let is_open = |key: &str| self.open.contains(key);
        let mut rows: Vec<Row> = turns.iter().flat_map(|turn| turn_rows(turn, is_open)).collect();
        rows.extend(now.map(|now| Row {
            key: NOW.into(),
            is_inside: false,
            line: Line::Now(now),
        }));
        if rows == self.rows {
            return false;
        }
        let last = |rows: &[Row]| rows.iter().rev().find(|row| row.key != NOW).map(|row| row.key.clone());
        self.has_new |= self.is_away && last(&rows) != last(&self.rows);
        self.rows = rows;
        true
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

    /// The parts to read for the opened lines: each once, and again when its step is over.
    fn unread_parts(&mut self) -> Vec<String> {
        let open = self.rows.iter().filter(|row| self.open.contains(&row.key));
        let parts: HashMap<String, StepState> = open
            .filter_map(|row| match &row.line {
                Line::Item(Item::Step(step), _) => Some((step.part.clone(), step.state)),
                Line::Item(Item::Reasoning { part, .. }, _) => Some((part.clone()?, StepState::Done)),
                _ => None,
            })
            .collect();
        self.shown.retain(|part, _| parts.contains_key(part));
        let mut unread = vec![];
        for (part, state) in parts {
            if self.shown.get(&part).is_none_or(|shown| shown.state != state) {
                let shown = self.shown.entry(part.clone());
                shown.or_insert_with(|| Shown::reading(state)).state = state;
                unread.push(part);
            }
        }
        unread
    }

    /// Shows what was read since; false when that is nothing.
    fn take_parts<'a>(&mut self, read: impl Fn(&str) -> Option<&'a SessionTranscriptPart>) -> bool {
        let mut is_new = false;
        for (part, shown) in &mut self.shown {
            is_new |= read(part).is_some_and(|read| shown.take(read));
        }
        is_new
    }
}

/// Opens or folds a line, whose head stays where it is.
pub fn toggle(app: &mut App, pane: &str, key: &str, tx: &mut Tx) {
    let open = &mut page_of(app, pane).open;
    if !open.remove(key) {
        open.insert(key.into());
    }
    app[&CHATS].seen = None;
    tx.keep_on_screen(head_key(key));
}

/// The key of the element that opens a line.
pub fn head_key(line: &str) -> String {
    format!("chat-{line}")
}

pub fn view(app: &App, cx: &mut Cx<App>, pane: &str, (width, height): (f32, f32)) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let column = COLUMN.min(width - 2.0 * SIDE);
    let dock_key = format!("chat-dock-{pane}");
    // The conversation goes on under the dock, and its end stands clear of it.
    let room = cx.layout_size(&dock_key).map_or(0.0, |size| size[1]) + SIDE;
    let dock = col().key(dock_key).w(column).child(crate::dock(app, cx, pane));
    let along_the_end = |bottom: f32, part: El| {
        let along = row().pin(Some(0.0), None, Some(0.0), Some(bottom));
        along.justify_center().child(part)
    };
    let page = app[&CHATS].pages.get(pane).filter(|page| !page.rows.is_empty());
    let body = match (page, app[&STORE].chat(pane)) {
        (Some(page), _) => {
            let to_end = page
                .is_away
                .then(|| along_the_end(room, to_end(pane, page.has_new, &k)));
            let lines = lines(pane, page.rows.len(), column, room, &k);
            el().size(width, height).child(lines).children(to_end)
        }
        (None, None) => opening(column, &p),
        (None, Some(Chat { unread: Some(why), .. })) => {
            empty_state("This conversation cannot be shown", why, &p).pb(room)
        }
        (None, Some(_)) => empty(app, pane, &k, &p).pb(room),
    };
    el().size(width, height)
        .child(body)
        .child(along_the_end(SIDE / 2.0, dock))
}

fn list_key(pane: &str) -> String {
    format!("chat-{pane}")
}

/// The lines of the conversation, of which only those in sight are built.
fn lines(pane: &str, count: usize, column: f32, room: f32, k: &std::rc::Rc<Kit>) -> El {
    let [keys, draws, near, away] = std::array::from_fn(|_| pane.to_owned());
    let kit = k.clone();
    let lines = col()
        .key(format!("chat-lines-{pane}"))
        .label("Conversation")
        .w_full()
        .pt(SIDE / 2.0)
        .pb(room)
        .growth(GrowthSpec::default())
        .virtual_rows(
            count,
            LINE,
            move |app: &App, at| {
                let row = app[&CHATS].pages.get(&keys).and_then(|page| page.rows.get(at));
                row.map_or("", |row| &row.key).into()
            },
            move |app: &App, at| {
                let page = app[&CHATS].pages.get(&draws);
                let Some((page, line)) = page.and_then(|page| Some((page, page.rows.get(at)?))) else {
                    return el();
                };
                let drawing = Drawing {
                    app,
                    pane: &draws,
                    page,
                    width: column,
                    k: &kit,
                    p: &kit.ext::<Palette>(),
                };
                row()
                    .w_full()
                    .justify_center()
                    .fold_glide(Spring::new(SLOW, 0.0))
                    .fold_feather(FEATHER)
                    .child(drawing.line(line).w(column))
            },
        )
        .whole_rows();
    let list = col()
        .key(list_key(pane))
        .w_full()
        .h_full()
        .scroll(ScrollSpec { stick_bottom: true })
        .on_near_top_if(NEAR, move |app: &mut App, is_near| {
            let page = page_of(app, &near);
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
fn to_end(pane: &str, has_new: bool, k: &Kit) -> El {
    let list = list_key(pane);
    let press = move |_: &mut App, tx: &mut Tx| tx.scroll_to_bottom(list.as_str());
    let down = |ink| icon(&icons::ARROW_DOWN, INLINE_ICON).color(ink);
    let button = match has_new {
        true => Button::new("New")
            .variant(ButtonVariant::Ghost)
            .control_size(ControlSize::Small)
            .leading_with(down)
            .on_press(press)
            .build(k)
            .label("To the end, where something is new"),
        false => IconButton::from_el_with(down)
            .variant(IconButtonVariant::GhostMuted)
            .help("To the end")
            .on_press(press)
            .build(k),
    };
    popover::raised(k, button.h(TO_END).min_w(TO_END).radius(TO_END / 2.0), TO_END / 2.0)
        .key(format!("chat-to-end-{pane}"))
        .transition(fade())
}

/// What a session without a message shows.
fn empty(app: &App, pane: &str, k: &Kit, p: &Palette) -> El {
    let page = col().w_full().h_full().center().gap(INLINE_GAP);
    let Some(session) = app[&STORE].session_at(pane) else {
        return page;
    };
    let place = environment_place(&app[&STORE].snapshot().state, session.environment_id());
    let machine = place.label.unwrap_or_else(|| HERE.into());
    let place = format!("{} · {machine}", session.session.directory.as_str());
    page.child(tile(row_of(&session.session.harness), EMPTY_TILE, None, k))
        .child(text(session.session.title.as_str()).font(TITLE).color(p.foreground))
        .child(text(place).font(META).color(p.muted))
}

/// What stands in place of a conversation that is read for longer than a moment.
fn opening(column: f32, p: &Palette) -> El {
    const COMES: &[Beat] = &[
        Beat::new(0.0).opacity(0.0),
        Beat::new(0.2).opacity(0.0),
        Beat::new(0.32),
    ];
    let line = |share: f32| el().w(column * share).h(INLINE_ICON).radius(RADIUS_SMALL).fill(p.hover);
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
