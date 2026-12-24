//! A herdr-core terminal in the window: herdr-app's view of it, attached once it is drawn and for as long as the entity
//! exists. Hidden, it stays attached and keeps its images, scroll position, selection and find field, and starts nothing:
//! it looks for its core, attaches and takes the keyboard only between `show` and `hide`.
//!
//! A `LiveTerminal` is made from a place, not from a session, and every one shares the window's `Cores`.

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::{Arc, Mutex, OnceLock};

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::base::motion::{Transition, transition};
use gpui_kit::component::menu::{ContextMenuExt as _, PopupMenuItem};
use gpui_kit::component::notification::Notification;
use gpui_kit::component::{Theme, WindowExt as _};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    App, AppContext as _, Context, Entity, EventEmitter, FocusHandle, InteractiveElement, IntoElement, ParentElement,
    Render, Styled, Subscription, Task, Window, div,
};
use vibest_api::types::SessionInfo;
use vibest_terminal::hc::{self, Core, Mismatch};
use vibest_terminal::place::{Place, Unreachable, default_socket, place};

use crate::herdr_core::Fix;
use crate::keys::ClosePane;
use crate::live::RETRY;
use crate::motion;
use crate::terminal::{TerminalEvent, TerminalView, keys};

/// The grid a view is made with; it attaches with the one its pane has room for.
const SIZE: (u16, u16) = (80, 24);

/// Why there is no live terminal, and what helps.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    pub why: String,
    pub fix: Option<Fix>,
}

impl From<String> for Refusal {
    fn from(why: String) -> Self {
        Self { why, fix: None }
    }
}

/// Reads an environment variable.
pub type Env = fn(&str) -> Option<String>;

/// Runs a line in the person's shell on this computer. Answers what it wrote as errors, or what stood in the way. Blocks
/// until it has ended.
pub type Shell = fn(&str) -> Result<String, String>;

/// Has the shell say where it looks for programs, marked, for its start files can write too.
const ASK_FOLDERS: &str = "printf 'vibest-path[%s]' \"$PATH\" >&2";

/// How the last try to reach each core ended, by its socket.
type Tries = HashMap<PathBuf, Result<Arc<Core>, Refusal>>;

/// The window's connections to herdr-core, one for each socket.
#[derive(Clone)]
pub struct Cores {
    env: Env,
    /// None runs nothing: a played fixture and the tests.
    shell: Option<Shell>,
    /// The folders where the shell looks for programs.
    folders: Arc<OnceLock<Vec<PathBuf>>>,
    open: Arc<Mutex<Tries>>,
}

impl Cores {
    /// `env` says where the default core listens.
    pub fn new(env: Env) -> Self {
        Self {
            env,
            shell: None,
            folders: Arc::default(),
            open: Arc::default(),
        }
    }

    /// Lets the person install, start and update the core from the window.
    pub fn with_shell(self, shell: Shell) -> Self {
        Self {
            shell: Some(shell),
            ..self
        }
    }

    pub fn shell(&self) -> Option<Shell> {
        self.shell
    }

    /// The person's home folder; None where their own files are left alone.
    pub fn home(&self) -> Option<PathBuf> {
        (self.env)("HOME").map(PathBuf::from)
    }

    /// Where a session's terminal is, or why this window cannot show it; None while the session has none.
    pub fn place(&self, session: &SessionInfo) -> Option<Result<Place, String>> {
        let terminal = session.terminal.as_ref()?;
        let target = terminal
            .target
            .iter()
            .map(|(key, value)| (key.to_string(), value.to_string()))
            .collect();
        let found = place(&terminal.runtime, terminal.environment_id.is_some(), &target, self.env);
        Some(found.map_err(out_of_reach))
    }

    /// Where the core of this computer has a terminal.
    pub fn at(&self, address: &str) -> Place {
        Place {
            socket: default_socket(self.env),
            address: address.into(),
        }
    }

    /// The core of this computer. Blocks, as `open` does.
    pub fn local(&self) -> Result<Arc<Core>, Refusal> {
        self.open(&default_socket(self.env))
    }

