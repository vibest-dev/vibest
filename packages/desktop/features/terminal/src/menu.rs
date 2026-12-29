//! What a right click on a terminal offers, in the words of the present client
//! (apps/vibest-desktop/crates/app/src/ui/live_terminal.rs). When the program gets the click is OpenCode's
//! (packages/desktop/features/terminal-surface/src/grid/pointer.rs at 43d7c61db, MIT).

use rune::{Cx, El, Mods, PointerPress, Tx};
use rune_kit::{KitCx as _, Menu, MenuItem};
use vibest_kernel::App;
use vibest_ui::look::for_menu;

use crate::{TERMINALS, Wish, key};

/// The menu of a terminal and where it was asked for.
pub(crate) struct Asked {
    pub id: String,
    pub at: PointerPress,
}

/// Whether a right click goes to the program: the person chose that, and the program hears the mouse. Shift asks for the
/// menu all the same.
pub(crate) fn is_for_program(app: &App, id: &str, mods: Mods) -> bool {
    let terminals = &app[&TERMINALS];
    let hears = terminals.open.get(id).is_some_and(|pane| pane.terminal.peek().mouse);
    !mods.shift && terminals.right_clicks.contains(id) && hears
}

pub(crate) fn open(app: &mut App, id: &str, at: PointerPress, tx: &mut Tx) {
    if !is_for_program(app, id, tx.mods()) {
        app[&TERMINALS].menu = Some(Asked { id: id.to_owned(), at });
    }
}

/// Closes the menu and gives the terminal the keyboard back, before what was chosen is done.
fn close(app: &mut App, tx: &mut Tx) {
    let terminals = &mut app[&TERMINALS];
    if let Some(Asked { id, .. }) = terminals.menu.take() {
        tx.focus(key(&id), false);
        terminals.keyboard = Some(id);
    }
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let terminals = &app[&TERMINALS];
    let Some(Asked { id, at }) = &terminals.menu else {
        return;
    };
    let Some(pane) = terminals.open.get(id) else { return };
    let item = |name: &'static str, label: &str| {
        let item = MenuItem::new(label).key(name);
        let item = match app.command(name).and_then(|command| command.keys.first()) {
            Some(keys) => item.shortcut(keys.label()),
            None => item,
        };
        item.on_select_tx(move |app: &mut App, tx: &mut Tx| {
            close(app, tx);
            app.run(name, tx);
        })
    };
    // Not every terminal has panes around it.
    let can_run = |name: &str| app.command(name).is_some_and(|command| command.can_run(app));
    let add = |menu: Menu, items: &[(&'static str, &str)]| {
        let items = items.iter().filter(|(name, _)| can_run(name));
        let mut items = items.map(|(name, label)| item(name, label)).peekable();
        let menu = if items.peek().is_some() { menu.separator() } else { menu };
        items.fold(menu, Menu::item)
    };
    let to_program = terminals.right_clicks.contains(id);
    let chosen = id.clone();
    let clicks = MenuItem::new(match to_program {
        true => "Use this menu again",
        false => "Send right-clicks to app",
    });
    let clicks = clicks.on_select_tx(move |app: &mut App, tx: &mut Tx| {
        close(app, tx);
        let terminals = &mut app[&TERMINALS];
        if !terminals.right_clicks.remove(&chosen) {
            terminals.right_clicks.insert(chosen.clone());
        }
        terminals.wishes.push((chosen.clone(), Wish::RightClicks(!to_program)));
    });
    let menu = Menu::new("terminal-menu")
        .at(at.x, at.y)
        .open(true)
        .on_close_tx(close)
        .item(item("terminal.copy", "Copy").disabled(!pane.terminal.peek().selected))
        .item(item("terminal.paste", "Paste"))
        .item(item("terminal.select-all", "Select All"))
        .item(item("terminal.find", "Find…"));
    let menu = add(
        menu,
        &[
            ("tab.rename", "Rename tab"),
            ("pane.split-right", "Split right"),
            ("pane.split-down", "Split down"),
            ("pane.zoom", "Zoom pane"),
        ],
    );
    let menu = add(menu.separator().item(clicks), &[("tab.close", "Close tab")]);
    let k = cx.kit();
    menu.build_overlay(&for_menu(&k), over);
}
