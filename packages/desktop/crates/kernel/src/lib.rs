//! From OpenCode, packages/desktop/crates/opencode-kernel/src/lib.rs and feature.rs at 43d7c61db (MIT);
//! changed: one type of app, commands and layers in its own words, no scheduler and no stack of overlays.
//!
//! What every part of the app shares: its state, its commands with their keys, and the layers over the page.
//!
//! A part of the app is a function that gets the [`Builder`] and adds what the part brings. The app itself is an [`App`]:
//! every handler, view and command gets it, and reads and changes state by slot, as in `app[&TABS]`.

#![forbid(unsafe_code)]

mod commands;
pub mod keys;
mod slots;

use std::ops::{Index, IndexMut};
use std::rc::Rc;

use rune::{Cx, El, Mods, Tracked, Tx, Waker};

pub use commands::{Args, Command, Family};
pub use slots::Slot;
use slots::StateSlots;

/// Where something that is drawn over the page has its place, from the lowest to the highest. A dialog closes on Escape
/// and keeps the keyboard through `El::modal`, a menu through `El::on_escape`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Layer {
    /// A page of its own over the page, under the questions it asks.
    Sheet,
    Dialog,
    Switcher,
    Menu,
    Message,
}

/// Adds what is open over the page to the list, from the lowest to the highest, as the menus and dialogs of Rune's kit
/// do.
pub type Draw = fn(&App, &mut Cx<App>, &mut Vec<El>);

/// Runs at the start of a frame and answers whether it changed anything.
pub type Poll = fn(&mut App, f64, &mut Tx) -> bool;

/// Runs once, when the window opens. The waker asks for a frame from any thread.
pub type Start = fn(&mut App, Waker);

/// Runs each time the person holds or lets go of a modifier key, whatever has the keyboard.
pub type Modifiers = fn(&mut App, Mods, &mut Tx);

#[derive(Default)]
struct Parts {
    commands: Vec<Command>,
    families: Vec<Family>,
    layers: Vec<(Layer, Draw)>,
    starts: Vec<Start>,
    polls: Vec<Poll>,
    modifiers: Vec<Modifiers>,
}

/// What the parts of the app add themselves to.
#[derive(Default)]
pub struct Builder {
    slots: StateSlots,
    parts: Parts,
}

impl Builder {
    /// Adds a piece of state, which starts as its default.
    pub fn slot<T: Default + 'static>(&mut self, slot: &'static Slot<T>) -> &mut Self {
        self.slots.insert(slot, T::default());
        self
    }

    /// Adds a command. A list shows the commands in the order they were added.
    pub fn command(&mut self, command: Command) -> &mut Self {
        self.parts.commands.push(command);
        self
    }

    pub fn family(&mut self, family: Family) -> &mut Self {
        self.parts.families.push(family);
        self
    }

    /// Adds something drawn over the page. In one layer the last one added is on top.
    pub fn layer(&mut self, layer: Layer, draw: Draw) -> &mut Self {
        self.parts.layers.push((layer, draw));
        self
    }

    pub fn on_start(&mut self, start: Start) -> &mut Self {
        self.parts.starts.push(start);
        self
    }

    pub fn on_poll(&mut self, poll: Poll) -> &mut Self {
        self.parts.polls.push(poll);
        self
    }

    pub fn on_modifiers(&mut self, hear: Modifiers) -> &mut Self {
        self.parts.modifiers.push(hear);
        self
    }
}

/// The app: the state of all its parts and what they can do.
pub struct App {
    slots: StateSlots,
    parts: Rc<Parts>,
    keys: Tracked<keys::Bound>,
}

impl App {
    /// Puts the app together from its parts. The commands have their usual keys.
    pub fn new(features: &[fn(&mut Builder)]) -> Self {
        let mut builder = Builder::default();
        for register in features {
            register(&mut builder);
        }
        let Builder { slots, mut parts } = builder;
        parts.layers.sort_by_key(|(layer, _)| *layer);
        let mut app = Self {
            slots,
            parts: Rc::new(parts),
            keys: Tracked::default(),
        };
        app.bind(&keys::Keys::new());
        app
    }

    pub fn start(&mut self, waker: Waker) {
        for start in &self.parts.clone().starts {
            start(self, waker.clone());
        }
    }

    pub fn poll(&mut self, now: f64, tx: &mut Tx) -> bool {
        let parts = self.parts.clone();
        parts
            .polls
            .iter()
            .enumerate()
            .fold(false, |changed, (at, poll)| {
                let news = poll(self, now, tx);
                if news {
                    eprintln!("POLL {at}, input {}", tx.input_waiting());
                }
                news | changed
            })
    }

    pub fn modifiers(&mut self, held: Mods, tx: &mut Tx) {
        for hear in &self.parts.clone().modifiers {
            hear(self, held, tx);
        }
    }

    /// Adds a piece of state that has no default, before the window opens.
    pub fn put<T: 'static>(&mut self, slot: &'static Slot<T>, value: T) {
        self.slots.insert(slot, value);
    }

    /// Counts the changes of a slot, for what has to follow it without looking at the value.
    pub fn version<T: 'static>(&self, slot: &'static Slot<T>) -> u64 {
        Tracked::version(self.slots.tracked(slot))
    }

    /// What is open over the page, from the lowest to the highest.
    pub fn layers(&self, cx: &mut Cx<Self>) -> Vec<El> {
        let mut open = vec![];
        for (_, draw) in &self.parts.layers {
            draw(self, cx, &mut open);
        }
        open
    }
}

/// Reads state. In a view this also draws the region again when the state changes.
impl<T: 'static> Index<&'static Slot<T>> for App {
    type Output = T;

    fn index(&self, slot: &'static Slot<T>) -> &T {
        self.slots.get(slot)
    }
}

/// Changes state. What was drawn from it is drawn again, so a poll reads first and changes only what is different.
impl<T: 'static> IndexMut<&'static Slot<T>> for App {
    fn index_mut(&mut self, slot: &'static Slot<T>) -> &mut T {
        self.slots.get_mut(slot)
    }
}
