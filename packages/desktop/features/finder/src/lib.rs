//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/list.rs at aa0908a79; changed: Rune's elements,
//! and what is open is state.
//!
//! The lists to find something in by typing: every command, where to go, and the keys.

#![forbid(unsafe_code)]

mod go_to;
mod palette;
mod shortcuts;

use std::cell::Cell;

use rune::{Cx, El, TextEdit};
use rune_kit::{Kit, KitCx as _};
use vibest_kernel::{App, Builder, Command, Layer, Slot};
use vibest_ui::choose::{self, Choices};
use vibest_ui::stories::Story;

/// The list of the keys, while it is open.
struct Open {
    /// What is typed.
    field: TextEdit,
    all: Vec<shortcuts::Shortcut>,
}

static OPEN: Slot<Option<Open>> = Slot::new();

/// Whether the window was last drawn dark.
static IS_DARK: Slot<Cell<bool>> = Slot::new();

const PALETTE: &str = "palette.open";
const GO_TO: &str = "go-to.open";
const SHORTCUTS: &str = "shortcuts.open";
/// The key of each list is heard in the others.
const LISTS: &[&str] = &[PALETTE, GO_TO, SHORTCUTS];

/// The lists over the window's page, for `--scene`.
pub const STORIES: &[Story] = &[
    ("palette", |app| toggle(app, palette::choices)),
    ("go-to", |app| toggle(app, go_to::choices)),
    ("shortcuts", toggle_shortcuts),
];

pub fn register(app: &mut Builder) {
    app.slot(&OPEN).slot(&IS_DARK).layer(Layer::Dialog, draw);
    app.command(
        Command::new(PALETTE, "Command palette", |app, _| toggle(app, palette::choices)).keys(&["cmd-shift-p"]),
    );
    app.command(Command::new(GO_TO, "Go to…", |app, _| toggle(app, go_to::choices)).keys(&["cmd-p"]));
    app.command(
        Command::new(SHORTCUTS, "Keyboard shortcuts", |app, _| toggle_shortcuts(app)).keys(&["cmd-/", "cmd-?"]),
    );
    app.family(palette::THEMES);
}

/// Opens a list in place of the one that is open. The command that opened it closes it.
fn toggle(app: &mut App, choices: fn(&App) -> Choices) {
    app[&OPEN] = None;
    let choices = choices(app);
    choose::choose(app, choices);
}

fn toggle_shortcuts(app: &mut App) {
    choose::close(app);
    let open = app[&OPEN].is_none().then(|| Open {
        field: TextEdit::default(),
        all: shortcuts::all(app),
    });
    app[&OPEN] = open;
}

fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let k = cx.kit();
    app[&IS_DARK].set(k.dark);
    let Some(open) = &app[&OPEN] else { return };
    let list = shortcuts::view(&open.all, &open.field, &k);
    let close = |app: &mut App| app[&OPEN] = None;
    choose::dialog(SHORTCUTS, shortcuts::TITLE, LISTS, list, close, &k).build(over);
}

/// The caps of a key.
fn caps(key: &rune::KeySequence, k: &Kit) -> El {
    rune_kit::Keybind::new(&key.keycaps()).build(k)
}
