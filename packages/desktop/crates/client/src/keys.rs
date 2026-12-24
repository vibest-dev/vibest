//! What the keys do: every command with its name in keys.json, its label and its usual keys. A view handles the action of
//! a command; a key whose action nothing handles goes on to the program in the terminal.

use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use gpui_kit::base::actions::Cancel;
use gpui_kit::{Action, App, Global, KeyBinding, KeyBindingContextPredicate, Keystroke, SharedString, actions};
use serde::Deserialize;
use serde_json::{Map, Value};
use vibest_state::split_layout::Side;

use crate::menu_bar;
use crate::terminal::keys as terminal;
use crate::terminal::view::{ScrollTarget, synthetic_key};
use crate::ui::settings::PAGES;

actions!(
    vibest,
    [
        NewSession,
        NewTerminal,
        CloseTab,
        NextTab,
        PreviousTab,
        RenameTab,
        PutTabAway,
        ClosePane,
        SplitRight,
        SplitDown,
        SplitRightWith,
        SplitDownWith,
        SendBack,
        ZoomPane,
        PaneLeft,
        PaneRight,
        PaneUp,
        PaneDown,
        SwapPaneLeft,
        SwapPaneRight,
        SwapPaneUp,
        SwapPaneDown,
        RenamePane,
        NextAgent,
        PreviousAgent,
        NextProject,
        PreviousProject,
        SwitchProject,
        SwitchProjectBack,
        AddProject,
        ArchiveProject,
        ToggleSidebar,
        TogglePanel,
        OpenPalette,
        OpenGoTo,
        OpenNextNeeded,
        OpenShortcuts,
        OpenSettings,
        ResetKeys,
        UpdateCore,
        ZoomIn,
        ZoomOut,
        ZoomReset,
        Minimize,
        ZoomWindow,
        CloseWindow,
        Hide,
        HideOthers,
        ShowAll,
        Restart,
        Quit,
    ]
);

/// Shows a tab of the project by its place in the row, from 1.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct SelectTab(pub usize);

/// Shows a project by its place in the sidebar, from 1.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct SelectProject(pub usize);

/// Shows an agent by its place among those that Next agent goes through, from 1.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct SelectAgent(pub usize);

/// Moves the tab by so many places to the right.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct MoveTab(pub isize);

/// Moves the divider nearest the pane with the keyboard to that side.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct ResizePane {
    pub side: Side,
    pub px: f32,
}

/// Opens the settings at one of their pages, by its place in [`PAGES`].
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct OpenSettingsPage(pub usize);

/// Uses the theme of this name in the mode that is shown.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct UseTheme(pub SharedString);

/// How far a pane is resized when nothing else is said.
const RESIZE: f32 = 40.;

const SIDES: [(&str, Side); 4] = [
    ("left", Side::Left),
    ("right", Side::Right),
    ("up", Side::Up),
    ("down", Side::Down),
];

/// The key that brings the usual keys back, whatever keys.json says.
const RESET: &str = "ctrl-alt-shift-escape";

/// What each key does, by key, as keys.json writes it: the name of a command, `name:value` for one that takes a value,
/// `send:` and a text, [`TERMINAL`], or `{ "command": name, "args": { … } }`.
pub type Keys = BTreeMap<String, Value>;

/// The name that gives a key back to the program in the terminal.
pub const TERMINAL: &str = "terminal";

/// The start of a name that types the rest of it into the terminal.
const SEND: &str = "send:";

pub struct Command {
    /// Its name in keys.json.
    pub name: String,
    pub label: String,
    /// The keys it has when keys.json says nothing about it.
    pub keys: Vec<String>,
    pub action: Box<dyn Action>,
}

impl Command {
    /// The heading it stands under in a list.
    pub fn group(&self) -> &'static str {
        match self.name.split(['.', ':']).next() {
            Some("session" | "tab") => "Tab",
            Some("pane") => "Pane",
            Some("agent") => "Agent",
            Some("project") => "Project",
            Some("terminal" | "send") => "Terminal",
            Some("theme") => "Theme",
            _ => "Window",
        }
    }

    /// Whether it is about the terminal that has the keyboard: its keys do something else in the rest of the window.
    pub fn in_terminal(&self) -> bool {
        self.name.starts_with("terminal.") || self.name.starts_with(SEND)
    }
}

