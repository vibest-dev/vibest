//! A person types into a window with one terminal, and the core gets what they typed.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "the test is the other end of the socket"
)]

#[path = "../../../crates/terminal/tests/fake_core/mod.rs"]
mod fake_core;

use std::os::unix::net::UnixListener;
use std::sync::{Arc, mpsc};
use std::time::Duration;

use fake_core::FakeCore;
use rune::{
    AppSpec, Cx, El, Env, Ime, Key, KeyEvent, KeyPlatform, Mods, OptionAsAlt, PhysicalInput, PhysicalKeyCode, Runtime,
};
use serde_json::json;
use vibest_feature_terminal::{Settings, key, on_ime, on_window_focus, open, ready, register, set, view};
use vibest_kernel::App;
use vibest_terminal::cores::Cores;
use vibest_terminal::hc;
use vibest_terminal::place::Place;
use vibest_terminal::session::Terminal;
use vibest_ui::theme::DARK;

const SIZE: (f32, f32) = (400.0, 300.0);
const WAIT: Duration = Duration::from_secs(10);

fn page(app: &App, cx: &mut Cx<App>) -> El {
    app.listen(view(app, cx, "t7", SIZE))
}

struct Window {
    runtime: Runtime<App>,
    core: FakeCore,
    clock: f64,
}

impl Window {
    /// A window on a Mac, whose terminal is attached and has the keyboard.
    fn open(settings: Settings) -> Self {
        let socket = std::env::temp_dir().join(format!("vibest-{}-window.sock", std::process::id()));
        std::fs::remove_file(&socket).ok();
        let listener = UnixListener::bind(&socket).unwrap();
        let (connected, cores) = mpsc::channel();
        std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            connected
                .send(FakeCore::serve(stream, &[], |_| Ok(json!({"channel": 5}))))
                .ok();
        });

        let place = Place {
            socket: socket.clone(),
            address: "t7".into(),
        };
        let (wake, woken) = mpsc::sync_channel(1);
        let wake = Arc::new(move || {
            wake.try_send(()).ok();
        });
        let terminal = Terminal::new(place, Cores::new(|_| None), settings.look(&DARK), wake).unwrap();
        let mut app = App::new(&[vibest_ui::register, register]);
        set(&mut app, settings);
        open(&mut app, "t7", terminal);
        let keymap = app.keymap();
        let spec = AppSpec {
            poll: Some(App::poll),
            ..AppSpec::without_init("typing", SIZE, page)
        };
        let mut runtime = rune::App::new_with(spec, move || app)
            .keymap(keymap)
            .on_ime(on_ime)
            .on_focus(on_window_focus)
            .headless_runtime(SIZE, Env::new(true, 2.0));
        runtime.set_key_platform(KeyPlatform::Mac);
        runtime.frame(0.0);
        let core = cores.recv_timeout(WAIT).expect("a connection");
        core.send(5, hc::DATA, b"$ ");
        std::fs::remove_file(&socket).ok();
        let mut window = Self {
            runtime,
            core,
            clock: 0.0,
        };
        while !ready(&window.runtime.state) {
            woken.recv_timeout(WAIT).expect("a screen");
            window.frame();
        }
        window.runtime.click(&key("t7"));
        window.frame();
        window
    }

    fn frame(&mut self) {
        self.clock += 0.016;
        self.runtime.frame(self.clock);
    }

    fn press(&mut self, key: Key, mods: Mods, physical: PhysicalKeyCode, base: Option<char>) {
        self.runtime.key_with(KeyEvent { key, mods }, physical, base);
        self.frame();
    }

    /// Presses or lets go of an Option key.
    fn hold(&mut self, key: PhysicalKeyCode, pressed: bool) {
        self.runtime.physical_input(PhysicalInput::Key {
            key,
            mods: Mods::ALT,
            pressed,
            repeat: false,
            text: None,
            consumed_mods: Mods::NONE,
        });
        self.frame();
    }

    fn compose(&mut self, ime: Ime) {
        self.runtime.ime(ime);
        self.frame();
    }

    /// What the program reads next.
    fn typed(&self) -> String {
        loop {
            let (_, kind, bytes) = self.core.received();
            if kind == hc::DATA {
                return String::from_utf8(bytes).unwrap();
            }
        }
    }
}

#[test]
fn what_a_person_types_and_composes_reaches_the_program() {
    let mut window = Window::open(Settings {
        option_as_alt: OptionAsAlt::None,
        ..Settings::default()
    });
    window.press(Key::Text("a".into()), Mods::NONE, PhysicalKeyCode::KeyA, Some('a'));
    assert_eq!(window.typed(), "a");
    // On a German keyboard.
    window.press(Key::Text("@".into()), Mods::ALT, PhysicalKeyCode::KeyL, Some('l'));
    assert_eq!(window.typed(), "@");

    window.compose(Ime::Preedit("ni hao".into(), Some((6, 6)), vec![]));
    assert!(window.runtime.ime_area().is_some(), "the candidates have a place");
    window.compose(Ime::Preedit(String::new(), None, vec![]));
    window.compose(Ime::Commit("你好".into()));
    assert_eq!(window.typed(), "你好", "nothing of the composition itself");

    let settings = Settings {
        option_as_alt: OptionAsAlt::Both,
        ..Settings::default()
    };
    set(&mut window.runtime.state, settings);
    window.runtime.invalidate();
    window.frame();
    assert_eq!(window.runtime.ime_option_as_alt(), OptionAsAlt::Both);
    window.press(Key::Text("l".into()), Mods::ALT, PhysicalKeyCode::KeyL, Some('l'));
    assert_eq!(window.typed(), "\x1bl");
    window.press(Key::Enter, Mods::NONE, PhysicalKeyCode::Enter, None);
    assert_eq!(window.typed(), "\r");

    let settings = Settings {
        option_as_alt: OptionAsAlt::Left,
        ..Settings::default()
    };
    set(&mut window.runtime.state, settings);
    window.hold(PhysicalKeyCode::AltLeft, true);
    window.press(Key::Text("l".into()), Mods::ALT, PhysicalKeyCode::KeyL, Some('l'));
    assert_eq!(window.typed(), "\x1bl");
    window.hold(PhysicalKeyCode::AltLeft, false);
    window.hold(PhysicalKeyCode::AltRight, true);
    window.press(Key::Text("@".into()), Mods::ALT, PhysicalKeyCode::KeyL, Some('l'));
    assert_eq!(window.typed(), "@");
}
