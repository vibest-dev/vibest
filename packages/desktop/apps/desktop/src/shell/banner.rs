//! From the present client, apps/vibest-desktop/crates/app/src/ui/shell.rs at 1761c6f50; changed: Rune's elements, and
//! the banner in a file of its own.
//!
//! What stands over the page while vibest does not answer.

use std::sync::Arc;

use rune::{Cx, El, Tx, col, el, icon, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::live::{Problem, Snapshot};
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_state::model::HERE_WITHIN;
use vibest_ui::feedback::copy_button;
use vibest_ui::icons;
use vibest_ui::parts::{beside_toggle, pill, working_mark};
use vibest_ui::prose::readable;
#[cfg(feature = "tooling")]
use vibest_ui::stories::{self, Story};
#[cfg(feature = "tooling")]
use vibest_ui::style::SPACING_6;
use vibest_ui::style::{
    BORDER_LINE, CARD_ROUNDED, EDGE, INLINE_GAP, SIZE_ICON, SPACING_1_5, SPACING_3, TEXT_SM, TEXT_SM_MEDIUM,
    TEXT_SM_MONO,
};
use vibest_ui::theme::Palette;

use super::FRAME;

/// How the README installs vibest.
const INSTALL: &str = "curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh";
const UPGRADE: &str = "vibest upgrade";

/// What became of starting vibest from here.
#[derive(Clone, Copy, PartialEq)]
enum Start {
    Offered,
    Runs,
    /// There is nothing to start.
    Missing,
}

/// What was shown when vibest was started from here; the next snapshot ends the wait.
pub static STARTING: Slot<Option<Arc<Snapshot>>> = Slot::new();

#[cfg(feature = "tooling")]
pub const STORIES: &[Story] = &[("banner", |app| {
    stories::show(app, |app, cx, _| {
        let k = cx.kit();
        let refused = |action: Option<&str>| Problem::Refused {
            message: "vibestd is stopping to be replaced.".into(),
            action: action.map(Into::into),
        };
        col().w_full().padding(SPACING_6).gap(SPACING_6).children([
            card(app, &Problem::NotRunning, Start::Offered, false, &k),
            card(app, &Problem::NotRunning, Start::Runs, false, &k),
            card(app, &Problem::NotRunning, Start::Missing, false, &k),
            card(app, &Problem::AppTooOld, Start::Offered, false, &k),
            card(
                app,
                &Problem::VibestTooOld { can_update: true },
                Start::Offered,
                false,
                &k,
            ),
            card(
                app,
                &Problem::VibestTooOld { can_update: true },
                Start::Offered,
                true,
                &k,
            ),
            card(
                app,
                &Problem::VibestTooOld { can_update: false },
                Start::Offered,
                false,
                &k,
            ),
            card(app, &refused(Some("vibest server status")), Start::Offered, false, &k),
            card(app, &refused(None), Start::Offered, false, &k),
        ])
    });
})];

/// Whether a banner sits over the page right now (`SettingUp` is drawn in the main pane instead).
pub fn is_shown(app: &App) -> bool {
    app[&STORE]
        .snapshot()
        .problem
        .as_ref()
        .is_some_and(|problem| !matches!(problem, Problem::SettingUp))
}

pub fn draw(app: &App, cx: &mut Cx<App>) -> Option<El> {
    let store = &app[&STORE];
    let snapshot = store.snapshot();
    let problem = snapshot
        .problem
        .as_ref()
        .filter(|problem| !matches!(problem, Problem::SettingUp))?;
    let is_starting = app[&STARTING]
        .as_ref()
        .is_some_and(|shown| Arc::ptr_eq(shown, snapshot));
    let start = match is_starting {
        true => Start::Runs,
        false if store.is_installed() => Start::Offered,
        false => Start::Missing,
    };
    let banner = card(app, problem, start, store.is_updating_vibest(), &cx.kit());
    let banner = row().key("banner").w_full().pb(EDGE).child(banner);
    // With the sidebar hidden the traffic lights and the button beside them stand over the banner.
    Some(match store.sidebar_open() {
        true => banner,
        false => banner.pl(beside_toggle(cx)),
    })
}

fn card(app: &App, problem: &Problem, start: Start, is_updating: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let is_missing = *problem == Problem::NotRunning && start == Start::Missing;
    let missing = format!("Vibest is not installed on {HERE_WITHIN}");
    let (title, words, command) = match problem {
        Problem::SettingUp => return el(),
        Problem::NotRunning if is_missing => (
            missing.as_str(),
            Some("Install it with this command in a terminal, then press Start vibest.".to_string()),
            Some(("install-vibest", "copy-install", INSTALL)),
        ),
        Problem::NotRunning => (
            "vibest is not running",
            Some("Start it to see your projects and agents.".to_string()),
            None,
        ),
        Problem::AppTooOld => (
            "This app is too old",
            Some("Vibest on this Mac is newer than the app. Update the app.".to_string()),
            None,
        ),
        Problem::VibestTooOld { can_update: true } => ("Vibest on this Mac is older than the app.", None, None),
        Problem::VibestTooOld { can_update: false } => (
            "Vibest on this Mac is too old",
            Some("Update it, then the app connects by itself.".to_string()),
            Some(("upgrade-vibest", "copy-upgrade", UPGRADE)),
        ),
        Problem::Refused {
            message,
            action: Some(action),
        } => (
            "vibest refused the connection",
            Some(format!("{message} Run: {action}")),
            None,
        ),
        Problem::Refused { message, action: None } => ("vibest refused the connection", Some(message.clone()), None),
    };
    let command = command.map(|(row_key, copy_key, line)| {
        let words = text(line).font(TEXT_SM_MONO).color(p.foreground);
        row()
            .key(row_key)
            .center_y()
            .gap(INLINE_GAP)
            .child(words.wrap_anywhere().shrink().min_w(0.0))
            .child(copy_button(app, copy_key, "Copy command", line.into(), k))
    });
    let action = match problem {
        Problem::NotRunning => {
            let is_starting = start == Start::Runs;
            let button = pill("Start vibest", true).disabled(is_starting).on_press(start_vibest);
            let button = match is_starting {
                true => button.leading(working_mark(&p)),
                false => button,
            };
            Some(button.build(k).key("start-vibest"))
        }
        Problem::VibestTooOld { can_update: true } => {
            let button = pill("Update", true).disabled(is_updating).on_press(update_vibest);
            let button = match is_updating {
                true => button.leading(working_mark(&p)),
                false => button,
            };
            Some(button.build(k).key("update-vibest"))
        }
        _ => None,
    };
    let words = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(text(title).font(TEXT_SM_MEDIUM).color(p.foreground).wrap().w_full())
        .children(words.map(|words| {
            text(words)
                .font(TEXT_SM)
                .color(p.muted_foreground)
                .wrap_anywhere()
                .w_full()
        }))
        .children(command);
    row()
        .role("alert")
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .center_y()
        .gap(INLINE_GAP)
        .px(SPACING_3)
        .py(SPACING_1_5)
        .radius(CARD_ROUNDED)
        .border(BORDER_LINE, k.c.warning.border)
        .fill(p.background)
        .child(icon(&icons::WARNING, SIZE_ICON).color(k.c.warning.icon))
        .child(readable(words))
        .children(action)
}

fn start_vibest(app: &mut App, _: &mut Tx) {
    let shown = app[&STORE].snapshot().clone();
    app[&STARTING] = Some(shown);
    (app[&FRAME].start_vibest)(&app[&STORE]);
}

fn update_vibest(app: &mut App, _: &mut Tx) {
    if app[&STORE].is_updating_vibest() {
        return;
    }
    app[&STORE].set_updating_vibest(true);
    (app[&FRAME].update_vibest)(&app[&STORE]);
}