fn command(name: impl Into<String>, label: impl Into<String>, keys: &[&str], action: impl Action) -> Command {
    Command {
        name: name.into(),
        label: label.into(),
        keys: keys.iter().map(|key| key.to_string()).collect(),
        action: Box::new(action),
    }
}

/// Every command, in the order a list shows them.
pub fn commands() -> Vec<Command> {
    let mut commands = vec![
        command("session.new", "New session", &["cmd-t", "cmd-n"], NewSession),
        command("tab.new-terminal", "New terminal", &[], NewTerminal),
        command("tab.close", "Close tab", &["cmd-w"], CloseTab),
        command("tab.next", "Next tab", &["cmd-}"], NextTab),
        command("tab.previous", "Previous tab", &["cmd-{"], PreviousTab),
        command("tab.rename", "Rename tab", &["f2"], RenameTab),
        command("tab.put-away", "Put tab away", &[], PutTabAway),
        command("tab.move:left", "Move tab left", &[], MoveTab(-1)),
        command("tab.move:right", "Move tab right", &[], MoveTab(1)),
        command("pane.close", "Close pane", &["cmd-shift-w"], ClosePane),
        command("pane.split-right", "Split right", &["cmd-d"], SplitRight),
        command("pane.split-down", "Split down", &["cmd-shift-d"], SplitDown),
        command("pane.split-right-with", "Split right with…", &[], SplitRightWith),
        command("pane.split-down-with", "Split down with…", &[], SplitDownWith),
        command("pane.rename", "Rename pane", &[], RenamePane),
        command("pane.send-back", "Send the helper back", &[], SendBack),
        command("pane.zoom", "Zoom pane", &["cmd-shift-enter"], ZoomPane),
        command("pane.left", "Go to the pane on the left", &["cmd-alt-left"], PaneLeft),
        command(
            "pane.right",
            "Go to the pane on the right",
            &["cmd-alt-right"],
            PaneRight,
        ),
        command("pane.up", "Go to the pane above", &["cmd-alt-up"], PaneUp),
        command("pane.down", "Go to the pane below", &["cmd-alt-down"], PaneDown),
        command(
            "pane.swap-left",
            "Swap with the pane on the left",
            &["cmd-alt-shift-left"],
            SwapPaneLeft,
        ),
        command(
            "pane.swap-right",
            "Swap with the pane on the right",
            &["cmd-alt-shift-right"],
            SwapPaneRight,
        ),
        command(
            "pane.swap-up",
            "Swap with the pane above",
            &["cmd-alt-shift-up"],
            SwapPaneUp,
        ),
        command(
            "pane.swap-down",
            "Swap with the pane below",
            &["cmd-alt-shift-down"],
            SwapPaneDown,
        ),
        command("agent.next", "Next agent", &["cmd-]"], NextAgent),
        command("agent.previous", "Previous agent", &["cmd-["], PreviousAgent),
        command("project.next", "Next project", &["cmd-alt-]"], NextProject),
        command("project.previous", "Previous project", &["cmd-alt-["], PreviousProject),
        command("project.switch", "Switch project", &["ctrl-tab"], SwitchProject),
        command(
            "project.switch-back",
            "Switch project, going back",
            &["ctrl-shift-tab"],
            SwitchProjectBack,
        ),
        command("project.add", "Add project…", &[], AddProject),
        command("project.archive", "Archive project", &[], ArchiveProject),
        command("sidebar.toggle", "Show or hide the sidebar", &["cmd-b"], ToggleSidebar),
        command("panel.toggle", "Show or hide the panel", &["cmd-shift-b"], TogglePanel),
        command("palette.open", "Command palette", &["cmd-shift-p"], OpenPalette),
        command("go-to.open", "Go to…", &["cmd-p"], OpenGoTo),
        command(
            "go-to.needs-you",
            "Go to what needs you next",
            &["cmd-j"],
            OpenNextNeeded,
        ),
        command(
            "shortcuts.open",
            "Keyboard shortcuts",
            &["cmd-/", "cmd-?"],
            OpenShortcuts,
        ),
        command("settings.open", "Settings", &["cmd-,"], OpenSettings),
        command("keys.reset", "Bring the usual keys back", &[RESET], ResetKeys),
        command("herdr-core.update", "Update herdr-core", &[], UpdateCore),
        command("zoom.in", "Zoom in", &["cmd-=", "cmd-+"], ZoomIn),
        command("zoom.out", "Zoom out", &["cmd--"], ZoomOut),
        command("zoom.reset", "Actual size", &["cmd-0"], ZoomReset),
        command("window.minimize", "Minimize", &["cmd-m"], Minimize),
        command("window.zoom", "Zoom window", &[], ZoomWindow),
        command("window.close", "Close window", &[], CloseWindow),
        command("app.hide", "Hide Vibest", &["cmd-h"], Hide),
        command("app.hide-others", "Hide others", &["cmd-alt-h"], HideOthers),
        command("app.show-all", "Show all", &[], ShowAll),
        command("app.restart", "Restart Vibest", &[], Restart),
        command("app.quit", "Quit Vibest", &["cmd-q"], Quit),
    ];
    commands.extend(SIDES.map(|(name, side)| {
        let action = ResizePane { side, px: RESIZE };
        command(
            format!("pane.resize:{name}"),
            format!("Resize pane {name}"),
            &[],
            action,
        )
    }));
    commands.extend(PAGES.iter().enumerate().map(|(at, page)| {
        let name = format!("settings.open:{}", page.to_lowercase());
        command(name, format!("Settings: {page}"), &[], OpenSettingsPage(at))
    }));
    commands.extend(of_the_terminal());
    for at in 1..=9 {
        let key = format!("cmd-{at}");
        commands.push(command(
            format!("tab.select:{at}"),
            format!("Go to tab {at}"),
            &[&key],
            SelectTab(at),
        ));
    }
    for at in 1..=9 {
        let key = format!("ctrl-{at}");
        commands.push(command(
            format!("project.select:{at}"),
            format!("Go to project {at}"),
            &[&key],
            SelectProject(at),
        ));
    }
    commands
}

