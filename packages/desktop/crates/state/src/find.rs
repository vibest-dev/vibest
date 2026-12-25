//! How the lists to choose from find a row by what is typed.

/// More than the letters of any words are worth, so that a name goes before them.
const NAME: f32 = 1000.;

/// How well a row fits what is typed, None when it does not. Its name counts more than the other words it is found by.
pub fn fit(typed: &str, name: &str, words: &str) -> Option<f32> {
    let by_name = fit_text(typed, name).map(|score| score + NAME);
    by_name.or_else(|| fit_text(typed, &format!("{name} {words}")))
}

/// A text fits with the letters of each typed word in their order. It fits better the more of them stand together or
/// start a word, and the shorter it is.
fn fit_text(typed: &str, text: &str) -> Option<f32> {
    let text: Vec<char> = text.to_lowercase().chars().collect();
    let score = typed.split_whitespace().map(|word| {
        let (mut from, mut together, mut score) = (0, 0., 0.);
        for letter in word.to_lowercase().chars() {
            let skipped = text[from..].iter().position(|other| *other == letter)?;
            let at = from + skipped;
            let starts = at == 0 || !text[at - 1].is_alphanumeric();
            together = if skipped == 0 && at > 0 { together + 3. } else { 0. };
            score += together + if starts { 6. } else { 0. } - skipped.min(6) as f32;
            from = at + 1;
        }
        Some(score)
    });
    Some(score.sum::<Option<f32>>()? - text.len() as f32 / 50.)
}

#[cfg(test)]
mod tests {
    use super::*;

    const COMMANDS: [(&str, &str); 4] = [
        ("Zoom pane", "fullscreen"),
        ("Close pane", ""),
        ("Close tab", ""),
        ("Fullscreen notes", ""),
    ];

    fn found(typed: &str) -> Vec<&'static str> {
        let fits = COMMANDS.iter();
        let mut fits: Vec<_> = fits
            .filter_map(|(name, words)| Some((fit(typed, name, words)?, *name)))
            .collect();
        fits.sort_by(|(a, _), (b, _)| b.total_cmp(a));
        fits.into_iter().map(|(_, name)| name).collect()
    }

    #[test]
    fn a_row_is_found_by_its_letters_and_by_other_words() {
        assert_eq!(found("cltb"), ["Close tab"]);
        assert_eq!(found("pane close"), ["Close pane"]);
        assert_eq!(found("fullscreen"), ["Fullscreen notes", "Zoom pane"]);
        assert!(found("xyz").is_empty());
    }
}
