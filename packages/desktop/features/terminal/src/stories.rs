//! Terminals with made-up output, for `--scene`.

use std::sync::Arc;

use rune::{Cx, El, PointerPress, col, el};
use rune_kit::KitCx as _;
use vibest_client::cores::{Fix, Refusal};
use vibest_client::store::PanelMode;
use vibest_kernel::App;
use vibest_terminal::session::{Screen, Terminal};
use vibest_ui::stories::{Story, show};
use vibest_ui::style::SPACING_6;
use vibest_ui::theme::{DARK, Palette};

use crate::input::Preedit;
use crate::menu::Asked;
use crate::screen::notes;
use crate::{TERMINALS, open, still, view};

const SHELL: &str = concat!(
    "\x1b[1mbold\x1b[0m \x1b[2mfaint\x1b[0m \x1b[3mitalic\x1b[0m \x1b[4munder\x1b[0m \x1b[4:3;58;5;1mcurly\x1b[0m ",
    "\x1b[4:4mdots\x1b[0m \x1b[9mstrike\x1b[0m \x1b[7mreverse\x1b[0m\r\n",
    "\x1b[31mred \x1b[32mgreen \x1b[33myellow \x1b[34mblue \x1b[35mmagenta \x1b[36mcyan\x1b[0m ",
    "\x1b[41m  \x1b[42m  \x1b[43m  \x1b[44m  \x1b[45m  \x1b[46m  \x1b[0m\r\n",
    "\x1b[30;44m src \x1b[34;42m\u{e0b0}\x1b[30m \u{e0a0} main \x1b[0;32m\u{e0b0}\x1b[0m \u{f07b} folder \u{f418} branch\r\n",
    "\u{f5ee}  merge \x1b[2m2 hours ago\x1b[0m\r\n",
    "\u{f5d1}\u{f5d8} \r\n",
    "\u{f5d1}\x1b[33m\u{f5ee}\x1b[0m feature\r\n",
    "\u{250c}\u{2500}\u{2500}\u{252c}\u{2500}\u{2500}\u{2510} \u{256d}\u{2500}\u{2500}\u{256e} \u{2588}\u{2593}\u{2592}\u{2591} \u{2581}\u{2582}\u{2583}\u{2584}\u{2585}\u{2586}\u{2587}\u{2588} \u{28ff}\u{2847}\r\n",
    "\u{2502}ab\u{2502}cd\u{2502} \u{2502}ef\u{2502}\r\n",
    "\u{2514}\u{2500}\u{2500}\u{2534}\u{2500}\u{2500}\u{2518} \u{2570}\u{2500}\u{2500}\u{256f}\r\n",
    "你好，世界 | こんにちは | 안녕하세요 | 😀👩‍💻🇩🇪 | e\u{301}\r\n",
    "שלום עולם | مرحبا | -> => != ===\r\n",
    "~/vibest \x1b[32m❯\x1b[0m git status",
);

const PROGRAM: &str = concat!(
    "\x1b[?1049h\x1b[48;5;24m\x1b[2J\x1b[H\x1b[1m Files \x1b[0;48;5;24m\r\n",
    "\r\n  README.md\r\n\x1b[48;5;31m  src\x1b[K\x1b[48;5;24m\r\n  tests\x1b[?25l",
);

/// Uploads four colours as picture 31, 16 cells wide and 4 high.
const PICTURE: &str = concat!(
    "\x1b_Ga=T,U=1,i=31,c=16,r=4,f=100,q=2;",
    "iVBORw0KGgoAAAANSUhEUgAAAUAAAACgAgMAAAAAzV0PAAAADFBMVEXmPDw8tFo8bubwyCj6HuHjAAAATklEQVR42u3MQREAMAgDsJrEJCY3C31ziYAk",
    "pSlFKBQKhUKhUCgUCoVCoVAoFAqFQqHwWLilVxIKhUKhUCgUCoVCoVAoFAqFQqFQKDwWfuW06Gk/375QAAAAAElFTkSuQmCC",
    "\x1b\\",
);

