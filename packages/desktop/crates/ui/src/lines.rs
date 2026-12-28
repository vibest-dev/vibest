//! Where a field and buttons share a row: whether its words need a second line there, so that it takes the full width
//! and the buttons go under it.

use rune::{Cx, El, TextStyle, row, text};
use vibest_kernel::App;

/// No letter or emoji of a text of the interface is wider.
const WIDEST_LETTER: f32 = 20.0;
const MEASURE: &str = "measure";

/// Whether the words need a second line, at their line breaks or by what `measure` found in the element keyed `scope`.
pub fn wraps(cx: &Cx<App>, scope: &str, words: &str, style: TextStyle) -> bool {
    let measured = cx.layout_size_in(scope, MEASURE);
    words.contains('\n') || measured.is_some_and(|[_, high]| high > 1.5 * style.line_height)
}

/// The words once more and not seen, as wide as they are beside the buttons, whether they stand there or not. So the
/// form does not change back where they would not fit. It goes into the element that `wraps` is asked about.
pub fn measure(words: &str, between: f32, style: TextStyle) -> Option<El> {
    // Words this short fit however wide their letters are, and stand in the page once.
    if words.contains('\n') || words.chars().count() as f32 * WIDEST_LETTER <= between {
        return None;
    }
    let words = text(words).font(style).wrap_anywhere().w(between.max(1.0));
    let words = words.key(MEASURE).opacity(0.0).a11y_hidden();
    Some(row().w_full().h(0.0).items_start().child(words))
}
