//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/list.rs at aa0908a79; changed: Rune's elements,
//! and what is open is state.
//!
//! The lists to find something in by typing: every command, where to go, and the keys.

#![forbid(unsafe_code)]

mod go_to;
mod list;
mod palette;
mod shortcuts;

use std::cell::Cell;

use rune::{Cx, El, TextEdit, Transition, Tx, col, el};
use rune_kit::headless::Dialog;
use rune_kit::{Kit, KitCx as _, popover};
use vibest_kernel::{App, Builder, Command, Layer, Slot};
use vibest_ui::motion;
use vibest_ui::stories::Story;
use vibest_ui::style::RADIUS;

/// How far under the top of the window a list is.
const TOP: f32 = 70.0;

/// The one that is open.
struct Open {
    /// The command that opened it.
    own: &'static str,
    /// What is typed.
    field: TextEdit,
    shows: Shows,
}

enum Shows {
    Choices(list::Choices),
    Shortcuts(Vec<shortcuts::Shortcut>),
}

static OPEN: Slot<Option<Open>> = Slot::new();

/// Whether the window was last drawn dark.
static IS_DARK: Slot<Cell<bool>> = Slot::new();

const PALETTE: &str = "palette.open";
const GO_TO: &str = "go-to.open";
const SHORTCUTS: &str = "shortcuts.open";

/// The lists over the window's page, for `--scene`.
pub const STORIES: &[Story] = &[
    ("palette", |app| toggle(app, PALETTE, palette::choices)),
    ("go-to", |app| toggle(app, GO_TO, go_to::choices)),
    ("shortcuts", |app| toggle(app, SHORTCUTS, shortcuts::all)),
];

pub fn register(app: &mut Builder) {
    app.slot(&OPEN).slot(&IS_DARK).layer(Layer::Dialog, draw);
    app.command(
        Command::new(PALETTE, "Command palette", |app, _| {
            toggle(app, PALETTE, palette::choices)
        })
        .keys(&["cmd-shift-p"]),
    );
    app.command(Command::new(GO_TO, "Go to…", |app, _| toggle(app, GO_TO, go_to::choices)).keys(&["cmd-p"]));
    app.command(
        Command::new(SHORTCUTS, "Keyboard shortcuts", |app, _| {
            toggle(app, SHORTCUTS, shortcuts::all)
        })
        .keys(&["cmd-/", "cmd-?"]),
    );
    app.family(palette::THEMES);
}

/// Opens a list in place of the one that is open. The command that opened it closes it.
fn toggle(app: &mut App, own: &'static str, shows: fn(&App) -> Shows) {
    let is_own = app[&OPEN].as_ref().is_some_and(|open| open.own == own);
    let open = (!is_own).then(|| Open {
        own,
        field: TextEdit::default(),
        shows: shows(app),
    });
    app[&OPEN] = open;
}

fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let k = cx.kit();
    app[&IS_DARK].set(k.dark);
    let Some(open) = &app[&OPEN] else { return };
    let (label, page) = match &open.shows {
        Shows::Choices(choices) => (choices.asks, choices.view(app, &open.field, &k)),
        Shows::Shortcuts(all) => (shortcuts::TITLE, shortcuts::view(all, &open.field, &k)),
    };
    let page = popover::raised(&k, keyed(page), RADIUS);
    Dialog::new(open.own)
        .open(true)
        .label(label)
        .scrim(el().fill(k.c.scrim).transition(motion::fade()))
        .layer_box(col().items_center().pt(TOP))
        .on_close(|app: &mut App| app[&OPEN] = None)
        .content(page.transition(motion::fade().combined(Transition::offset(0.0, -8.0))))
        .build(over);
}

/// The key that closes a tab closes what is open here, and the keys of the lists are heard in each of them.
fn keyed(page: El) -> El {
    let page = page.on_action_id("tab.close", |app: &mut App, _: &mut Tx| app[&OPEN].take().is_some());
    [PALETTE, GO_TO, SHORTCUTS].into_iter().fold(page, |page, list| {
        page.on_action_id(list, move |app: &mut App, tx: &mut Tx| app.run(list, tx))
    })
}

/// The caps of a key.
fn caps(key: &rune::KeySequence, k: &Kit) -> El {
    rune_kit::Keybind::new(&key.keycaps()).build(k)
}
