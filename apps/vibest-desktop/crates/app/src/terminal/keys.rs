//! What the terminal can be told to do; crate::keys names it and gives it its keys. Every other key goes to the program.

pub use gpui_kit::base::input::{Copy, Paste, SelectAll};
use gpui_kit::{Action, App, KeyBinding, NoAction, SharedString, actions};

use super::look::{self, OptionKey};
use super::view::ScrollTarget;

actions!(terminal, [ClearSelection, Find, PasteImage]);

/// Types text into the terminal.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = terminal, no_json)]
pub struct Send(pub SharedString);

/// Presses a key in the terminal, written as in keys.json.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = terminal, no_json)]
pub struct SendKey(pub SharedString);

#[derive(Clone, PartialEq, Action)]
#[action(namespace = terminal, no_json)]
pub struct Scroll(pub ScrollTarget);

/// Selects the "cell", the "word" or the "line" at the cursor.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = terminal, no_json)]
pub struct Select(pub &'static str);

/// Moves the end of the selection, by the names of [`super::vt::Vt::adjust_selection`].
#[derive(Clone, PartialEq, Action)]
#[action(namespace = terminal, no_json)]
pub struct Extend(pub &'static str);

pub const CONTEXT: &str = "Terminal";

/// The window moves its focus with these keys, and a dialog confirms or closes; here they belong to the program.
pub fn bind(cx: &mut App) {
    let keys = ["tab", "shift-tab", "enter", "escape"];
    cx.bind_keys(keys.map(|key| KeyBinding::new(key, NoAction, Some(CONTEXT))));
}

/// Whether the Option key that is held is Alt for the programs. Asked while a key press is handled.
pub fn option_is_alt(cx: &App) -> bool {
    match look::get().option_key {
        OptionKey::On => true,
        OptionKey::Off => false,
        OptionKey::Auto => US_KEYBOARDS.contains(&cx.keyboard_layout().id()),
        OptionKey::Left => held(LEFT_OPTION),
        OptionKey::Right => held(RIGHT_OPTION),
    }
}

const US_KEYBOARDS: [&str; 4] = [
    "com.apple.keylayout.US",
    "com.apple.keylayout.USInternational",
    "com.apple.keylayout.ABC",
    "com.apple.keylayout.ABC-India",
];

/// NX_DEVICELALTKEYMASK and NX_DEVICERALTKEYMASK of IOLLEvent.h.
const LEFT_OPTION: usize = 0x20;
const RIGHT_OPTION: usize = 0x40;

fn held(option: usize) -> bool {
    #[cfg(target_os = "macos")]
    let flags = objc2::MainThreadMarker::new()
        .and_then(|main| objc2_app_kit::NSApplication::sharedApplication(main).currentEvent())
        .map_or(0, |event| event.modifierFlags().bits());
    #[cfg(not(target_os = "macos"))]
    let flags = 0;
    flags & option != 0
}
