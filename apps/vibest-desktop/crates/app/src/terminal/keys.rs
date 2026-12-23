//! The terminal's own keys, as in herdr-app on a Mac. Every other key goes to the program.

use gpui_kit::{Action, App, KeyBinding, NoAction, actions};

actions!(terminal, [Find, SelectAll, Copy, Paste, PasteImage]);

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
        // The window moves its focus with these; here they belong to the program.
        KeyBinding::new("tab", NoAction, here),
        KeyBinding::new("shift-tab", NoAction, here),
    ]);
}
