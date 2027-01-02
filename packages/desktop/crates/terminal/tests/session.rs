//! A terminal against a core at a socket of its own: what the window tells it, and what it shows.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "the test is the other end of the socket"
)]

mod fake_core;

use std::os::unix::net::UnixListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use fake_core::FakeCore;
use serde_json::{Value, json};
use vibest_terminal::cores::Cores;
use vibest_terminal::hc;
use vibest_terminal::keys::{Key, Mods};
use vibest_terminal::place::Place;
use vibest_terminal::pointer::{At, Button};
use vibest_terminal::session::{Command, Event, Fit, Look, Screen, Status, Terminal};
use vibest_terminal::vt::{Rgb, Theme};

const WAIT: Duration = Duration::from_secs(10);
const SIZE_CONTROL: u8 = 7;

/// A core, and what it was asked.
struct Host {
    socket: PathBuf,
    connections: mpsc::Receiver<FakeCore>,
    asked: mpsc::Receiver<Value>,
}

fn host(
    name: &str,
    features: &'static [&'static str],
    answer: impl Fn() -> Result<Value, Value> + Clone + Send + 'static,
) -> Host {
    let socket = std::env::temp_dir().join(format!("vibest-{}-{name}.sock", std::process::id()));
    std::fs::remove_file(&socket).ok();
    let listener = UnixListener::bind(&socket).unwrap();
    let (connected, connections) = mpsc::channel();
    let (ask, asked) = mpsc::channel();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let (ask, answer) = (ask.clone(), answer.clone());
            let core = FakeCore::serve(stream.unwrap(), features, move |request| {
                ask.send(request["params"].clone()).ok();
                answer()
            });
            connected.send(core).ok();
        }
    });
    Host {
        socket,
        connections,
        asked,
    }
}

impl Host {
    fn core(&self) -> FakeCore {
        self.connections.recv_timeout(WAIT).expect("a connection")
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        std::fs::remove_file(&self.socket).ok();
    }
}

/// The window's side of one terminal.
struct Pane {
    terminal: Terminal,
    woken: mpsc::Receiver<()>,
}

/// A terminal in a pane of 100 columns and 30 rows, of 10 by 20 points a cell.
fn pane(host: &Host) -> Pane {
    pane_at(host, "t7")
}

fn pane_at(host: &Host, address: &str) -> Pane {
    let place = Place {
        socket: host.socket.clone(),
        address: address.into(),
    };
    let look = Look {
        theme: Theme {
            fg: Rgb(0, 0, 0),
            bg: Rgb(255, 255, 255),
            cursor: Rgb(0, 0, 0),
            selection_bg: Rgb(200, 200, 200),
            palette16: [Rgb(0, 0, 0); 16],
            minimum_contrast: 1.0,
        },
        clipboard_write: true,
        copy_on_select: false,
        right_to_left: false,
        scroll_speed: 1.0,
    };
    let (wake, woken) = mpsc::channel();
    let wake = Mutex::new(wake);
    let wake = Arc::new(move || {
        wake.lock().unwrap().send(()).ok();
    });
    let terminal = Terminal::new(place, Cores::new(|_| None), look, wake).unwrap();
    terminal.send(Command::Shown(true));
    terminal.send(Command::Fit(fit(100), None));
    Pane { terminal, woken }
}

fn fit(cols: u16) -> Fit {
    Fit {
        cols,
        rows: 30,
        cell: (10.0, 20.0),
        scale: 2.0,
    }
}

impl Pane {
    fn until(&self, seen: impl Fn(&Screen) -> bool) -> Arc<Screen> {
        loop {
            let screen = self.terminal.screen();
            if seen(&screen) {
                return screen;
            }
            self.woken.recv_timeout(WAIT).expect("another screen");
        }
    }

    fn shows(&self, text: &str) -> Arc<Screen> {
        self.until(|screen| first_row(screen) == text)
    }

