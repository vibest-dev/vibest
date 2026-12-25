//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/palette.rs at aa0908a79; changed: the commands
//! are those of the kernel, and a theme is one of them.
//!
//! The command palette: every command the window can run now, found by its name, its group and other words for it. The
//! ones that ran last come first.

use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::{App, Args, Command, Family};
use vibest_ui::choose::{Choice, Choices, Section};

use crate::{IS_DARK, LISTS, PALETTE, caps};

/// The name in state.json of the commands that ran last.
const RECENT: &str = "recentCommands";
const KEPT: usize = 5;

pub const THEMES: Family = Family {
    name: "theme.use",
    takes: &["name"],
    read: |args: &Args| args.text("name").map(use_theme),
};

/// Uses a theme in the mode that is shown.
fn use_theme(theme: &str) -> Command {
    let name = theme.to_string();
    Command::new(
        format!("theme.use:{theme}"),
        format!("Theme: {theme}"),
        move |app, _| {
            let is_dark = app[&IS_DARK].get();
            app[&FILES].use_theme(name.clone(), is_dark);
        },
    )
}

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

pub fn choices(app: &App) -> Choices {
    let commands = app.commands().iter();
    let commands = commands.filter(|command| is_listed(&command.name) && command.can_run(app));
    let mut commands: Vec<Command> = commands.cloned().collect();
    let files = &app[&FILES];
    let shown = if app[&IS_DARK].get() {
        files.dark()
    } else {
        files.light()
    };
    let themes = files.themes_like(shown);
    commands.extend(themes.iter().map(|theme| use_theme(theme)));
    let recent: Vec<String> = app[&STORE].kept(RECENT).unwrap_or_default();
    let last = |command: &Command| recent.iter().position(|name| *name == command.name);
    commands.sort_by_key(|command| last(command).unwrap_or(KEPT));
    let mut sections: Vec<Section> = vec![];
    for command in commands {
        let title = last(&command).map_or(command.group(), |_| "Recent");
        let choice = choice(app, command);
        match sections.iter_mut().find(|(other, _)| other == title) {
            Some((_, rows)) => rows.push(choice),
            None => sections.push((title.into(), vec![choice])),
        }
    }
    Choices {
        own: PALETTE,
        heard: LISTS,
        asks: "Run a command",
        sections,
    }
}

fn choice(app: &App, command: Command) -> Choice {
    let (name, label) = (command.name.clone(), command.label.clone());
    let words = format!("{} {name} {}", command.group(), words(&name));
    let key = app.keys_of(&name).into_iter().next();
    let choice = Choice::new(name, label, move |app, tx| {
        let mut recent: Vec<String> = app[&STORE].kept(RECENT).unwrap_or_default();
        recent.retain(|other| *other != command.name);
        recent.insert(0, command.name.clone());
        recent.truncate(KEPT);
        app[&STORE].keep(RECENT, recent);
        command.run(app, tx);
    });
    let choice = choice.words(words);
    match key {
        Some(key) => choice.end(move |_, k| caps(&key, k)),
        None => choice,
    }
}
