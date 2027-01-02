//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/terminal.rs, ui/session_text.rs and
//! terminal/{keys,view}.rs at 281337fb5; changed: one tick follows the store for all panes, and a terminal belongs to its
//! place, so that it goes on as it is when a session starts in it.
//!
//! The terminal of a pane, by the key that the store has for the pane: a session's, live while herdr-core runs it in reach
//! of this window, or one without a session. While it is not live the session's last screen lies over it (`still`).

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::hash::{DefaultHasher, Hash as _, Hasher as _};
use std::path::PathBuf;

use rune::{Cx, Drag, El, Family, OptionAsAlt, RetainedRegion, Tx, Waker, el};
use rune_kit::KitCx as _;
use serde_json::{Value, json};
use vibest_api::Target;
use vibest_api::types::SessionNeeds;
use vibest_client::prose_files::scope_session;
use vibest_client::settings::files::FILES;
use vibest_client::settings::{self, OptionKey};
use vibest_client::store::{PaneId, STORE, Store};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::identity::RowId;
use vibest_state::model::{Session, is_disconnected};
use vibest_state::right_clicks;
use vibest_terminal::keyboard;
use vibest_terminal::place::Place;
use vibest_terminal::session::{Command, Look, Status, Terminal};
use vibest_terminal::vt::Rgb;
use vibest_ui::look::or_mono;
use vibest_ui::theme::Palette;

use crate::still::{self, Last};
use crate::{Font, Settings, TERMINALS, Wish, herdr_core};

/// The addresses of the terminals whose programs get the right clicks, as state.json keeps them.
const RIGHT_CLICKS: &str = "rightClicksToProgram";

#[derive(Default)]
struct Panes {
    waker: Option<Waker>,
    open: BTreeMap<RowId, Pane>,
    /// The panes that were drawn and have nothing here yet.
    asked: RefCell<BTreeSet<RowId>>,
    /// How a terminal looks as the window was last drawn, and the size of its cell in device pixels.
    look: RefCell<Option<(Look, (u32, u32))>>,
    has_new_look: Cell<bool>,
    /// The versions of the store and of the person's files that were followed last, whether Option is Alt by the keyboard
    /// layout, and how many terminals are out of reach.
    followed: Option<(u64, u64, bool, usize)>,
    /// What the person can see of the panes, as vibestd was last told of it.
    seen: Vec<Seen>,
    /// The pane whose terminal takes the keyboard once it is drawn.
    chosen: Option<RowId>,
    /// [`crate::next`] is drawn and has the keyboard, for a pane that is still to be opened.
    waits: bool,
    /// The pane that was opened last, until a terminal takes the keyboard.
    opened: Option<RowId>,
    look_into: Option<fn(&mut App, &RowId)>,
}

static PANES: Slot<Panes> = Slot::new();

#[derive(Default)]
pub(crate) struct Pane {
    /// Its terminal in [`TERMINALS`], attached from the first time the pane is drawn.
    pub id: Option<String>,
    pub last: Last,
    told: Option<Told>,
    /// Mounted while the pane is drawn.
    drawn: RetainedRegion,
    /// It shows its session as it is now.
    has_picture: bool,
    /// vibestd was told that the person has looked at what the session finished.
    is_seen: bool,
}

/// What a terminal is told of what is around it.
#[derive(PartialEq)]
struct Told {
    id: String,
    folder: Option<PathBuf>,
    others: Vec<String>,
}

#[derive(PartialEq)]
struct Seen {
    is_drawn: bool,
    is_attached: bool,
    is_reading: bool,
    in_front: bool,
}

pub fn register(app: &mut Builder) {
    app.slot(&PANES)
        .on_start(|app, waker| app[&PANES].waker = Some(waker))
        .on_poll(poll)
        .layer(Layer::Menu, note_look)
        .layer(Layer::Menu, |app, _, over| {
            over.extend(app[&PANES].waits.then(crate::next))
        });
    herdr_core::register(app);
}