    /// The core at `socket`, connecting when there is no connection yet. Blocks, so not on the window's thread.
    pub fn open(&self, socket: &Path) -> Result<Arc<Core>, Refusal> {
        let mut open = self.open.lock().unwrap();
        if let Some(Ok(core)) = open.get(socket)
            && !core.is_closed()
        {
            return Ok(core.clone());
        }
        let core = self.connect(socket);
        open.insert(socket.to_owned(), core.clone());
        core
    }

    /// The version of the core of this computer, or why there is none, as the last try ended; None before the first.
    pub fn version(&self) -> Option<Result<String, Refusal>> {
        // `open` keeps the lock while it connects, and the window does not wait for that.
        let open = self.open.try_lock().ok()?;
        let last = open.get(&default_socket(self.env))?.clone();
        Some(last.map(|core| version_of(&core)))
    }

    /// The same from a connection of its own: the open ones can still be those of the core before an update. Blocks.
    pub fn ask_version(&self) -> Result<String, Refusal> {
        self.connect(&default_socket(self.env)).map(|core| version_of(&core))
    }

    fn connect(&self, socket: &Path) -> Result<Arc<Core>, Refusal> {
        let core = Core::connect(socket).map_err(|_| Refusal {
            why: format!(
                "Live terminal needs herdr-core, and none answers at {}.",
                socket.display()
            ),
            fix: Some(if self.is_installed() { Fix::Start } else { Fix::Install }),
        })?;
        hc::check(&core.hello).map_err(too_different)?;
        Ok(core)
    }

    /// Whether the shell that would start herdr-core finds it now. The shell itself is asked only once, for it is slow to
    /// start and a missing core is looked for again and again.
    fn is_installed(&self) -> bool {
        let folders = self.folders.get_or_init(|| {
            let said = self.shell.and_then(|shell| shell(ASK_FOLDERS).ok()).unwrap_or_default();
            let path = said
                .split_once("vibest-path[")
                .and_then(|(_, path)| path.split_once(']'));
            std::env::split_paths(path.map_or("", |(path, _)| path)).collect()
        });
        folders.iter().any(|folder| folder.join("hc").is_file())
    }
}

fn version_of(core: &Core) -> String {
    core.hello["version"].as_str().unwrap_or_default().into()
}

fn out_of_reach(why: Unreachable) -> String {
    match why {
        Unreachable::Runtime(runtime) => {
            format!("Live terminal needs herdr-core; this session runs in {runtime}.")
        }
        Unreachable::OtherEnvironment => "This session's terminal is on another machine.".into(),
        Unreachable::NoAddress => "herdr-core has no address for this session's terminal.".into(),
    }
}

fn too_different(why: Mismatch) -> Refusal {
    let (why, fix) = match why {
        Mismatch::TooOld { have, need } => (
            format!("Live terminal needs herdr-core {need} or newer; this one is {have}."),
            Some(Fix::Update),
        ),
        Mismatch::Newer { .. } => (
            "This herdr-core is newer than Vibest can use. Update Vibest.".into(),
            None,
        ),
        Mismatch::Missing(_) => ("This herdr-core cannot share its terminals.".into(), Some(Fix::Update)),
    };
    Refusal { why, fix }
}

const UNREACHED: &str = "herdr-core does not reach this terminal yet. Trying again…";

struct Shown {
    view: Entity<TerminalView>,
    _notices: Subscription,
    _changes: Subscription,
}

/// The person followed the address of another terminal in the text.
pub struct Named(pub String);

impl EventEmitter<Named> for LiveTerminal {}

pub struct LiveTerminal {
    place: Place,
    /// It has no session, so a person can end it here.
    pub plain: bool,
    /// The addresses in its text that lead somewhere.
    others: Rc<RefCell<Vec<String>>>,
    /// The folder it is in, where relative paths in its text start; None on another machine.
    folder: Option<PathBuf>,
    cores: Cores,
    /// Its view, once there is a core to attach to.
    shown: Option<Shown>,
    /// Attached at least once; its last screen stays after the program ends or the core goes away.
    live: bool,
    /// Why it is not live, while it is tried again.
    refusal: Option<Refusal>,
    /// Has the keyboard until there is a view to give it to.
    focus: FocusHandle,
    /// Looks for the core while the terminal is on screen.
    connecting: Option<Task<()>>,
    _theme: Subscription,
}

