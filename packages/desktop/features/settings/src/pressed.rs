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
    let mut chord = Chord::new(key);
    if if mac { m.cmd || m.logo } else { m.cmd || m.ctrl } {
        chord = chord.with(ChordMod::Primary);
    }
    if mac && m.ctrl {
        chord = chord.with(ChordMod::Ctrl);
    }
    if !mac && m.logo {
        chord = chord.with(ChordMod::Super);
    }
    if m.alt {
        chord = chord.with(ChordMod::Alt);
    }
    if m.shift {
        chord = chord.with(ChordMod::Shift);
    }
    if tx.key_modifier_state().hyper() {
        chord = chord.with(ChordMod::Hyper);
    }
    Some(chord)
}
