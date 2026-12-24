//! One terminal of a tab (herdr-app vibest-topbar): a session's, live while herdr-core runs it here (live_terminal.rs), or
//! one without a session. Otherwise, and until it is attached, a session's pane shows its screen as vibestd reads it
//! (`session.read`), read again when the session's activity or status changes, and says why it is not live and what helps.

use std::path::PathBuf;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{
    AnyElement, App, AppContext as _, ClipboardItem, Context, Entity, FontWeight, InteractiveElement, IntoElement,
    ParentElement, Render, StatefulInteractiveElement, Styled, Window, div, px,
};
use vibest_api::Target;
use vibest_api::types::SessionNeeds;
use vibest_state::model::{Session, environment_down, hidden_terminal_note, is_disconnected};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::split_layout::{environment_of, terminal_of};
use vibest_state::watch::pending_environments;
use vibest_terminal::place::Place;

use crate::store::Store;
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, EMPTY_STATE_ICON, INLINE_GAP, META, MONO, RADIUS, palette, scaled,
};
use crate::terminal::{look, view::cell_size};
use crate::ui::live_terminal::{LiveTerminal, Named, Refusal};
use crate::ui::overlay::{peek, toast};
use crate::ui::parts::{color, icon, pill};
use crate::ui::session_text::SessionText;

pub struct TerminalPane {
    store: Entity<Store>,
    /// The key a tab has for it: `session_tab_key` or `terminal_tab_key`.
    key: String,
    /// Attached from the first time it is on screen, until the pane goes or its session is in another terminal.
    live: Option<Entity<LiveTerminal>>,
    screen: Entity<SessionText>,
    on_screen: bool,
    /// vibestd was told that the person has looked at what the session finished.
    seen: bool,
}

impl TerminalPane {
    pub fn new(store: Entity<Store>, key: String, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let screen = cx.new(|_| SessionText::default());
        cx.observe_in(&screen, window, |this, _, window, cx| {
            cx.notify();
            this.mark_seen(window, cx);
        })
        .detach();
        // A pane that is not on screen catches up once it is again.
        cx.observe_in(&store, window, |this, _, window, cx| {
            if this.on_screen {
                this.follow(window, cx);
            }
        })
        .detach();
        cx.observe_window_activation(window, |this, window, cx| this.mark_seen(window, cx))
            .detach();
        let pane = cx.entity_id();
        cx.on_release(move |this, cx| this.store.update(cx, |store, cx| store.forget_pane(pane, cx)))
            .detach();
        let mut pane = Self {
            store,
            key,
            live: None,
            screen,
            on_screen: true,
            seen: false,
        };
        pane.follow(window, cx);
        pane
    }

    pub fn has_focus(&self, window: &Window, cx: &App) -> bool {
        self.live
            .as_ref()
            .is_some_and(|terminal| terminal.read(cx).has_focus(window, cx))
    }

    /// Gives its terminal the keyboard. False while it has none to take it.
    pub fn focus(&self, window: &mut Window, cx: &mut App) -> bool {
        let Some(terminal) = &self.live else { return false };
        terminal.update(cx, |terminal, cx| terminal.focus(window, cx));
        true
    }

    pub fn show(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.on_screen {
            self.on_screen = true;
            self.follow(window, cx);
        }
    }

    /// It stays attached, and its program hears that the keyboard is gone.
    pub fn hide(&mut self, cx: &mut Context<Self>) {
        (self.on_screen, self.seen) = (false, false);
        let pane = cx.entity_id();
        self.store.update(cx, |store, _| store.set_picture(pane, None));
        if let Some(terminal) = &self.live {
            terminal.update(cx, |terminal, cx| terminal.hide(cx));
        }
    }