impl LiveTerminal {
    pub fn new(place: Place, cores: Cores, cx: &mut Context<Self>) -> Self {
        Self {
            place,
            plain: false,
            others: Rc::default(),
            folder: None,
            cores,
            shown: None,
            live: false,
            refusal: None,
            focus: cx.focus_handle(),
            connecting: None,
            _theme: cx.observe_global::<Theme>(|this, cx| {
                if let Some(view) = this.view() {
                    view.read(cx).refresh_theme();
                }
            }),
        }
    }

    pub fn place(&self) -> &Place {
        &self.place
    }

    pub fn is_live(&self) -> bool {
        self.live
    }

    /// Whether what it shows comes from its core now.
    pub fn is_attached(&self, cx: &App) -> bool {
        self.view().is_some_and(|view| view.read(cx).is_attached())
    }

    pub fn refusal(&self) -> Option<&Refusal> {
        self.refusal.as_ref()
    }

    pub fn set_folder(&mut self, folder: PathBuf, cx: &mut Context<Self>) {
        if self.folder.as_ref() != Some(&folder) {
            self.folder = Some(folder.clone());
            if let Some(view) = self.view() {
                view.update(cx, |view, _| view.cwd = Some(folder));
            }
        }
    }

    pub fn set_others(&self, addresses: Vec<String>) {
        self.others.replace(addresses);
    }

    fn view(&self) -> Option<&Entity<TerminalView>> {
        self.shown.as_ref().map(|shown| &shown.view)
    }

    pub fn has_focus(&self, window: &Window, cx: &App) -> bool {
        self.view()
            .is_some_and(|view| view.read(cx).owns_keyboard_focus(window, cx))
    }

    /// Gives it the keyboard, as a person's choice: a core that lets one viewer decide the size follows this one.
    pub fn focus(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(view) = self.view().cloned() else {
            self.focus.focus(window, cx);
            return;
        };
        if self.has_focus(window, cx) {
            return;
        }
        view.update(cx, |view, _| view.blur());
        view.read(cx).focus_target(cx).focus(window, cx);
    }

    /// It is on screen: it looks for its core now, and again whenever the core goes away.
    pub fn show(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.connecting.is_some() {
            return;
        }
        self.connecting = Some(cx.spawn_in(window, async move |this, cx| {
            while let Ok(waits) = this.read_with(cx, |this, cx| this.waits_for_core(cx)) {
                if let Some((cores, socket)) = waits {
                    let core = cx.background_executor().spawn(async move { cores.open(&socket) }).await;
                    let _ = cx.update(|window, cx| this.update(cx, |this, cx| this.connected(core, window, cx)));
                }
                cx.background_executor().timer(RETRY).await;
            }
        }));
    }

    /// It is not on screen: it keeps the terminal it has, whose program hears that the keyboard is gone.
    pub fn hide(&mut self, cx: &mut Context<Self>) {
        self.connecting = None;
        if let Some(view) = self.view() {
            view.update(cx, |view, _| view.blur());
        }
    }

    /// Where to look for its core, while it has none.
    fn waits_for_core(&self, cx: &App) -> Option<(Cores, PathBuf)> {
        self.view()
            .is_none_or(|view| view.read(cx).lost)
            .then(|| (self.cores.clone(), self.place.socket.clone()))
    }

    fn connected(&mut self, core: Result<Arc<Core>, Refusal>, window: &mut Window, cx: &mut Context<Self>) {
        match (core, self.view().cloned()) {
            (Ok(core), Some(view)) => view.update(cx, |view, cx| view.reattach_if_needed(core, cx)),
            (Ok(core), None) => {
                self.shown = Some(self.attach(core, window, cx));
                if self.focus.is_focused(window) {
                    self.focus(window, cx);
                }
            }
            (Err(_), Some(_)) => {}
            (Err(why), None) => self.refusal = Some(why),
        }
        cx.notify();
    }

