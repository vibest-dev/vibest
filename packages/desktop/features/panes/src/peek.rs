//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/peek.rs at 03220b032; changed: the dialog of
//! Rune's kit that has no look of its own, what is looked into is state, and it can be a terminal without a session.
//!
//! A look at a terminal without leaving the page: the terminal over the window, the way to its tab and the pin, and for a
//! session the question it asks in Attention, its changes, the ways to keep it and its end.

use rune::{Cx, El, PointerButton, PointerEvent, Tx, col, el, row, spacer, text};
use rune_kit::headless::Dialog;
use rune_kit::{Kit, KitCx as _, popover};
use vibest_client::store::{STORE, Store, ask_key};
use vibest_kernel::App;
use vibest_state::attention::one_line;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::{AgentStatus, Session, shown_status, status_label_of};
use vibest_state::split_layout::Side;
use vibest_ui::apps::{self, Badge, Row, row_of};
use vibest_ui::parts::{Bar, bar_lead, icon_button, pill, status_mark_tone, status_word};
use vibest_ui::prose::copy_selected;
use vibest_ui::style::{
    EDGE, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_LG, RADIUS_XL, SIZE_BAR, SIZE_TILE_SM, TEXT_SM, TEXT_SM_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::card_height;
use vibest_ui::{icons, motion};

use crate::tab_menu::{self, keep_label, open_label};
use crate::{PANES, around, contents, tabs};

/// Its part of the window, each way.
const SHARE: f32 = 0.8;
/// Two lines of a question.
const QUESTION_HEIGHT: f32 = 44.0;

/// What is looked into.
pub enum Looked {
    /// A session, as it was when that began.
    Session(Box<Session>),
    /// The pane of a terminal without one.
    Terminal(RowId),
}

/// Looks into a session, in place of what is looked into already.
pub fn look(app: &mut App, session: &Session) {
    begin(app, Looked::Session(session.clone().into()));
}

/// Looks into the terminal of a pane, in place of what is looked into already.
pub fn look_into(app: &mut App, pane: &RowId) {
    let looked = match app[&STORE].session_at(pane) {
        Some(session) => Looked::Session(session.clone().into()),
        None => Looked::Terminal(pane.clone()),
    };
    begin(app, looked);
}

fn begin(app: &mut App, looked: Looked) {
    app[&PANES].peek = Some(looked);
    app[&PANES].typed_into = None;
    app[&STORE].set_in_panel(false);
}

/// Goes back to the page, which gets the keyboard.
pub fn close(app: &mut App) {
    app[&PANES].peek = None;
    app[&PANES].typed_into = None;
}

/// The pane that is looked into.
pub fn pane(app: &App) -> Option<RowId> {
    app[&PANES].peek.as_ref().map(|looked| match looked {
        Looked::Session(session) => session.key(),
        Looked::Terminal(pane) => pane.clone(),
    })
}

/// Goes back to the page from a terminal or archived session that is gone.
pub fn poll(app: &mut App) -> bool {
    let is_gone = match &app[&PANES].peek {
        Some(Looked::Terminal(pane)) => app[&STORE].terminal_at(pane).is_none(),
        Some(Looked::Session(session)) => app[&STORE].is_archived(session.environment_id(), session.id()),
        None => false,
    };
    if is_gone {
        close(app);
    }
    is_gone
}

pub fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let (Some(looked), Some(pane)) = (&app[&PANES].peek, pane(app)) else {
        return;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (title, bar, question) = match looked {
        Looked::Session(opened) => {
            let mut sessions = store.snapshot().state.sessions.iter();
            let listed = sessions.find(|each| each.is(opened.environment_id(), opened.id()));
            let session = listed.unwrap_or(opened);
            let bar = of_session(store, session, listed.map(shown_status), cx.window_size(), &k);
            (session.session.title.clone(), bar, question(app, session, &k))
        }
        Looked::Terminal(pane) => {
            let Some((project, title)) = store.terminal_at(pane) else {
                return;
            };
            let bar = of_terminal(store, project, pane, &title, &k);
            (title, bar, None)
        }
    };
    let window = cx.window_size();
    let (width, height) = (window.0 * SHARE, window.1 * SHARE);
    let top = if question.is_some() { EDGE } else { 0.0 };
    let above = SIZE_BAR + if question.is_some() { QUESTION_HEIGHT } else { 0.0 };
    let inset_x = 2. * (EDGE + crate::split::TERMINAL_INSET);
    let inset_y = top + EDGE + 2. * crate::split::TERMINAL_INSET;
    let inside = (width - inset_x, height - above - inset_y);
    let contents = contents(app, cx, &pane, inside);
    let page = col()
        .padding(crate::split::TERMINAL_INSET)
        .radius(RADIUS_LG)
        .fill(p.background)
        .children(around(
            app,
            &pane,
            (crate::split::TERMINAL_INSET, crate::split::TERMINAL_INSET),
        ))
        .child(contents);
    let sheet = col()
        .size(width, height)
        .child(bar)
        .children(question)
        .child(col().px(EDGE).pt(top).pb(EDGE).child(page))
        .on_key_preview(copy_selected)
        .on_any_press(|app: &mut App, _: PointerButton, at: PointerEvent, _: &mut Tx| {
            let is_inside = (0.0..at.w).contains(&at.x) && (0.0..at.h).contains(&at.y);
            if !is_inside {
                close(app);
            }
        });
    let sheet = popover::raised(&k, sheet, RADIUS_XL).transition(motion::sheet());
    Dialog::new("peek")
        .open(true)
        .modal(true)
        // It covers its own layer alone: the click that closes it also reaches the control it hits.
        .modal_scope("peek-layer")
        .label(title)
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
        .font(TEXT_SM)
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
        .pl(bar_lead(card_height(SIZE_TILE_SM)))
        .pr(EDGE)
        .gap(INLINE_GAP)
        .center_y()
        .child(words.grow(1.0).shrink().min_w(0.0))
        .child(answer.build(k).key("peek-answer"));
    Some(question)
}

/// The bar over the terminal of a session. `status` is None once it is not listed any more: then only the way back is
/// left.
fn of_session(store: &Store, session: &Session, status: Option<AgentStatus>, window: (f32, f32), k: &Kit) -> El {
    let pane = session.key();
    let runs = status.is_some();
    let back = store.snapshot().state.starter(session).map(|starter| {
        let is_shown = store.session().is_some_and(|shown| shown.key() == starter.key());
        let to = starter.clone();
        let back = tabs::back_button(store, starter, k, move |app| {
            close(app);
            if is_shown {
                return;
            }
            if to.is_helper() {
                look(app, &to);
            } else {
                app[&STORE].open_session(to.environment_id(), to.id());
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
    let keeps = [
        ("peek-keep-right", &icons::SPLIT_RIGHT, Side::Right),
        ("peek-keep-down", &icons::SPLIT_DOWN, Side::Down),
    ]
    .into_iter()
    .filter(|(_, _, side)| runs && store.can_keep(&pane, *side, window))
    .map(|(name, glyph, side)| keep(name, glyph, side));
    let changes = (runs && session.is_helper() && store.has_changes_of(session)).then(|| {
        let of = session.clone();
        let button = icon_button(&icons::GIT_COMPARE, "Changes", false).on_press(move |app: &mut App| {
            close(app);
            app[&STORE].show_changes_of(&of);
        });
        button.build(k).key("peek-changes")
    });
    let pin = pin(store, &pane, k).filter(|_| runs);
    let stop = (runs && !session.away).then(|| {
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
    let buttons = changes.into_iter().chain(keeps).chain(pin).chain(stop).chain(open);
    bar(
        row_of(&session.session.harness),
        &session.session.title,
        status,
        back,
        buttons,
        k,
    )
}

/// The bar over a terminal without a session, which has a tab or a pane.
fn of_terminal(store: &Store, project: &ProjectKey, pane: &RowId, title: &str, k: &Kit) -> El {
    let (to, key) = (project.clone(), pane.clone());
    let open = pill(open_label(true), false).on_press(move |app: &mut App| {
        close(app);
        app[&STORE].select_tab(&to, &key);
    });
    let buttons = pin(store, pane, k).into_iter().chain([open.build(k).key("peek-open")]);
    let runs = tabs::terminal_app(store, pane);
    bar(runs, title, store.status_of(pane), None, buttons, k)
}

/// A row of the sidebar has the pin of its menu there, a helper the one of the Agents list.
fn pin(store: &Store, pane: &RowId, k: &Kit) -> Option<El> {
    let item = store.item_of(pane);
    let is_helper = store.parent_of(pane).is_some();
    let is_pinned = match is_helper {
        true => store.pinned(pane)?,
        false => store
            .item_entry(&item)
            .filter(|(_, entry)| !entry.away)
            .map(|_| store.is_pinned(&item))?,
    };
    let pane = pane.clone();
    let (glyph, label) = match is_pinned {
        true => (&icons::PIN_OFF, "Unpin"),
        false => (&icons::PIN, "Pin"),
    };
    let button = icon_button(glyph, label, is_pinned);
    let button = button.on_press(move |app: &mut App, tx: &mut Tx| match is_helper {
        true => app[&STORE].pin(&pane, !is_pinned),
        false => tabs::pin(app, &item, !is_pinned, tx),
    });
    Some(button.build(k).key("peek-pin"))
}

/// What runs, its title and status, and the buttons, with the one that closes the look at the end.
fn bar(
    runs: &'static Row,
    title: &str,
    status: Option<AgentStatus>,
    back: Option<El>,
    buttons: impl Iterator<Item = El>,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let labelled = status.filter(|status| status_label_of(*status).is_some());
    let badge = labelled.map(|status| Badge {
        state: status_mark_tone(status, &p),
        ring: p.popover,
        waits: false,
    });
    let title = text(title).font(TEXT_SM_MEDIUM).color(p.foreground);
    let shut = icon_button(&icons::X, "Close", false).on_press(close);
    let shut = shut.build(k).key("peek-close");
    Bar::sheet()
        .bare(card_height(SIZE_TILE_SM))
        .gap(INLINE_GAP)
        .child(apps::tile(runs, SIZE_TILE_SM, badge, k))
        .child(title.truncate().shrink().min_w(0.0))
        .children(status.and_then(|status| status_word(status, &p)))
        .children(back)
        .child(spacer())
        .child(row().gap(INLINE_GAP_TIGHT).center_y().children(buttons).child(shut))
}