/// Hands over what looks into another terminal, by the key of its pane, before the window opens.
pub fn join(app: &mut App, look_into: fn(&mut App, &RowId)) {
    app[&PANES].look_into = Some(look_into);
}

/// The terminal of the pane with this key, in this size. It is opened when it is drawn first, stays attached while the
/// pane has a place, and is closed after that. While the pane shows a conversation, it is only attached.
pub fn pane(app: &App, cx: &mut Cx<App>, key: &RowId, size: (f32, f32)) -> El {
    let room = el().size(size.0, size.1);
    let panes = &app[&PANES];
    let Some(pane) = panes.open.get(key) else {
        if panes.asked.borrow_mut().insert(key.to_owned()) {
            wake(panes);
        }
        return room;
    };
    let store = &app[&STORE];
    let beside_it = (store.sidebar_open(), store.panel_mode());
    let is_covered = store.is_chat(key);
    let draw = if is_covered { crate::cover } else { crate::view };
    let terminal = pane.id.as_ref().map(|id| draw(app, cx, id, size, beside_it));
    let still = if is_covered {
        None
    } else {
        still::view(app, cx, key, pane, size)
    };
    let mark = el().key("drawn").retained(&pane.drawn, |_: &App, _: &mut Cx<App>| el());
    room.children(terminal).children(still).child(mark)
}

/// A press or a drag on the room around the terminal of this pane, `inset` wide at the sides and at the top, as one on
/// the terminal.
pub fn press_around(app: &mut App, key: &RowId, inset: (f32, f32), drag: &mut Drag, tx: &mut Tx) {
    let Some(id) = app[&PANES].open.get(key).and_then(|pane| pane.id.clone()) else {
        return;
    };
    let (x, y) = app[&TERMINALS].settings.padding;
    crate::pressed(app, &id, (inset.0 + x, inset.1 + y), drag, tx);
}

/// The person chose the pane with this key: its terminal takes the keyboard.
pub fn choose(app: &mut App, key: &RowId, tx: &mut Tx) {
    app[&PANES].chosen = Some(key.to_owned());
    give_keyboard(app, tx);
}

/// The person asked for a terminal or an agent: until its pane is there, no other one has the keyboard, and what is typed
/// is kept.
pub fn wait(app: &mut App, tx: &mut Tx) {
    let panes = &mut app[&PANES];
    let goes_on = panes.waits && panes.opened.is_none();
    (panes.chosen, panes.opened, panes.waits) = (None, None, true);
    if !goes_on {
        app[&TERMINALS].ahead.borrow_mut().clear();
    }
    tx.focus_when_shown(crate::key(crate::NEXT), false);
}

pub fn is_waiting(app: &App) -> bool {
    app[&PANES].waits
}

/// The pane with this key is what the person asked for: its terminal gets what was typed since.
pub fn opened(app: &mut App, key: RowId) {
    app[&PANES].opened = Some(key);
}

/// The number the store knows a pane by.
pub fn number(key: &RowId) -> PaneId {
    let mut hasher = DefaultHasher::new();
    key.hash(&mut hasher);
    hasher.finish()
}

/// Whether every pane that is drawn shows what it has to show, for `App::settle_ready`.
pub fn ready(app: &App) -> bool {
    let panes = &app[&PANES];
    let reads = panes.open.values().any(|pane| pane.last.is_reading());
    !reads && !panes.waits && panes.asked.borrow().is_empty() && crate::ready(app)
}

fn wake(panes: &Panes) {
    if let Some(wake) = &panes.waker {
        wake();
    }
}

/// Whether it shows the screen of its program, also a last one.
pub(crate) fn is_live(status: &Status) -> bool {
    matches!(status, Status::Live | Status::Reconnecting | Status::Ended(_))
}

/// Whether the session's screen is read instead. Not while its terminal is live or about to be: to read more than its
/// screen holds, herdr-core scrolls the program, and shows nothing the program writes until that is over.
fn is_out_of_reach(status: Option<&Status>, has_place: bool) -> bool {
    match status {
        Some(Status::Refused(_)) => true,
        Some(status) if is_live(status) => false,
        _ => !has_place,
    }
}

