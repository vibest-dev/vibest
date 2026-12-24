// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/input.rs), MIT.
// Changed by vibest: a key becomes the word our engine has for it, and Option is Alt on the sides the person says.
//! What a person types, as a terminal hears it.

use rune::{Ime, Key, KeyEvent, KeyPlatform, Mods, OptionAsAlt, PhysicalInput, PhysicalKeyCode};
use vibest_terminal::keys;
use vibest_terminal::pointer::Scroll;
use vibest_terminal::session::Command;

pub(crate) fn mods(mods: Mods, platform: KeyPlatform) -> keys::Mods {
    let mac = platform == KeyPlatform::Mac;
    keys::Mods {
        shift: mods.shift,
        alt: mods.alt,
        ctrl: mods.ctrl || (!mac && mods.cmd && !mods.logo),
        cmd: mods.logo || (mac && mods.cmd),
    }
}

/// The Option keys that are down: the left and the right one.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Held {
    left: bool,
    right: bool,
}

impl Held {
    pub fn hear(&mut self, input: &PhysicalInput) {
        match input {
            PhysicalInput::Key {
                key: PhysicalKeyCode::AltLeft,
                pressed,
                ..
            } => self.left = *pressed,
            PhysicalInput::Key {
                key: PhysicalKeyCode::AltRight,
                pressed,
                ..
            } => self.right = *pressed,
            PhysicalInput::FocusLost => *self = Self::default(),
            _ => {}
        }
    }

    /// Whether Option is Alt now, and not the key for the layout's other characters.
    pub fn is_alt(self, setting: OptionAsAlt, platform: KeyPlatform) -> bool {
        match setting {
            _ if platform != KeyPlatform::Mac => true,
            OptionAsAlt::None => false,
            OptionAsAlt::Left => self.left,
            OptionAsAlt::Right => self.right,
            OptionAsAlt::Both => true,
        }
    }
}

/// What a key says to the terminal. `base` is the character the key types with no modifier held.
pub(crate) fn command(event: &KeyEvent, base: Option<char>, alt: bool, platform: KeyPlatform) -> Option<Command> {
    let mods = mods(event.mods, platform);
    let named = |name: &str, text: Option<&str>| {
        Some(Command::Key(keys::Key {
            name: name.to_owned(),
            mods,
            text: text.map(str::to_owned),
        }))
    };
    match &event.key {
        // A character the layout makes with Option.
        Key::Text(text) if mods.alt && !alt => Some(Command::Text(text.clone())),
        Key::Text(text) => {
            let mut chars = text.chars();
            let typed = chars.next().filter(|_| chars.next().is_none());
            let Some(name) = base.or(typed) else {
                return Some(Command::Text(text.clone()));
            };
            let name = if name == ' ' {
                "space".to_owned()
            } else {
                name.to_string()
            };
            let plain = !(mods.ctrl || mods.alt || mods.cmd);
            named(&name, plain.then_some(text))
        }
        Key::Command(typed) => named(&base.unwrap_or(*typed).to_string(), None),
        Key::Function(number) => named(&format!("f{number}"), None),
        Key::Enter => named("enter", None),
        Key::Tab => named("tab", None),
        Key::Escape => named("escape", None),
        Key::Backspace => named("backspace", None),
        Key::Delete => named("delete", None),
        Key::Insert => named("insert", None),
        Key::Home => named("home", None),
        Key::End => named("end", None),
        Key::PageUp => named("pageup", None),
        Key::PageDown => named("pagedown", None),
        Key::Up => named("up", None),
        Key::Down => named("down", None),
        Key::Left => named("left", None),
        Key::Right => named("right", None),
        _ => None,
    }
}

/// Text an input method is composing, before the program gets it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Preedit {
    pub text: String,
    /// The input method's cursor in it, in bytes.
    pub cursor: Option<(usize, usize)>,
}

/// What the input method says to the terminal with the keyboard. None when it is nothing to it.
pub(crate) fn compose(preedit: &mut Option<Preedit>, ime: &Ime) -> Option<Vec<Command>> {
    match ime {
        Ime::Preedit(text, cursor, ..) => {
            let next = (!text.is_empty()).then(|| Preedit {
                text: text.clone(),
                cursor: *cursor,
            });
            // The composition stands at the cursor, so that comes into view.
            let starts = preedit.is_none() && next.is_some();
            let changed = std::mem::replace(preedit, next) != *preedit;
            let into_view = vec![Command::ClearSelection, Command::Scroll(Scroll::Bottom)];
            changed.then_some(if starts { into_view } else { vec![] })
        }
        Ime::Commit(text) if !text.is_empty() => {
            *preedit = None;
            // Dictation can hold several lines, which a program must not take for Enter.
            let said = if text.chars().any(char::is_control) {
                Command::Paste(text.clone())
            } else {
                Command::Text(text.clone())
            };
            Some(vec![said])
        }
        Ime::Disabled => preedit.take().map(|_| vec![]),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAC: KeyPlatform = KeyPlatform::Mac;

    fn typed(text: &str, base: char, mods: Mods, setting: OptionAsAlt, held: Held) -> Command {
        let event = KeyEvent {
            key: Key::Text(text.into()),
            mods,
        };
        command(&event, Some(base), held.is_alt(setting, MAC), MAC).unwrap()
    }

    #[test]
    fn option_is_alt_on_the_sides_the_person_says() {
        let right = Held {
            left: false,
            right: true,
        };
        // A German keyboard has "@" on L.
        let at = |setting| typed("@", 'l', Mods::ALT, setting, right);
        for setting in [OptionAsAlt::None, OptionAsAlt::Left] {
            assert!(matches!(at(setting), Command::Text(text) if text == "@"));
        }
        for setting in [OptionAsAlt::Right, OptionAsAlt::Both] {
            let Command::Key(key) = at(setting) else {
                panic!("not a key");
            };
            assert_eq!((key.name.as_str(), key.mods.alt, key.text), ("l", true, None));
        }
    }

    #[test]
    fn a_composition_brings_its_place_into_view_and_ends_as_text() {
        let mut preedit = None;
        let said = |said: Option<Vec<Command>>| said.map(|said| format!("{said:?}"));
        let start = compose(&mut preedit, &Ime::Preedit("ni".into(), Some((2, 2)), vec![]));
        assert_eq!(said(start).unwrap(), "[ClearSelection, Scroll(Bottom)]");
        let more = compose(&mut preedit, &Ime::Preedit("nih".into(), Some((3, 3)), vec![]));
        assert_eq!(said(more).unwrap(), "[]");
        let end = compose(&mut preedit, &Ime::Commit("你好".into()));
        assert_eq!(
            (said(end).unwrap().as_str(), preedit.is_none()),
            (r#"[Text("你好")]"#, true)
        );
        let lines = compose(&mut preedit, &Ime::Commit("a\nb".into()));
        assert_eq!(said(lines).unwrap(), r#"[Paste("a\nb")]"#);
    }
}