    /// Its session; None for a terminal without one, and when the session ended or is not listed yet.
    fn session<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        sessions(store).find(|session| session_tab_key(session.environment_id(), session.id()) == self.key)
    }

    /// The terminal it is attached to.
    pub fn place<'a>(&self, cx: &'a App) -> Option<&'a Place> {
        Some(self.live.as_ref()?.read(cx).place())
    }

    /// The same terminal has another key once a session was started in it.
    pub fn rename(&mut self, key: &str) {
        if self.key != key {
            self.key = key.into();
        }
    }

    /// Opens the look into the session whose terminal has this address in the same core.
    fn peek(&self, address: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some(place) = self.place(cx) else { return };
        let named = neighbours(place, self.store.read(cx))
            .find(|(there, _)| there == address)
            .map(|(_, session)| (session.environment_id().to_string(), session.id().to_string()));
        if let Some(((environment_id, session_id), open)) = named.zip(peek::OPEN) {
            open(self.store.clone(), &environment_id, &session_id, window, cx);
        }
    }

    /// Whether it shows its session as it is now. The last picture of a terminal or a machine that is away does not count.
    fn has_picture(&self, cx: &App) -> bool {
        let store = self.store.read(cx);
        let Some(session) = self.session(store) else {
            return false;
        };
        match &self.live {
            Some(terminal) if self.is_live(cx) => terminal.read(cx).is_attached(cx),
            _ => {
                let away = is_disconnected(&store.snapshot().state, session.environment_id());
                !away && self.screen.read(cx).text(session).is_some()
            }
        }
    }

    /// Tells vibestd once that the person has looked at what the session finished.
    fn mark_seen(&mut self, window: &Window, cx: &mut Context<Self>) {
        let pane = cx.entity_id();
        let picture = (self.on_screen && self.has_picture(cx)).then(|| self.key.clone());
        self.store.update(cx, |store, _| store.set_picture(pane, picture));
        // While a text is read again, the one on screen is from before the end of the turn.
        let old = !self.is_live(cx) && self.screen.read(cx).is_reading();
        let store = self.store.read(cx);
        let looks = store.looked_at(window).iter().any(|(front, _)| *front == pane);
        let done = |session: &&Session| session.session.needs == Some(Some(SessionNeeds::Look));
        let Some(session) = self.session(store).filter(done).filter(|_| looks) else {
            self.seen = false;
            return;
        };
        if old || std::mem::replace(&mut self.seen, true) {
            return;
        }
        let (client, id) = (store.client().clone(), session.id().to_string());
        let to = Target::environment(session.environment_id());
        // Without an answer it stays done until the person comes back to it.
        cx.spawn(async move |_, _| client.session_mark_seen(&to, &id).await.is_ok())
            .detach();
    }

    fn follow(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        cx.notify();
        self.refresh(window, cx);
        self.mark_seen(window, cx);
    }

    /// Goes to the terminal its session is in now, and reads the session's screen while it has none in reach.
    fn refresh(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let session = self.session(store).cloned();
        let (client, cores) = (store.client().clone(), store.cores().clone());
        let away = session
            .as_ref()
            .is_some_and(|session| is_disconnected(&store.snapshot().state, session.environment_id()));
        let plain = terminal_of(&self.key).is_some();
        if !plain && session.is_none() {
            // Its last screen stays.
            return;
        }
        let place = place_of(&self.key, store);
        let others = place.iter().flat_map(|place| neighbours(place, store));
        let others: Vec<String> = others.map(|(address, _)| address).collect();
        // Relative paths in a terminal start in the folder it is in now; paths on another machine lead nowhere here.
        let here = place
            .as_ref()
            .filter(|place| !place.address.contains('/') && **place == cores.at(&place.address));
        let folder = here
            .and_then(|place| store.terminals()?.folder(&place.address))
            .or_else(|| {
                let session = session.as_ref().filter(|session| session.local)?;
                Some(session.session.directory.as_str())
            })
            .map(PathBuf::from);
        let had_keyboard = self.has_focus(window, cx);
        self.live = self
            .live
            .take()
            .filter(|terminal| Some(terminal.read(cx).place()) == place.as_ref());
        if self.live.is_none()
            && let Some(place) = place
        {
            let terminal = cx.new(|cx| LiveTerminal::new(place, cores, cx));
            cx.observe_in(&terminal, window, |this, _, window, cx| this.mark_seen(window, cx))
                .detach();
            cx.subscribe_in(&terminal, window, |this, _, Named(address): &Named, window, cx| {
                this.peek(address, window, cx);
            })
            .detach();
            self.live = Some(terminal);
        }
        if let Some(terminal) = &self.live {
            terminal.update(cx, |terminal, cx| {
                terminal.plain = plain;
                terminal.set_others(others);
                if let Some(folder) = folder {
                    terminal.set_folder(folder, cx);
                }
                terminal.show(window, cx);
            });
        }
        if had_keyboard {
            self.focus(window, cx);
        }
        // Nothing is read from a machine that is away, nor for a terminal that is live.
        if let Some(session) = session.filter(|_| !away)
            && !self.is_live(cx)
        {
            self.screen.update(cx, |screen, cx| {
                screen.follow(
                    &session,
                    &client,
                    async |client, to, id| Some(client.session_read(&to, &id).await.ok()?.text),
                    cx,
                );
            });
        }
    }

    fn is_live(&self, cx: &App) -> bool {
        self.live.as_ref().is_some_and(|terminal| terminal.read(cx).is_live())
    }

    fn refusal(&self, cx: &App) -> Option<Refusal> {
        self.live.as_ref()?.read(cx).refusal().cloned()
    }

    /// Why there is no screen of a session that is not listed.
    fn without_session(&self, store: &Store) -> Refusal {
        let state = &store.snapshot().state;
        let environment_id = environment_of(&self.key).unwrap_or_default();
        let pending = pending_environments(state);
        match environment_down(state, environment_id) {
            Some(why) => why.into(),
            None if pending.as_ref().is_none_or(|pending| pending.contains(environment_id)) => {
                "This session's screen shows here once vibest reads it."
                    .to_string()
                    .into()
            }
            None => "This session has ended.".to_string().into(),
        }
    }

    /// The session's screen as it was last read, set as the live terminal sets it, and why it is not live.
    fn still(&self, session: &Session, window: &Window, cx: &App) -> Vec<AnyElement> {
        let p = palette(cx);
        let store = self.store.read(cx);
        let away = environment_down(&store.snapshot().state, session.environment_id());
        let why = match store.cores().place(&session.session) {
            _ if away.is_some() => away.map(Refusal::from),
            None => None,
            Some(Err(why)) => {
                let note = hidden_terminal_note(&store.snapshot().state, &session.session);
                Some(note.unwrap_or(why).into())
            }
            Some(Ok(_)) => self.refusal(cx),
        };
        let Some(text) = self.screen.read(cx).text(session) else {
            let title = &session.session.title;
            // The terminal itself is there in a moment while it is attached.
            let unread = self
                .live
                .is_none()
                .then(|| format!("{title}'s screen shows here once vibest reads it."));
            let why = why.or(unread.map(Refusal::from));
            return why.map(|why| placeholder("Terminal", &why, cx)).into_iter().collect();
        };
        let [x, y] = look::get().terminal_padding;
        let line = cell_size(window).height;
        let screen = v_flex()
            .id("terminal")
            .flex_1()
            .min_h_0()
            .px(px(x))
            .py(px(y))
            .overflow_y_scroll()
            .font_family(MONO)
            .text_size(px(look::font_size()))
            .line_height(line)
            .font_weight(FontWeight(look::get().font_weight.into()))
            .text_color(color(p.foreground))
            .children(
                text.trim_end()
                    .lines()
                    .map(|text| div().h(line).whitespace_nowrap().child(text.to_string())),
            )
            .test_support();
        let why = why.map(|why: Refusal| {
            v_flex()
                .id("terminal-not-live")
                .flex_none()
                .gap(scaled(INLINE_GAP))
                .px(scaled(CARD_INSET_X))
                .py(scaled(CARD_INSET_Y))
                .border_t_1()
                .border_color(color(p.border))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .child(why.why)
                .children(why.fix.map(|fix| command(fix, cx)))
                .test_support()
                .into_any_element()
        });
        std::iter::once(screen.into_any_element()).chain(why).collect()
    }
}

