//! The table of commands, their keys, and what is open over the page.

use rune::{Cx, El, Key, KeyEvent, Mods, el};
use vibest_kernel::testing::Window as TestWindow;
use vibest_kernel::{App, Builder, Command, Layer, Slot};

#[derive(Default)]
struct Window {
    sidebar: bool,
    has_tab: bool,
    renaming: bool,
    /// How many keys the program in the terminal got.
    typed: usize,
}

static WINDOW: Slot<Window> = Slot::new();

fn window(app: &mut Builder) {
    let toggle = Command::new("sidebar.toggle", "Show or hide the sidebar", |app, _| {
        app[&WINDOW].sidebar ^= true;
    });
    let rename = Command::new("tab.rename", "Rename session", |app, _| app[&WINDOW].renaming = true);
    app.slot(&WINDOW)
        .command(toggle.keys(&["cmd+b"]))
        .command(rename.keys(&["f2"]).when(|app| app[&WINDOW].has_tab))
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

fn open() -> TestWindow<App> {
    let app = App::new(&[window]);
    let keymap = app.keymap();
    let mut window = TestWindow::new(app, view, (300., 200.)).with_keymap(keymap);
    window.click("program");
    window
}

fn cmd(window: &mut TestWindow<App>, key: char) {
    window.press_with(
        Key::Command(key),
        Mods {
            logo: true,
            ..Mods::NONE
        },
    );
}

#[test]
fn a_key_runs_its_command_or_goes_on_to_the_program() {
    let mut window = open();
    cmd(&mut window, 'b');
    assert!(window.state[&WINDOW].sidebar);
    // This one cannot run yet, and no command has the other.
    window.press(Key::Function(2));
    cmd(&mut window, 't');
    assert_eq!(
        (window.state[&WINDOW].renaming, window.state[&WINDOW].typed),
        (false, 2)
    );
    window.state[&WINDOW].has_tab = true;
    window.press(Key::Function(2));
    assert!(window.state[&WINDOW].renaming);
}

#[test]
fn a_dialog_keeps_the_keys_from_the_window_until_escape_closes_it() {
    let mut window = open();
    window.state[&WINDOW].has_tab = true;
    window.press(Key::Function(2));
    cmd(&mut window, 'b');
    assert!(!window.state[&WINDOW].sidebar);
    window.press(Key::Escape);
    assert!(!window.state[&WINDOW].renaming);
    cmd(&mut window, 'b');
    assert!(window.state[&WINDOW].sidebar);
}

#[test]
fn session_and_tab_commands_stand_under_session() {
    let rename = Command::new("tab.rename", "Rename session or terminal", |_, _| {});
    let start = Command::new("session.new", "Start with a task…", |_, _| {});
    assert_eq!(rename.group(), "Session");
    assert_eq!(start.group(), "Session");
}
