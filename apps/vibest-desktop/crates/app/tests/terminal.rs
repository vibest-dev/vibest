//! The terminal view attached to a core on the other end of a socket pair: no hc, no real socket path.

#[path = "../../terminal/tests/fake_core/mod.rs"]
mod fake_core;

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use fake_core::FakeCore;
use gpui_kit::base::Root;
use gpui_kit::{
    AppContext, Context, Entity, EntityInputHandler as _, ExternalPaths, FileDropEvent, IntoElement, KeyDownEvent,
    Keystroke, Modifiers, ParentElement, PlatformInput, Render, Styled, TestAppContext, VisualTestContext, Window, div,
    point, px, size,
};
use serde_json::json;
use vibest_desktop::keys::{self, Keys};
use vibest_desktop::settings;
use vibest_desktop::terminal::look::{self, Look, OptionKey};
use vibest_desktop::terminal::{self, TerminalView};
use vibest_terminal::hc;

const CHANNEL: u32 = 7;

struct Pane(Option<Entity<TerminalView>>);

impl Render for Pane {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().size_full().children(self.0.clone())
    }
}

/// Lets the core's threads and the view's clock run until `done`.
fn until(cx: &mut VisualTestContext, done: impl Fn(&mut VisualTestContext) -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !done(cx) {
        assert!(Instant::now() < deadline, "the terminal never got there");
        std::thread::sleep(Duration::from_millis(5));
        cx.executor().advance_clock(Duration::from_millis(50));
        cx.run_until_parked();
    }
}

fn next(core: &FakeCore, wanted: u8) -> Vec<u8> {
    loop {
        let (channel, kind, payload) = core.received();
        assert_eq!(channel, CHANNEL);
        if kind == wanted {
            return payload;
        }
    }
}

/// Whether the terminal's text begins with `text`.
fn shows(view: &Entity<TerminalView>, text: &str, cx: &mut VisualTestContext) -> bool {
    let copied = view.update(cx, |view, cx| {
        view.select_all(cx);
        let copied = view.copy(cx).then(|| cx.read_from_clipboard()).flatten();
        view.clear_selection(cx);
        copied
    });
    let all = copied.and_then(|item| item.text());
    all.is_some_and(|all| all.starts_with(text))
}

/// A window with an attached, focused terminal.
fn attached(cx: &mut TestAppContext) -> (FakeCore, Entity<Pane>, &mut VisualTestContext) {
    cx.executor().allow_parking();
    let (core, fake) = FakeCore::open(&["automatic_input"], |request| {
        assert_eq!(request["method"], "terminal.attach");
        assert_eq!(request["params"]["terminal"], "t1");
        Ok(json!({"channel": CHANNEL, "automatic_input": true, "terminal": {"title": "zsh"}}))
    });
    cx.update(|cx| {
        gpui_kit::init(cx);
        terminal::init(cx);
        keys::install(&Keys::new(), cx);
    });
    let mut pane = None;
    let (_, cx) = cx.add_window_view(|window, cx| {
        let view = cx.new(|cx| TerminalView::attach_with_mode(core, "t1".into(), (80, 24), true, cx));
        view.read(cx).focus_handle().clone().focus(window, cx);
        let root = cx.new(|_| Pane(Some(view)));
        pane = Some(root.clone());
        Root::new(root, window, cx)
    });
    let pane = pane.unwrap();
    let title =
        |cx: &mut VisualTestContext| pane.read_with(cx, |pane, cx| pane.0.as_ref().unwrap().read(cx).title == "zsh");
    until(cx, title);
    (fake, pane, cx)
}

/// Presses a key. True when the terminal leaves it to macOS, which makes its character.
fn left_to_macos(keystroke: &Keystroke, is_held: bool, cx: &mut VisualTestContext) -> bool {
    let event = PlatformInput::KeyDown(KeyDownEvent {
        keystroke: keystroke.clone(),
        is_held,
        prefer_character_input: false,
    });
    cx.update(|window, cx| window.dispatch_event(event, cx).propagate)
}