    fn attach(&self, core: Arc<Core>, window: &mut Window, cx: &mut Context<Self>) -> Shown {
        let (address, folder) = (self.place.address.clone(), self.folder.clone());
        let view = cx.new(|cx| {
            let mut view = TerminalView::attach_with_mode(core, address, SIZE, true, cx);
            view.cwd = folder;
            view.live_terminals = self.others.clone();
            view
        });
        Shown {
            _notices: cx.subscribe_in(&view, window, |_, _, event, window, cx| match event {
                TerminalEvent::Notice { title, body } => {
                    window.push_notification(Notification::error(body.clone()).title(title.clone()), cx);
                }
                TerminalEvent::Ended => cx.notify(),
                TerminalEvent::Peek(address) => cx.emit(Named(address.clone())),
                _ => {}
            }),
            _changes: cx.observe(&view, Self::settle),
            view,
        }
    }

    /// Follows the first attach, which the core answers, refuses, or cannot pass on yet.
    fn settle(&mut self, view: Entity<TerminalView>, cx: &mut Context<Self>) {
        if self.live {
            return;
        }
        let view = view.read(cx);
        if view.is_attached() {
            self.live = true;
            self.refusal = None;
        } else if let Some(why) = &view.ended {
            self.refusal = Some(format!("herdr-core does not show this terminal: {why}.").into());
            self.shown = None;
        } else if view.lost {
            self.refusal = Some(UNREACHED.to_string().into());
        } else {
            return;
        }
        cx.notify();
    }
}

impl Render for LiveTerminal {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // The text below stays within reach while the terminal is out of it.
        let reached = |view: &&Entity<TerminalView>| self.live || !view.read(cx).lost;
        let Some(view) = self.view().filter(reached).cloned() else {
            return div().track_focus(&self.focus).into_any_element();
        };
        let opacity = if self.live { 1_f32 } else { 0. };
        let opacity = transition("reveal", opacity, Transition::new(motion::FAST), window, cx);
        TerminalView::set_padding_extension(&view, true, cx);
        view.read(cx).mark_shown();
        let (focus, plain) = (view.read(cx).focus_handle().clone(), self.plain);
        let shown = view.clone();
        div()
            .id("live-terminal")
            .size_full()
            .opacity(opacity)
            .child(view)
            .test_support()
            .context_menu(move |menu, _, cx| {
                let to_program = shown.read(cx).right_click_to_program;
                let label = match to_program {
                    true => "Use this menu again",
                    false => "Send right-clicks to app",
                };
                let view = shown.clone();
                let to_other = PopupMenuItem::new(label).on_click(move |_, _, cx| {
                    view.update(cx, |view, _| view.right_click_to_program = !to_program);
                });
                menu.action_context(focus.clone())
                    .menu_with_enable("Copy", Box::new(keys::Copy), shown.read(cx).selection().is_some())
                    .menu("Paste", Box::new(keys::Paste))
                    .menu("Select All", Box::new(keys::SelectAll))
                    .separator()
                    .item(to_other)
                    .when(plain, |menu| {
                        menu.separator().menu("Close terminal", Box::new(ClosePane))
                    })
            })
            .into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder() -> PathBuf {
        std::env::temp_dir().join(format!("vibest-programs-{}", std::process::id()))
    }

    #[test]
    fn a_herdr_core_that_never_ran_is_started_and_not_installed_again() {
        let cores = Cores::new(|name| (name == "HC_SOCKET").then(|| "/nowhere/core.sock".into()));
        let cores = cores.with_shell(|_| Ok(format!("Welcome!\nvibest-path[/nowhere:{}]", folder().display())));
        let fix = || cores.ask_version().unwrap_err().fix;
        assert_eq!(fix(), Some(Fix::Install));
        // Its installer puts the program there and starts nothing.
        std::fs::create_dir_all(folder()).unwrap();
        std::fs::write(folder().join("hc"), "").unwrap();
        assert_eq!(fix(), Some(Fix::Start));
        std::fs::remove_dir_all(folder()).unwrap();
    }
}
