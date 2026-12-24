//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/terminal.rs and ui/session_text.rs at
//! 03220b032; changed: Rune's elements. The live terminal is the app's to open and draw (`crate::Terminals`).
//!
//! What a pane shows: its terminal while there is one here. Otherwise a session's pane shows its screen as vibestd reads
//! it, read again when the session's activity or status changes, and says why it is not live and what helps.

use std::collections::HashMap;

use rune::{Align, Cx, El, ScrollSpec, Tx, col, el, icon, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_api::Target;
use vibest_client::cores::Refusal;
use vibest_client::store::{STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::App;
use vibest_state::model::{environment_down, hidden_terminal_note, is_disconnected, shown_status};
use vibest_state::split_layout::{environment_of, terminal_of};
use vibest_state::watch::pending_environments;
use vibest_ui::parts::pill;
use vibest_ui::style::{
    CARD_INSET_X, CARD_INSET_Y, CODE, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS, SECTION, TERMINAL,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages};

use crate::{Link, PANES, kept, shown};

const EMPTY_ICON: f32 = 20.0;
const WHY_WIDTH: f32 = 360.0;

/// The screen of a session as it was last read.
#[derive(Default)]
struct Read {
    /// What the session showed when it was read: its activity and status.
    stamp: String,
    text: Option<String>,
    reading: Option<Job<Option<String>>>,
}

/// The screens that were read, by the key of their pane.
#[derive(Default)]
pub struct Screens(HashMap<String, Read>);

/// Reads the screens of the panes that show and have no terminal here. A read that was still on its way is dropped for the
/// newer one, and one that fails leaves what was read before.
pub fn poll(app: &mut App) -> bool {
    let mut has_changed = false;
    let answered = app[&PANES].screens.0.iter().filter(|(_, read)| {
        let reading = read.reading.as_ref();
        reading.is_some_and(Job::is_ready)
    });
    let answered: Vec<String> = answered.map(|(pane, _)| pane.clone()).collect();
    for pane in answered {
        if let Some(read) = app[&PANES].screens.0.get_mut(&pane) {
            let answer = read.reading.take().and_then(|mut job| job.take());
            read.text = answer.flatten().or(read.text.take());
            has_changed = true;
        }
    }
    let open = kept(app);
    if app[&PANES].screens.0.keys().any(|pane| !open.contains(pane)) {
        app[&PANES].screens.0.retain(|pane, _| open.contains(pane));
    }
    for pane in shown(app) {
        let store = &app[&STORE];
        let Some(session) = store.session_at(&pane) else {
            continue;
        };
        let stamp = format!("{}:{:?}", session.active_at(), shown_status(session));
        let is_read = app[&PANES].screens.0.get(&pane).is_some_and(|read| read.stamp == stamp);
        // Nothing is read from a machine that is away, nor for a terminal that is live.
        let is_away = is_disconnected(&store.snapshot().state, session.environment_id());
        if is_read || is_away || matches!(link(app, &pane), Some(Link::Live)) {
            continue;
        }
        let (client, id) = (store.client().clone(), session.id().to_string());
        let to = Target::environment(session.environment_id());
        let work = async move { Some(client.session_read(&to, &id).await.ok()?.text) };
        let reading = store.work().start(work);
        let read = app[&PANES].screens.0.entry(pane).or_default();
        read.stamp = stamp;
        read.reading = Some(reading);
    }
    has_changed
}

fn link(app: &App, pane: &str) -> Option<Link> {
    (app[&PANES].terminals?.link)(app, pane)
}

pub fn view(app: &App, cx: &mut Cx<App>, pane: &str, size: (f32, f32)) -> El {
    let link = link(app, pane);
    if let Some(terminals) = app[&PANES].terminals.filter(|_| matches!(link, Some(Link::Live))) {
        return (terminals.view)(app, cx, pane, size);
    }
    let k = cx.kit();
    let read = app[&PANES].screens.0.get(pane);
    let words = read.and_then(|read| read.text.as_deref());
    let why = not_live(&app[&STORE], pane, link, words.is_some());
    let screen = match (words, why) {
        (Some(words), why) => last_screen(words, why, &k),
        (None, Some(why)) => placeholder(why, &k),
        (None, None) => col(),
    };
    screen.key(format!("screen-{pane}")).size(size.0, size.1)
}

/// Why a pane's terminal is not here. None while it is being attached, and for a last screen that needs no words.
fn not_live(store: &Store, pane: &str, link: Option<Link>, is_read: bool) -> Option<Refusal> {
    let state = &store.snapshot().state;
    let is_coming = link.is_some();
    let refusal = match link {
        Some(Link::Refused(why)) => Some(why),
        _ => None,
    };
    let Some(session) = store.session_at(pane) else {
        let is_session = terminal_of(pane).is_none();
        return refusal.or_else(|| is_session.then(|| without_session(store, pane).into()));
    };
    if let Some(away) = environment_down(state, session.environment_id()) {
        return Some(away.into());
    }
    if let Some(Err(why)) = store.cores().place(&session.session) {
        let note = hidden_terminal_note(state, &session.session);
        return Some(note.unwrap_or(why).into());
    }
    let unread = || format!("{}'s screen shows here once vibest reads it.", session.session.title);
    refusal.or_else(|| (!is_coming && !is_read).then(|| unread().into()))
}

/// Why there is no screen of a session that is not listed.
fn without_session(store: &Store, pane: &str) -> String {
    let state = &store.snapshot().state;
    let environment_id = environment_of(pane).unwrap_or_default();
    let pending = pending_environments(state);
    match environment_down(state, environment_id) {
        Some(why) => why,
        None if pending.is_none_or(|pending| pending.contains(environment_id)) => {
            "This session's screen shows here once vibest reads it.".into()
        }
        None => "This session has ended.".into(),
    }
}

/// The last text of a screen, set as the live terminal sets it, and why it is not live.
fn last_screen(words: &str, why: Option<Refusal>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let line = |line: &str| text(line).font(TERMINAL).color(p.terminal_foreground).truncate();
    let screen = col()
        .key("terminal")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(INLINE_GAP_TIGHT)
        .scroll(ScrollSpec { stick_bottom: false })
        .children(words.trim_end().lines().map(line));
    let why = why.map(|refusal| {
        let words = text(refusal.why).font(META).color(p.muted).wrap().w_full();
        let note = col()
            .key("terminal-not-live")
            .w_full()
            .gap(INLINE_GAP)
            .px(CARD_INSET_X)
            .py(CARD_INSET_Y)
            .child(words)
            .children(refusal.fix.map(|fix| command(fix, k)));
        col().w_full().child(el().w_full().h(1.0).fill(p.border)).child(note)
    });
    col().child(k.scroll_bar(screen)).children(why)
}

/// A bounded place where a pane has nothing to show.
fn placeholder(why: Refusal, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let words = text(why.why).font(META).color(p.muted).wrap().align(Align::Center);
    let card = col()
        .w_full()
        .grow(1.0)
        .center()
        .gap(INLINE_GAP)
        .px(CARD_INSET_X)
        .radius(RADIUS)
        .border(1.0, p.border)
        .fill(p.canvas)
        .child(icon(&icons::TERMINAL, EMPTY_ICON).color(p.dim))
        .child(text("Terminal").font(SECTION).color(p.foreground))
        .child(words.max_w(WHY_WIDTH))
        .children(why.fix.map(|fix| command(fix, k)));
    col().padding(CARD_INSET_X).child(card)
}

/// A command that helps, to be copied.
fn command(line: &'static str, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let copy = pill("Copy", false).on_press(move |app: &mut App, tx: &mut Tx| {
        tx.copy(line);
        messages::done(app, "Copied. Run it in a terminal.", tx);
    });
    row()
        .gap(INLINE_GAP)
        .center_y()
        .child(text(line).font(CODE).color(p.foreground).truncate().shrink().min_w(0.0))
        .child(copy.build(k).key("copy-command"))
}