    fn heard(&self) -> Event {
        loop {
            if let Some(event) = self.terminal.take_events().into_iter().next() {
                return event;
            }
            self.woken.recv_timeout(WAIT).expect("an event");
        }
    }

    fn press(&self, x: f32, mods: Mods) {
        self.terminal.send(Command::Press {
            button: Button::Left,
            clicks: 1,
            at: At { x, y: 5.0 },
            mods,
        });
    }
}

fn first_row(screen: &Screen) -> String {
    let cells = screen.frame.rows.first().map(|row| row.as_slice()).unwrap_or_default();
    let text: String = cells
        .iter()
        .map(|cell| if cell.text.is_empty() { " " } else { &cell.text })
        .collect();
    text.trim_end().into()
}

/// The next frame that is not about how much was read.
fn next(core: &FakeCore) -> (u8, Vec<u8>) {
    loop {
        let (_, kind, payload) = core.received();
        if kind != hc::CREDIT {
            return (kind, payload);
        }
    }
}

fn attached() -> Result<Value, Value> {
    Ok(json!({"channel": 5, "terminal": {"title": "zsh"}}))
}

#[test]
fn a_terminal_attaches_at_the_size_of_its_pane_and_takes_everything_typed_in_order() {
    let host = host("typing", &[], attached);
    let pane = pane(&host);
    let asked = host.asked.recv_timeout(WAIT).unwrap();
    assert_eq!(
        (&asked["terminal"], &asked["cols"], &asked["rows"]),
        (&json!("t7"), &json!(100), &json!(30))
    );
    assert_eq!(asked["display"]["cell"], json!([20, 40]), "programs hear device pixels");
    let core = host.core();
    core.send(5, hc::DATA, b"$ ");
    pane.shows("$");
    assert_eq!(pane.heard(), Event::Title("zsh".into()));

    for command in [
        Command::Key(Key {
            name: "a".into(),
            mods: Mods::default(),
            text: Some("a".into()),
        }),
        Command::Text("你好".into()),
        Command::Paste("b\nc".into()),
        Command::Key(Key::named("enter", Mods::default()).unwrap()),
    ] {
        pane.terminal.send(command);
    }
    for typed in ["a", "你好", "b\rc", "\r"] {
        assert_eq!(next(&core), (hc::DATA, typed.as_bytes().to_vec()));
    }
    drop(pane);
    assert_eq!(next(&core), (hc::CLOSE, vec![]), "a terminal nobody has lets go");
}

#[test]
fn what_is_typed_before_a_terminal_is_attached_reaches_its_program_after() {
    let host = host("early", &[], || {
        std::thread::sleep(Duration::from_millis(200));
        attached()
    });
    let pane = pane(&host);
    for text in ["l", "s", "\r"] {
        pane.terminal.send(Command::Text(text.into()));
    }
    let core = host.core();
    for typed in ["l", "s", "\r"] {
        assert_eq!(next(&core), (hc::DATA, typed.as_bytes().to_vec()));
    }
}

#[test]
fn the_last_picture_stays_in_a_pane_that_slides_until_the_program_has_drawn_for_its_new_size() {
    let host = host("slide", &[], attached);
    let pane = pane(&host);
    let core = host.core();
    core.send(5, hc::DATA, b"before");
    pane.shows("before");
    // It never gets there by itself, so that only the program can end the wait.
    pane.terminal.send(Command::Fit(fit(120), Some(WAIT * 10)));
    assert_eq!(
        next(&core),
        (hc::RESIZE, vec![120, 0, 30, 0]),
        "the program hears it at once"
    );
    core.send(5, hc::DATA, b"\x1b[2J");
    core.send(5, hc::DATA, b"\x1b[Hafter");
    let screen = pane.until(|screen| first_row(screen) != "before");
    assert_eq!((first_row(&screen).as_str(), screen.cols), ("after", 120));
}

