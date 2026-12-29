//! Where a field and buttons share a row: whether its words need a second line there, so that it takes the full width
//! and the buttons go under it.

use rune::TextStyle;
use rune::text::{RichLayoutOptions, measure_with};

/// Whether the words need a second line, at their line breaks or where they are `between` the buttons wide. That width
/// is asked for whether they stand there or not, so the form does not change back where they would not fit. It is not
/// known before the field was drawn once.
pub fn wraps(words: &str, between: Option<f32>, style: TextStyle) -> bool {
    let wraps_at = |between: f32| {
        let options = RichLayoutOptions::new().wrap_anywhere();
        // No letter is narrower than a point, so a longer text is judged by its start: a key costs the same however
        // long the text is.
        let start = words.char_indices().nth(between as usize);
        let words = &words[..start.map_or(words.len(), |(end, _)| end)];
        let (_, high) = measure_with(words, &[], style, Some(between.max(1.0)), options);
        high > 1.5 * style.line_height
    };
    words.contains('\n') || between.is_some_and(wraps_at)
}
