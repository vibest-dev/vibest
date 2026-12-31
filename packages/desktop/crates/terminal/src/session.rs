//! From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
//! (packages/desktop/crates/terminal/src/pty.rs), MIT.
//! Changed by vibest: one kind of session, a terminal of herdr-core; its worker is told everything through one queue, so
//! that a move of the pointer needs no slot of its own.
//!
//! A terminal as the window has it: the screen to draw, what it heard, and what a person does with it.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use crate::connection::{Connection, Failure};
use crate::cores::{Cores, Refusal};
use crate::drag_paths::DraggedPaths;
use crate::files::Sent;
use crate::hc::{Stream, Unclaimed};
use crate::keys::{Key, Mods};
use crate::place::Place;
use crate::pointer::{At, Button, Scroll, Turn};
use crate::publish::{Handoff, monotonic_ns};
use crate::vt::{Frame, Placement, Rgb, SearchProgress, Spans, Theme};
use crate::worker::Worker;

/// A UI that hasn't read a screen for this long is showing the terminal again: it waits for
/// the screen as it is instead of drawing the old one first.
const SHOWN_AGAIN: Duration = Duration::from_millis(50);
/// The longest a returning reader waits for that screen.
const SHOW_WAIT: Duration = Duration::from_millis(16);

/// Wakes the window: there is a screen to read, or an event.
pub type Wake = Arc<dyn Fn() + Send + Sync>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Status {
    /// Its core has not answered yet.
    Connecting,
    /// It cannot be shown yet, and is tried again.
    Refused(Refusal),
    Live,
    /// The core is gone: the last screen stays while it is looked for.
    Reconnecting,
    /// The program is over, or the core does not show it any more.
    Ended(String),
}

/// Pixels of a picture a program shows, four bytes each.
#[derive(Debug, PartialEq, Eq)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// Where the screen is in the history, in rows.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Scrolled {
    pub total: u64,
    pub offset: u64,
    pub len: u64,
}

/// A finished screen.
#[derive(Clone, Debug)]
pub struct Screen {
    pub status: Status,
    pub cols: u16,
    pub rows: u16,
    pub frame: Frame,
    /// The pictures on it, the lowest one first. None stands for one that is not here: herdr-core does not send again what
    /// a program showed before this window attached.
    pub images: Vec<(Placement, Option<Arc<Image>>)>,
    /// The colour a program that fills the screen gives the pixels around it.
    pub padding: Option<Rgb>,
    pub scrolled: Scrolled,
    pub search: SearchProgress,
    /// The link under the pointer, while the key that follows it is down.
    pub link: Spans,
    /// The program hears the mouse.
    pub mouse: bool,
    pub selected: bool,
    /// Another window decides its size, which is not the pane's.
    pub other_size: bool,
    /// What goes to the terminal's machine, once that takes a while.
    pub sending: Option<&'static str>,
}

/// What the window hears besides screens.
#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    Title(String),
    /// Text for the clipboard.
    Clipboard(String),
    /// The person followed a web address, or another one the system opens.
    Url(String),
    /// The person followed a path or a `file:` address: the link as it is written, with its line. A path on another
    /// machine may read in more than one way over the lines around: the longest comes first, and there is always one.
    File(Vec<String>),
    /// The person followed the address of another terminal.
    Terminal(String),
    Notice {
        title: String,
        body: String,
    },
}

/// The settings a terminal works with.
#[derive(Clone, Debug, PartialEq)]
pub struct Look {
    pub theme: Theme,
    /// Programs may write to the clipboard.
    pub clipboard_write: bool,
    pub copy_on_select: bool,
    pub right_to_left: bool,
    pub scroll_speed: f32,
}

/// The grid a pane has room for.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fit {
    pub cols: u16,
    pub rows: u16,
    /// A cell's width and height in points.
    pub cell: (f32, f32),
    pub scale: f32,
}

