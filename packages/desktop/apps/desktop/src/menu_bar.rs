//! From apps/vibest-desktop/crates/app/src/menu_bar.rs at 253029168; changed: only our items, since Rune has macOS's own
//! ones (About, Services, Hide, Quit, what Edit has, Minimize), and an item follows its command's key and whether it can
//! run.
//!
//! The menu bar: commands under their menus, each with the key the person has for it.

use std::sync::OnceLock;

use rune::{AppHandle, MenuItem, Shortcut, Tx};
use vibest_kernel::{App, Builder, Slot};

const LINE: &str = "";
/// Where the app's own menu has Quit, after the item that shows the other apps again.
const QUIT: &str = "quit";

/// The commands of each menu. The menu without a title is the app's own.
const MENUS: &[(&str, &[&str])] = &[
    ("", &["settings.open"]),
    (QUIT, &[LINE, "app.restart"]),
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
            "pane.toggle-chat",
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

#[derive(PartialEq)]
struct Item {
    menu: &'static str,
    /// The command, or [`LINE`].
    name: &'static str,
    label: String,
    key: Option<Shortcut>,
    can_run: bool,
}

/// What the menu bar shows now.
static SHOWN: Slot<Vec<Item>> = Slot::new();

/// Another window has the keyboard: About, a question of the system for a file, or another app's.
static IS_BEHIND: Slot<bool> = Slot::new();

static WINDOW: OnceLock<AppHandle<App>> = OnceLock::new();

pub fn register(app: &mut Builder) {
    app.slot(&SHOWN).slot(&IS_BEHIND).on_poll(follow);
}

pub fn attach(window: AppHandle<App>) {
    WINDOW.get_or_init(|| window);
}

/// Hears that the window got or lost the keyboard.
pub fn on_window_focus(app: &mut App, on: bool) {
    app[&IS_BEHIND] = !on;
}

fn follow(app: &mut App, _now: f64, _tx: &mut Tx) -> bool {
    let items = items(app);
    if app[&SHOWN] != items
        && let Some(window) = WINDOW.get()
        && window.set_menu(items.iter().map(menu_item)).is_ok()
    {
        app[&SHOWN] = items;
    }
    false
}

/// The keys are left out while another window is in front: Command-W closes that one then, not the tab behind it.
fn items(app: &App) -> Vec<Item> {
    let is_behind = app[&IS_BEHIND];
    let item = |menu, name: &'static str| {
        if name == LINE {
            return Some(Item {
                menu,
                name,
                label: String::new(),
                key: None,
                can_run: false,
            });
        }
        let command = app.command(name)?;
        let keys = app.keys_of(name).into_iter();
        let mut keys = keys.filter_map(|keys| match keys.chords() {
            [key] => key.to_string().parse().ok(),
            _ => None,
        });
        Some(Item {
            menu,
            name,
            label: command.label.clone(),
            key: keys.next().filter(|_| !is_behind),
            can_run: command.can_run(app),
        })
    };
    MENUS
        .iter()
        .flat_map(|(menu, names)| names.iter().filter_map(|name| item(*menu, name)))
        .collect()
}

fn menu_item(item: &Item) -> MenuItem<App> {
    let name = item.name;
    let shown = match name {
        LINE => MenuItem::separator(),
        _ => MenuItem::with_action(item.label.clone(), move |app: &mut App, tx: &mut Tx| {
            app.run(name, tx);
        })
        .id(name)
        .enabled(item.can_run)
        .keys_first(),
    };
    let shown = match item.menu {
        "" => shown,
        QUIT => shown.after("unhideAllApplications:"),
        menu => shown.menu(menu),
    };
    match &item.key {
        Some(key) => shown.key_equivalent(key.clone()),
        None => shown,
    }
}

#[cfg(test)]
mod tests {
    use vibest_kernel::{App, Command};

    #[test]
    fn the_tab_behind_another_window_does_not_have_command_w() {
        let close = |app: &mut super::Builder| {
            app.command(Command::new("tab.close", "Close tab", |_, _| {}).keys(&["cmd-w"]));
        };
        let mut app = App::new(&[super::register, close]);
        let has_key = |app: &App| {
            let items = super::items(app);
            items.iter().any(|item| item.name == "tab.close" && item.key.is_some())
        };
        assert!(has_key(&app));
        super::on_window_focus(&mut app, false);
        assert!(!has_key(&app));
        super::on_window_focus(&mut app, true);
        assert!(has_key(&app));
    }
}
