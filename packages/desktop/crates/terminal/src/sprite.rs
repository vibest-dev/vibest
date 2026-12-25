//! Which characters the terminal draws itself, as shapes that fit their cell exactly.

/// Box drawing without its three diagonals, blocks, braille, Powerline separators, the lines and nodes of kitty's git
/// graphs, and ⏺, which few fonts have. One character: with a mark on it, a font draws it.
pub fn is_sprite(text: &str) -> bool {
    let mut chars = text.chars();
    let (Some(c), None) = (chars.next(), chars.next()) else {
        return false;
    };
    matches!(c,
        '\u{2500}'..='\u{2570}' | '\u{2574}'..='\u{259F}' | '\u{2800}'..='\u{28FF}'
        | '\u{E0B0}'..='\u{E0BF}' | '\u{F5D0}'..='\u{F60D}' | '\u{23FA}')
}
