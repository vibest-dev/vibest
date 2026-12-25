//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/terminal.rs), Apache-2.0.
//! Changed by vibest: a file of its own, whose keys and modifiers are no window toolkit's.
//!
//! What a key press or the mouse's modifiers mean to a program.

use ghostty_sys::*;

use crate::vt::Vt;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Mods {
    pub shift: bool,
    pub alt: bool,
    pub ctrl: bool,
    pub cmd: bool,
}

impl Mods {
    /// Command alone, which follows a link.
    pub fn follows_links(self) -> bool {
        self == Mods {
            cmd: true,
            ..Mods::default()
        }
    }
}

/// A key press, as the window saw it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Key {
    /// The character printed on it, or a name such as `enter`, `pageup` and `f5`.
    pub name: String,
    pub mods: Mods,
    /// What it types.
    pub text: Option<String>,
}

impl Key {
    /// The press of a key nobody pressed; None for a name no key has.
    pub fn named(name: &str, mods: Mods) -> Option<Key> {
        let (key, shifted, base) = map_key(name)?;
        if key == GHOSTTY_KEY_UNIDENTIFIED {
            return None;
        }
        let text = base
            .filter(|_| !mods.ctrl && !mods.cmd)
            .map(|base| typed(base, shifted || mods.shift).to_string());
        Some(Key {
            name: name.into(),
            mods,
            text,
        })
    }
}

pub(crate) fn mouse_mods(m: Mods) -> GhosttyMods {
    let mut mods = 0;
    if m.shift {
        mods |= GHOSTTY_MODS_SHIFT as GhosttyMods;
    }
    if m.alt {
        mods |= GHOSTTY_MODS_ALT as GhosttyMods;
    }
    if m.ctrl {
        mods |= GHOSTTY_MODS_CTRL as GhosttyMods;
    }
    mods
}

/// The character a key types.
fn typed(base: char, shift: bool) -> char {
    if !shift {
        return base;
    }
    SHIFTED_KEYS
        .iter()
        .find(|(_, unshifted)| *unshifted == base)
        .map_or_else(|| base.to_ascii_uppercase(), |(shifted, _)| *shifted)
}

/// What a key press sends to the program: the key described to libghostty,
/// which encodes it once, in the mode the program asked for (as Ghostty does).
pub(crate) fn key_bytes(vt: &mut Vt, k: &Key) -> Option<Vec<u8>> {
    let m = k.mods;
    // libghostty leaves these aliases to fixterms. Legacy needs them explicit; negotiated modes keep the chord.
    if vt.kitty_keyboard_flags() == 0 && m.ctrl && !m.alt && !m.cmd {
        let alias = match k.name.as_str() {
            "[" if !m.shift => Some((GHOSTTY_KEY_BRACKET_LEFT, GHOSTTY_KEY_ESCAPE)),
            "i" if !m.shift => Some((GHOSTTY_KEY_I, GHOSTTY_KEY_TAB)),
            "m" if !m.shift => Some((GHOSTTY_KEY_M, GHOSTTY_KEY_ENTER)),
            _ => None,
        };
        if let Some((key, alias)) = alias {
            let legacy = vt.encode_key(alias, 0, 0, None, None);
            return Some(control_alias_bytes(vt, key, &k.name, false, legacy));
        }
        if matches!(k.name.as_str(), "-" | "_") {
            let shifted = m.shift || k.name == "_";
            let text = if shifted { "_" } else { "-" };
            return Some(control_alias_bytes(vt, GHOSTTY_KEY_MINUS, text, shifted, vec![0x1f]));
        }
    }
    let Some((key, shifted, unshifted)) = map_key(&k.name) else {
        return k.text.as_ref().map(|text| text.as_bytes().to_vec());
    };
    let mut mods: GhosttyMods = 0;
    if m.shift || shifted {
        mods |= GHOSTTY_MODS_SHIFT as GhosttyMods;
    }
    if m.ctrl {
        mods |= GHOSTTY_MODS_CTRL as GhosttyMods;
    }
    if m.alt {
        mods |= GHOSTTY_MODS_ALT as GhosttyMods;
    }
    if m.cmd {
        mods |= GHOSTTY_MODS_SUPER as GhosttyMods;
    }
    let text = match k.name.as_str() {
        "space" => Some(" ".to_owned()),
        // Here Option is Alt: the program gets the key, not the character Option makes of it.
        _ if m.alt && !m.ctrl && !m.cmd => unshifted.map(|base| typed(base, shifted || m.shift).to_string()),
        _ => k.text.clone(),
    };
    Some(vt.encode_key(
        key,
        mods,
        mods & GHOSTTY_MODS_SHIFT as GhosttyMods,
        text.as_deref(),
        unshifted,
    ))
}

