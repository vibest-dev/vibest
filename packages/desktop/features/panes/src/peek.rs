//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/peek.rs at 03220b032; changed: the dialog of
//! Rune's kit that has no look of its own, and the session is state.
//!
//! A look at a session's terminal without leaving the page: the terminal over the window, the question the session asks in
//! Attention, its changes, the ways to keep it, the pin and the end of the session.

use rune::{Cx, El, Transition, Tx, col, el, row, spacer, text};
use rune_kit::headless::Dialog;
use rune_kit::{Kit, KitCx as _, popover};
use vibest_client::store::{STORE, Store, ask_key};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::model::{AgentStatus, Session, shown_status, status_label_of};
use vibest_state::project_tabs::session_tab_key;
use vibest_state::split_layout::Side;
use vibest_ui::apps::{self, Badge, row_of};
use vibest_ui::parts::{icon_button, pill, status_word, tone};
use vibest_ui::style::{BAR_HEIGHT, BAR_PAD, BODY, EDGE, INLINE_GAP, RADIUS, SECTION};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use crate::tab_menu::{self, keep_label, open_label};
use crate::{PANES, tabs, terminal};

/// Its part of the window, each way.
const SHARE: f32 = 0.8;
const HARNESS_TILE: f32 = 18.0;
/// Two lines of a question.
const QUESTION_HEIGHT: f32 = 44.0;

/// Looks into a session, in place of one that is looked into already.
pub fn look(app: &mut App, session: &Session) {
    app[&PANES].peek = Some(session.clone());
    app[&PANES].typed_into = None;
    app[&STORE].set_in_panel(false);
}

/// Goes back to the page, which gets the keyboard.
pub fn close(app: &mut App) {
    app[&PANES].peek = None;
    app[&PANES].typed_into = None;
}

pub fn pane_of(session: &Session) -> String {
    session_tab_key(session.environment_id(), session.id())
}

/// The pane of the session that is looked into.
pub fn pane(app: &App) -> Option<String> {
    app[&PANES].peek.as_ref().map(pane_of)
}

pub fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(opened) = &app[&PANES].peek else { return };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let mut sessions = app[&STORE].snapshot().state.sessions.iter();
    let listed = sessions.find(|each| each.is(opened.environment_id(), opened.id()));
    let session = listed.unwrap_or(opened);
    let window = cx.window_size();
    let (width, height) = (window.0 * SHARE, window.1 * SHARE);
    let question = question(app, session, &k);
    let above = BAR_HEIGHT + if question.is_some() { QUESTION_HEIGHT } else { 0.0 };
    let inside = (width - 4.0 * EDGE, height - above - 4.0 * EDGE);
    let terminal = terminal(app, cx, &pane_of(session), inside);
    let terminal = el().size(inside.0, inside.1).children(terminal);
    let page = col().padding(EDGE).radius(RADIUS).fill(p.background).child(terminal);
    let sheet = col()
        .size(width, height)
        .child(bar(&app[&STORE], session, listed.map(shown_status), &k))
        .children(question)
        .child(col().padding(EDGE).child(page))
        .on_action_id("tab.close", |app: &mut App, _: &mut Tx| {
            close(app);
            true
        });
    let sheet = popover::raised(&k, sheet, RADIUS).transition(motion::fade().combined(Transition::offset(0.0, -8.0)));
    Dialog::new("peek")
        .open(true)
        .modal(true)
        .label(session.session.title.as_str())
        .scrim(el().fill(k.c.scrim).transition(motion::fade()))
        .layer_box(col().center())
        .on_close(close)
        .content(sheet)
        .build(over);
}

/// What a session asks the person in Attention, and the way to its answer there.
fn question(app: &App, session: &Session, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let asks = app[&STORE].open_asks();
    let ask = asks.iter().map(|open| open.ask).find(|ask| {
        let id = ask.info.session_id.as_ref();
        id.is_some_and(|id| session.is(ask.environment_id, id))
    })?;
    let key = ask_key(ask.environment_id, ask.info);
    let words = text(one_line(&ask.info.summary))
        .font(BODY)
        .color(p.foreground)
        .max_lines(2);
    let answer = pill("Answer in Attention", true).on_press(move |app: &mut App| {
        close(app);
        if let Some(show_ask) = app[&PANES].show_ask {
            show_ask(app, key.clone());
        }
    });
    let question = row()
        .key("peek-question")
        .w_full()
        .h(QUESTION_HEIGHT)
        .px(2.0 * EDGE)
        .gap(INLINE_GAP)
        .center_y()
        .child(words.grow(1.0).shrink().min_w(0.0))
        .child(answer.build(k).key("peek-answer"));
    Some(question)
}

