//! The table of commands, their keys, and what is open over the page.

use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, el};
use serde_json::{Value, json};
use vibest_kernel::keys::{Keys, TERMINAL};
use vibest_kernel::{App, Builder, Command, Family, Layer, Slot};

#[derive(Default)]
struct Window {
    sidebar: bool,
    tab: i64,
    renaming: bool,
    /// How many keys the program in the terminal got.
    typed: usize,
}

static WINDOW: Slot<Window> = Slot::new();

fn select(tab: i64) -> Command {
    let name = format!("tab.select:{tab}");
    Command::new(name, format!("Go to tab {tab}"), move |app, _| app[&WINDOW].tab = tab)
}

fn window(app: &mut Builder) {
    let toggle = Command::new("sidebar.toggle", "Show or hide the sidebar", |app, _| {
        app[&WINDOW].sidebar ^= true;
    });
    let rename = Command::new("tab.rename", "Rename tab", |app, _| app[&WINDOW].renaming = true);
    app.slot(&WINDOW)
        .command(toggle.keys(&["cmd-b"]))
        .command(rename.keys(&["f2"]).when(|app| app[&WINDOW].tab > 0))
        .command(select(1).keys(&["cmd-1"]))
        .family(Family {
            name: "tab.select",
            takes: &["index"],
            read: |args| args.whole("index").map(select),
        })
        .layer(Layer::Message, |_, _, open| {
            open.push(el().key("message").size(80., 20.))
        })
        .layer(Layer::Dialog, |app, _, open| {
            let close = |app: &mut App| app[&WINDOW].renaming = false;
            let dialog = || el().key("rename").size(80., 30.).modal(true, close);
            open.extend(app[&WINDOW].renaming.then(dialog));
        });
}

fn view(app: &App, cx: &mut Cx<App>) -> El {
    let program = el().key("program").size(100., 50.).focusable(true);
    let program = program.on_key(|app: &mut App, _: &KeyEvent, _| {
        app[&WINDOW].typed += 1;
        true
    });
    app.listen(el().size(300., 200.))
        .child(program)
        .children(app.layers(cx))
}

fn open(person: &[(&str, Value)]) -> (Runtime<App>, Vec<String>) {
    let mut app = App::new(&[window]);
    let person: Keys = person
        .iter()
        .map(|(key, entry)| (key.to_string(), entry.clone()))
        .collect();
    let unreadable = app.bind(&person);
    let keymap = app.keymap();
    let mut window = Runtime::new(app, view, (300., 200.), Env::new(true, 1.)).with_keymap(keymap);
    window.frame(0.);
    window.click("program");
    window.frame(0.);
    (window, unreadable)
}

fn press(window: &mut Runtime<App>, key: Key, cmd: bool) {
    window.key(KeyEvent {
        key,
        mods: Mods {
            logo: cmd,
            ..Mods::NONE
        },
    });
    window.frame(0.);
}

#[test]
fn a_key_runs_its_command_or_goes_on_to_the_program() {
    let (mut window, _) = open(&[]);
    press(&mut window, Key::Command('b'), true);
    assert!(window.state[&WINDOW].sidebar);
    press(&mut window, Key::Function(2), false);
    assert_eq!(
        (window.state[&WINDOW].renaming, window.state[&WINDOW].typed),
        (false, 1)
    );
    press(&mut window, Key::Command('1'), true);
    press(&mut window, Key::Function(2), false);
    assert!(window.state[&WINDOW].renaming);
}

#[test]
fn a_dialog_keeps_the_keys_from_the_window_until_escape_closes_it() {
    let (mut window, _) = open(&[]);
    press(&mut window, Key::Command('1'), true);
    press(&mut window, Key::Function(2), false);
    press(&mut window, Key::Command('b'), true);
    assert!(!window.state[&WINDOW].sidebar);
    press(&mut window, Key::Escape, false);
    assert!(!window.state[&WINDOW].renaming);
    press(&mut window, Key::Command('b'), true);
    assert!(window.state[&WINDOW].sidebar);
}

#[test]
fn a_persons_keys_change_single_commands_and_leave_the_rest() {
    let (mut window, unreadable) = open(&[
        ("cmd-b", json!(TERMINAL)),
        ("cmd-j", json!("sidebar.toggle")),
        ("cmd-k", json!("no.such.command")),
        ("cmd-l", json!({ "command": "tab.select", "args": { "index": 7 } })),
    ]);
    assert_eq!(unreadable, ["cmd-k: there is no command no.such.command"]);
    press(&mut window, Key::Command('b'), true);
    assert_eq!((window.state[&WINDOW].sidebar, window.state[&WINDOW].typed), (false, 1));
    press(&mut window, Key::Command('j'), true);
    assert!(window.state[&WINDOW].sidebar);
    press(&mut window, Key::Command('l'), true);
    assert_eq!(window.state[&WINDOW].tab, 7);
    press(&mut window, Key::Command('1'), true);
    assert_eq!(window.state[&WINDOW].tab, 1);
}

#[test]
fn an_entry_can_give_a_command_what_it_takes() {
    let app = App::new(&[window]);
    let label = |entry: Value| app.command_of(&entry).map(|command| command.unwrap().label);
    assert_eq!(label(json!("tab.select:12")).unwrap(), "Go to tab 12");
    for (entry, why) in [
        (
            json!({ "command": "tab.rename", "args": { "now": 1 } }),
            "tab.rename takes no arguments",
        ),
        (
            json!({ "command": "tab.select", "args": { "at": 1 } }),
            r#"tab.select takes index, not {"at":1}"#,
        ),
    ] {
        assert_eq!(label(entry).unwrap_err(), why);
    }
}

#[test]
fn a_key_is_written_in_one_way() {
    for (key, written) in [
        ("shift-cmd-p", "cmd-shift-p"),
        ("cmd-{", "cmd-{"),
        ("cmd--", "cmd--"),
        ("alt-cmd-left", "alt-cmd-left"),
        ("cmd-k  cmd-s", "cmd-k cmd-s"),
    ] {
        assert_eq!(vibest_kernel::keys::written(key).as_deref(), Some(written));
    }
    assert_eq!(vibest_kernel::keys::written("cmd-nothing"), None);
}