/// The frame that Claude Code draws around the cells of a picture.
fn framed(picture: u8) -> String {
    let line = "\u{2500}".repeat(16);
    let rows = ['\u{305}', '\u{30d}', '\u{30e}', '\u{310}'].map(|row| {
        let after = "\u{10eeee}".repeat(15);
        format!("\u{2502}\x1b[38;5;{picture}m\u{10eeee}{row}{after}\x1b[39m\u{2502}\r\n")
    });
    let rows = rows.concat();
    format!("\u{256d}{line}\u{256e}\r\n{rows}\u{2570}{line}\u{256f}\r\n")
}

/// Shows one terminal over the window, with the keyboard.
fn play(app: &mut App, output: &str) {
    let look = app[&TERMINALS].settings.look(&DARK);
    // Without a thread there is no terminal to show.
    if let Ok(terminal) = Terminal::played(output.into(), look, Arc::new(|| {})) {
        open(app, "story", terminal);
    }
    app[&TERMINALS].keyboard = Some("story".into());
    show(app, |app, cx, _| page(app, cx, (760.0, 480.0)));
}

fn page(app: &App, cx: &mut Cx<App>, size: (f32, f32)) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let page = el().w_full().h_full().padding(SPACING_6).fill(p.canvas);
    page.child(view(app, cx, "story", size, (true, PanelMode::Split)))
}

fn history(app: &mut App) {
    let lines: Vec<_> = (1..=200).map(|at| format!("line {at}")).collect();
    play(app, &lines.join("\r\n"));
}

/// As narrow as a pane is with three beside each other.
fn narrow(app: &mut App) {
    history(app);
    show(app, |app, cx, _| page(app, cx, (190.0, 480.0)));
}

/// In a pane of the least width beside a conversation, while another window decides its size.
fn other_size(app: &mut App) {
    history(app);
    show(app, |app, cx, _| {
        let size = (320.0, 220.0);
        let page = page(app, cx, size);
        let k = cx.kit();
        let notes = app[&TERMINALS].open.get("story").map(|pane| {
            let screen = Screen {
                other_size: true,
                ..(*pane.terminal.peek()).clone()
            };
            notes("story", &screen, size, 8.0, &k.ext::<Palette>(), &k)
        });
        let over = el().absolute(SPACING_6, SPACING_6).size(size.0, size.1);
        page.child(over.children(notes.into_iter().flatten()))
    });
}

/// Panes whose terminals are not live: one with the last screen of its session, one with nothing to show.
fn not_live(app: &mut App) {
    show(app, |app, cx, _| {
        let size = (520.0, 220.0);
        let away = Refusal::from("mini is offline.".to_owned());
        let last = still::screen(
            app,
            cx,
            "$ git log --oneline\n6c6d50f 修好终端里的字距 Narrow the gaps",
            Some(&away),
            size,
        );
        let none = Refusal {
            why: "Live terminal needs herdr-core, and none answers at /tmp/fresh/.local/state/herdr-core/default/default.sock.".into(),
            fix: Some(Fix::Install.line()),
        };
        let narrow = (130.0, 440.0);
        let none = still::placeholder(app, cx, &none, narrow);
        let k = cx.kit();
        let p = k.ext::<Palette>();
        let page = col().w_full().h_full().padding(SPACING_6).gap(SPACING_6).fill(p.canvas);
        page.children([(last, size), (none, narrow)].map(|(pane, size)| el().size(size.0, size.1).child(pane)))
    });
}

pub const STORIES: &[Story] = &[
    ("terminal", |app| play(app, SHELL)),
    ("terminal-program", |app| play(app, PROGRAM)),
    ("terminal-pictures", |app| {
        let (sent, missing) = (framed(31), framed(32));
        play(
            app,
            &format!("{PICTURE}Sent\r\n{sent}Sent before the window attached\r\n{missing}"),
        );
    }),
    ("terminal-history", history),
    ("terminal-narrow", narrow),
    ("terminal-other-size", other_size),
    ("terminal-not-live", not_live),
    ("terminal-menu", |app| {
        play(app, SHELL);
        app[&TERMINALS].menu = Some(Asked {
            id: "story".into(),
            at: PointerPress { x: 200.0, y: 120.0 },
        });
    }),
    ("terminal-composing", |app| {
        play(app, SHELL);
        app[&TERMINALS].preedit = Some(Preedit {
            text: "你好 shi jie".into(),
            cursor: Some((14, 14)),
        });
    }),
];
