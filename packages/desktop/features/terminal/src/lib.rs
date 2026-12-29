// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/{lib,side_ops}.rs, grid/{mod,pointer,shell}.rs and poll/mod.rs), MIT.
// Changed by vibest: the terminals are herdr-core's, a thread of their own works out what a click, a drag or the wheel
// means, and the parts that belong to OpenCode's sessions, tabs and touch keys are gone.
//! A session's terminals: their screens, and what the person types, pastes and clicks into them.
//!
//! The app opens a [`Terminal`] under an id, draws it with [`view`], and tells this part what its window hears from an
//! input method ([`on_ime`]) and about its focus ([`on_window_focus`]).

#![forbid(unsafe_code)]

mod commands;
mod draw;
mod find;
pub mod herdr_core;
mod ime;
mod input;
mod menu;
mod metrics;
pub mod panes;
mod rows;
mod screen;
mod sprites;
mod still;
pub mod stories;

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use rune::{
    Color, Cx, Drag, El, GesturePhase, Ime, ImePurpose, KeyEvent, OptionAsAlt, Phase, PhysicalInput, Pixels,
    PointerButton, PointerEvent, PointerPress, RetainedRegion, Tx, WheelEvent, el,
};
use rune_kit::KitCx as _;
use vibest_client::store::PanelMode;
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_state::panel_tabs::PanelFile;
use vibest_terminal::drag_paths::DraggedPaths;
use vibest_terminal::pointer::{At, Button, Turn};
use vibest_terminal::session::{Command, Event, Fit, Image, Look, Screen, Status, Terminal};
use vibest_terminal::vt::{Rgb, SearchProgress, Theme};
use vibest_ui::theme::Palette;
use vibest_ui::{messages, motion};

use find::Find;
use ime::{ImeSyncEvent, ImeSyncState, apply_ime_effects};
use input::{Held, Preedit};
pub use metrics::Font;
use metrics::{Loaded, Metrics};
use rows::Rows;
use screen::{Colors, Layout};

/// How terminals look and what they do, as the person set it. Their colours are those of the interface's theme.
#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    pub font: Font,
    /// The Option keys that are Alt.
    pub option_as_alt: OptionAsAlt,
    pub minimum_contrast: f32,
    pub clipboard_write: bool,
    pub copy_on_select: bool,
    pub right_to_left: bool,
    pub scroll_speed: f32,
    /// The room at the sides, and above and below.
    pub padding: (f32, f32),
    pub opacity: f32,
    pub scrollbar: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            font: Font::default(),
            option_as_alt: OptionAsAlt::Both,
            minimum_contrast: 1.0,
            clipboard_write: true,
            copy_on_select: true,
            right_to_left: false,
            scroll_speed: 1.0,
            padding: (4.0, 4.0),
            opacity: 1.0,
            scrollbar: true,
        }
    }
}

impl Settings {
    /// What the thread of a terminal is told of them.
    pub fn look(&self, palette: &Palette) -> Look {
        let rgb = |color: Color| {
            let [r, g, b, _] = color
                .alpha(1.0)
                .premul_srgb(1.0)
                .map(|part| (part * 255.0).round() as u8);
            Rgb(r, g, b)
        };
        Look {
            theme: Theme {
                fg: rgb(palette.terminal_foreground),
                bg: rgb(palette.background),
                cursor: rgb(palette.terminal_cursor),
                selection_bg: rgb(palette.terminal_selection),
                palette16: palette.ansi.map(rgb),
                minimum_contrast: self.minimum_contrast,
            },
            clipboard_write: self.clipboard_write,
            copy_on_select: self.copy_on_select,
            right_to_left: self.right_to_left,
            scroll_speed: self.scroll_speed,
        }
    }
}

