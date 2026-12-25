//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/terminal.rs), Apache-2.0.
//! Changed by vibest: a file of its own.

/// A title as it's shown: an agent's spinner in front of it (`\u{2733} Fix the
/// tests`, braille dots) is no part of it, nor braille dots after a short
/// prefix (`\u{03c0} \u{2839} task`). Herdr draws its own, and a title that
/// spins would redraw whatever shows titles, 10 times a second.
pub fn shown_title(title: &str) -> std::borrow::Cow<'_, str> {
    use std::borrow::Cow;
    // Frames agents spin, not status icons (\u{2713} build stays): braille dots,
    // Claude Code's stars and its half circles.
    let spinner = |c: char| matches!(c, '\u{2800}'..='\u{28ff}' | '\u{00b7}' | '\u{2722}' | '\u{2733}' | '\u{2736}' | '\u{273b}' | '\u{273d}' | '\u{25d0}'..='\u{25d3}');
    let rest = title.trim_start_matches(|c: char| spinner(c) || c.is_whitespace());
    let led = title.len() - rest.len();
    if !rest.is_empty() && title[..led].chars().any(spinner) && title[..led].ends_with(char::is_whitespace) {
        return Cow::Borrowed(rest);
    }
    let braille = |w: &str| !w.is_empty() && w.chars().all(|c| matches!(c, '\u{2800}'..='\u{28ff}'));
    let mut words = title.splitn(3, ' ');
    match (words.next(), words.next()) {
        (Some(prefix), Some(frame))
            if !prefix.is_empty() && prefix.chars().count() <= 3 && !braille(prefix) && braille(frame) =>
        {
            match words.next().map(str::trim_start).filter(|r| !r.is_empty()) {
                Some(rest) => Cow::Owned(format!("{prefix} {rest}")),
                None => Cow::Borrowed(prefix),
            }
        }
        _ => Cow::Borrowed(title),
    }
}

#[cfg(test)]
mod tests {
    use super::shown_title;

    #[test]
    fn a_titles_spinner_is_not_part_of_it() {
        assert_eq!(shown_title("\u{2733} Fix the tests"), "Fix the tests", "Claude Code's");
        assert_eq!(shown_title("\u{280b} working"), "working", "braille");
        assert_eq!(shown_title("\u{25d0} \u{2733}  two of them"), "two of them");
        assert_eq!(
            shown_title("~/Projects/herdr"),
            "~/Projects/herdr",
            "a folder keeps its ~"
        );
        assert_eq!(shown_title("\u{03c0} - pi"), "\u{03c0} - pi", "a letter is no spinner");
        assert_eq!(shown_title("\u{2733}"), "\u{2733}", "nothing after it: kept");
        assert_eq!(shown_title("\u{2713} build"), "\u{2713} build", "a status icon stays");
        assert_eq!(shown_title("\u{2717} build"), "\u{2717} build");
    }

    #[test]
    fn a_spinner_after_a_short_prefix_is_not_part_of_it() {
        assert_eq!(
            shown_title("\u{03c0} \u{2839} fix the tests"),
            "\u{03c0} fix the tests",
            "omp's"
        );
        assert_eq!(
            shown_title("\u{03c0} \u{2827} fix the tests"),
            "\u{03c0} fix the tests",
            "every frame alike"
        );
        assert_eq!(shown_title("\u{03c0} \u{2839}"), "\u{03c0}", "nothing after it");
        assert_eq!(
            shown_title("\u{2839} fix the tests"),
            "fix the tests",
            "codex's, in front"
        );
        assert_eq!(shown_title("\u{2733} Fix the tests"), "Fix the tests", "Claude Code's");
        assert_eq!(
            shown_title("repo \u{00b7} branch"),
            "repo \u{00b7} branch",
            "a middle dot between words stays"
        );
        assert_eq!(
            shown_title("\u{03c0} \u{00b7} task"),
            "\u{03c0} \u{00b7} task",
            "only braille after a prefix"
        );
        assert_eq!(
            shown_title("herdr \u{2839} task"),
            "herdr \u{2839} task",
            "a word is no prefix"
        );
        assert_eq!(shown_title("\u{2839}"), "\u{2839}", "only a spinner: kept");
        assert_eq!(shown_title("\u{2839} \u{2838}"), "\u{2839} \u{2838}");
    }
}
