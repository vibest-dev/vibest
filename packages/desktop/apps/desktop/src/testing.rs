//! Headless desktop client helper built on `vibest_kernel::testing::Window` and `FakeVibestd`,
//! running the full desktop app against the state fixtures used by `scripts/play.sh`.

use std::ops::{Deref, DerefMut};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use rune::text::TextSystem;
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

#[derive(Default)]
struct WakeSignal {
    woken: Mutex<bool>,
    cond: Condvar,
}

impl WakeSignal {
    fn wake(&self) {
        let mut woken = self.woken.lock().unwrap_or_else(|e| e.into_inner());
        *woken = true;
        self.cond.notify_all();
    }

    fn wait_timeout(&self, timeout: Duration) {
        let mut woken = self.woken.lock().unwrap_or_else(|e| e.into_inner());
        if *woken {
            *woken = false;
            return;
        }
        let (mut woken, _) = self
            .cond
            .wait_timeout(woken, timeout)
            .unwrap_or_else(|e| e.into_inner());
        *woken = false;
    }
}

pub struct Client {
    window: Option<Window<App>>,
    vibestd: FakeVibestd,
    wake: Arc<WakeSignal>,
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

    pub fn open_with(fixture: &str, overrides: Value) -> Self {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(fixture);
        let mut data = read_fixture(&path).unwrap_or_else(|error| panic!("read fixture {fixture}: {error}"));
        merge_fixture(&mut data, overrides);

        let signal = Arc::new(WakeSignal::default());
        let wake_store = {
            let signal = signal.clone();
            Arc::new(move || signal.wake())
        };
        let wake_app = wake_store.clone();
        let (started, vibestd) =
            played_value(data, wake_store).unwrap_or_else(|error| panic!("start fixture {fixture}: {error}"));

        let mut app = shell::build(started);
        app.start(wake_app);
        let keymap = app.keymap();
        let text = TextSystem::new(fonts::FACES, fonts::FAMILIES);
        let mut window = Window::with_text(app, crate::view, saved::FIRST, text)
            .with_keymap(keymap)
            .with_poll(App::poll)
            .with_on_key(shell::on_key);
        window.set_tab_visits_controls(true);
        window.set_reveal_fps(30.0);
        window.hooks.on_ime = Some(terminal::on_ime);
        window.hooks.on_focus = Some(shell::on_focus);

        let mut client = Self {
            window: Some(window),
            vibestd,
            wake: signal,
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
            self.wake.wait_timeout(remaining.min(WAIT_POLL));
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
}

fn merge_fixture(base: &mut Value, overrides: Value) {
    let Some(extra) = overrides.as_object() else {
        return;
    };
    let Some(base) = base.as_object_mut() else {
        return;
    };
    for (key, value) in extra {
        match key.as_str() {
            "settings" | "answers" | "after" | "terminals" => {
                if let Some(add) = value.as_object() {
                    let entry = base.entry(key.clone()).or_insert_with(|| json!({}));
                    if let Some(target) = entry.as_object_mut() {
                        for (k, v) in add {
                            target.insert(k.clone(), v.clone());
                        }
                    }
                }
            }
            "programs" | "core" => {
                if let Some(add) = value.as_array() {
                    let entry = base.entry(key.clone()).or_insert_with(|| json!([]));
                    if let Some(target) = entry.as_array_mut() {
                        if key == "programs" {
                            let mut combined = add.clone();
                            combined.extend(target.iter().cloned());
                            *target = combined;
                        } else {
                            target.extend(add.iter().cloned());
                        }
                    }
                }
            }
            _ => {
                base.insert(key.clone(), value.clone());
            }
        }
    }
}
