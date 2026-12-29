//! What asks the person to update Vibest on this computer while it is older than the app.

use rune::{Cx, El, Tx, row, text};
use rune_kit::KitCx as _;
use vibest_client::store::{STORE, VibestUpdate};
use vibest_kernel::App;
use vibest_ui::dialog::{Dialog, large};
use vibest_ui::feedback::copy_button;
use vibest_ui::parts::{solid, working_mark_in};
#[cfg(feature = "tooling")]
use vibest_ui::stories::{self, Story};
use vibest_ui::style::{INLINE_GAP, TEXT_SM_MONO};
use vibest_ui::theme::Palette;

use super::FRAME;

const TITLE: &str = "Vibest on this Mac is older than the app.";
const UPGRADE: &str = "vibest upgrade";

#[cfg(feature = "tooling")]
pub const STORIES: &[Story] = &[
    ("update", |app| {
        stories::show(app, |app, cx, over| story(app, &VibestUpdate::Offered, true, cx, over));
    }),
    ("update-cannot-wait", |app| {
        stories::show(app, |app, cx, over| story(app, &VibestUpdate::Offered, false, cx, over));
    }),
    ("update-runs", |app| {
        stories::show(app, |app, cx, over| story(app, &VibestUpdate::Runs, true, cx, over));
    }),
    ("update-failed", |app| {
        stories::show(app, |app, cx, over| {
            let why = "EACCES: permission denied, mkdir '/usr/local/lib/node_modules/@vibest'";
            story(app, &VibestUpdate::Failed(why.into()), true, cx, over)
        });
    }),
];

#[cfg(feature = "tooling")]
fn story(app: &App, update: &VibestUpdate, can_wait: bool, cx: &Cx<App>, over: &mut Vec<El>) -> El {
    ask(app, update, can_wait, cx, over);
    rune::col()
}

pub fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    if let Some(can_wait) = app[&STORE].asks_for_update() {
        ask(app, app[&STORE].vibest_update(), can_wait, cx, over);
    }
}

fn ask(app: &App, update: &VibestUpdate, can_wait: bool, cx: &Cx<App>, over: &mut Vec<El>) {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let runs = *update == VibestUpdate::Runs;
    let why = match update {
        VibestUpdate::Failed(why) if why.is_empty() => Some("The update failed.".to_string()),
        VibestUpdate::Failed(why) => Some(format!("The update failed: {why}.")),
        _ => None,
    };
    let by_hand = why.is_some().then(|| {
        let line = text(UPGRADE).font(TEXT_SM_MONO).color(p.foreground);
        let copy = copy_button(app, "copy-upgrade", "Copy command", UPGRADE.into(), &k);
        row().center_y().gap(INLINE_GAP).child(line).child(copy)
    });
    let yes = match runs {
        true => solid(large("Updating…")).leading_with(working_mark_in),
        false => solid(large("Update")),
    };
    let yes = yes.disabled(runs).on_press(begin).build(&k);
    let dialog = Dialog {
        key: "update",
        title: TITLE,
        words: why.as_deref(),
        parts: Vec::from_iter(by_hand),
        yes: Some(yes.default_button().autofocus().key("update-vibest")),
        no: (can_wait && !runs).then_some("Later"),
        is_alert: true,
        close: |app| app[&STORE].put_off_update(),
    };
    dialog.draw(cx, over);
}

fn begin(app: &mut App, _: &mut Tx) {
    if app[&STORE].begin_update() {
        (app[&FRAME].update_vibest)(&app[&STORE]);
    }
}