impl Pane {
    pub fn status(&self, app: &App) -> Option<Status> {
        let pane = app[&TERMINALS].open.get(self.id.as_ref()?)?;
        Some(pane.terminal.peek().status.clone())
    }

    /// Goes to the terminal its session is in now, and reads the session's screen while it has none in reach.
    fn follow(&mut self, key: &RowId, app: &mut App, look: &Look) {
        self.last.take();
        let store = &app[&STORE];
        let session = store.session_at(key);
        if session.is_none() && key.address().is_none() {
            // Its last screen stays.
            return;
        }
        let (status, place) = (self.status(app), store.place_of(key));
        let is_live = status.as_ref().is_some_and(is_live);
        let is_out_of_reach = is_out_of_reach(status.as_ref(), place.is_some());
        // Nothing is read from a machine that is away.
        if let Some(session) = session.filter(|session| is_out_of_reach && !is_away(session, store)) {
            self.last.follow(session, store);
        }
        let Some(place) = place else {
            // Once its program has ended a session has no terminal. The one it had stays, with the last screen.
            let has_none = session.is_some_and(|session| session.session.terminal.is_none());
            if !(is_live && has_none) {
                (self.id, self.told) = (None, None);
            }
            return;
        };
        let told = Told {
            id: id_of(&place, store),
            folder: folder(key, session, store),
            others: store
                .neighbours(&place)
                .into_iter()
                .map(|(address, _)| address)
                .collect(),
        };
        let chosen: BTreeSet<String> = store.kept(RIGHT_CLICKS).unwrap_or_default();
        let to_program = chosen.contains(&place.address);
        if !app[&TERMINALS].open.contains_key(&told.id) {
            self.told = None;
            let wake = app[&PANES].waker.clone();
            let wake = wake.unwrap_or_else(|| std::sync::Arc::new(|| {}));
            let terminal = match store.recorded(&place) {
                Some(wrote) => Terminal::played(wrote.into_bytes(), look.clone(), wake),
                None => Terminal::new(place, store.cores().connections().clone(), look.clone(), wake),
            };
            match terminal {
                Ok(terminal) => crate::open(app, &told.id, terminal),
                Err(problem) => eprintln!("{key}: {problem}"),
            }
        }
        if self.told.as_ref() != Some(&told) {
            crate::send(app, &told.id, Command::Folder(told.folder.clone()));
            crate::send(app, &told.id, Command::Others(told.others.clone()));
        }
        if app[&TERMINALS].right_clicks.contains(&told.id) != to_program {
            let right_clicks = &mut app[&TERMINALS].right_clicks;
            match to_program {
                true => right_clicks.insert(told.id.clone()),
                false => right_clicks.remove(&told.id),
            };
        }
        self.id = Some(told.id.clone());
        self.told = Some(told);
    }

    /// Whether it shows its session as it is now. The last picture of a terminal or of a machine that is away does not
    /// count, unless the session has no terminal any more.
    fn shows_now(&self, key: &RowId, app: &App) -> bool {
        let store = &app[&STORE];
        let Some(session) = store.session_at(key).filter(|_| self.drawn.is_mounted()) else {
            return false;
        };
        match self.status(app) {
            Some(status) if is_live(&status) => status == Status::Live || session.session.terminal.is_none(),
            _ => {
                (self.last.text().is_some() || (store.is_chat(key) && store.chat(key).is_some()))
                    && !is_away(session, store)
            }
        }
    }
}

fn is_away(session: &Session, store: &Store) -> bool {
    is_disconnected(&store.snapshot().state, session.environment_id())
}

/// The id of the terminal at a place: its address in the core of this computer, with the socket for another one.
fn id_of(place: &Place, store: &Store) -> String {
    match *place == store.cores().at(&place.address) {
        true => place.address.clone(),
        false => format!("{} {}", place.socket.display(), place.address),
    }
}

