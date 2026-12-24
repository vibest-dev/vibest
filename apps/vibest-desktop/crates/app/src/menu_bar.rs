//! The macOS menu bar. An item runs a command of keys.rs and shows the key the person has for it; macOS greys it while
//! nothing in the window handles it.

use gpui_kit::component::input::{Copy, Cut, Paste, Redo, SelectAll, Undo};
use gpui_kit::{Menu, MenuItem, OsAction, SystemMenuType};

use crate::keys::Command;

pub fn menus(commands: &[Command]) -> Vec<Menu> {
    let item = |name: &str| {
        let command = commands.iter().find(|command| command.name == name);
        let command = command.unwrap_or_else(|| panic!("no command {name}"));
        MenuItem::Action {
            name: command.label.clone().into(),
            action: command.action.boxed_clone(),
            os_action: None,
            checked: false,
            disabled: false,
        }
    };
    let line = MenuItem::separator;
    vec![
        Menu::new("Vibest").items([
            item("settings.open"),
            line(),
            MenuItem::os_submenu("Services", SystemMenuType::Services),
            line(),
            item("app.hide"),
            item("app.hide-others"),
            item("app.show-all"),
            line(),
            item("app.restart"),
            item("app.quit"),
        ]),
        Menu::new("File").items([
            item("session.new"),
            item("tab.new-terminal"),
            item("project.add"),
            line(),
            item("pane.split-right"),
            item("pane.split-down"),
            line(),
            item("tab.rename"),
            item("pane.rename"),
            line(),
            item("pane.close"),
            item("tab.close"),
            item("window.close"),
        ]),
        Menu::new("Edit").items([
            MenuItem::os_action("Undo", Undo, OsAction::Undo),
            MenuItem::os_action("Redo", Redo, OsAction::Redo),
            line(),
            MenuItem::os_action("Cut", Cut, OsAction::Cut),
            MenuItem::os_action("Copy", Copy, OsAction::Copy),
            MenuItem::os_action("Paste", Paste, OsAction::Paste),
            MenuItem::os_action("Select all", SelectAll, OsAction::SelectAll),
            line(),
            item("terminal.find"),
        ]),
        Menu::new("View").items([
            item("sidebar.toggle"),
            item("panel.toggle"),
            item("pane.zoom"),
            line(),
            item("zoom.reset"),
            item("zoom.in"),
            item("zoom.out"),
            line(),
            item("palette.open"),
        ]),
        // macOS adds the window's own items to the menu with this name.
        Menu::new("Window").items([
            item("window.minimize"),
            item("window.zoom"),
            line(),
            item("go-to.open"),
            item("go-to.needs-you"),
            item("tab.next"),
            item("tab.previous"),
            line(),
            item("project.next"),
            item("project.previous"),
            item("project.switch"),
            line(),
            item("agent.next"),
            item("agent.previous"),
        ]),
        Menu::new("Help").items([item("shortcuts.open")]),
    ]
}
