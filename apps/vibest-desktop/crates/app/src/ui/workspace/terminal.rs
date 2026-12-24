//! The terminal of the tab on screen (herdr-app vibest-topbar): the session's own while herdr-core runs it here
//! (live_terminal.rs). Otherwise, and until it is attached, the pane shows the session's screen as vibestd reads it
//! (`session.read`), read again when the session's activity or status changes, and says why it is not live.

use std::collections::HashMap;
use std::path::PathBuf;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::v_flex;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement,
    Render, StatefulInteractiveElement, Styled, Window, div, px,
};
use vibest_state::model::{Session, is_disconnected};

use crate::store::{PanelMode, Store, TerminalChosen, session_of};
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, EDGE, EMPTY_STATE_ICON, INLINE_GAP, META, MONO, RADIUS, palette, scaled,
};
use crate::terminal::{look, view::cell_size};
use crate::theme::Palette;
use crate::ui::live_terminal::LiveTerminal;
use crate::ui::parts::{color, icon};
use crate::ui::session_text::SessionText;

pub struct TerminalPane {
    store: Entity<Store>,
    /// The terminal of each tab shown so far, by the tab's key, until the tab goes. Hidden ones stay attached.
    terminals: HashMap<String, Entity<LiveTerminal>>,
    screen: Entity<SessionText>,
}

impl TerminalPane {
    pub fn new(store: Entity<Store>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let screen = cx.new(|_| SessionText::default());
        cx.observe(&screen, |_, _, cx| cx.notify()).detach();
        cx.observe_in(&store, window, |this, _, window, cx| this.follow(false, window, cx))
            .detach();
        cx.subscribe_in(&store, window, |this, _, _: &TerminalChosen, window, cx| {
            this.follow(true, window, cx);
        })
        .detach();
        let mut pane = Self {
            store,
            terminals: HashMap::new(),
            screen,
        };
        pane.follow(false, window, cx);
        pane
    }

    /// Lets go of the terminals whose tab is gone, and of those whose session is in another terminal now.
    fn close_gone(&mut self, cx: &App) {
        let store = self.store.read(cx);
        let mut open = std::mem::take(&mut self.terminals);
        for group in store.groups() {
            for tab in store.tabs(&group.key) {
                let Some((key, terminal)) = open.remove_entry(&tab.key()) else {
                    continue;
                };
                let same = |session: &Session| match store.cores().place(&session.session) {
                    Some(Ok(place)) => *terminal.read(cx).place() == place,
                    _ => false,
                };
                if session_of(group, tab).is_none_or(same) {
                    self.terminals.insert(key, terminal);
                }
            }
        }
    }

    /// Shows the terminal of the tab on screen, which is made the first time, and tells the others that they are not.
    /// `chosen` gives it the keyboard.
    fn follow(&mut self, chosen: bool, window: &mut Window, cx: &mut Context<Self>) {
        self.close_gone(cx);
        cx.notify();
        let store = self.store.read(cx);
        let tab = store.tab().filter(|_| store.panel_mode() != PanelMode::Panel);
        let key = tab.map(|tab| tab.key());
        let session = store.group().zip(tab).and_then(|(group, tab)| session_of(group, tab));
        let session = session.cloned();
        let (client, cores) = (store.client().clone(), store.cores().clone());
        let away = session
            .as_ref()
            .is_some_and(|session| is_disconnected(&store.snapshot().state, session.environment_id()));
        for (hidden, terminal) in &self.terminals {
            if Some(hidden) != key.as_ref() {
                terminal.update(cx, |terminal, cx| terminal.hide(cx));
            }
        }
        let Some((key, session)) = key.zip(session) else { return };
        let attached = self.terminals.get(&key).cloned().or_else(|| {
            let place = cores.place(&session.session)?.ok()?;
            let directory = session.local.then(|| PathBuf::from(&session.session.directory));
            let terminal = cx.new(|cx| LiveTerminal::new(place, directory, cores, cx));
            self.terminals.insert(key, terminal.clone());
            Some(terminal)
        });
        if let Some(terminal) = &attached {
            terminal.update(cx, |terminal, cx| {
                terminal.show(window, cx);
                if chosen {
                    terminal.focus(window, cx);
                }
            });
        }
        // Nothing is read from a machine that is away, nor for a terminal that is live.
        if !away && attached.is_none_or(|terminal| !terminal.read(cx).is_live()) {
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

    /// The session's screen as it was last read, set as the live terminal sets it, and why it is not live.
    fn still(&self, session: &Session, terminal: Option<&LiveTerminal>, window: &Window, cx: &App) -> Vec<AnyElement> {
        let p = palette(cx);
        let why = match self.store.read(cx).cores().place(&session.session) {
            None => None,
            Some(Err(why)) => Some(why),
            Some(Ok(_)) => terminal.and_then(|terminal| terminal.refusal().map(String::from)),
        };
        let Some(text) = self.screen.read(cx).text(session) else {
            return vec![placeholder(
                "Terminal",
                why.unwrap_or_else(|| not_read(&session.session.title)),
                p,
            )];
        };
        let [x, y] = look::get().terminal_padding;
        let line = cell_size(window).height;
        let screen = v_flex()
            .id("terminal")
            .flex_1()
            .min_h_0()
            .px(px(EDGE + x))
            .py(px(EDGE + y))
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
        let why = why.map(|why| {
            div()
                .id("terminal-not-live")
                .flex_none()
                .px(scaled(CARD_INSET_X))
                .py(scaled(CARD_INSET_Y))
                .border_t_1()
                .border_color(color(p.border))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .child(why)
                .test_support()
                .into_any_element()
        });
        std::iter::once(screen.into_any_element()).chain(why).collect()
    }
}

fn not_read(title: &str) -> String {
    format!("{title}'s screen shows here once vibest reads it.")
}

/// A bounded placeholder where a pane has nothing to show.
fn placeholder(title: &'static str, text: String, p: &Palette) -> AnyElement {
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
                .child(text),
        )
        .into_any_element()
}

impl Render for TerminalPane {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let Some((group, tab)) = store.group().zip(store.tab()) else {
            return placeholder(
                "No sessions yet",
                "Start one from a terminal in the project folder: vibest".into(),
                p,
            );
        };
        let Some(session) = session_of(group, tab) else {
            return placeholder("Terminal", not_read(tab.label()), p);
        };
        let terminal = self.terminals.get(&tab.key());
        let shown = terminal.map(|terminal| terminal.read(cx));
        v_flex()
            .relative()
            .flex_1()
            .min_h_0()
            .when(!shown.is_some_and(LiveTerminal::is_live), |el| {
                el.children(self.still(session, shown, window, cx))
            })
            .children(terminal.map(|terminal| div().absolute().inset(px(EDGE)).child(terminal.clone())))
            .into_any_element()
    }
}
