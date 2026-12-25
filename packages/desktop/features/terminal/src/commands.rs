//! What a terminal can be told by key, from the menu bar and from the palette. The names, labels and keys are those of the
//! present client (apps/vibest-desktop/crates/app/src/keys.rs). Every other key goes to the program.

use rune::{ClipboardContent, Tx};
use vibest_kernel::{App, Builder, Command as Named};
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

/// The editing keys of a Mac, as the control characters shells read.
const TEXTS: [(&str, &str, &str); 6] = [
    ("alt+left", "\x1bb", "Back one word"),
    ("alt+right", "\x1bf", "Forward one word"),
    ("alt+backspace", "\x17", "Delete the word before"),
    ("cmd+left", "\x01", "To the start of the line"),
    ("cmd+right", "\x05", "To the end of the line"),
    ("cmd+backspace", "\x15", "Delete to the start of the line"),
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
    app.command(find.when(has_keyboard))
        .command(named("terminal.copy", "Copy", Command::Copy).keys(&["cmd+c"]))
        .command(paste.keys(&["cmd+v"]).when(has_keyboard))
        .command(picture.keys(&["ctrl+v"]).when(has_keyboard))
        .command(named("terminal.select-all", "Select all", Command::SelectAll).keys(&["cmd+a"]))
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
    for (key, text, label) in TEXTS {
        app.command(named(format!("send:{text}"), label, Command::Text(text.into())).keys(&[key]));
    }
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
