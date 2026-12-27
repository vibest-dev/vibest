//! From the present client, apps/vibest-desktop/crates/app/src/herdr_core.rs at 281337fb5; changed: a job of the client does
//! it, and a tick takes its answer.
//!
//! What a person does about herdr-core on this computer: they install it, start it or update it, with a button or with
//! the command beside it.

use rune::{El, Tx, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::cores::{Fix, Refusal};
use vibest_client::store::STORE;
use vibest_client::work::Job;
use vibest_kernel::{App, Builder, Command, Slot};
use vibest_ui::feedback::copy_button;
use vibest_ui::messages::{self, Kind, Message};
use vibest_ui::parts::pill;
use vibest_ui::style::{INLINE_GAP, TEXT_SM_MONO};
use vibest_ui::theme::Palette;

/// The keys of what is said while it is done, and of what was refused for want of a core.
const DOING: &str = "herdr-core-doing";
const REFUSED: &str = "herdr-core-refused";

type Running = Option<(Fix, Job<Result<String, String>>)>;

static RUNNING: Slot<Running> = Slot::new();

pub(crate) fn register(app: &mut Builder) {
    let update = Command::new("herdr-core.update", "Update herdr-core", |app, tx| {
        apply(app, Fix::Update, tx);
    });
    app.slot(&RUNNING).on_poll(poll).command(update);
}

/// Does it, and says which herdr-core runs then, or what stood in the way. The terminals look for their core themselves.
fn apply(app: &mut App, fix: Fix, tx: &mut Tx) {
    if app[&RUNNING].is_some() {
        return;
    }
    let store = &app[&STORE];
    if let Some(job) = store.cores().fix(fix, store.work()) {
        app[&RUNNING] = Some((fix, job));
        messages::show(app, Message::new(Kind::Info, fix.doing()).key(DOING).stays(), tx);
    }
}

fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    if !app[&RUNNING].as_ref().is_some_and(|(_, job)| job.is_ready()) {
        return false;
    }
    let done = app[&RUNNING].take();
    let Some((fix, Some(answer))) = done.map(|(fix, mut job)| (fix, job.take())) else {
        return false;
    };
    messages::close(app, DOING, tx);
    match answer {
        Ok(version) => {
            answers(app, tx);
            messages::done(app, format!("herdr-core {version} is running"), tx);
        }
        Err(why) => {
            let failed = format!("Couldn't {} herdr-core", fix.label().to_lowercase());
            messages::failed(app, failed, why, tx);
        }
    }
    true
}

/// The command, the button that runs it and one that copies it.
pub(crate) fn help(app: &App, fix: Fix, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let runs = app[&STORE].cores().can_fix();
    let button = pill(fix.label(), true).on_press(move |app: &mut App, tx: &mut Tx| apply(app, fix, tx));
    let line = text(fix.line())
        .font(TEXT_SM_MONO)
        .color(p.foreground)
        .wrap_anywhere()
        .shrink()
        .min_w(0.0);
    // The buttons go below a command that leaves them no room.
    row()
        .flex_wrap()
        .center_y()
        .gap(INLINE_GAP)
        .child(line)
        .children(runs.then(|| button.build(k).key("fix-herdr-core")))
        .child(copy_button(app, "copy-command", "Copy command", fix.line().into(), k))
}

/// Says why something did not work, with what helps when it was for want of a herdr-core.
pub fn refused(app: &mut App, title: String, refusal: Refusal, tx: &mut Tx) {
    let Some(fix) = Fix::of(&refusal) else {
        return messages::failed(app, title, refusal.why, tx);
    };
    let message = Message::new(Kind::Failed, title).text(refusal.why).key(REFUSED).stays();
    messages::show(app, message.more(move |app, cx| help(app, fix, &cx.kit())), tx);
}

/// herdr-core answers again: what was said to help with it goes.
pub fn answers(app: &mut App, tx: &mut Tx) {
    messages::close(app, REFUSED, tx);
}