#[gpui_kit::test]
fn bytes_from_the_core_become_cells_and_keys_go_back(cx: &mut TestAppContext) {
    let (core, pane, cx) = attached(cx);
    let view = pane.read_with(cx, |pane, _| pane.0.clone().unwrap());
    core.send(CHANNEL, hc::DATA, "\x1b[31mhello\x1b[0m 世界".as_bytes());
    until(cx, |cx| shows(&view, "hello 世界", cx));
    assert_eq!(next(&core, hc::CREDIT), 21u32.to_le_bytes());

    for (keys, bytes) in [
        ("x", "x"),
        ("enter", "\r"),
        ("escape", "\x1b"),
        ("tab", "\t"),
        ("shift-tab", "\x1b[Z"),
        ("ctrl-c", "\x03"),
        ("alt-b", "\x1bb"),
        ("alt-left", "\x1bb"),
        ("cmd-left", "\x01"),
        ("cmd-backspace", "\x15"),
        ("ctrl-v", "\x16"),
    ] {
        cx.simulate_keystrokes(keys);
        assert_eq!(String::from_utf8(next(&core, hc::DATA)).unwrap(), bytes, "{keys}");
    }
}

#[gpui_kit::test]
fn macos_makes_the_character_of_a_key_and_holding_it_repeats_that(cx: &mut TestAppContext) {
    let (core, pane, cx) = attached(cx);
    let view = pane.read_with(cx, |pane, _| pane.0.clone().unwrap());
    // What GPUI reports for A with Caps Lock on.
    let a = Keystroke {
        key: "a".into(),
        key_char: Some("a".into()),
        ..Keystroke::default()
    };
    assert!(left_to_macos(&a, false, cx));
    view.update_in(cx, |view, window, cx| view.replace_text_in_range(None, "A", window, cx));
    assert!(!left_to_macos(&a, true, cx));
    assert_eq!(next(&core, hc::DATA), b"A");
    assert_eq!(next(&core, hc::DATA), b"A");

    // A program that asks for every key as a report gets the key.
    core.send(CHANNEL, hc::DATA, b"\x1b[>9uready");
    until(cx, |cx| shows(&view, "ready", cx));
    assert!(!left_to_macos(&a, false, cx));
    assert_eq!(next(&core, hc::DATA), b"\x1b[97u");
}

#[gpui_kit::test]
fn option_is_alt_or_makes_characters_by_the_setting(cx: &mut TestAppContext) {
    let (core, _pane, cx) = attached(cx);
    let pi = Keystroke {
        modifiers: Modifiers::alt(),
        key: "p".into(),
        key_char: Some("π".into()),
    };
    // The keyboard of a test is not a US one.
    for (option_key, makes_characters) in [(OptionKey::On, false), (OptionKey::Off, true), (OptionKey::Auto, true)] {
        let look = Look {
            option_key,
            ..Look::default()
        };
        cx.update(|_, cx| look::set(look, cx));
        assert_eq!(left_to_macos(&pi, false, cx), makes_characters, "{option_key:?}");
        if !makes_characters {
            assert_eq!(next(&core, hc::DATA), b"\x1bp");
        }
    }
}

#[gpui_kit::test]
fn a_shown_terminal_takes_a_new_font_size_at_once(cx: &mut TestAppContext) {
    let (core, _pane, cx) = attached(cx);
    let grid = |core: &FakeCore| {
        let grid = next(core, hc::RESIZE);
        (
            u16::from_le_bytes([grid[0], grid[1]]),
            u16::from_le_bytes([grid[2], grid[3]]),
        )
    };
    cx.simulate_resize(size(px(960.), px(640.)));
    cx.run_until_parked();
    let normal = grid(&core);
    cx.update(|_, cx| settings::change(cx, |settings| settings.terminal_font_size *= 2.));
    cx.run_until_parked();
    let large = grid(&core);
    assert!(
        large.0 <= normal.0 / 2 + 1 && large.1 <= normal.1 / 2 + 1,
        "{normal:?} {large:?}"
    );
}

