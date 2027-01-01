//! Headless desktop client helper built on `vibest_kernel::testing::Window` and `FakeVibestd`,
//! running the full desktop app against the state fixtures used by `scripts/play.sh`.

use std::ops::{Deref, DerefMut};
use std::path::Path;
use std::sync::Arc;
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

use rune::text::TextSystem;
use rune::{AppSpec, PowerEvent, Tx};
use serde_json::{Value, json};
use vibest_client::fake::FakeVibestd;
use vibest_client::saved;
use vibest_client::start::{played_value, read_fixture};
use vibest_client::store::STORE;
use vibest_feature_terminal as terminal;
use vibest_kernel::App;
use vibest_kernel::testing::Window;
use vibest_state::watch::{List, reading, why_unread};

use crate::{fonts, shell};

const WAIT_TIMEOUT: Duration = Duration::from_secs(5);
const WAIT_POLL: Duration = Duration::from_millis(20);

pub struct Client {
    window: Option<Window<App>>,
    on_power: Option<fn(&mut App, PowerEvent, &mut Tx)>,
    vibestd: FakeVibestd,
    woken: Receiver<()>,
}

impl Deref for Client {
    type Target = Window<App>;

    fn deref(&self) -> &Self::Target {
        self.window.as_ref().expect("window lives until drop")
    }
}

impl DerefMut for Client {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.window.as_mut().expect("window lives until drop")
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        self.window.take();
        self.vibestd.hang_up();
    }
}

impl Client {
    pub fn open(fixture: &str) -> Self {
        Self::open_with(fixture, json!({}))
    }

    pub fn open_script(script: &str) -> Self {
        let data = read_json(script);
        let fixture = data["fixture"]
            .as_str()
            .unwrap_or_else(|| panic!("script {script} has no fixture"))
            .to_owned();
        Self::open_with(&fixture, data)
    }

    pub fn open_with(fixture: &str, overrides: Value) -> Self {
        let mut data = read_json(fixture);
        merge_fixture(&mut data, overrides);

        let (wake, woken) = mpsc::sync_channel(1);
        let wake = Arc::new(move || {
            wake.try_send(()).ok();
        });
        let (started, vibestd) =
            played_value(data, wake.clone()).unwrap_or_else(|error| panic!("start fixture {fixture}: {error}"));

        let spec = AppSpec::without_init("Vibest", saved::FIRST, crate::view);
        let opened = shell::open(rune::App::new(spec), started);
        let on_power = opened.on_power;
        let mut app = *opened.into_parts(None).1;
        app.start(wake);
        let keymap = app.keymap();
        let text = TextSystem::new(fonts::FACES, fonts::FAMILIES);
        let mut window = Window::with_text(app, crate::view, saved::FIRST, text)
            .with_keymap(keymap)
            .with_poll(shell::poll)
            .with_on_key(shell::on_key);
        window.set_tab_visits_controls(true);
        window.set_reveal_fps(30.0);
        window.hooks.on_ime = Some(terminal::on_ime);
        window.hooks.on_focus = Some(shell::on_focus);

        let mut client = Self {
            window: Some(window),
            on_power,
            vibestd,
            woken,
        };
        client.wait_until(Self::initial_loaded);
        client
    }

    fn initial_loaded(&self) -> bool {
        let store = &self.state[&STORE];
        let state = &store.snapshot().state;
        let is_here = |on: &&str| state.local_environment_id.as_deref() == Some(*on);
        let mut unread = reading(state, &List::Earlier).filter(is_here);
        let has_read = unread.all(|on| why_unread(state, on, List::Sessions).is_some());
        state.local_environment_id.is_some() && !store.groups().is_empty() && state.note.is_empty() && has_read
    }

    /// Pumps frames as background work wakes the window until `done` returns `true`, then settles
    /// layout and transitions.
    #[track_caller]
    pub fn wait_until(&mut self, mut done: impl FnMut(&Self) -> bool) {
        let deadline = Instant::now() + WAIT_TIMEOUT;
        self.advance(0.0);
        while !done(self) {
            let remaining = deadline.saturating_duration_since(Instant::now());
            assert!(!remaining.is_zero(), "timed out waiting for client state");
            self.woken.recv_timeout(remaining.min(WAIT_POLL)).ok();
            self.advance(0.0);
        }
        self.settle();
    }

    /// JSON bodies of recorded requests to a route such as `"POST /api/session/<id>/send"`.
    pub fn request_bodies(&self, route: &str) -> Vec<Option<Value>> {
        self.vibestd
            .asked(route)
            .into_iter()
            .map(|request| request.body)
            .collect()
    }

    /// Replaces the answer returned for a route on subsequent calls.
    pub fn set_answer(&self, route: &str, value: Value) {
        self.vibestd.data().answers.insert(route.into(), value);
    }

    /// Emits events onto the open event stream.
    pub fn say(&self, events: &[Value]) {
        self.vibestd.say(events);
    }

    /// Emits one event onto an open session event stream such as `"GET /api/event?sessionId=<id>"`.
    pub fn stream(&self, route: &str, event: &Value) {
        self.vibestd.stream(route, event);
    }

    /// Delivers a system power/lock event through the window's `App::on_power` hook.
    pub fn power(&mut self, event: PowerEvent) {
        if let Some(hook) = self.on_power {
            self.update(|app, tx| hook(app, event, tx));
        }
        self.advance(0.0);
    }
}

fn read_json(relative: &str) -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(relative);
    read_fixture(&path).unwrap_or_else(|error| panic!("read {relative}: {error}"))
}

fn merge_fixture(base: &mut Value, overrides: Value) {
    let (Some(base), Some(extra)) = (base.as_object_mut(), overrides.as_object()) else {
        return;
    };
    for key in ["answers", "after"] {
        let Some(add) = extra.get(key).and_then(Value::as_object) else {
            continue;
        };
        let target = base.entry(key).or_insert_with(|| json!({}));
        if let Some(target) = target.as_object_mut() {
            for (k, v) in add {
                target.insert(k.clone(), v.clone());
            }
        }
    }
    if let Some(programs) = extra.get("programs").filter(|value| value.is_array()) {
        base.insert("programs".into(), programs.clone());
    }
}