fn of_the_terminal() -> Vec<Command> {
    let mut commands = vec![
        command("terminal.find", "Find in the terminal", &["cmd-f"], terminal::Find),
        command("terminal.copy", "Copy", &["cmd-c"], terminal::Copy),
        command("terminal.paste", "Paste", &["cmd-v"], terminal::Paste),
        command(
            "terminal.paste-image",
            "Paste a picture",
            &["ctrl-v"],
            terminal::PasteImage,
        ),
        command("terminal.select-all", "Select all", &["cmd-a"], terminal::SelectAll),
        command(
            "terminal.clear-selection",
            "Clear the selection",
            &[],
            terminal::ClearSelection,
        ),
    ];
    let scrolls = [
        ("top", "Scroll to the top", ScrollTarget::Top),
        ("bottom", "Scroll to the bottom", ScrollTarget::Bottom),
        ("page-up", "Scroll a page up", ScrollTarget::Pages(-1.)),
        ("page-down", "Scroll a page down", ScrollTarget::Pages(1.)),
        ("line-up", "Scroll a line up", ScrollTarget::Lines(-1)),
        ("line-down", "Scroll a line down", ScrollTarget::Lines(1)),
    ];
    commands.extend(
        scrolls
            .map(|(to, label, target)| command(format!("terminal.scroll:{to}"), label, &[], terminal::Scroll(target))),
    );
    commands.extend(["cell", "word", "line"].map(|mode| {
        let label = format!("Select the {mode} at the cursor");
        command(format!("terminal.select:{mode}"), label, &[], terminal::Select(mode))
    }));
    let ways = [
        ("left", "left"),
        ("right", "right"),
        ("up", "up"),
        ("down", "down"),
        ("page_up", "a page up"),
        ("page_down", "a page down"),
        ("home", "to the top"),
        ("end", "to the bottom"),
        ("line_start", "to the start of the line"),
        ("line_end", "to the end of the line"),
    ];
    commands.extend(ways.map(|(way, label)| {
        let name = format!("terminal.adjust-selection:{}", way.replace('_', "-"));
        command(
            name,
            format!("Extend the selection {label}"),
            &[],
            terminal::Extend(way),
        )
    }));
    // The editing keys of a Mac, as the control characters shells read.
    let texts = [
        ("alt-left", "\x1bb", "Back one word"),
        ("alt-right", "\x1bf", "Forward one word"),
        ("alt-backspace", "\x17", "Delete the word before"),
        ("cmd-left", "\x01", "To the start of the line"),
        ("cmd-right", "\x05", "To the end of the line"),
        ("cmd-backspace", "\x15", "Delete to the start of the line"),
    ];
    commands.extend(
        texts.map(|(key, text, label)| command(format!("{SEND}{text}"), label, &[key], terminal::Send(text.into()))),
    );
    commands
}

