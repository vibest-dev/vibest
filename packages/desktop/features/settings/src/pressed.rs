//! From OpenCode, packages/desktop/features/settings/src/pages/shortcuts.rs at 43d7c61db (MIT); changed: only its
//! `chord_of`, and the answer is a key of keys.json.

use rune::{Chord, ChordKey, ChordMod, Key, KeyEvent, KeyPlatform, Tx};
use vibest_kernel::keys::written;

/// The key that was pressed, as keys.json has it. None for one that types, which no command can have.
pub fn pressed(event: &KeyEvent, tx: &Tx) -> Option<String> {
    let chord = chord_of(event, tx)?;
    let types = ![ChordMod::Super, ChordMod::Ctrl, ChordMod::Alt]
        .into_iter()
        .any(|held| chord.has(held));
    if types && !matches!(chord.key(), ChordKey::Function(_)) {
        return None;
    }
    // Rune puts a plus between them, keys.json a minus, which can be the key itself.
    let text = chord.to_string();
    written(&text).or_else(|| written(&text.replace('+', "-")))
}

fn chord_of(ev: &KeyEvent, tx: &Tx) -> Option<Chord> {
    let mac = KeyPlatform::current() == KeyPlatform::Mac;
    let key = match &ev.key {
        Key::Command(c) => ChordKey::Char(*c),
        Key::Text(t) => {
            let mut chars = t.chars();
            let c = chars.next().filter(|_| chars.next().is_none())?;
            let c = if c == ' ' || (c.is_control() && tx.key_base() == Some(' ')) {
                ' '
            } else {
                tx.key_base()
                    .filter(|b| b.is_ascii() && !b.is_whitespace())
                    .or_else(|| rune::fold_ctrl_char(ev))
                    .unwrap_or(c)
            };
            ChordKey::Char(c.to_ascii_lowercase())
        }
        Key::Enter => ChordKey::Enter,
        Key::Tab => ChordKey::Tab,
        Key::Backspace => ChordKey::Backspace,
        Key::Delete => ChordKey::Delete,
        Key::Insert => ChordKey::Insert,
        Key::Home => ChordKey::Home,
        Key::End => ChordKey::End,
        Key::PageUp => ChordKey::PageUp,
        Key::PageDown => ChordKey::PageDown,
        Key::Left => ChordKey::Left,
        Key::Right => ChordKey::Right,
        Key::Up => ChordKey::Up,
        Key::Down => ChordKey::Down,
        Key::Function(n) => ChordKey::Function(*n),
        _ => return None,
    };
    let m = ev.mods;
    let held = [
        (ChordMod::Super, m.logo || (mac && m.cmd)),
        (ChordMod::Ctrl, m.ctrl || (!mac && m.cmd)),
        (ChordMod::Alt, m.alt),
        (ChordMod::Shift, m.shift),
    ];
    let held = held.into_iter().filter(|(_, is_held)| *is_held);
    Some(held.fold(Chord::new(key), |chord, (held, _)| chord.with(held)))
}
