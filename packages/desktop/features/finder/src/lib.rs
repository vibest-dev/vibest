//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/list.rs at aa0908a79; changed: Rune's elements,
//! and what is open is state.
//!
//! The lists to find something in by typing: every command, and where to go.

#![forbid(unsafe_code)]

mod go_to;
mod palette;

use std::cell::Cell;

use rune_kit::KitCx as _;
use vibest_kernel::{App, Builder, Command, Layer, Slot};
use vibest_ui::choose::{Choices, choose};
use vibest_ui::clock;
use vibest_ui::stories::Story;

/// Whether the window was last drawn dark.
static IS_DARK: Slot<Cell<bool>> = Slot::new();

const PALETTE: &str = "palette.open";
const GO_TO: &str = "go-to.open";

/// The lists over the window's page, for `--scene`.
pub const STORIES: &[Story] = &[
    ("palette", |app| open(app, palette::choices)),
    ("go-to", |app| open(app, go_to::choices)),
];

pub fn register(app: &mut Builder) {
    app.slot(&IS_DARK)
        .layer(Layer::Dialog, |app, cx, _| app[&IS_DARK].set(cx.kit().dark))
        .command(Command::new(PALETTE, "Command palette", |app, _| {
            open(app, palette::choices)
        }))
        .command(Command::new(GO_TO, "Go to…", |app, tx| {
            clock::set_now(app, tx.unix_ms());
            open(app, go_to::choices);
        }));
}

/// Opens a list in place of the one that is open. The command that opened it closes it.
fn open(app: &mut App, choices: fn(&App) -> Choices) {
    let choices = choices(app);
    choose(app, choices);
}