impl Fit {
    /// A cell in device pixels, which is what programs hear.
    pub(crate) fn device_cell(self) -> (u32, u32) {
        let pixels = |points: f32| (points * self.scale).round().max(1.0) as u32;
        (pixels(self.cell.0), pixels(self.cell.1))
    }
}

/// What the window tells a terminal, heard in this order.
#[derive(Clone, Debug)]
pub enum Command {
    Look(Look),
    /// The size of its pane, and how long the pane takes to get there when something slides beside it.
    Fit(Fit, Option<Duration>),
    /// Takes the size back from the window that decides it.
    TakeSize,
    /// Whether it is on screen. A hidden terminal stays attached, and starts nothing.
    Shown(bool),
    /// Whether it has the keyboard.
    Focus(bool),
    /// The folder it is in, where relative paths in its text start.
    Folder(Option<PathBuf>),
    /// The addresses in its text that lead to another terminal.
    Others(Vec<String>),
    Key(Key),
    /// Text as it is, from an input method.
    Text(String),
    Paste(String),
    /// Ctrl+V: the image on the clipboard as a PNG for a terminal on another machine, or else the key itself.
    PasteImage(Option<Vec<u8>>),
    Drop(DraggedPaths),
    Press {
        button: Button,
        clicks: u32,
        at: At,
        mods: Mods,
    },
    /// `button` is the one held down.
    Move {
        button: Option<Button>,
        at: At,
        mods: Mods,
    },
    Release {
        button: Button,
        at: At,
        mods: Mods,
    },
    /// The pointer left.
    Leave,
    /// The modifiers changed under a resting pointer.
    Mods(Mods),
    Wheel {
        turn: Turn,
        /// Fingers were put down.
        starts: bool,
        at: At,
        mods: Mods,
    },
    Scroll(Scroll),
    /// Copies the selection and ends it.
    Copy,
    SelectAll,
    /// Selects the cell, word or line the cursor is on.
    SelectAt(&'static str),
    ClearSelection,
    /// Looks for a text; None ends that.
    Find(Option<String>),
    /// Goes to the next older or newer match.
    FindStep {
        older: bool,
    },
}

impl Command {
    /// Whether it is for the program, which may still be to come.
    pub fn is_typed(&self) -> bool {
        matches!(
            self,
            Self::Key(_) | Self::Text(_) | Self::Paste(_) | Self::PasteImage(_)
        )
    }
}

pub(crate) enum Message {
    Window(Command),
    /// From the attach with this number.
    Core(u64, Stream),
    /// How the attach with this number went.
    Attached(u64, Result<Unclaimed, Failure>),
    /// Files went to the terminal's machine.
    Sent(u64, Sent),
    /// The window read a screen that was not the newest.
    Nudge,
    /// The window waits for the newest screen.
    Show(Sender<()>),
    Stop,
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) struct Shared {
    screen: Mutex<Arc<Screen>>,
    pub(crate) handoff: Handoff,
    /// Bumped by every screen, so a view can tell it changed without reading.
    generation: AtomicU64,
    /// When the UI last read the screen (ns on the monotonic clock).
    read_at: AtomicU64,
    events: Mutex<Vec<Event>>,
    wake: Wake,
}

impl Shared {
    pub(crate) fn publish(&self, screen: Screen) {
        *lock(&self.screen) = Arc::new(screen);
        self.generation.fetch_add(1, Ordering::Release);
        (self.wake)();
    }

    pub(crate) fn tell(&self, event: Event) {
        lock(&self.events).push(event);
        (self.wake)();
    }
}

/// A terminal of herdr-core. It attaches when it is on screen and has a size, and lets go when it is dropped.
pub struct Terminal {
    shared: Arc<Shared>,
    queue: Sender<Message>,
}

impl Terminal {
    pub fn new(place: Place, cores: Cores, look: Look, wake: Wake) -> std::io::Result<Self> {
        Self::start(place, cores, look, wake, Connection::Lost(Instant::now()))
    }

