//! A look at a session's terminal without leaving the page: the terminal in a dialog, the ways to keep it, the pin and
//! the end of the session.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::{WindowExt as _, h_flex, v_flex};
use gpui_kit::{
    App, AppContext as _, Context, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Window, div, px,
};
use vibest_state::model::{Session, shown_status, status_label_of};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::split_layout::Side;

use crate::keys::CloseTab;
use crate::store::{Store, pane_of};
use crate::style::{BAR_HEIGHT, BAR_PAD, BODY, EDGE, INLINE_GAP, RADIUS, palette, scaled};
use crate::ui::panel::open_session;
use crate::ui::parts::{back_button, color, harness_tile, icon_button, pill, status_word, tone};
use crate::ui::workspace::tab_menu::{self, keep_label, open_label};
use crate::ui::workspace::terminal::TerminalPane;
use crate::{glass, terminals};

/// Opens it for the session with this environment and id. None while it is not built: nothing offers it then.
pub type Peeks = Option<fn(Entity<Store>, &str, &str, &mut Window, &mut App)>;

pub const OPEN: Peeks = Some(open);

/// The dialog's part of the window, each way.
const SHARE: f32 = 0.8;
const HARNESS_TILE: f32 = 18.;

fn open(store: Entity<Store>, environment_id: &str, session_id: &str, window: &mut Window, cx: &mut App) {
    let sessions = &store.read(cx).snapshot().state.sessions;
    let Some(session) = sessions.iter().find(|s| s.is(environment_id, session_id)).cloned() else {
        return;
    };
    let key = session_tab_key(environment_id, session_id);
    let terminal = cx.new(|cx| TerminalPane::new(store.clone(), key, window, cx));
    let peek = cx.new(|cx| {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Peek {
            store,
            session,
            terminal: terminal.clone(),
        }
    });
    window.open_dialog(cx, move |dialog, window, cx| {
        let (size, peek) = (window.viewport_size(), peek.clone());
        glass::surface(dialog, cx)
            .entrance(DialogEntrance::FadeSlide)
            .w(size.width * SHARE)
            .h(size.height * SHARE)
            .p_0()
            .centered()
            .close_button(false)
            // Enter is the terminal's.
            .on_ok(|_, _, _| false)
            .content(move |content, _, _| content.child(peek.clone()))
    });
    // Kit gives the dialog the keyboard when it opens, so the terminal asks for it after that.
    terminal.update(cx, |terminal, cx| terminal.focus(window, cx));
}

struct Peek {
    store: Entity<Store>,
    /// The session as it was last listed.
    session: Session,
    terminal: Entity<TerminalPane>,
}

impl Render for Peek {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let state = &self.store.read(cx).snapshot().state;
        let (environment_id, session_id) = (self.session.environment_id(), self.session.id());
        let listed = state
            .sessions
            .iter()
            .find(|s| s.is(environment_id, session_id))
            .cloned();
        let starter = state.starter(&self.session).cloned();
        let runs = listed.is_some();
        if let Some(session) = listed {
            self.session = session;
        }
        let p = palette(cx);
        let session = &self.session;
        let status = runs.then(|| shown_status(session));
        let badge = status.filter(|status| status_label_of(*status).is_some());
        let pane = pane_of(session);
        let shown = self.store.read(cx);
        let keep = |name: &'static str, glyph: &'static str, side: Side| {
            let (store, pane) = (self.store.clone(), pane.clone());
            icon_button(name, glyph, keep_label(side), false, cx)
                .on_click(move |_, window, cx| {
                    window.close_dialog(cx);
                    store.update(cx, |store, cx| store.keep_beside(&pane, side, cx));
                })
                .test_support()
        };
        let keeps = (runs && shown.can_keep(&pane)).then(|| {
            [
                keep("peek-keep-right", "split-right", Side::Right),
                keep("peek-keep-down", "split-down", Side::Down),
            ]
        });
        let pin = shown.pinned(&pane).filter(|_| runs).map(|pinned| {
            let (store, pane) = (self.store.clone(), pane.clone());
            let (glyph, label) = if pinned { ("pin-off", "Unpin") } else { ("pin", "Pin") };
            icon_button("peek-pin", glyph, label, pinned, cx)
                .on_click(move |_, window, cx| terminals::pin(&store, &pane, !pinned, window, cx))
                .test_support()
        });
        let stop = runs.then(|| {
            let (store, session) = (self.store.clone(), session.clone());
            icon_button("peek-stop", "square", "Stop session", false, cx)
                .on_click(move |_, window, cx| {
                    tab_menu::stop(&store, session.environment_id(), session.id(), window, cx);
                })
                .test_support()
        });
        let open = runs.then(|| {
            let (store, session) = (self.store.clone(), session.clone());
            pill("peek-open", open_label(shown.has_place(&pane)), false, false, cx)
                .on_click(move |_, window, cx| {
                    window.close_dialog(cx);
                    store.update(cx, |store, cx| {
                        store.open_session(session.environment_id(), session.id(), cx);
                    });
                })
                .test_support()
        });
        let back = starter.map(|starter| {
            let store = self.store.clone();
            back_button("peek-back", &starter, cx)
                .on_click(move |_, window, cx| {
                    window.close_dialog(cx);
                    let shown = store.read(cx).session();
                    if shown.is_none_or(|shown| shown.key() != starter.key()) {
                        open_session(&store, &starter, window, cx);
                    }
                })
                .test_support()
        });
        let close = icon_button("peek-close", "x", "Close", false, cx)
            .on_click(|_, window, cx| window.close_dialog(cx))
            .test_support();
        // As high as a pane's bar, which would move the window.
        let bar = h_flex()
            .flex_none()
            .h(scaled(BAR_HEIGHT))
            .pt(scaled(BAR_PAD))
            .px(scaled(EDGE))
            .gap(scaled(INLINE_GAP))
            .text_size(scaled(BODY))
            .child(harness_tile(
                &session.session.harness,
                HARNESS_TILE,
                badge.map(|status| tone(status, cx)),
                color(p.popover),
            ))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(session.session.title.clone()),
            )
            .children(status.and_then(|status| status_word(status, cx)))
            .child(h_flex().flex_1().min_w_0().children(back))
            .children(keeps.into_iter().flatten())
            .children(pin)
            .children(stop)
            .children(open)
            .child(close);
        v_flex()
            .flex_1()
            .min_h_0()
            .on_action(|_: &CloseTab, window, cx| window.close_dialog(cx))
            .child(bar)
            .child(
                div()
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .m(px(EDGE))
                    .rounded(scaled(RADIUS))
                    .overflow_hidden()
                    .bg(color(p.background))
                    .child(div().absolute().inset(px(EDGE)).child(self.terminal.clone())),
            )
    }
}