#[test]
fn a_selection_is_copied_and_typing_ends_it() {
    let host = host("selection", &[], || Ok(json!({"channel": 5})));
    let pane = pane(&host);
    let core = host.core();
    core.send(5, hc::DATA, b"hello");
    pane.shows("hello");
    pane.terminal.send(Command::SelectAll);
    pane.until(|screen| screen.selected);
    pane.terminal.send(Command::Copy);
    assert_eq!(pane.heard(), Event::Clipboard("hello".into()));
    pane.until(|screen| !screen.selected);
    pane.terminal.send(Command::SelectAll);
    pane.until(|screen| screen.selected);
    pane.terminal.send(Command::Text("x".into()));
    pane.until(|screen| !screen.selected);
}

#[test]
fn a_program_that_takes_a_click_ends_the_selection() {
    let host = host("click", &[], || Ok(json!({"channel": 5})));
    let pane = pane(&host);
    let core = host.core();
    core.send(5, hc::DATA, b"hello\x1b[?1000h\x1b[?1006h");
    pane.until(|screen| screen.mouse);
    pane.terminal.send(Command::SelectAll);
    pane.until(|screen| screen.selected);
    pane.press(15.0, Mods::default());
    assert_eq!(next(&core), (hc::RESIZE, vec![100, 0, 30, 0]));
    assert_eq!(next(&core), (hc::DATA, b"\x1b[<0;2;1M".to_vec()));
    pane.until(|screen| !screen.selected);
}

#[test]
fn command_click_follows_the_link_under_the_pointer() {
    let host = host("link", &[], || Ok(json!({"channel": 5})));
    let pane = pane(&host);
    let core = host.core();
    core.send(5, hc::DATA, b"see https://example.com now");
    pane.shows("see https://example.com now");
    let cmd = Mods {
        cmd: true,
        ..Mods::default()
    };
    pane.terminal.send(Command::Move {
        button: None,
        at: At { x: 65.0, y: 5.0 },
        mods: cmd,
    });
    assert_eq!(pane.until(|screen| !screen.link.is_empty()).link, [(0, 4, 22)]);
    pane.press(65.0, cmd);
    assert_eq!(pane.heard(), Event::Url("https://example.com".into()));
}

#[test]
fn a_path_the_program_marked_or_wrote_is_a_link_though_it_is_not_found_from_here() {
    let cmd = Mods {
        cmd: true,
        ..Mods::default()
    };
    for (name, address, text) in [
        ("marked", "t7", "\x1b]8;;artifacts/a.png\x07See the picture\x1b]8;;\x07"),
        (
            "marked-away",
            "m1/t7",
            "\x1b]8;;artifacts/a.png\x07See the picture\x1b]8;;\x07",
        ),
        ("plain", "t7", "see artifacts/a.png"),
    ] {
        let host = host(name, &[], || Ok(json!({"channel": 5})));
        let pane = pane_at(&host, address);
        let core = host.core();
        core.send(5, hc::DATA, format!("{text}\r\nok").as_bytes());
        pane.until(|screen| !first_row(screen).is_empty());
        pane.terminal.send(Command::Move {
            button: None,
            at: At { x: 65.0, y: 5.0 },
            mods: cmd,
        });
        pane.until(|screen| !screen.link.is_empty());
        pane.press(65.0, cmd);
        assert_eq!(pane.heard(), Event::File(vec!["artifacts/a.png".into()]), "{name}");
    }
}

