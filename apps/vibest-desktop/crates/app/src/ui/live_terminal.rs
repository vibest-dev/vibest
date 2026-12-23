//! A herdr-core terminal in the window: herdr-app's view of it, attached for as long as the entity exists.
//!
//! A `LiveTerminal` is made from a place, not from a session, and every one shares the window's `Cores`: a split or a
//! terminal without a session is one more of them. Opening a new terminal is a call on the core `Cores::open` returns.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::base::motion::{Transition, transition};
use gpui_kit::component::WindowExt as _;
use gpui_kit::component::menu::ContextMenuExt as _;
use gpui_kit::component::notification::Notification;
use gpui_kit::{
    App, AppContext as _, Context, Entity, InteractiveElement, IntoElement, ParentElement, Render, Styled,
    Subscription, Task, Window, div,
};
use vibest_api::types::SessionInfo;
use vibest_terminal::hc::{self, Core, Mismatch};
use vibest_terminal::place::{Place, Unreachable, place};

use crate::live::RETRY;
use crate::terminal::{TerminalEvent, TerminalView, keys};

const REVEAL: Duration = Duration::from_millis(140);
/// The grid a terminal starts with until its pane is laid out.
const SIZE: (u16, u16) = (80, 24);

/// Reads an environment variable.
pub type Env = fn(&str) -> Option<String>;

/// The window's connections to herdr-core, one for each socket.
#[derive(Clone)]
pub struct Cores {
    env: Env,
    open: Arc<Mutex<HashMap<PathBuf, Arc<Core>>>>,
}