/// The arguments a command takes. `name:value` gives the first.
fn takes(name: &str) -> &'static [&'static str] {
    match name {
        "tab.select" | "project.select" | "agent.select" => &["index"],
        "tab.move" => &["by"],
        "pane.resize" => &["direction", "px"],
        "terminal.scroll" => &["to", "lines", "pages"],
        "terminal.select" => &["mode"],
        "terminal.adjust-selection" => &["direction"],
        "terminal.send-key" => &["keys"],
        "settings.open" => &["page"],
        "theme.use" => &["name"],
        _ => &[],
    }
}

/// What a command does with arguments that no entry of [`commands`] stands for.
fn action_with(name: &str, args: &Map<String, Value>) -> Option<Box<dyn Action>> {
    let text = |arg: &str| args.get(arg).and_then(Value::as_str);
    let whole = |arg: &str| args.get(arg).and_then(Value::as_i64);
    let place = || usize::try_from(whole("index")?).ok().filter(|at| *at > 0);
    let action = match name {
        "tab.select" => SelectTab(place()?).boxed_clone(),
        "project.select" => SelectProject(place()?).boxed_clone(),
        "agent.select" => SelectAgent(place()?).boxed_clone(),
        "tab.move" => MoveTab(isize::try_from(whole("by")?).ok()?).boxed_clone(),
        "pane.resize" => {
            let direction = text("direction")?;
            let (_, side) = SIDES.into_iter().find(|(name, _)| *name == direction)?;
            let px = args.get("px")?.as_f64()? as f32;
            ResizePane { side, px }.boxed_clone()
        }
        "terminal.scroll" => {
            let lines = whole("lines").and_then(|lines| isize::try_from(lines).ok());
            let pages = args.get("pages").and_then(Value::as_f64);
            let target = lines.map(ScrollTarget::Lines).xor(pages.map(ScrollTarget::Pages));
            terminal::Scroll(target?).boxed_clone()
        }
        "terminal.send-key" => {
            let key = text("keys")?;
            synthetic_key(key).ok()?;
            terminal::SendKey(key.to_string().into()).boxed_clone()
        }
        "theme.use" => UseTheme(text("name")?.to_string().into()).boxed_clone(),
        _ => return None,
    };
    Some(action)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WithArgs {
    command: String,
    #[serde(default)]
    args: Map<String, Value>,
}

/// The command an entry of keys.json stands for. None leaves the key to the program in the terminal.
pub fn command_of(entry: &Value) -> Result<Option<Command>, String> {
    let listed = |name: &str| commands().into_iter().find(|command| command.name == name);
    let with = |name: &str, label: String, action| Command {
        name: name.into(),
        label,
        keys: vec![],
        action,
    };
    let (name, mut args) = match entry {
        Value::String(name) if name == TERMINAL => return Ok(None),
        Value::String(name) => (name.clone(), Map::new()),
        entry => {
            let entry = WithArgs::deserialize(entry).map_err(|error| error.to_string())?;
            (entry.command, entry.args)
        }
    };
    if args.is_empty() {
        if let Some(command) = listed(&name) {
            return Ok(Some(command));
        }
        if let Some(text) = name.strip_prefix(SEND) {
            let action = terminal::Send(text.to_string().into()).boxed_clone();
            return Ok(Some(with(&name, format!("Type {text:?}"), action)));
        }
    }
    let (name, value) = name
        .split_once(':')
        .map_or((name.as_str(), None), |(name, value)| (name, Some(value)));
    let known = takes(name);
    let Some(first) = known.first() else {
        return Err(match listed(name) {
            Some(_) => format!("{name} takes no arguments"),
            None => format!("there is no command {name}"),
        });
    };
    if let Some(value) = value {
        let value = value.parse::<i64>().map_or_else(|_| value.into(), Value::from);
        args.insert(first.to_string(), value);
    }
    if args.len() == 1
        && let Some(Value::String(value)) = args.get(*first)
        && let Some(command) = listed(&format!("{name}:{value}"))
    {
        return Ok(Some(command));
    }
    let is_known = args.keys().all(|arg| known.contains(&arg.as_str()));
    let action = action_with(name, &args).filter(|_| is_known);
    let given = Value::Object(args).to_string();
    match action {
        Some(action) => Ok(Some(with(name, format!("{name} {given}"), action))),
        None => Err(format!("{name} takes {}, not {given}", known.join(", "))),
    }
}

/// The bindings our keys are added to: Kit's, and those with which the terminal keeps a key for its program.
struct Others(Vec<KeyBinding>);

impl Global for Others {}

struct Bound(Keys);

impl Global for Bound {}

/// The command each key has now, by key as GPUI writes it.
pub fn bound(cx: &App) -> &Keys {
    static NONE: Keys = Keys::new();
    cx.try_global::<Bound>().map_or(&NONE, |bound| &bound.0)
}

/// The keys of an entry, as GPUI writes them.
pub fn keys_of(entry: &Value, cx: &App) -> BTreeSet<String> {
    let keys = bound(cx).iter().filter(|(_, other)| *other == entry);
    keys.map(|(key, _)| key.clone()).collect()
}

/// The person's entries that no command of the list stands for, such as one with arguments of its own, each with its key.
pub fn own(cx: &App) -> Vec<(String, Command)> {
    let listed: BTreeSet<String> = commands().into_iter().map(|command| command.name).collect();
    let own = bound(cx).iter().filter(|(_, entry)| {
        let name = entry.as_str();
        !name.is_some_and(|name| listed.contains(name))
    });
    own.filter_map(|(key, entry)| Some((key.clone(), command_of(entry).ok()??)))
        .collect()
}

/// A key as GPUI writes it: one key can be written in several ways. None when it is no key.
pub fn written(key: &str, cx: &App) -> Option<String> {
    let os = cx.platform_info().os;
    let strokes = key
        .split_whitespace()
        .map(|stroke| Some(Keystroke::parse_with_os(stroke, os).ok()?.unparse(os)));
    let strokes = strokes.collect::<Option<Vec<_>>>()?;
    (!strokes.is_empty()).then(|| strokes.join(" "))
}

/// Gives the commands their keys, with the changes in the person's keys.json, in place of the ones they had. It is
/// called the first time after Kit and the terminal bound theirs. Answers what is wrong with the entries it cannot read.
pub fn install(person: &Keys, cx: &mut App) -> Vec<String> {
    let others = match cx.try_global::<Others>() {
        Some(others) => others.0.clone(),
        None => {
            let others: Vec<KeyBinding> = cx.key_bindings().borrow().bindings().cloned().collect();
            cx.set_global(Others(others.clone()));
            others
        }
    };
    let commands = commands();
    let usual = commands.iter().flat_map(|command| {
        let name = Value::from(command.name.as_str());
        command.keys.iter().map(move |key| (key, name.clone()))
    });
    let mut keys = Keys::new();
    let mut unreadable = vec![];
    for (key, entry) in usual.chain(person.iter().map(|(key, entry)| (key, entry.clone()))) {
        let written = written(key, cx).ok_or("there is no such key".to_string());
        match written.and_then(|written| command_of(&entry).map(|_| written)) {
            Ok(written) => {
                keys.insert(written, entry);
            }
            Err(why) => unreadable.push(format!("{key}: {why}")),
        }
    }
    keys.insert(written(RESET, cx).expect("a key"), "keys.reset".into());
    let within = |context| Rc::new(KeyBindingContextPredicate::parse(context).expect("a key context"));
    let (in_terminal, in_dialog) = (within(terminal::CONTEXT), within("Dialog"));
    let mut ours = vec![];
    for (key, entry) in &keys {
        let Ok(Some(command)) = command_of(entry) else { continue };
        let mut bind = |action, context| ours.extend(KeyBinding::load(key, action, context, true, None, cx));
        // What floats over the tab is what closes first.
        if command.name == "tab.close" {
            bind(Cancel.boxed_clone(), Some(in_dialog.clone()));
        }
        let here = command.in_terminal().then(|| in_terminal.clone());
        bind(command.action, here);
    }
    cx.clear_key_bindings();
    cx.bind_keys(others);
    cx.bind_keys(ours);
    // The menu bar shows the keys that are bound when it is made.
    cx.set_menus(menu_bar::menus(&commands));
    cx.set_global(Bound(keys));
    unreadable
}