//! Headless `Runtime` helper for tests: clicks by key, types, composes with an input method,
//! advances the clock, and queries shown text, elements, keyboard focus and the next wake.

use std::ops::{Deref, DerefMut};
use std::time::{Duration, SystemTime};

use rune::text::TextSystem;
use rune::{Cx, El, ElementInfo, Env, Ime, Key, KeyEvent, Keymap, Mods, Runtime, Tx};

const FRAME_DT: f64 = 1.0 / 60.0;

pub struct Window<S: 'static> {
    rt: Runtime<S>,
}

impl<S: 'static> Deref for Window<S> {
    type Target = Runtime<S>;

    fn deref(&self) -> &Self::Target {
        &self.rt
    }
}

impl<S: 'static> DerefMut for Window<S> {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.rt
    }
}

impl<S: 'static> Window<S> {
    pub fn new(state: S, view: fn(&S, &mut Cx<S>) -> El, size: (f32, f32)) -> Self {
        Self {
            rt: Runtime::new(state, view, size, Env::new(true, 1.0)),
        }
    }

    pub fn with_text(state: S, view: fn(&S, &mut Cx<S>) -> El, size: (f32, f32), text: TextSystem) -> Self {
        Self {
            rt: Runtime::with_text(state, view, size, Env::new(true, 1.0), text),
        }
    }

    pub fn with_keymap(mut self, keymap: Keymap) -> Self {
        self.rt.set_keymap(keymap);
        self
    }

    pub fn with_poll(mut self, poll: fn(&mut S, f64, &mut Tx) -> bool) -> Self {
        self.rt.poll = Some(poll);
        self
    }

    pub fn with_on_key(mut self, on_key: fn(&mut S, &KeyEvent, &mut Tx) -> bool) -> Self {
        self.rt.on_key = Some(on_key);
        self
    }

    pub fn with_wall_time(mut self, at: SystemTime) -> Self {
        self.rt.set_wall_time(at);
        self
    }

    #[track_caller]
    pub fn click(&mut self, key: &str) {
        self.rt.click(key);
    }

    pub fn press(&mut self, key: Key) {
        self.press_with(key, Mods::NONE);
    }

    pub fn press_with(&mut self, key: Key, mods: Mods) {
        self.rt.key(KeyEvent { key, mods });
        self.rt.step_headless(0.0);
    }

    pub fn type_text(&mut self, text: &str) {
        for ch in text.chars() {
            self.rt.key(KeyEvent {
                key: Key::Text(ch.to_string()),
                mods: Mods::NONE,
            });
            self.rt.step_headless(0.0);
        }
    }

    pub fn ime_preedit(&mut self, text: &str) {
        let end = text.len();
        self.rt.ime(Ime::Preedit(text.to_owned(), Some((end, end)), Vec::new()));
        self.rt.step_headless(0.0);
    }

    pub fn ime_commit(&mut self, text: &str) {
        self.rt.ime(Ime::Commit(text.to_owned()));
        self.rt.step_headless(0.0);
    }

    /// Advances the clock by `secs` seconds without GPU rasterization. Returns `true` when the
    /// frame changed state, layout or visuals, or requested another immediate frame.
    pub fn advance(&mut self, secs: f64) -> bool {
        self.rt.step_headless(secs)
    }

    pub fn settle(&mut self) {
        self.rt.step_headless(0.0);
        self.rt.settle_all();
        self.rt.step_headless(FRAME_DT);
    }

    pub fn element(&self, key: &str) -> Option<ElementInfo> {
        self.rt
            .elements()
            .into_iter()
            .find(|el| !el.exiting && el.key.as_deref() == Some(key))
    }

    pub fn has_element(&self, key: &str) -> bool {
        self.element(key).is_some()
    }

    pub fn has_text(&self, needle: &str) -> bool {
        self.rt
            .elements()
            .into_iter()
            .any(|el| !el.exiting && el.text.as_deref().is_some_and(|text| text.contains(needle)))
    }

    pub fn focused(&self) -> Option<ElementInfo> {
        self.rt.elements().into_iter().find(|el| !el.exiting && el.focused)
    }

    pub fn has_focus(&self, key: &str) -> bool {
        let Some(focused) = self.focused() else {
            return false;
        };
        if focused.key.as_deref() == Some(key) {
            return true;
        }
        let Some(target) = self.element(key) else {
            return false;
        };
        focused.path == target.path
            || focused
                .path
                .strip_prefix(&target.path)
                .is_some_and(|rest| rest.starts_with('/'))
    }

    pub fn next_wake(&self) -> Option<Duration> {
        self.rt.next_wake()
    }

    pub fn wake_deadline(&self) -> Option<f64> {
        self.rt.wake_deadline()
    }
}