#[gpui_kit::test]
fn a_file_dropped_right_after_typing_is_pasted(cx: &mut TestAppContext) {
    let (core, _pane, cx) = attached(cx);
    cx.simulate_keystrokes("x");
    assert_eq!(next(&core, hc::DATA), b"x");
    let position = point(px(100.), px(100.));
    let paths = ExternalPaths(vec![PathBuf::from("/tmp/notes.txt")].into());
    cx.simulate_event(FileDropEvent::Entered { position, paths });
    cx.simulate_event(FileDropEvent::Submit { position });
    let pasted = String::from_utf8(next(&core, hc::DATA)).unwrap();
    assert!(pasted.contains("/tmp/notes.txt"), "{pasted:?}");
}

#[gpui_kit::test]
fn a_programs_question_is_answered_apart_from_typing(cx: &mut TestAppContext) {
    let (core, pane, cx) = attached(cx);
    let view = pane.read_with(cx, |pane, _| pane.0.clone().unwrap());
    // A 1x1 kitty image whose program asks whether it arrived.
    core.send(
        CHANNEL,
        hc::DATA,
        concat!(
            "ready\r\n\x1b_Ga=T,f=100,i=7,q=0;",
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
            "\x1b\\"
        )
        .as_bytes(),
    );
    until(cx, |cx| shows(&view, "ready", cx));
    let answer = String::from_utf8(next(&core, hc::AUTOMATIC_INPUT)).unwrap();
    assert!(answer.contains("i=7") && answer.contains("OK"), "{answer:?}");
}

#[gpui_kit::test]
fn a_resized_pane_resizes_the_terminal_and_a_closed_one_detaches(cx: &mut TestAppContext) {
    let (core, pane, cx) = attached(cx);
    let resized = |width: f32, height: f32| {
        cx.simulate_resize(size(px(width), px(height)));
        cx.run_until_parked();
        let grid = next(&core, hc::RESIZE);
        (
            u16::from_le_bytes([grid[0], grid[1]]),
            u16::from_le_bytes([grid[2], grid[3]]),
        )
    };
    let (large, small) = (resized(960., 640.), resized(480., 320.));
    assert!(small.0 < large.0 && small.1 < large.1, "{small:?} {large:?}");

    pane.update(cx, |pane, cx| {
        pane.0 = None;
        cx.notify();
    });
    cx.run_until_parked();
    cx.update(|_, _| {});
    assert!(next(&core, hc::CLOSE).is_empty());
}

#[gpui_kit::test]
fn a_pane_that_goes_while_its_terminal_attaches_leaves_no_viewer(cx: &mut TestAppContext) {
    cx.executor().allow_parking();
    let asked = Arc::new(AtomicBool::new(false));
    let seen = asked.clone();
    let (core, fake) = FakeCore::open(&[], move |_| {
        seen.store(true, Ordering::Relaxed);
        Ok(json!({"channel": CHANNEL}))
    });
    cx.update(|cx| {
        gpui_kit::init(cx);
        terminal::init(cx);
    });
    let (pane, cx) = cx.add_window_view(|_, _| Pane(None));
    pane.update(cx, |pane, cx| {
        let view =
            |cx: &mut Context<TerminalView>| TerminalView::attach_with_mode(core, "t1".into(), (80, 24), true, cx);
        pane.0 = Some(cx.new(view));
        cx.notify();
    });
    while !asked.load(Ordering::Relaxed) {
        assert!(cx.executor().tick(), "the view never asks for its terminal");
    }
    pane.update(cx, |pane, cx| {
        pane.0 = None;
        cx.notify();
    });
    cx.run_until_parked();
    assert!(next(&fake, hc::CLOSE).is_empty());
}