/// Where relative paths in a terminal start: the folder it is in now, or that of its session. Paths on another machine
/// lead nowhere here.
fn folder(key: &RowId, session: Option<&Session>, store: &Store) -> Option<PathBuf> {
    let here = store.address_of(key).filter(|address| !address.contains('/'));
    let now = here.and_then(|address| Some(PathBuf::from(store.terminals()?.folder(&address)?)));
    now.or_else(|| {
        let session = session.filter(|session| session.local)?;
        Some(PathBuf::from(session.session.directory.as_str()))
    })
}

fn sessions(store: &Store) -> impl Iterator<Item = &Session> {
    store.groups().iter().flat_map(|group| &group.sessions)
}

/// The person's settings for terminals. The zoom is the window's, which makes a terminal larger with all the rest.
fn settings(of: &settings::Settings) -> Settings {
    let usual = Settings::default();
    Settings {
        font: Font {
            family: Family::intern(&or_mono(&of.terminal_font)),
            size: of.terminal_font_size as f32,
            weight: of.terminal_font_weight.into(),
            bold: of.terminal_font_weight_bold.into(),
            ligatures: of.terminal_ligatures,
            line_height: of.terminal_line_height as f32,
            cell_width: of.terminal_cell_width as f32,
        },
        option_as_alt: match of.option_key {
            OptionKey::Auto if !keyboard::is_us() => OptionAsAlt::None,
            OptionKey::Auto | OptionKey::On => OptionAsAlt::Both,
            OptionKey::Off => OptionAsAlt::None,
            OptionKey::Left => OptionAsAlt::Left,
            OptionKey::Right => OptionAsAlt::Right,
        },
        minimum_contrast: of.terminal_minimum_contrast as f32,
        clipboard_write: of.clipboard_write,
        copy_on_select: of.copy_on_select,
        right_to_left: of.terminal_right_to_left,
        scroll_speed: of.terminal_scroll_speed as f32,
        padding: usual.padding,
        opacity: usual.opacity,
        scrollbar: of.terminal_scrollbar,
    }
}

/// Notes how a terminal looks now, for those that are opened next. It draws nothing.
fn note_look(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) {
    let terminals = &app[&TERMINALS];
    let scale = cx.env().scale;
    let (width, height) = terminals.metrics(scale).cell;
    let pixels = |points: f32| (points * scale).round().max(1.0) as u32;
    let look = terminals.settings.look(&cx.kit().ext::<Palette>());
    let look = Some((look, (pixels(width), pixels(height))));
    let panes = &app[&PANES];
    if *panes.look.borrow() != look {
        panes.look.replace(look);
        panes.has_new_look.set(true);
        wake(panes);
    }
}

/// What a program is told that asks for the colours as it starts, before its terminal is drawn.
fn display((look, cell): &(Look, (u32, u32))) -> Value {
    let hex = |Rgb(r, g, b): Rgb| format!("#{r:02x}{g:02x}{b:02x}");
    let theme = &look.theme;
    json!({ "fg": hex(theme.fg), "bg": hex(theme.bg), "cursor": hex(theme.cursor), "cell": [cell.0, cell.1] })
}

fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let look = app[&PANES].look.borrow().clone();
    // The first frame says how terminals look.
    let Some(look) = look else { return false };
    if app[&PANES].has_new_look.take() {
        app[&STORE].set_display(display(&look));
    }
    grant(app);
    let by_layout = app[&FILES].settings().option_key == OptionKey::Auto && keyboard::is_us();
    let panes = &app[&PANES];
    let is_refused = |pane: &&Pane| matches!(pane.status(app), Some(Status::Refused(_)));
    let refused = panes.open.values().filter(is_refused).count();
    let now = (app.version(&STORE), app.version(&FILES), by_layout, refused);
    let has_read = panes.open.values().any(|pane| pane.last.has_news());
    let has_news = panes.followed != Some(now) || has_read || !panes.asked.borrow().is_empty();
    if has_news {
        let settings = settings(app[&FILES].settings());
        crate::set(app, settings);
        follow(app, &look.0);
        app[&PANES].followed = Some(now);
    }
    mark_seen(app, has_news);
    give_keyboard(app, tx);
    has_news
}