fn sessions(store: &Store) -> impl Iterator<Item = &Session> {
    store.groups().iter().flat_map(|group| &group.sessions)
}

/// Where the terminal of the pane with this key is; None when it is out of this window's reach.
pub fn place_of(key: &str, store: &Store) -> Option<Place> {
    if let Some(address) = terminal_of(key) {
        return Some(store.cores().at(address));
    }
    let session = sessions(store).find(|session| session_tab_key(session.environment_id(), session.id()) == key)?;
    store.cores().place(&session.session)?.ok()
}

/// The other sessions in the core of this terminal, each with the address of its terminal.
fn neighbours<'a>(place: &'a Place, store: &'a Store) -> impl Iterator<Item = (String, &'a Session)> {
    sessions(store).filter_map(move |session| {
        let there = store.cores().place(&session.session)?.ok()?;
        (there.socket == place.socket && there.address != place.address).then_some((there.address, session))
    })
}

/// A command that helps, and a button that copies it.
fn command(line: &'static str, cx: &App) -> AnyElement {
    let copy = pill("copy-command", "Copy", false, false, cx).on_click(move |_, window, cx| {
        cx.write_to_clipboard(ClipboardItem::new_string(line.into()));
        toast::done("Copied. Run it in a terminal.", window, cx);
    });
    h_flex()
        .min_w_0()
        .gap(scaled(INLINE_GAP))
        .child(
            div()
                .min_w_0()
                .font_family(MONO)
                .text_color(color(palette(cx).foreground))
                .child(line),
        )
        .child(copy.test_support())
        .into_any_element()
}

/// A bounded placeholder where a pane has nothing to show.
fn placeholder(title: &'static str, why: &Refusal, cx: &App) -> AnyElement {
    let p = palette(cx);
    v_flex()
        .flex_1()
        .m(scaled(CARD_INSET_X))
        .items_center()
        .justify_center()
        .gap(scaled(INLINE_GAP))
        .rounded(scaled(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .bg(color(p.canvas))
        .child(icon("terminal", EMPTY_STATE_ICON).text_color(color(p.dim)))
        .child(
            div()
                .text_size(scaled(BODY))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.foreground))
                .child(title),
        )
        .child(
            div()
                .max_w(scaled(360.))
                .px(scaled(CARD_INSET_X))
                .text_center()
                .text_size(scaled(META + 1.))
                .text_color(color(p.muted))
                .child(why.why.clone()),
        )
        .children(why.fix.map(|fix| command(fix, cx)))
        .into_any_element()
}

impl Render for TerminalPane {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let store = self.store.read(cx);
        let still = match self.session(store) {
            _ if self.is_live(cx) => vec![],
            Some(session) => self.still(session, window, cx),
            None => {
                let why = match terminal_of(&self.key) {
                    Some(_) => self.refusal(cx),
                    None => Some(self.without_session(store)),
                };
                why.map(|why| placeholder("Terminal", &why, cx)).into_iter().collect()
            }
        };
        let live = self.live.clone();
        v_flex()
            .relative()
            .size_full()
            .children(still)
            .children(live.map(|terminal| div().absolute().inset_0().child(terminal)))
    }
}