#[gpui_kit::test]
fn the_last_screen_stays_until_the_terminal_is_back(cx: &mut TestAppContext) {
    let (core, pane, cx) = attached(cx);
    let view = pane.read_with(cx, |pane, _| pane.0.clone().unwrap());
    let lost = |cx: &mut VisualTestContext| view.read_with(cx, |view, _| view.lost);
    core.send(CHANNEL, hc::DATA, b"before");
    until(cx, |cx| shows(&view, "before", cx));
    core.send(CHANNEL, hc::CLOSE, br#"{"reason":"server_stop"}"#);
    until(cx, lost);
    drop(core);

    let refusal = json!({"code": -32000, "message": "mini is away", "data": {"kind": "unavailable"}});
    let (away, _fake) = FakeCore::open(&[], move |_| Err(refusal.clone()));
    view.update(cx, |view, cx| view.reattach(away, cx));
    until(cx, lost);
    assert!(shows(&view, "before", cx));

    let (back, fake) = FakeCore::open(&[], |_| Ok(json!({"channel": CHANNEL})));
    view.update(cx, |view, cx| view.reattach(back, cx));
    until(cx, |cx| view.read_with(cx, |view, _| view.is_attached()));
    fake.send(CHANNEL, hc::DATA, b"after");
    until(cx, |cx| shows(&view, "after", cx));
}

#[gpui_kit::test]
fn copying_by_key_ends_the_selection(cx: &mut TestAppContext) {
    let (core, pane, cx) = attached(cx);
    let view = pane.read_with(cx, |pane, _| pane.0.clone().unwrap());
    core.send(CHANNEL, hc::DATA, b"hello");
    until(cx, |cx| shows(&view, "hello", cx));
    cx.simulate_keystrokes("cmd-a cmd-c");
    let copied = cx.read_from_clipboard().and_then(|item| item.text());
    assert_eq!(copied.unwrap().trim_end(), "hello");
    assert!(view.read_with(cx, |view, _| view.selection().is_none()));
}

#[gpui_kit::test]
fn a_persons_keys_type_press_and_select(cx: &mut TestAppContext) {
    let (core, pane, cx) = attached(cx);
    let view = pane.read_with(cx, |pane, _| pane.0.clone().unwrap());
    let person = json!({
        "cmd-l": "send:make\r",
        "cmd-k": "terminal.send-key:ctrl-l",
        "cmd-e": "terminal.select:line",
        "shift-left": "terminal.adjust-selection:left",
        "ctrl-g": "terminal.clear-selection",
    });
    let person: Keys = serde_json::from_value(person).unwrap();
    assert!(cx.update(|_, cx| keys::install(&person, cx)).is_empty());
    cx.simulate_keystrokes("cmd-l cmd-k");
    assert_eq!(next(&core, hc::DATA), b"make\r");
    assert_eq!(next(&core, hc::DATA), b"\x0c");

    core.send(CHANNEL, hc::DATA, b"one two");
    until(cx, |cx| shows(&view, "one two", cx));
    for (keys, copied) in [("cmd-e", "one two"), ("shift-left shift-left shift-left", "two")] {
        cx.simulate_keystrokes(&format!("{keys} cmd-c"));
        let text = cx.read_from_clipboard().and_then(|item| item.text());
        assert_eq!(text.unwrap().trim_end(), copied);
    }
    // Without a selection the key is the program's.
    cx.simulate_keystrokes("cmd-e ctrl-g ctrl-g x");
    assert_eq!(next(&core, hc::DATA), b"\x07");
    assert_eq!(next(&core, hc::DATA), b"x");
}

#[gpui_kit::test]
fn find_opens_over_the_terminal_and_escape_gives_the_keys_back(cx: &mut TestAppContext) {
    let (core, pane, cx) = attached(cx);
    let view = pane.read_with(cx, |pane, _| pane.0.clone().unwrap());
    cx.simulate_keystrokes("cmd-f");
    assert!(cx.debug_bounds("find-bar").is_some());
    assert!(view.update_in(cx, |view, window, _| !view.focus_handle().is_focused(window)));
    cx.simulate_keystrokes("escape");
    assert!(cx.debug_bounds("find-bar").is_none());
    cx.simulate_keystrokes("x");
    assert_eq!(next(&core, hc::DATA), b"x");
}