/// Has every pane go to the terminal its session is in now. A pane that is not drawn stays as long as it has a place.
fn follow(app: &mut App, look: &Look) {
    let ids = |panes: &BTreeMap<RowId, Pane>| -> BTreeSet<String> {
        panes.values().filter_map(|pane| pane.id.clone()).collect()
    };
    let mut panes = std::mem::take(&mut app[&PANES].open);
    let before = ids(&panes);
    panes.retain(|key, pane| {
        let stays = pane.drawn.is_mounted() || app[&STORE].has_place(key);
        if !stays {
            app[&STORE].forget_pane(number(key));
        }
        stays
    });
    for key in app[&PANES].asked.take() {
        panes.entry(key).or_default();
    }
    for (key, pane) in &mut panes {
        pane.follow(key, app, look);
    }
    for id in before.difference(&ids(&panes)) {
        crate::close(app, id);
    }
    app[&PANES].open = panes;
}

/// The pane that has a terminal.
fn key_of(app: &App, id: &str) -> Option<RowId> {
    let mut panes = app[&PANES].open.iter();
    let (key, _) = panes.find(|(_, pane)| pane.id.as_deref() == Some(id))?;
    Some(key.clone())
}

/// Does what the person asked for in a terminal that is not in the terminal itself.
fn grant(app: &mut App) {
    if app[&TERMINALS].wishes.is_empty() {
        return;
    }
    for (id, wish) in std::mem::take(&mut app[&TERMINALS].wishes) {
        let Some(key) = key_of(app, &id) else { continue };
        let store = &app[&STORE];
        let Some(place) = store.place_of(&key) else { continue };
        match wish {
            Wish::File(links) => {
                let (folder, machine) = store.folder_of(&key).unzip();
                let vibest_project = scope_session(store, &key).vibest_project;
                store.open_link(machine.flatten(), folder, links, vibest_project);
            }
            Wish::Terminal(address) => {
                let mut others = store.neighbours(&place).into_iter();
                let other = others.find(|(there, _)| *there == address);
                if let Some((look_into, (_, pane))) = app[&PANES].look_into.zip(other) {
                    look_into(app, &pane);
                }
            }
            Wish::RightClicks(to_program) => {
                let chosen = store.kept(RIGHT_CLICKS).unwrap_or_default();
                let chosen = right_clicks::after(chosen, place.address, to_program, |address| is_there(address, store));
                app[&STORE].keep(RIGHT_CLICKS, chosen);
            }
        }
    }
}

/// Whether a terminal can still be there. One that no core speaks of yet may be.
fn is_there(address: &str, store: &Store) -> bool {
    let mut places = sessions(store).filter_map(|session| store.cores().place(&session.session)?.ok());
    places.any(|place| place.address == address) || store.terminals().is_none_or(|core| core.folder(address).is_some())
}

