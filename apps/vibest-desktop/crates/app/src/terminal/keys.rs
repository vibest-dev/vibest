//! The terminal's own keys, as in herdr-app on a Mac. Every other key goes to the program.

pub use gpui_kit::base::input::{Copy, Paste, SelectAll};
use gpui_kit::{Action, App, KeyBinding, NoAction, actions};

use super::look::{self, OptionKey};

actions!(terminal, [Find, PasteImage]);

/// Types text into the terminal: a Mac editing key as the control characters shells read.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = terminal, no_json)]
pub struct Send(pub &'static str);

pub const CONTEXT: &str = "Terminal";

pub fn bind(cx: &mut App) {
    let here = Some(CONTEXT);
    cx.bind_keys([
        KeyBinding::new("cmd-f", Find, here),
        KeyBinding::new("cmd-a", SelectAll, here),
        KeyBinding::new("cmd-c", Copy, here),
        KeyBinding::new("cmd-v", Paste, here),
        KeyBinding::new("ctrl-v", PasteImage, here),
        KeyBinding::new("alt-left", Send("\x1bb"), here),
        KeyBinding::new("alt-right", Send("\x1bf"), here),
        KeyBinding::new("alt-backspace", Send("\x17"), here),
        KeyBinding::new("cmd-left", Send("\x01"), here),
        KeyBinding::new("cmd-right", Send("\x05"), here),
        KeyBinding::new("cmd-backspace", Send("\x15"), here),
        // The window moves its focus with these, and a dialog confirms or closes; here they belong to the program.
        KeyBinding::new("tab", NoAction, here),
        KeyBinding::new("shift-tab", NoAction, here),
        KeyBinding::new("enter", NoAction, here),
        KeyBinding::new("escape", NoAction, here),
    ]);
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