impl Cores {
    /// `env` says where the default core listens.
    pub fn new(env: Env) -> Self {
        Self {
            env,
            open: Arc::default(),
        }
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

    /// The core at `socket`, connecting when there is no connection yet. Blocks, so not on the window's thread.
    pub fn open(&self, socket: &Path) -> Result<Arc<Core>, String> {
        let mut open = self.open.lock().unwrap();
        if let Some(core) = open.get(socket).filter(|core| !core.is_closed()) {
            return Ok(core.clone());
        }
        let core = Core::connect(socket).map_err(|_| {
            format!(
                "Live terminal needs herdr-core, and none answers at {}.",
                socket.display()
            )
        })?;
        hc::check(&core.hello).map_err(too_different)?;
        open.insert(socket.to_owned(), core.clone());
        Ok(core)
    }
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

fn too_different(why: Mismatch) -> String {
    match why {
        Mismatch::TooOld { have, need } => {
            format!("Live terminal needs herdr-core {need} or newer; this one is {have}.")
        }
        Mismatch::Newer { .. } => "This herdr-core is newer than Vibest can use. Update Vibest.".into(),
        Mismatch::Missing(_) => "This herdr-core cannot share its terminals. Update herdr-core.".into(),
    }
}

enum State {
    Connecting,
    Attaching(Shown),
    /// Attached at least once; its last screen stays after the program ends or the core goes away.
    Live(Shown),
    Refused(String),
}

struct Shown {
    view: Entity<TerminalView>,
    _notices: Subscription,
    _changes: Subscription,
}

pub struct LiveTerminal {
    place: Place,
    /// Where relative paths in its text start.
    directory: Option<PathBuf>,
    state: State,
    /// The keyboard was asked for before there was a view to give it to.
    wants_focus: bool,
    _attach: Task<()>,
}

impl LiveTerminal {
    pub fn new(
        place: Place,
        directory: Option<PathBuf>,
        cores: Cores,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let socket = place.socket.clone();
        let attach = cx.spawn_in(window, async move |this, cx| {
            while let Ok(waits) = this.read_with(cx, |this, cx| this.waits_for_core(cx)) {
                if waits {
                    let (cores, socket) = (cores.clone(), socket.clone());
                    let core = cx.background_executor().spawn(async move { cores.open(&socket) }).await;
                    let _ = cx.update(|window, cx| this.update(cx, |this, cx| this.connected(core, window, cx)));
                }
                cx.background_executor().timer(RETRY).await;
            }
        });
        Self {
            place,
            directory,
            state: State::Connecting,
            wants_focus: false,
            _attach: attach,
        }
    }

    pub fn place(&self) -> &Place {
        &self.place
    }

    pub fn is_live(&self) -> bool {
        matches!(self.state, State::Live(_))
    }

    /// Why there is no live terminal.
    pub fn refusal(&self) -> Option<&str> {
        match &self.state {
            State::Refused(why) => Some(why),
            _ => None,
        }
    }

    fn view(&self) -> Option<&Entity<TerminalView>> {
        match &self.state {
            State::Attaching(shown) | State::Live(shown) => Some(&shown.view),
            State::Connecting | State::Refused(_) => None,
        }
    }

    pub fn has_focus(&self, window: &Window, cx: &App) -> bool {
        self.view()
            .is_some_and(|view| view.read(cx).owns_keyboard_focus(window, cx))
    }

    pub fn focus(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        match self.view().map(|view| view.read(cx).focus_target(cx)) {
            Some(target) => target.focus(window, cx),
            None => self.wants_focus = true,
        }
    }

    /// Tells the program it lost the keyboard while the pane is not drawn.
    pub fn hide(&self, cx: &mut Context<Self>) {
        if let Some(view) = self.view() {
            view.update(cx, |view, _| view.blur());
        }
    }

    fn waits_for_core(&self, cx: &App) -> bool {
        self.view().is_none_or(|view| view.read(cx).lost)
    }

    fn connected(&mut self, core: Result<Arc<Core>, String>, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(view) = self.view() {
            if let Ok(core) = core {
                view.update(cx, |view, cx| view.reattach_if_needed(core, cx));
            }
            return;
        }
        self.state = match core {
            Ok(core) => State::Attaching(self.attach(core, window, cx)),
            Err(why) => State::Refused(why),
        };
        if std::mem::take(&mut self.wants_focus) {
            self.focus(window, cx);
        }
        cx.notify();
    }

    fn attach(&self, core: Arc<Core>, window: &mut Window, cx: &mut Context<Self>) -> Shown {
        let (address, directory) = (self.place.address.clone(), self.directory.clone());
        let view = cx.new(|cx| {
            let mut view = TerminalView::attach_with_mode(core, address, SIZE, true, cx);
            view.cwd = directory;
            view
        });
        Shown {
            _notices: cx.subscribe_in(&view, window, |_, _, event, window, cx| {
                if let TerminalEvent::Notice { title, body } = event {
                    window.push_notification(Notification::error(body.clone()).title(title.clone()), cx);
                }
            }),
            _changes: cx.observe(&view, Self::settle),
            view,
        }
    }

    /// Ends the wait for the first attach, which the core answers or refuses.
    fn settle(&mut self, view: Entity<TerminalView>, cx: &mut Context<Self>) {
        if !matches!(self.state, State::Attaching(_)) {
            return;
        }
        let view = view.read(cx);
        let refusal = view.ended.clone();
        if !view.is_attached() && refusal.is_none() {
            return;
        }
        self.state = match (std::mem::replace(&mut self.state, State::Connecting), refusal) {
            (State::Attaching(shown), None) => State::Live(shown),
            (_, why) => State::Refused(format!(
                "herdr-core does not show this terminal: {}.",
                why.unwrap_or_default()
            )),
        };
        cx.notify();
    }
}

impl Render for LiveTerminal {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(view) = self.view().cloned() else {
            return div().into_any_element();
        };
        let opacity = if self.is_live() { 1_f32 } else { 0. };
        let opacity = transition("reveal", opacity, Transition::new(REVEAL), window, cx);
        TerminalView::set_padding_extension(&view, true, cx);
        view.read(cx).mark_shown();
        let focus = view.read(cx).focus_handle().clone();
        div()
            .id("live-terminal")
            .size_full()
            .opacity(opacity)
            .child(view)
            .test_support()
            .context_menu(move |menu, _, _| {
                menu.action_context(focus.clone())
                    .menu("Copy", Box::new(keys::Copy))
                    .menu("Paste", Box::new(keys::Paste))
                    .menu("Select All", Box::new(keys::SelectAll))
            })
            .into_any_element()
    }
}