/// What is drawn beside the screen, and only drawn again when it changes.
type Beside = (Status, bool, Option<&'static str>, SearchProgress);

fn beside(screen: &Screen) -> Beside {
    (screen.status.clone(), screen.other_size, screen.sending, screen.search)
}

/// A terminal and how it was last drawn.
struct Pane {
    terminal: Terminal,
    title: String,
    find: Find,
    /// What the terminal was told last.
    look: RefCell<Option<Look>>,
    fit: Cell<Option<Fit>>,
    /// Whether the sidebar was open then, and where the panel was. Nothing else slides beside a terminal.
    beside_it: Cell<Option<(bool, PanelMode)>>,
    shown: Cell<bool>,
    /// Something else stands in its place.
    covered: Cell<bool>,
    rows: RefCell<Rows>,
    pictures: RefCell<Vec<(Arc<Image>, Pixels)>>,
    /// The parts that are drawn again without the rest of the window.
    screen: RetainedRegion,
    scrollbar: RetainedRegion,
    /// The newest screen that was asked to be drawn.
    drawn: Cell<u64>,
    beside: RefCell<Option<Beside>>,
    caret: Cell<ImeSyncState>,
}

impl Pane {
    fn new(terminal: Terminal) -> Self {
        Self {
            terminal,
            title: "Terminal".to_owned(),
            find: Find::default(),
            look: RefCell::default(),
            fit: Cell::default(),
            beside_it: Cell::default(),
            shown: Cell::default(),
            covered: Cell::default(),
            rows: RefCell::default(),
            pictures: RefCell::default(),
            screen: RetainedRegion::new(),
            scrollbar: RetainedRegion::new(),
            drawn: Cell::default(),
            beside: RefCell::default(),
            caret: Cell::default(),
        }
    }

    /// Has the terminal fill its place, in these colours, beside the sidebar and the panel.
    fn show(&self, look: Look, fit: Fit, beside_it: (bool, PanelMode)) {
        if self.look.borrow().as_ref() != Some(&look) {
            self.terminal.send(Command::Look(look.clone()));
            self.look.replace(Some(look));
        }
        let was_shown = self.shown.replace(true);
        if !was_shown {
            self.terminal.send(Command::Shown(true));
        }
        if self.fit.replace(Some(fit)) != Some(fit) {
            let slides = self.beside_it.replace(Some(beside_it)) != Some(beside_it) && was_shown;
            self.terminal
                .send(Command::Fit(fit, slides.then_some(motion::PANEL_TIME)));
        }
    }

    /// Has a new screen drawn, and answers whether the window must be drawn again for it.
    fn poll(&self, now: f64, keyboard: bool, right_to_left: bool, tx: &mut Tx) -> bool {
        // Its scrollbar has a place wherever it is drawn.
        if self.shown.get() && !self.scrollbar.is_mounted() {
            self.shown.set(false);
            self.terminal.send(Command::Shown(false));
        }
        let generation = self.terminal.generation();
        let mut event = ImeSyncEvent::Tick { now };
        let mut redraw = false;
        let is_new = self.drawn.replace(generation) != generation && self.shown.get();
        if is_new && self.covered.get() {
            // Once it is live its screen stays unread, and what its program writes does not reach the window.
            if self.terminal.peek().status != Status::Live {
                self.terminal.screen();
            }
        } else if is_new {
            let screen = self.terminal.peek();
            // With a screen reader the screen is drawn with the window.
            redraw = !self.screen.is_mounted() || self.beside.borrow().as_ref() != Some(&beside(&screen));
            if !redraw {
                tx.invalidate_region(self.screen.token());
                tx.invalidate_region(self.scrollbar.token());
            }
            event = match screen.frame.cursor_cell.filter(|_| keyboard) {
                Some(cell) => ImeSyncEvent::Observed {
                    pos: screen::shown_at(&screen.frame, right_to_left, cell),
                    now,
                },
                None => ImeSyncEvent::Hidden,
            };
        }
        let mut caret = self.caret.get();
        let effects = caret.step(event);
        self.caret.set(caret);
        apply_ime_effects(effects, tx) || redraw
    }
}

/// The open terminals by id.
#[derive(Default)]
pub struct Terminals {
    open: BTreeMap<String, Pane>,
    settings: Settings,
    /// The last font that was measured, at a scale and with the fonts that were loaded.
    metrics: Cell<Option<(Font, f32, Loaded, Metrics)>>,
    /// The terminal with the keyboard.
    keyboard: Option<String>,
    /// What an input method is composing in it.
    preedit: Option<Preedit>,
    /// What was typed for a terminal that is still to be opened.
    ahead: RefCell<Vec<Command>>,
    option: Cell<Held>,
    /// The terminals whose program gets the right clicks.
    right_clicks: BTreeSet<String>,
    menu: Option<menu::Asked>,
    /// The window has the keyboard.
    in_front: bool,
    /// What the person asked for that is not in a terminal itself, each with the id of the terminal.
    wishes: Vec<(String, Wish)>,
}

/// What a terminal leaves to the part around it.
enum Wish {
    /// A file, as the text of the terminal names it.
    File(String),
    /// The terminal with this address.
    Terminal(String),
    /// From now on the program gets the right clicks, or does not.
    RightClicks(bool),
}

impl Terminals {
    pub fn title(&self, id: &str) -> Option<&str> {
        self.open.get(id).map(|pane| pane.title.as_str())
    }

    pub fn keyboard(&self) -> Option<&str> {
        self.keyboard.as_deref()
    }

    fn metrics(&self, scale: f32) -> Metrics {
        let font = self.settings.font;
        if let Some((known, at, fonts @ Some(_), metrics)) = self.metrics.get()
            && (known, at, fonts) == (font, scale, rune::text::metrics_stamp())
        {
            return metrics;
        }
        let metrics = Metrics::new(&font, scale);
        self.metrics
            .set(Some((font, scale, rune::text::metrics_stamp(), metrics)));
        metrics
    }
}

pub static TERMINALS: Slot<Terminals> = Slot::new();

/// Has the keyboard in place of a terminal that is still to be opened.
pub const NEXT: &str = "next";

pub fn register(app: &mut Builder) {
    commands::register(app.slot(&TERMINALS).on_poll(poll).layer(Layer::Menu, menu::draw));
}

fn has_keyboard(app: &App) -> bool {
    app[&TERMINALS].keyboard.is_some()
}

pub fn set(app: &mut App, settings: Settings) {
    if app[&TERMINALS].settings != settings {
        app[&TERMINALS].settings = settings;
    }
}

/// Takes a terminal in, which [`view`] draws.
pub fn open(app: &mut App, id: &str, terminal: Terminal) {
    app[&TERMINALS].open.insert(id.to_owned(), Pane::new(terminal));
}

pub fn close(app: &mut App, id: &str) {
    let terminals = &mut app[&TERMINALS];
    terminals.open.remove(id);
    if terminals.keyboard.as_deref() == Some(id) {
        terminals.keyboard = None;
        terminals.preedit = None;
    }
}

/// Whether every terminal that is drawn has a screen, for `App::settle_ready`.
pub fn ready(app: &App) -> bool {
    let mut drawn = app[&TERMINALS].open.values().filter(|pane| pane.shown.get());
    drawn.all(|pane| {
        let screen = pane.terminal.settled();
        let shows = screen.status != Status::Connecting && screen.search.complete;
        shows && pane.drawn.get() == pane.terminal.generation()
    })
}

/// The key of the element that has the keyboard, for `Tx::focus`.
pub fn key(id: &str) -> String {
    format!("terminal-{id}")
}

fn send(app: &App, id: &str, command: Command) {
    let terminals = &app[&TERMINALS];
    if let Some(pane) = terminals.open.get(id) {
        pane.terminal.send(command);
    } else if id == NEXT && command.is_typed() {
        terminals.ahead.borrow_mut().push(command);
    }
}

/// Keeps what is typed for a terminal that is still to be opened, until [`hand_over`]. It shows nothing.
pub fn next() -> El {
    let place = el().absolute(0.0, 0.0).size(1.0, 1.0);
    keyboard(place, NEXT, "New terminal", (0.0, 0.0))
        .on_key(|app: &mut App, event: &KeyEvent, tx: &mut Tx| typed(app, NEXT, event, tx))
}

/// Gives a terminal what was typed before it was there.
pub fn hand_over(app: &App, id: &str) {
    for command in app[&TERMINALS].ahead.take() {
        send(app, id, command);
    }
}

/// Tells the terminal with the keyboard.
fn tell(app: &App, command: Command) {
    if let Some(id) = &app[&TERMINALS].keyboard {
        send(app, id, command);
    }
}

/// Keeps a terminal attached, in the size of its pane, while something else stands there. It draws nothing.
pub fn cover(app: &App, cx: &mut Cx<App>, id: &str, size: (f32, f32), beside_it: (bool, PanelMode)) -> El {
    let terminals = &app[&TERMINALS];
    let place = el().size(size.0, size.1);
    let Some(pane) = terminals.open.get(id) else {
        return place;
    };
    let settings = &terminals.settings;
    let look = settings.look(&cx.kit().ext::<Palette>());
    let layout = Layout::new(size, terminals.metrics(cx.env().scale), settings.padding);
    pane.show(look, layout.fit, beside_it);
    pane.covered.set(true);
    place.child(el().retained(&pane.scrollbar, |_: &App, _: &mut Cx<App>| el()))
}

/// The terminal in a pane of this size, beside the sidebar, open or not, and the panel.
pub fn view(app: &App, cx: &mut Cx<App>, id: &str, size: (f32, f32), beside_it: (bool, PanelMode)) -> El {
    let terminals = &app[&TERMINALS];
    let room = el().size(size.0, size.1).clip_soft(0.0);
    let Some(pane) = terminals.open.get(id) else {
        return room;
    };
    let settings = &terminals.settings;
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let colors = Colors::new(&p);
    let layout = Layout::new(size, terminals.metrics(cx.env().scale), settings.padding);
    pane.show(settings.look(&p), layout.fit, beside_it);
    pane.covered.set(false);
    let now = pane.terminal.peek();
    pane.beside.replace(Some(beside(&now)));

    // With a screen reader the grid itself has the keyboard, so that its text is read. Not for every program that reads
    // windows, such as a window manager: each new screen would draw the whole window.
    let screen = if cx.system_screen_reader() {
        let focused = cx.window_focused() && terminals.keyboard.as_deref() == Some(id);
        let wrap = |grid| keyboard(grid, id, &pane.title, (0.0, 0.0));
        screen::screen(pane, settings, &layout, &colors, focused, wrap)
    } else {
        let owned = id.to_owned();
        let region = el().key("region").size(size.0, size.1);
        let region = region.retained(&pane.screen, move |app: &App, cx: &mut Cx<App>| {
            let terminals = &app[&TERMINALS];
            let Some(pane) = terminals.open.get(&owned) else {
                return el();
            };
            let focused = cx.window_focused() && terminals.keyboard.as_ref() == Some(&owned);
            screen::screen(pane, &terminals.settings, &layout, &colors, focused, |grid| {
                grid.a11y_hidden()
            })
        });
        keyboard(el().size(size.0, size.1), id, &pane.title, layout.origin).child(region)
    };

    let owned = id.to_owned();
    let scrollbar = screen::scrollbar_place(&layout);
    let scrollbar = scrollbar.retained(&pane.scrollbar, move |app: &App, _: &mut Cx<App>| {
        let terminals = &app[&TERMINALS];
        terminals.open.get(&owned).map_or_else(el, |pane| {
            screen::scrollbar(pane, &owned, &terminals.settings, &layout, &colors)
        })
    });

    let caret = caret(terminals, pane, id, &now, &layout, &colors);
    let top = if pane.find.open { find::BELOW } else { 8.0 };
    let room = room.key(format!("pane-{id}")).label(pane.title.as_str());
    let terminal = pointer(room, id, layout.origin)
        .child(screen)
        .child(scrollbar)
        .children(caret)
        .children(screen::notes(id, &now, size, top, &p, &k));
    let bar = pane
        .find
        .open
        .then(|| find::bar(id, &pane.find, now.search, size.0, &p, &k));
    // What is typed into the bar stays out of the terminal, so it stands beside it.
    app.listen_to(el().size(size.0, size.1), |command| command.group() == "Terminal")
        .child(terminal)
        .children(bar)
}

/// Where the input method shows what it offers, and what it is composing there.
fn caret(terminals: &Terminals, pane: &Pane, id: &str, screen: &Screen, layout: &Layout, colors: &Colors) -> Vec<El> {
    let settings = &terminals.settings;
    let keyboard = terminals.keyboard.as_deref() == Some(id);
    let cell = screen.frame.cursor_cell.filter(|_| keyboard);
    let at = cell.map(|cell| screen::shown_at(&screen.frame, settings.right_to_left, cell));
    let mut state = pane.caret.get();
    // A wake that is still to come finds nothing to do.
    drop(state.step(match at {
        Some(pos) => ImeSyncEvent::Rendered { pos },
        None => ImeSyncEvent::Hidden,
    }));
    pane.caret.set(state);
    let Some((column, row)) = at else {
        return vec![];
    };
    let (cell_w, cell_h) = layout.metrics.cell;
    let caret = el()
        .key("caret")
        .absolute(
            layout.origin.0 + f32::from(column) * cell_w,
            layout.origin.1 + f32::from(row) * cell_h,
        )
        .size(cell_w, cell_h)
        .a11y_hidden()
        .ime_cursor()
        .ime_purpose(ImePurpose::Terminal)
        .ime_option_as_alt_mode(settings.option_as_alt);
    let composing = terminals.preedit.as_ref();
    let composing = composing.map(|preedit| screen::preedit(preedit, screen, colors, layout, (column, row)));
    std::iter::once(caret).chain(composing).collect()
}

/// Gives the keyboard to an element, and presses on it to the terminal: they go to the topmost element that can have
/// the keyboard.
fn keyboard(target: El, id: &str, title: &str, origin: (f32, f32)) -> El {
    let (hears, holds, presses) = (id.to_owned(), id.to_owned(), id.to_owned());
    target
        .key(key(id))
        .focusable(true)
        .focus_on_press()
        .landmark_entry()
        .no_focus_ring()
        .role("terminal")
        .label(title)
        .on_focus_change(move |app: &mut App, on: bool, _: &mut Tx| {
            let terminals = &mut app[&TERMINALS];
            if on {
                terminals.keyboard = Some(hears.clone());
            } else if terminals.keyboard.as_ref() == Some(&hears) {
                terminals.keyboard = None;
                terminals.preedit = None;
            }
            send(app, &hears, Command::Focus(on));
        })
        .on_physical_input(move |app: &mut App, input: &PhysicalInput, tx: &mut Tx| held(app, &holds, input, tx))
        .on_drag(move |app: &mut App, drag: &mut Drag, tx: &mut Tx| pressed(app, &presses, origin, drag, tx))
}

/// What the whole pane hears.
fn pointer(pane: El, id: &str, origin: (f32, f32)) -> El {
    let ids: [String; 8] = std::array::from_fn(|_| id.to_owned());
    let [types, presses, asks, turns, moves, leaves, drops, takes] = ids;
    pane.pointer_buttons([PointerButton::Middle, PointerButton::Secondary])
        .on_key(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| typed(app, &types, event, tx))
        .on_drag(move |app: &mut App, drag: &mut Drag, tx: &mut Tx| pressed(app, &presses, origin, drag, tx))
        .on_secondary_press(move |app: &mut App, at: PointerPress, tx: &mut Tx| menu::open(app, &asks, at, tx))
        .on_wheel(move |app: &mut App, event: WheelEvent, tx: &mut Tx| {
            let turn = match event.ticks {
                Some(y) => Turn::Notches {
                    x: event.ticks_x.unwrap_or(0.0),
                    y,
                },
                None => Turn::Points {
                    x: event.dx,
                    y: event.dy,
                },
            };
            let wheel = Command::Wheel {
                turn,
                starts: event.phase == GesturePhase::Began,
                at: at(origin, event.x, event.y),
                mods: input::mods(event.mods, tx.key_platform()),
            };
            send(app, &turns, wheel);
            tx.live_only();
            true
        })
        .on_pointer_move_local(move |app: &mut App, event: PointerEvent, tx: &mut Tx| {
            // A drag says where it goes itself.
            if !event.pressing {
                let moved = Command::Move {
                    button: None,
                    at: at(origin, event.x, event.y),
                    mods: input::mods(tx.mods(), tx.key_platform()),
                };
                send(app, &moves, moved);
            }
            tx.live_only();
        })
        .on_hover_change(move |app: &mut App, inside: bool, tx: &mut Tx| {
            if !inside {
                send(app, &leaves, Command::Leave);
            }
            tx.live_only();
        })
        .on_drop_files(move |app: &mut App, files: &[std::path::PathBuf], tx: &mut Tx| {
            send(app, &drops, dropped(files));
            tx.focus(key(&drops), false);
        })
        .on_payload_drop_as(move |app: &mut App, file: &PanelFile, _: PointerEvent, tx: &mut Tx| {
            let paths = DraggedPaths {
                paths: vec![file.path.clone()],
                on: file.on.clone(),
            };
            send(app, &takes, Command::Drop(paths));
            tx.focus(key(&takes), false);
        })
}

fn at((left, top): (f32, f32), x: f32, y: f32) -> At {
    At {
        x: x - left,
        y: y - top,
    }
}

fn dropped(files: &[std::path::PathBuf]) -> Command {
    Command::Drop(DraggedPaths {
        paths: files.iter().map(|path| path.to_string_lossy().into_owned()).collect(),
        on: None,
    })
}

fn pressed(app: &mut App, id: &str, origin: (f32, f32), drag: &mut Drag, tx: &mut Tx) {
    let button = match tx.button() {
        PointerButton::Primary => Button::Left,
        PointerButton::Middle => Button::Middle,
        PointerButton::Secondary => Button::Right,
        _ => return,
    };
    let at = at(origin, drag.x, drag.y);
    let mods = input::mods(tx.mods(), tx.key_platform());
    let menu = button == Button::Right && !menu::is_for_program(app, id, tx.mods());
    let command = match drag.phase {
        Phase::Down => Command::Press {
            button,
            clicks: drag.clicks,
            at,
            mods,
        },
        Phase::Move => Command::Move {
            button: Some(button),
            at,
            mods,
        },
        Phase::Up => Command::Release { button, at, mods },
    };
    if !menu {
        send(app, id, command);
    }
    let key = key(id);
    if drag.phase == Phase::Down && tx.focused() != Some(key.as_str()) {
        tx.focus(key, false);
    } else {
        tx.live_only();
    }
}

/// Keys that are held say which Option key is down, and show a link under a resting pointer. Only the element with the
/// keyboard hears them, and before the key that is pressed with them.
fn held(app: &App, id: &str, input: &PhysicalInput, tx: &Tx) -> bool {
    let option = &app[&TERMINALS].option;
    let mut keys = option.get();
    keys.hear(input);
    option.set(keys);
    if let PhysicalInput::Modifiers(mods) = input {
        send(app, id, Command::Mods(input::mods(*mods, tx.key_platform())));
    }
    false
}

fn typed(app: &App, id: &str, event: &KeyEvent, tx: &mut Tx) -> bool {
    let platform = tx.key_platform();
    let terminals = &app[&TERMINALS];
    let alt = terminals
        .option
        .get()
        .is_alt(terminals.settings.option_as_alt, platform);
    let Some(command) = input::command(event, tx.key_base(), alt, platform) else {
        return false;
    };
    send(app, id, command);
    // What it does comes back as a new screen.
    tx.live_only();
    true
}

/// Hears the input method of the window. Answers whether it is for a terminal.
pub fn on_ime(app: &mut App, ime: &Ime, _: &mut Tx) -> bool {
    if !has_keyboard(app) {
        return false;
    }
    let mut preedit = app[&TERMINALS].preedit.clone();
    let Some(commands) = input::compose(&mut preedit, ime) else {
        return false;
    };
    app[&TERMINALS].preedit = preedit;
    for command in commands {
        tell(app, command);
    }
    true
}

/// Hears that the window got or lost the keyboard.
pub fn on_window_focus(app: &mut App, on: bool, _: &mut Tx) {
    app[&TERMINALS].in_front = on;
    tell(app, Command::Focus(on));
}

fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let terminals = &app[&TERMINALS];
    let right_to_left = terminals.settings.right_to_left;
    let mut redraw = false;
    let mut heard = vec![];
    for (id, pane) in &terminals.open {
        heard.extend(pane.terminal.take_events().into_iter().map(|event| (id.clone(), event)));
        let keyboard = terminals.keyboard.as_ref() == Some(id);
        redraw |= pane.poll(now, keyboard, right_to_left, tx);
    }
    for (id, event) in heard {
        match event {
            Event::Title(title) => {
                if let Some(pane) = app[&TERMINALS].open.get_mut(&id) {
                    pane.title = title;
                    redraw = true;
                }
            }
            Event::Clipboard(text) => tx.copy(text),
            Event::Url(url) => {
                // Rune says no to an address the system has no app for.
                tx.open_url(&url).ok();
            }
            Event::File(link) => app[&TERMINALS].wishes.push((id, Wish::File(link))),
            Event::Notice { title, body } => {
                messages::failed(app, title, body, tx);
                redraw = true;
            }
            Event::Terminal(address) => app[&TERMINALS].wishes.push((id, Wish::Terminal(address))),
        }
    }
    redraw
}
