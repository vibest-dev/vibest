//! From the present client, apps/vibest-desktop/crates/app/src/menu_bar.rs at 1761c6f50; changed: Rune's items, and
//! without those that macOS puts into its menus itself: Services, Hide, Quit, Undo, Copy, Minimize, Close and the like.
//!
//! The macOS menu bar. An item runs a command, shows the key the person has for it, and is grey while it cannot run.

use rune::{MenuItem, Shortcut, Tx};
use vibest_kernel::{App, Command};

use super::FRAME;

/// A line between two groups of a menu.
const LINE: &str = "";
/// The menu with the app's name, to which an item goes that names no other.
const APP: &str = "Vibest";

/// The menus and the names of their commands. One that no feature brings has no item.
const MENUS: &[(&str, &[&str])] = &[
    (APP, &["settings.open"]),
    (
        "File",
        &[
            "session.new",
            "tab.new-terminal",
            "project.add",
            LINE,
            "pane.split-right",
            "pane.split-down",
            LINE,
            "tab.rename",
            "pane.rename",
            LINE,
            "pane.close",
            "tab.close",
        ],
    ),
    ("Edit", &[LINE, "terminal.find"]),
    (
        "View",
        &[
            "sidebar.toggle",
            "panel.toggle",
            "pane.zoom",
            LINE,
            "zoom.reset",
            "zoom.in",
            "zoom.out",
            LINE,
            "palette.open",
        ],
    ),
    (
        "Window",
        &[
            LINE,
            "go-to.open",
            "go-to.needs-you",
            "tab.next",
            "tab.previous",
            LINE,
            "project.next",
            "project.previous",
            "project.switch",
            LINE,
            "agent.next",
            "agent.previous",
        ],
    ),
    ("Help", &["shortcuts.open"]),
];

/// It stands where macOS has Quit, after the item that shows the other apps again.
const RESTART: &str = "app.restart";
const BEFORE_RESTART: &str = "unhideAllApplications:";

/// Has the menu bar follow the commands and, when they are new, the keys.
pub fn follow(app: &mut App, has_new_keys: bool) {
    let names = MENUS.iter().flat_map(|(_, names)| *names);
    let commands = names.filter_map(|name| app.command(name));
    let can_run: Vec<bool> = commands.map(|command| command.can_run(app)).collect();
    if !has_new_keys && app[&FRAME].can_run == can_run {
        return;
    }
    // Only macOS has a menu bar.
    app[&FRAME].window.set_menu(items(app)).ok();
    app[&FRAME].can_run = can_run;
}

fn items(app: &App) -> Vec<MenuItem<App>> {
    let mut items = vec![];
    for (menu, names) in MENUS {
        let place = |item: MenuItem<App>| match *menu {
            APP => item,
            menu => item.menu(menu),
        };
        let mut line = false;
        for name in *names {
            if *name == LINE {
                line = true;
            } else if let Some(command) = app.command(name) {
                if std::mem::take(&mut line) {
                    items.push(place(MenuItem::separator()));
                }
                items.push(place(item(app, command)));
            }
        }
    }
    if let Some(restart) = app.command(RESTART) {
        let restart = [MenuItem::separator(), item(app, restart)];
        items.extend(restart.map(|item| item.after(BEFORE_RESTART)));
    }
    items
}

fn item(app: &App, command: &Command) -> MenuItem<App> {
    let name = command.name.clone();
    let item = MenuItem::with_action(command.label.as_str(), move |app: &mut App, tx: &mut Tx| {
        app.run(&name, tx);
    });
    let item = item
        .id(command.name.as_str())
        .enabled(command.can_run(app))
        .keys_first();
    match key(app, &command.name) {
        Some(key) => item.key_equivalent(key),
        None => item,
    }
}

/// The key a menu shows for a command. A menu has no room for one of several strokes.
fn key(app: &App, name: &str) -> Option<Shortcut> {
    let keys = app.keys_of(name).into_iter();
    let mut strokes = keys.filter_map(|key| match key.chords() {
        [stroke] => stroke.to_string().parse().ok(),
        _ => None,
    });
    strokes.next()
}