/// Says which panes show their session as it is now, and tells vibestd once that the person has looked at what a session
/// finished.
fn mark_seen(app: &mut App, has_news: bool) {
    let in_front = app[&TERMINALS].in_front;
    let seen = |pane: &Pane| Seen {
        is_drawn: pane.drawn.is_mounted(),
        is_attached: pane.status(app) == Some(Status::Live),
        is_reading: pane.last.is_reading(),
        in_front,
    };
    let seen: Vec<Seen> = app[&PANES].open.values().map(seen).collect();
    if !has_news && seen == app[&PANES].seen {
        return;
    }
    app[&PANES].seen = seen;

    let panes = app[&PANES].open.iter();
    let pictures = panes.map(|(key, pane)| (key.clone(), pane.has_picture, pane.shows_now(key, app)));
    let pictures: Vec<_> = pictures.filter(|(_, before, now)| before != now).collect();
    for (key, _, now) in pictures {
        app[&STORE].set_picture(number(&key), now.then(|| key.clone()));
        if let Some(pane) = app[&PANES].open.get_mut(&key) {
            pane.has_picture = now;
        }
    }

    let store = &app[&STORE];
    let looks: BTreeSet<PaneId> = store.looked_at(in_front).into_iter().map(|(pane, _)| pane).collect();
    let is_done = |session: &&Session| session.session.needs == Some(Some(SessionNeeds::Look));
    let mut marks = vec![];
    for (key, pane) in &app[&PANES].open {
        let session = store.session_at(key).filter(is_done);
        let session = session.filter(|_| looks.contains(&number(key)));
        // While a text is read again, the one on screen is from before the end of the turn.
        let is_old = pane.last.is_reading() && pane.status(app) != Some(Status::Live);
        if let Some(session) = session.filter(|_| !pane.is_seen && !is_old) {
            let (client, id) = (store.client().clone(), session.id().to_owned());
            let to = Target::environment(session.environment_id());
            // Without an answer it stays done until the person comes back to it.
            let mark = async move { client.session_mark_seen(&to, &id).await.is_ok() };
            store.work().start(mark).detach();
        }
        let is_seen = session.is_some() && (pane.is_seen || !is_old);
        if is_seen != pane.is_seen {
            marks.push((key.clone(), is_seen));
        }
    }
    for (key, is_seen) in marks {
        if let Some(pane) = app[&PANES].open.get_mut(&key) {
            pane.is_seen = is_seen;
        }
    }
}

/// Gives the terminal of the chosen pane the keyboard once it is drawn.
fn give_keyboard(app: &mut App, tx: &mut Tx) {
    let panes = &app[&PANES];
    if panes.waits && panes.opened.is_none() && !app[&STORE].is_opening() {
        // It could not be opened, or the person went elsewhere.
        app[&PANES].waits = false;
    }
    let panes = &app[&PANES];
    let chosen = panes.chosen.as_ref().and_then(|key| Some((key, panes.open.get(key)?)));
    let Some((key, pane)) = chosen.filter(|(_, pane)| pane.drawn.is_mounted()) else {
        return;
    };
    let is_awaited = panes.waits && panes.opened.as_ref() == Some(key);
    let Some(id) = pane.id.clone() else {
        // A session that was just opened still gets its terminal, and what is typed until then, also after a menu.
        if !is_awaited {
            app[&PANES].chosen = None;
        } else if tx.focused().is_none() {
            tx.focus(crate::key(crate::NEXT), false);
        }
        return;
    };
    if is_awaited {
        crate::hand_over(app, &id);
    }
    let panes = &mut app[&PANES];
    (panes.chosen, panes.opened, panes.waits) = (None, None, false);
    tx.focus(crate::key(&id), false);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_session_is_read_only_while_its_terminal_is_out_of_reach() {
        let refused = Status::Refused("no such terminal".to_owned().into());
        assert!(is_out_of_reach(None, false));
        assert!(is_out_of_reach(Some(&refused), true));
        assert!(!is_out_of_reach(None, true), "it is opened now");
        assert!(!is_out_of_reach(Some(&Status::Connecting), true));
        assert!(!is_out_of_reach(Some(&Status::Live), true));
        let ended = Status::Ended("it ended".to_owned());
        assert!(!is_out_of_reach(Some(&ended), false), "its own last screen stays");
    }

    #[test]
    fn a_terminal_grows_with_the_zoom_of_the_window() {
        let of = settings::Settings {
            zoom: 1.25,
            terminal_font_size: 15.0,
            option_key: OptionKey::Left,
            ..settings::Settings::default()
        };
        let settings = settings(&of);
        assert_eq!(settings.font.size, 15.0);
        assert_eq!(settings.option_as_alt, OptionAsAlt::Left);
    }
}