fn control_alias_bytes(vt: &mut Vt, key: GhosttyKey, text: &str, shifted: bool, legacy: Vec<u8>) -> Vec<u8> {
    // libghostty has no mode-2 getter. Probe with printable base text so its
    // encoder can preserve the chord when modifyOtherKeys requests CSI 27.
    let mods = GHOSTTY_MODS_CTRL as GhosttyMods | if shifted { GHOSTTY_MODS_SHIFT as GhosttyMods } else { 0 };
    let encoded = vt.encode_key(key, mods, 0, Some(text), text.chars().next());
    if encoded.starts_with(b"\x1b[27;") {
        encoded
    } else {
        legacy
    }
}

const SHIFTED_KEYS: &[(char, char)] = &[
    ('~', '`'),
    ('!', '1'),
    ('@', '2'),
    ('#', '3'),
    ('$', '4'),
    ('%', '5'),
    ('^', '6'),
    ('&', '7'),
    ('*', '8'),
    ('(', '9'),
    (')', '0'),
    ('_', '-'),
    ('+', '='),
    ('{', '['),
    ('}', ']'),
    ('|', '\\'),
    (':', ';'),
    ('"', '\''),
    ('<', ','),
    ('>', '.'),
    ('?', '/'),
];

fn map_key(key: &str) -> Option<(GhosttyKey, bool, Option<char>)> {
    let named = match key {
        "enter" => GHOSTTY_KEY_ENTER,
        "tab" => GHOSTTY_KEY_TAB,
        "escape" => GHOSTTY_KEY_ESCAPE,
        "backspace" => GHOSTTY_KEY_BACKSPACE,
        "space" => return Some((GHOSTTY_KEY_SPACE, false, Some(' '))),
        "delete" => GHOSTTY_KEY_DELETE,
        "insert" => GHOSTTY_KEY_INSERT,
        "home" => GHOSTTY_KEY_HOME,
        "end" => GHOSTTY_KEY_END,
        "pageup" => GHOSTTY_KEY_PAGE_UP,
        "pagedown" => GHOSTTY_KEY_PAGE_DOWN,
        "up" => GHOSTTY_KEY_ARROW_UP,
        "down" => GHOSTTY_KEY_ARROW_DOWN,
        "left" => GHOSTTY_KEY_ARROW_LEFT,
        "right" => GHOSTTY_KEY_ARROW_RIGHT,
        _ => GHOSTTY_KEY_UNIDENTIFIED,
    };
    if named != GHOSTTY_KEY_UNIDENTIFIED {
        return Some((named, false, None));
    }
    // C enums are int on Linux and unsigned on macOS, so offsets take the constants' own type.
    if let Some(n) = key.strip_prefix('f').and_then(|n| n.parse::<u8>().ok())
        && (1..=12).contains(&n)
    {
        return Some((GHOSTTY_KEY_F1 + (n - 1) as GhosttyKey, false, None));
    }
    let mut chars = key.chars();
    let (Some(c), None) = (chars.next(), chars.next()) else {
        return None;
    };
    let (base, shifted) = match SHIFTED_KEYS.iter().find(|(s, _)| *s == c) {
        Some((_, b)) => (*b, true),
        None => (c, false),
    };
    let code = match base {
        'a'..='z' => GHOSTTY_KEY_A + (base as u8 - b'a') as GhosttyKey,
        '0'..='9' => GHOSTTY_KEY_DIGIT_0 + (base as u8 - b'0') as GhosttyKey,
        '`' => GHOSTTY_KEY_BACKQUOTE,
        '\\' => GHOSTTY_KEY_BACKSLASH,
        '[' => GHOSTTY_KEY_BRACKET_LEFT,
        ']' => GHOSTTY_KEY_BRACKET_RIGHT,
        ',' => GHOSTTY_KEY_COMMA,
        '=' => GHOSTTY_KEY_EQUAL,
        '-' => GHOSTTY_KEY_MINUS,
        '.' => GHOSTTY_KEY_PERIOD,
        '\'' => GHOSTTY_KEY_QUOTE,
        ';' => GHOSTTY_KEY_SEMICOLON,
        '/' => GHOSTTY_KEY_SLASH,
        _ => GHOSTTY_KEY_UNIDENTIFIED,
    };
    Some((code, shifted, Some(base)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vt::tests::engine;

    /// A key as the system hands it over: "shift-;" with what it typed (":").
    fn press(spec: &str, typed: Option<&str>) -> Key {
        let mut parts: Vec<&str> = spec.split('-').collect();
        let key = parts.pop().unwrap_or_default();
        let key = if key.is_empty() { "-" } else { key };
        let has = |m: &str| parts.contains(&m);
        Key {
            name: key.into(),
            mods: Mods {
                ctrl: has("ctrl"),
                alt: has("alt"),
                shift: has("shift"),
                cmd: has("cmd"),
            },
            text: typed.map(str::to_owned),
        }
    }

    #[test]
    fn synthetic_keys_follow_the_terminal_keyboard_mode() {
        for (setup, ctrl_b, shift_1, left) in [
            (
                b"".as_slice(),
                b"\x02".as_slice(),
                b"!".as_slice(),
                b"\x1b[D".as_slice(),
            ),
            (b"\x1b[>1u", b"\x1b[98;5u", b"!", b"\x1b[D"),
            (b"\x1b[>9u", b"\x1b[98;5u", b"\x1b[49;2u", b"\x1b[D"),
            (b"\x1b[?1h", b"\x02", b"!", b"\x1bOD"),
        ] {
            let mut vt = engine(20, 3);
            vt.write(setup);
            for (spec, expected) in [("ctrl-b", ctrl_b), ("shift-1", shift_1), ("left", left)] {
                let Key { name, mods, .. } = press(spec, None);
                let key = Key::named(&name, mods).unwrap();
                assert_eq!(
                    key_bytes(&mut vt, &key).as_deref(),
                    Some(expected),
                    "{spec}, setup={setup:?}"
                );
            }
        }
        for name in ["frobnicate", "b ctrl-b", ""] {
            assert_eq!(Key::named(name, Mods::default()), None);
        }
    }

    #[test]
    fn replayed_shortcut_prefixes_keep_terminal_encoding() {
        let modes: [(&[u8], &[u8], &[u8]); 3] = [
            (b"", b"\x0b", b"a"),
            (b"\x1b[>1u", b"\x1b[107;5u", b"a"),
            (b"\x1b[>9u", b"\x1b[107;5u", b"\x1b[97u"),
        ];
        for (setup, control_k, letter_a) in modes {
            let mut vt = engine(20, 3);
            vt.write(setup);
            for (spec, text, expected) in [
                ("ctrl-k", None, control_k),
                ("ctrl-k", Some("k"), control_k),
                ("a", Some("a"), letter_a),
            ] {
                assert_eq!(
                    key_bytes(&mut vt, &press(spec, text)).as_deref(),
                    Some(expected),
                    "{spec}"
                );
            }
        }
    }

    /// Every row is what Ghostty sends for that key in that mode. A change in
    /// how we describe keys to libghostty shows up here, not in someone's
    /// editor.
    #[test]
    fn keys_send_what_ghostty_sends() {
        /// key, typed, plain, kitty disambiguate (>1u, Neovim), kitty report-all (>9u)
        type Sent = (
            &'static str,
            Option<&'static str>,
            &'static [u8],
            &'static [u8],
            &'static [u8],
        );
        const KEYS: &[Sent] = &[
            ("a", Some("a"), b"a", b"a", b"\x1b[97u"),
            ("shift-a", Some("A"), b"A", b"A", b"\x1b[97;2u"),
            ("shift-;", Some(":"), b":", b":", b"\x1b[59;2u"),
            ("shift-:", Some(":"), b":", b":", b"\x1b[59;2u"),
            ("shift-1", Some("!"), b"!", b"!", b"\x1b[49;2u"),
            ("space", Some(" "), b" ", b" ", b"\x1b[32u"),
            ("ctrl-c", None, b"\x03", b"\x1b[99;5u", b"\x1b[99;5u"),
            ("ctrl-[", None, b"\x1b", b"\x1b[91;5u", b"\x1b[91;5u"),
            ("ctrl-_", None, b"\x1f", b"\x1b[45;6u", b"\x1b[45;6u"),
            ("ctrl--", None, b"\x1f", b"\x1b[45;5u", b"\x1b[45;5u"),
            // With the physical minus and Shift.
            ("ctrl-shift--", None, b"\x1f", b"\x1b[45;6u", b"\x1b[45;6u"),
            ("ctrl-/", None, b"\x1f", b"\x1b[47;5u", b"\x1b[47;5u"),
            ("ctrl-i", None, b"\t", b"\x1b[105;5u", b"\x1b[105;5u"),
            ("ctrl-m", None, b"\r", b"\x1b[109;5u", b"\x1b[109;5u"),
            ("ctrl-]", None, b"\x1d", b"\x1b[93;5u", b"\x1b[93;5u"),
            ("ctrl-\\", None, b"\x1c", b"\x1b[92;5u", b"\x1b[92;5u"),
            ("ctrl-space", None, b"\x00", b"\x1b[32;5u", b"\x1b[32;5u"),
            // Option is Alt, whatever character it makes.
            ("alt-b", Some("b"), b"\x1bb", b"\x1b[98;3u", b"\x1b[98;3u"),
            ("alt-b", Some("∫"), b"\x1bb", b"\x1b[98;3u", b"\x1b[98;3u"),
            ("alt-s", Some("\u{df}"), b"\x1bs", b"\x1b[115;3u", b"\x1b[115;3u"),
            ("alt-shift-b", Some("ı"), b"\x1bB", b"\x1b[98;4u", b"\x1b[98;4u"),
            ("escape", None, b"\x1b", b"\x1b[27u", b"\x1b[27u"),
            ("enter", None, b"\r", b"\r", b"\x1b[13u"),
            ("shift-enter", None, b"\x1b[27;2;13~", b"\x1b[13;2u", b"\x1b[13;2u"),
            ("tab", None, b"\t", b"\t", b"\x1b[9u"),
            ("shift-tab", None, b"\x1b[Z", b"\x1b[9;2u", b"\x1b[9;2u"),
            ("backspace", None, b"\x7f", b"\x7f", b"\x1b[127u"),
            ("up", None, b"\x1b[A", b"\x1b[A", b"\x1b[A"),
            ("ctrl-left", None, b"\x1b[1;5D", b"\x1b[1;5D", b"\x1b[1;5D"),
            ("f1", None, b"\x1bOP", b"\x1b[P", b"\x1b[P"),
            ("f5", None, b"\x1b[15~", b"\x1b[15~", b"\x1b[15~"),
        ];
        let modes: [(&str, &[u8]); 3] = [("plain", b""), ("kitty >1u", b"\x1b[>1u"), ("kitty >9u", b"\x1b[>9u")];
        let mut wrong = Vec::new();
        for (m, (name, setup)) in modes.iter().enumerate() {
            for (spec, typed, plain, dis, all) in KEYS {
                let mut vt = engine(20, 3);
                vt.write(setup);
                let want: &[u8] = [*plain, *dis, *all][m];
                let got = key_bytes(&mut vt, &press(spec, *typed)).unwrap_or_default();
                if got != want {
                    wrong.push(format!(
                        "{name:10} {spec:12} sent {:?}, Ghostty sends {:?}",
                        String::from_utf8_lossy(&got),
                        String::from_utf8_lossy(want)
                    ));
                }
            }
        }
        assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
    }

    #[test]
    fn minus_control_aliases_respect_modify_other_keys() {
        for (spec, typed, modified) in [
            ("ctrl--", None, b"\x1b[27;5;45~".as_slice()),
            ("ctrl--", Some("-"), b"\x1b[27;5;45~"),
            ("ctrl-_", None, b"\x1b[27;6;95~"),
            ("ctrl-_", Some("_"), b"\x1b[27;6;95~"),
            ("ctrl-shift--", None, b"\x1b[27;6;95~"),
            ("ctrl-shift--", Some("_"), b"\x1b[27;6;95~"),
        ] {
            for (setup, expected) in [
                (b"".as_slice(), b"\x1f".as_slice()),
                (b"\x1b[>4;1m", b"\x1f"),
                (b"\x1b[>4;2m", modified),
                (b"\x1b[>4;2m\x1b[>4;0m", b"\x1f"),
            ] {
                let mut vt = engine(20, 3);
                vt.write(setup);
                assert_eq!(
                    key_bytes(&mut vt, &press(spec, typed)).as_deref(),
                    Some(expected),
                    "{spec}, typed={typed:?}, setup={setup:?}"
                );
            }
        }
    }

    #[test]
    fn control_aliases_respect_modify_other_keys() {
        for (setup, expected) in [
            (b"".as_slice(), [b"\x1b".as_slice(), b"\t", b"\r"]),
            (
                b"\x1b[>4;2m".as_slice(),
                [b"\x1b[27;5;91~".as_slice(), b"\x1b[27;5;105~", b"\x1b[27;5;109~"],
            ),
            (b"\x1b[>4;2m\x1b[>4;0m".as_slice(), [b"\x1b".as_slice(), b"\t", b"\r"]),
            (b"\x1b[>4;1m".as_slice(), [b"\x1b".as_slice(), b"\t", b"\r"]),
            (
                b"\x1b[>1u".as_slice(),
                [b"\x1b[91;5u".as_slice(), b"\x1b[105;5u", b"\x1b[109;5u"],
            ),
            (
                b"\x1b[>4;2m\x1b[>1u".as_slice(),
                [b"\x1b[91;5u".as_slice(), b"\x1b[105;5u", b"\x1b[109;5u"],
            ),
        ] {
            let mut vt = engine(20, 3);
            vt.write(setup);
            for (spec, want) in ["ctrl-[", "ctrl-i", "ctrl-m"].into_iter().zip(expected) {
                assert_eq!(
                    key_bytes(&mut vt, &press(spec, None)).as_deref(),
                    Some(want),
                    "{spec}, setup={setup:?}"
                );
            }
        }
    }
}
