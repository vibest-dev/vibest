//! From the present client, apps/vibest-desktop/crates/app/src/ui/shell.rs at 1761c6f50; changed: Rune's elements, and
//! the banner in a file of its own.
//!
//! What stands over the page while vibest does not answer.

use std::sync::Arc;

use rune::{Cx, El, Tx, col, icon, row, text};
use rune_kit::{Kit, KitCx as _, glyphs};
use vibest_client::live::{Problem, Snapshot};
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_ui::parts::{beside_lights, pill, working_mark};
use vibest_ui::stories::{self, Story};
use vibest_ui::style::{BODY, BODY_MEDIUM, CARD_INSET_X, CARD_INSET_Y, CHROME_ICON, EDGE, INLINE_GAP, RADIUS};
use vibest_ui::theme::Palette;

use super::FRAME;

/// What was shown when vibest was started from here; the next snapshot ends the wait.
pub static STARTING: Slot<Option<Arc<Snapshot>>> = Slot::new();

pub const STORIES: &[Story] = &[("banner", |app| {
    stories::show(app, |_, cx, _| {
        let k = cx.kit();
        let refused = |action: Option<&str>| Problem::Refused {
            message: "This client is newer than the server.".into(),
            action: action.map(Into::into),
        };
        col().w_full().padding(24.0).gap(24.0).children([
            card(&Problem::NotRunning, false, &k),
            card(&Problem::NotRunning, true, &k),
            card(&refused(Some("vibest server restart")), false, &k),
            card(&refused(None), false, &k),
        ])
    });
})];

pub fn draw(app: &App, cx: &mut Cx<App>) -> Option<El> {
    let store = &app[&STORE];
    let snapshot = store.snapshot();
    let is_starting = app[&STARTING]
        .as_ref()
        .is_some_and(|shown| Arc::ptr_eq(shown, snapshot));
    let banner = card(snapshot.problem.as_ref()?, is_starting, &cx.kit());
    let banner = row().key("banner").w_full().pb(EDGE).child(banner);
    // With the sidebar hidden the traffic lights stand over the banner.
    Some(match store.sidebar_open() {
        true => banner,
        false => banner.pl(beside_lights(app, cx)),
    })
}

fn card(problem: &Problem, is_starting: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let (title, words) = match problem {
        Problem::NotRunning => (
            "vibest is not running",
            "Start it to see your projects and agents.".to_string(),
        ),
        Problem::Refused {
            message,
            action: Some(action),
        } => ("vibest refused the connection", format!("{message} Run: {action}")),
        Problem::Refused { message, action: None } => ("vibest refused the connection", message.clone()),
    };
    let start = (*problem == Problem::NotRunning).then(|| {
        let start = pill("Start vibest", true).disabled(is_starting).on_press(start_vibest);
        let start = match is_starting {
            true => start.leading(working_mark(&p)),
            false => start,
        };
        start.build(k).key("start-vibest")
    });
    let words = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(text(title).font(BODY_MEDIUM).color(p.foreground).wrap().w_full())
        .child(text(words).font(BODY).color(p.muted).wrap_anywhere().w_full());
    row()
        .role("alert")
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .center_y()
        .gap(INLINE_GAP)
        .px(CARD_INSET_X)
        .py(CARD_INSET_Y)
        .radius(RADIUS)
        .border(1.0, k.c.warning.border)
        .fill(p.background)
        .child(icon(&glyphs::WARNING, CHROME_ICON).color(k.c.warning.icon))
        .child(words)
        .children(start)
}

fn start_vibest(app: &mut App, _: &mut Tx) {
    let shown = app[&STORE].snapshot().clone();
    app[&STARTING] = Some(shown);
    (app[&FRAME].start_vibest)(&app[&STORE]);
}
