//! What the window's keys do: every command with its name in keys.json, its label and its usual keys. A view handles the
//! action of a command; a key whose action nothing handles goes on to the program in the terminal. The terminal's own
//! keys are in terminal/keys.rs.

use std::collections::BTreeMap;

use gpui_kit::{Action, App, Global, KeyBinding, Keystroke, actions};

use crate::menu_bar;

actions!(
    vibest,
    [
        NewSession,
        CloseTab,
        NextTab,
        PreviousTab,
        RenameTab,
        MoveTabLeft,
        MoveTabRight,
        PutTabAway,
        ClosePane,
        SplitRight,
        SplitDown,
        SplitRightWith,
        SplitDownWith,
        RenamePane,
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
        ResizePaneLeft,
        ResizePaneRight,
        ResizePaneUp,
        ResizePaneDown,
        NextAgent,
        PreviousAgent,
        SwitchProject,
        SwitchProjectBack,
        ToggleSidebar,
        TogglePanel,
        OpenPalette,
        OpenGoTo,
        OpenShortcuts,
        OpenSettings,
        ZoomIn,
        ZoomOut,
        ZoomReset,
        Minimize,
        Hide,
        HideOthers,
        ShowAll,
        Quit,
    ]
);

/// Shows a tab of the project by its place in the row, from 1.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct SelectTab(pub usize);

/// Shows an agent by its place among those that Next agent goes through, from 1.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct SelectAgent(pub usize);

/// Shows a project by its place in the sidebar, from 1.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = vibest, no_json)]
pub struct SelectProject(pub usize);

/// Which command each key has, by key, as keys.json writes it.
pub type Keys = BTreeMap<String, String>;

/// The name that gives a key back to the program in the terminal.
pub const TERMINAL: &str = "terminal";

pub struct Command {
    /// Its name in keys.json.
    pub name: String,
    pub label: String,
    /// The keys it has when keys.json says nothing about it.
    pub keys: Vec<String>,
    pub action: Box<dyn Action>,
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
        command("tab.close", "Close tab", &["cmd-w"], CloseTab),
        command("tab.next", "Next tab", &["cmd-}"], NextTab),
        command("tab.previous", "Previous tab", &["cmd-{"], PreviousTab),
        command("tab.rename", "Rename tab", &["f2"], RenameTab),
        command("tab.move-left", "Move tab left", &[], MoveTabLeft),
        command("tab.move-right", "Move tab right", &[], MoveTabRight),
        command("tab.put-away", "Put tab away", &[], PutTabAway),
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
        command("pane.resize-left", "Resize pane to the left", &[], ResizePaneLeft),
        command("pane.resize-right", "Resize pane to the right", &[], ResizePaneRight),
        command("pane.resize-up", "Resize pane upwards", &[], ResizePaneUp),
        command("pane.resize-down", "Resize pane downwards", &[], ResizePaneDown),
        command("agent.next", "Next agent", &["cmd-]"], NextAgent),
        command("agent.previous", "Previous agent", &["cmd-["], PreviousAgent),
        command("project.switch", "Switch project", &["ctrl-tab"], SwitchProject),
        command(
            "project.switch-back",
            "Switch project, going back",
            &["ctrl-shift-tab"],
            SwitchProjectBack,
        ),
        command("sidebar.toggle", "Show or hide the sidebar", &["cmd-b"], ToggleSidebar),
        command("panel.toggle", "Show or hide the panel", &["cmd-shift-b"], TogglePanel),
        command("palette.open", "Command palette", &["cmd-shift-p"], OpenPalette),
        command("go-to.open", "Go to…", &["cmd-p"], OpenGoTo),
        command(
            "shortcuts.open",
            "Keyboard shortcuts",
            &["cmd-/", "cmd-?"],
            OpenShortcuts,
        ),
        command("settings.open", "Settings", &["cmd-,"], OpenSettings),
        command("zoom.in", "Zoom in", &["cmd-=", "cmd-+"], ZoomIn),
        command("zoom.out", "Zoom out", &["cmd--"], ZoomOut),
        command("zoom.reset", "Actual size", &["cmd-0"], ZoomReset),
        command("window.minimize", "Minimize", &["cmd-m"], Minimize),
        command("app.hide", "Hide Vibest", &["cmd-h"], Hide),
        command("app.hide-others", "Hide others", &["cmd-alt-h"], HideOthers),
        command("app.show-all", "Show all", &[], ShowAll),
        command("app.quit", "Quit Vibest", &["cmd-q"], Quit),
    ];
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
    for at in 1..=9 {
        commands.push(command(
            format!("agent.select:{at}"),
            format!("Go to agent {at}"),
            &[],
            SelectAgent(at),
        ));
    }
    commands
}

/// The bindings the window's keys are added to: Kit's and the terminal's.
struct Others(Vec<KeyBinding>);

impl Global for Others {}

struct Bound(Keys);

impl Global for Bound {}

/// The command each key has now, by key as GPUI writes it.
pub fn bound(cx: &App) -> &Keys {
    static NONE: Keys = Keys::new();
    cx.try_global::<Bound>().map_or(&NONE, |bound| &bound.0)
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
/// called the first time after Kit and the terminal bound theirs. Answers the entries it cannot read, by key.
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
    let named = |name: &str| commands.iter().find(|command| command.name == name);
    let usual = commands
        .iter()
        .flat_map(|command| command.keys.iter().map(|key| (key, &command.name)));
    let mut keys = Keys::new();
    let mut unreadable = vec![];
    for (key, name) in usual.chain(person) {
        match written(key, cx) {
            Some(written) if name == TERMINAL || named(name).is_some() => {
                keys.insert(written, name.clone());
            }
            _ => unreadable.push(key.clone()),
        }
    }
    let ours: Vec<KeyBinding> = keys
        .iter()
        .filter_map(|(key, name)| {
            let action = named(name)?.action.boxed_clone();
            KeyBinding::load(key, action, None, true, None, cx).ok()
        })
        .collect();
    cx.clear_key_bindings();
    cx.bind_keys(others);
    cx.bind_keys(ours);
    // The menu bar shows the keys that are bound when it is made.
    cx.set_menus(menu_bar::menus(&commands));
    cx.set_global(Bound(keys));
    unreadable
}