#[test]
fn a_path_broken_over_lines_on_another_machine_goes_whole_and_by_its_first_line() {
    // Each but the last reaches the right edge of the 100 columns.
    let (start, middle) = (format!("/work/{}", "a".repeat(90)), "b".repeat(96));
    let cmd = Mods {
        cmd: true,
        ..Mods::default()
    };
    for (name, lines, indent) in [
        ("two", vec![start.as_str(), "c/x.md:12"], ""),
        ("two-in", vec![start.as_str(), "c/x.md:12"], "  "),
        ("three", vec![start.as_str(), middle.as_str(), "c/x.md:12"], ""),
        ("three-in", vec![start.as_str(), middle.as_str(), "c/x.md:12"], "  "),
    ] {
        let host = host(name, &[], || Ok(json!({"channel": 5})));
        let pane = pane_at(&host, "m1/t7");
        let core = host.core();
        let text = lines.join(&format!("\r\n{indent}"));
        core.send(5, hc::DATA, format!("{text}\r\nok").as_bytes());
        pane.until(|screen| first_row(screen) == start);
        pane.terminal.send(Command::Move {
            button: None,
            at: At { x: 65.0, y: 5.0 },
            mods: cmd,
        });
        let shown = pane.until(|screen| !screen.link.is_empty());
        assert_eq!(shown.link.len(), lines.len(), "{name}");
        pane.press(65.0, cmd);
        let Event::File(paths) = pane.heard() else {
            panic!("{name}: not a file");
        };
        assert_eq!(paths.first(), Some(&lines.concat()), "{name}");
        assert_eq!(paths.last(), Some(&start), "{name}");
    }
}

#[test]
fn another_window_decides_the_size_until_this_one_is_clicked() {
    let host = host("size", &["size_control"], || {
        Ok(json!({"channel": 5, "size_control": true}))
    });
    let pane = pane(&host);
    let core = host.core();
    core.send(5, SIZE_CONTROL, &[60, 0, 20, 0, 0]);
    let screen = pane.until(|screen| screen.other_size);
    assert_eq!((screen.cols, screen.rows), (60, 20));
    pane.press(5.0, Mods::default());
    assert_eq!(next(&core), (hc::RESIZE, vec![100, 0, 30, 0]));
    core.send(5, SIZE_CONTROL, &[100, 0, 30, 0, 1]);
    assert_eq!(pane.until(|screen| !screen.other_size).cols, 100);
}

#[test]
fn the_last_screen_stays_until_the_core_is_back() {
    let (allow, gate) = mpsc::channel::<()>();
    let gate = Arc::new(Mutex::new(gate));
    let host = host("back", &[], move || {
        gate.lock().unwrap().recv().ok();
        Ok(json!({"channel": 5}))
    });
    allow.send(()).unwrap();
    let pane = pane(&host);
    let core = host.core();
    core.send(5, hc::DATA, b"before");
    assert_eq!(pane.shows("before").status, Status::Live);
    drop(core);
    let screen = pane.until(|screen| screen.status == Status::Reconnecting);
    assert_eq!(first_row(&screen), "before");
    allow.send(()).unwrap();
    let core = host.core();
    core.send(5, hc::DATA, b"after");
    assert_eq!(pane.shows("after").status, Status::Live);
}

#[test]
fn the_screen_of_a_program_that_ended_stays() {
    let host = host("end", &[], || Ok(json!({"channel": 5})));
    let pane = pane(&host);
    let core = host.core();
    core.send(5, hc::DATA, b"bye");
    pane.shows("bye");
    core.send(5, hc::CLOSE, br#"{"reason":"exited"}"#);
    let screen = pane.until(|screen| screen.status == Status::Ended("exited".into()));
    assert_eq!(first_row(&screen), "bye");
}

#[test]
fn a_terminal_the_core_does_not_show_says_why() {
    let host = host("refused", &[], || {
        Err(json!({"code": -32000, "message": "no such terminal", "data": {"kind": "not_found"}}))
    });
    let screen = pane(&host).until(|screen| matches!(screen.status, Status::Refused(_)));
    let Status::Refused(refusal) = &screen.status else {
        unreachable!()
    };
    assert!(
        refusal.why.starts_with("herdr-core does not show this terminal: "),
        "{}",
        refusal.why
    );
    assert!(refusal.why.contains("no such terminal"), "{}", refusal.why);
}