/// The bar over the terminal. `status` is None once the session is not listed any more: then only the way back is left.
fn bar(store: &Store, session: &Session, status: Option<AgentStatus>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let pane = pane_of(session);
    let runs = status.is_some();
    let labelled = status.filter(|status| status_label_of(*status).is_some());
    let badge = labelled.map(|status| Badge {
        state: tone(status, &p),
        ring: p.popover,
        waits: false,
    });
    let title = text(session.session.title.as_str()).font(SECTION).color(p.foreground);
    let back = store.snapshot().state.starter(session).map(|starter| {
        let is_shown = store.session().is_some_and(|shown| shown.key() == starter.key());
        let to = starter.clone();
        let back = tabs::back_button(starter, k, move |app| {
            close(app);
            if is_shown {
                return;
            }
            match to.parent {
                Some(_) => look(app, &to),
                None => app[&STORE].open_session(to.environment_id(), to.id()),
            }
        });
        back.key("peek-back")
    });
    let keep = |name: &'static str, glyph, side: Side| {
        let pane = pane.clone();
        let button = icon_button(glyph, keep_label(side), false).on_press(move |app: &mut App| {
            close(app);
            app[&STORE].keep_beside(&pane, side);
        });
        button.build(k).key(name)
    };
    let keeps = (runs && store.can_keep(&pane)).then(|| {
        [
            keep("peek-keep-right", &icons::SPLIT_RIGHT, Side::Right),
            keep("peek-keep-down", &icons::SPLIT_DOWN, Side::Down),
        ]
    });
    let changes = (runs && session.parent.is_some() && store.has_changes_of(session)).then(|| {
        let of = session.clone();
        let button = icon_button(&icons::GIT_COMPARE, "Changes", false).on_press(move |app: &mut App| {
            close(app);
            app[&STORE].show_changes_of(&of);
        });
        button.build(k).key("peek-changes")
    });
    let pin = store.pinned(&pane).filter(|_| runs).map(|is_pinned| {
        let pane = pane.clone();
        let (glyph, label) = match is_pinned {
            true => (&icons::PIN_OFF, "Unpin"),
            false => (&icons::PIN, "Pin"),
        };
        let button = icon_button(glyph, label, is_pinned);
        let button = button.on_press(move |app: &mut App| app[&STORE].pin(&pane, !is_pinned));
        button.build(k).key("peek-pin")
    });
    let stop = runs.then(|| {
        let (environment_id, id) = (session.environment_id().to_string(), session.id().to_string());
        let button = icon_button(&icons::SQUARE, "Stop session", false);
        let button = button.on_press(move |app: &mut App| tab_menu::stop(app, &environment_id, &id));
        button.build(k).key("peek-stop")
    });
    let open = runs.then(|| {
        let (environment_id, id) = (session.environment_id().to_string(), session.id().to_string());
        let button = pill(open_label(store.has_place(&pane)), false).on_press(move |app: &mut App| {
            close(app);
            app[&STORE].open_session(&environment_id, &id);
        });
        button.build(k).key("peek-open")
    });
    // As high as a pane's bar, which would move the window.
    row()
        .w_full()
        .h(BAR_HEIGHT)
        .pt(BAR_PAD)
        .px(EDGE)
        .gap(INLINE_GAP)
        .center_y()
        .child(apps::tile(row_of(&session.session.harness), HARNESS_TILE, badge, k))
        .child(title.truncate().shrink().min_w(0.0))
        .children(status.and_then(|status| status_word(status, &p)))
        .children(back)
        .child(spacer())
        .children(changes)
        .children(keeps.into_iter().flatten())
        .children(pin)
        .children(stop)
        .children(open)
        .child(
            icon_button(&icons::X, "Close", false)
                .on_press(close)
                .build(k)
                .key("peek-close"),
        )
}
