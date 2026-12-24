//! The command palette: every command the window can run now, found by its name, its group and other words for it. The
//! ones that ran last come first.

use gpui_kit::component::h_flex;
use gpui_kit::{App, Entity, IntoElement, ParentElement, Styled, Window};

use super::Opens;
use super::list::{Row, Section, choose};
use super::shortcuts::kbds;
use crate::keys::{self, Command, OpenPalette, UseTheme};
use crate::settings::files;
use crate::store::Store;

pub const OPEN: Opens = Some(open);

/// The name in state.json of the commands that ran last.
const RECENT: &str = "recentCommands";
const KEPT: usize = 5;

/// Other words a person may type for a command.
fn words(name: &str) -> &'static str {
    match name {
        "session.new" => "create start agent chat",
        "tab.new-terminal" => "create open shell",
        "tab.close" | "pane.close" => "end remove",
        "pane.split-right" => "vertical column",
        "pane.split-down" => "horizontal row",
        "pane.zoom" => "fullscreen maximize",
        "project.add" => "open folder workspace",
        "project.archive" => "close remove delete",
        "sidebar.toggle" => "projects left",
        "panel.toggle" => "files changes issues right",
        "go-to.open" => "find search jump",
        "go-to.needs-you" => "attention waiting blocked",
        "shortcuts.open" => "help keybindings hotkeys",
        "settings.open" => "preferences options",
        "keys.reset" => "keyboard shortcuts keybindings default",
        "settings.open:look" => "appearance theme font colors",
        "settings.open:keyboard" => "shortcuts keybindings hotkeys",
        "settings.open:alerts" => "sounds notifications",
        "settings.open:machines" => "computers servers ssh",
        "zoom.in" => "bigger larger font text size",
        "zoom.out" => "smaller font text size",
        "zoom.reset" => "normal font text size",
        "window.zoom" => "maximize fullscreen",
        "app.restart" => "reload relaunch",
        "app.quit" => "exit",
        "terminal.find" => "search",
        _ => "",
    }
}

/// Whether the palette has it. The numbered ones are for keys, as Go to… finds a tab or a project by its name; so are
/// those that type or move the end of a selection.
fn is_listed(name: &str) -> bool {
    let numbered = name.split_once(':').is_some_and(|(_, at)| at.parse::<usize>().is_ok());
    !numbered && name != "palette.open" && !name.starts_with("send:") && !name.starts_with("terminal.adjust-selection")
}

fn open(store: Entity<Store>, window: &mut Window, cx: &mut App) {
    let mut commands = keys::commands();
    commands.retain(|command| is_listed(&command.name) && window.is_action_available(command.action.as_ref(), cx));
    commands.extend(files::themes_like_this(cx).into_iter().map(|theme| Command {
        name: format!("theme.use:{theme}"),
        label: format!("Theme: {theme}"),
        keys: vec![],
        action: Box::new(UseTheme(theme.into())),
    }));
    let recent: Vec<String> = store.read(cx).kept(RECENT).unwrap_or_default();
    let last = |command: &Command| recent.iter().position(|name| *name == command.name);
    commands.sort_by_key(|command| last(command).unwrap_or(KEPT));
    let mut sections: Vec<Section> = vec![];
    for command in commands {
        let group = command.group();
        let title = last(&command).map_or(group, |_| "Recent");
        let row = row(command, group, &store, cx);
        match sections.iter_mut().find(|(other, _)| *other == title) {
            Some((_, rows)) => rows.push(row),
            None => sections.push((title.into(), vec![row])),
        }
    }
    choose(OpenPalette, "Run a command", sections, window, cx);
}

fn row(command: Command, group: &str, store: &Entity<Store>, cx: &App) -> Row {
    let Command {
        name, label, action, ..
    } = command;
    let found_by = format!("{group} {name} {}", words(&name));
    let key = keys::keys_of(&name.as_str().into(), cx).into_iter().next();
    let hint = move |_: &mut Window, cx: &mut App| {
        let key = key.as_deref()?;
        Some(h_flex().flex_none().gap_1().children(kbds(key, cx)).into_any_element())
    };
    let store = store.clone();
    let run = move |window: &mut Window, cx: &mut App| {
        store.update(cx, |store, cx| {
            let mut recent: Vec<String> = store.kept(RECENT).unwrap_or_default();
            recent.retain(|other| *other != name);
            recent.insert(0, name.clone());
            recent.truncate(KEPT);
            store.keep(RECENT, recent, cx);
        });
        window.dispatch_action(action.boxed_clone(), cx);
    };
    Row::new(&label, |_, _| None, hint, run).words(found_by)
}
