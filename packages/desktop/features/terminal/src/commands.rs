//! What a terminal can be told by key, from the menu bar and from the palette. The names, labels and usual keys are those
//! of the present client (apps/vibest-desktop/crates/app/src/keys.rs). Every other key goes to the program.

use rune::{ClipboardContent, Tx};
use vibest_kernel::{App, Args, Builder, Command as Named, Family};
use vibest_terminal::keys::{Key, Mods};
use vibest_terminal::pointer::Scroll;
use vibest_terminal::session::Command;

use crate::{dropped, find, has_keyboard, tell};

const SCROLLS: [(&str, &str, Scroll); 6] = [
    ("top", "Scroll to the top", Scroll::Top),
    ("bottom", "Scroll to the bottom", Scroll::Bottom),
    ("page-up", "Scroll a page up", Scroll::Pages(-1.0)),
    ("page-down", "Scroll a page down", Scroll::Pages(1.0)),
    ("line-up", "Scroll a line up", Scroll::Lines(-1)),
    ("line-down", "Scroll a line down", Scroll::Lines(1)),
];

const WAYS: [(&str, &str); 10] = [
    ("left", "left"),
    ("right", "right"),
    ("up", "up"),
    ("down", "down"),
    ("page_up", "a page up"),
    ("page_down", "a page down"),
    ("home", "to the top"),
    ("end", "to the bottom"),
    ("line_start", "to the start of the line"),
    ("line_end", "to the end of the line"),
];

/// The editing keys of a Mac, as the control characters shells read.
const TEXTS: [(&str, &str, &str); 6] = [
    ("alt-left", "\x1bb", "Back one word"),
    ("alt-right", "\x1bf", "Forward one word"),
    ("alt-backspace", "\x17", "Delete the word before"),
    ("cmd-left", "\x01", "To the start of the line"),
    ("cmd-right", "\x05", "To the end of the line"),
    ("cmd-backspace", "\x15", "Delete to the start of the line"),
];

/// A command of the terminal with the keyboard.
fn named(name: impl Into<String>, label: impl Into<String>, command: Command) -> Named {
    Named::new(name, label, move |app, _| tell(app, command.clone())).when(has_keyboard)
}

pub(crate) fn register(app: &mut Builder) {
    let find = Named::new("terminal.find", "Find in the terminal", find::open);
    let paste = Named::new("terminal.paste", "Paste", |_, tx| tx.read_clipboard(paste));
    let picture = Named::new("terminal.paste-image", "Paste a picture", |_, tx| {
        tx.read_clipboard(paste_picture);
    });
    app.command(find.keys(&["cmd-f"]).when(has_keyboard))
        .command(named("terminal.copy", "Copy", Command::Copy).keys(&["cmd-c"]))
        .command(paste.keys(&["cmd-v"]).when(has_keyboard))
        .command(picture.keys(&["ctrl-v"]).when(has_keyboard))
        .command(named("terminal.select-all", "Select all", Command::SelectAll).keys(&["cmd-a"]))
        .command(named(
            "terminal.clear-selection",
            "Clear the selection",
            Command::ClearSelection,
        ));
    for (to, label, scroll) in SCROLLS {
        app.command(named(format!("terminal.scroll:{to}"), label, Command::Scroll(scroll)));
    }
    for mode in ["cell", "word", "line"] {
        let label = format!("Select the {mode} at the cursor");
        app.command(named(format!("terminal.select:{mode}"), label, Command::SelectAt(mode)));
    }
    for (way, label) in WAYS {
        let name = format!("terminal.adjust-selection:{}", way.replace('_', "-"));
        let label = format!("Extend the selection {label}");
        app.command(named(name, label, Command::MoveSelection(way)));
    }
    for (key, text, label) in TEXTS {
        app.command(named(format!("send:{text}"), label, Command::Text(text.into())).keys(&[key]));
    }
    let family = |name, takes, read| Family { name, takes, read };
    app.family(family("terminal.scroll", &["to", "lines", "pages"], scroll))
        .family(family("terminal.select", &["mode"], |_| None))
        .family(family("terminal.adjust-selection", &["direction"], |_| None))
        .family(family("terminal.send-key", &["keys"], send_key))
        .family(family("send", &["text"], send_text));
}

fn scroll(args: &Args) -> Option<Named> {
    let lines = args.whole("lines").and_then(|lines| isize::try_from(lines).ok());
    let pages = args.number("pages").map(Scroll::Pages);
    let by = lines.map(Scroll::Lines).xor(pages)?;
    Some(named("terminal.scroll", "Scroll", Command::Scroll(by)))
}

fn send_key(args: &Args) -> Option<Named> {
    let written = args.text("keys")?;
    let key = pressed(written)?;
    Some(named(
        "terminal.send-key",
        format!("Press {written}"),
        Command::Key(key),
    ))
}

fn send_text(args: &Args) -> Option<Named> {
    let text = args.text("text")?;
    Some(named("send", format!("Type {text:?}"), Command::Text(text.into())))
}

/// The press of a key as keys.json writes it, such as `ctrl-c` or `cmd--`.
fn pressed(written: &str) -> Option<Key> {
    let (mut mods, mut key) = (Mods::default(), written);
    while let Some((held, rest)) = key.split_once('-').filter(|(_, rest)| !rest.is_empty()) {
        match held {
            "cmd" => mods.cmd = true,
            "ctrl" => mods.ctrl = true,
            "alt" => mods.alt = true,
            "shift" => mods.shift = true,
            _ => return None,
        }
        key = rest;
    }
    Key::named(key, mods)
}

/// Pastes files as their paths, text, or an image, whichever the clipboard has first.
fn paste(app: &mut App, clipboard: &ClipboardContent, _: &mut Tx) {
    let command = if !clipboard.files().is_empty() {
        dropped(clipboard.files())
    } else if !clipboard.text().is_empty() {
        Command::Paste(clipboard.text().to_owned())
    } else if let Some(image) = clipboard.image() {
        Command::PasteImage(Some(image.png().to_vec()))
    } else {
        return;
    };
    tell(app, command);
}

fn paste_picture(app: &mut App, clipboard: &ClipboardContent, _: &mut Tx) {
    let png = clipboard.image().map(|image| image.png().to_vec());
    tell(app, Command::PasteImage(png));
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn keys_json_names_what_a_terminal_can_be_told() {
        let app = App::new(&[crate::register]);
        let named = |entry| app.command_of(&entry).map(|command| command.unwrap().name);
        for (entry, name) in [
            (json!("terminal.scroll:page-up"), "terminal.scroll:page-up"),
            (
                json!({"command": "terminal.scroll", "args": {"lines": -5}}),
                "terminal.scroll",
            ),
            (
                json!("terminal.adjust-selection:line-end"),
                "terminal.adjust-selection:line-end",
            ),
            (json!("terminal.send-key:ctrl-shift-up"), "terminal.send-key"),
            (json!("send:\u{1b}b"), "send:\u{1b}b"),
            (json!("send:git status\r"), "send"),
        ] {
            assert_eq!(named(entry).unwrap(), name);
        }
        assert!(named(json!("terminal.send-key:hyper-x")).is_err());
        assert!(named(json!("terminal.select:page")).is_err());
    }

    #[test]
    fn a_key_is_pressed_as_it_is_written() {
        let key = pressed("ctrl--").unwrap();
        assert_eq!((key.name.as_str(), key.mods.ctrl, key.text), ("-", true, None));
        assert_eq!(pressed("shift-a").unwrap().text.unwrap(), "A");
        assert_eq!(pressed("nokey"), None);
    }
}