    /// A terminal without a core, whose program wrote this and takes no input.
    pub fn played(output: Vec<u8>, look: Look, wake: Wake) -> std::io::Result<Self> {
        let nowhere = Place {
            socket: PathBuf::new(),
            address: String::new(),
        };
        Self::start(nowhere, Cores::new(|_| None), look, wake, Connection::Played(output))
    }

    fn start(place: Place, cores: Cores, look: Look, wake: Wake, connection: Connection) -> std::io::Result<Self> {
        let (queue, messages) = mpsc::channel();
        let shared = Arc::new(Shared {
            screen: Mutex::new(Arc::new(Screen::blank(&look.theme))),
            handoff: Handoff::default(),
            generation: AtomicU64::new(0),
            read_at: AtomicU64::new(0),
            events: Mutex::default(),
            wake,
        });
        let (worker_shared, worker_queue) = (shared.clone(), queue.clone());
        std::thread::Builder::new()
            .name("terminal".into())
            .spawn(move || Worker::new(place, cores, look, connection, worker_shared, worker_queue).run(&messages))?;
        Ok(Self { shared, queue })
    }

    pub fn send(&self, command: Command) {
        self.queue.send(Message::Window(command)).ok();
    }

    /// The screen to draw. Reading it lets the worker publish the next one; a terminal drawn
    /// again after a while gets the screen as it is now.
    pub fn screen(&self) -> Arc<Screen> {
        let now = monotonic_ns(Instant::now());
        let last = self.shared.read_at.swap(now, Ordering::AcqRel);
        if self.shared.handoff.read(now) {
            if now.saturating_sub(last) >= SHOWN_AGAIN.as_nanos() as u64 {
                let (shown, wait) = mpsc::channel();
                if self.queue.send(Message::Show(shown)).is_ok() {
                    wait.recv_timeout(SHOW_WAIT).ok();
                    // The fresh screen is this read's; if a newer change already marked `WANTED`
                    // while `Show` was publishing, wake the worker so the final screen never stalls.
                    if self.shared.handoff.consume_shown(monotonic_ns(Instant::now())) {
                        self.queue.send(Message::Nudge).ok();
                    }
                }
            } else {
                self.queue.send(Message::Nudge).ok();
            }
        }
        self.peek()
    }

    /// The last screen published, for a view drawn out of sight: unlike [`Self::screen`] it
    /// doesn't count as read, so the worker publishes no new one for it.
    pub fn peek(&self) -> Arc<Screen> {
        lock(&self.shared.screen).clone()
    }

    /// The screen after everything the terminal was told so far, for pictures and tests.
    pub fn settled(&self) -> Arc<Screen> {
        let (shown, wait) = mpsc::channel();
        if self.queue.send(Message::Show(shown)).is_ok() {
            wait.recv().ok();
        }
        self.peek()
    }

    /// Changes with every new screen, without reading it.
    pub fn generation(&self) -> u64 {
        self.shared.generation.load(Ordering::Acquire)
    }

    pub fn take_events(&self) -> Vec<Event> {
        std::mem::take(&mut *lock(&self.shared.events))
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        self.queue.send(Message::Stop).ok();
    }
}

impl Screen {
    /// Before there is one.
    fn blank(theme: &Theme) -> Self {
        Self {
            status: Status::Connecting,
            cols: 0,
            rows: 0,
            frame: Frame {
                rows: Vec::new(),
                cursor: None,
                cursor_cell: None,
                bg: theme.bg,
                alt_screen: false,
                search_spans: Vec::new(),
            },
            images: Vec::new(),
            padding: None,
            scrolled: Scrolled::default(),
            search: SearchProgress::default(),
            link: Spans::new(),
            mouse: false,
            selected: false,
            other_size: false,
            sending: None,
        }
    }
}
