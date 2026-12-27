//! A picture in the Markdown of a Text. Nothing here draws one, so its words stand in its place.

/// The Markdown cut at its pictures, each part with whether it stands for one; None when it has none.
pub(super) fn cut(markdown: &str) -> Option<Vec<(bool, String)>> {
    let mut parts = vec![];
    let (mut from, mut at) = (0, 0);
    while let Some(next) = markdown[at..].find(['`', '!']) {
        at += next;
        let rest = &markdown[at..];
        let ticks = rest.len() - rest.trim_start_matches('`').len();
        if ticks > 0 {
            // What stands in code is no picture.
            let code = rest[ticks..].find(&rest[..ticks]);
            at += ticks + code.map_or(0, |end| end + ticks);
            continue;
        }
        let picture = rest
            .strip_prefix("![")
            .and_then(|rest| rest.split_once("]("))
            .filter(|(words, _)| !words.contains('\n'))
            .and_then(|(words, path)| Some((words.trim(), path.split_once(')')?.1)));
        let Some((words, after)) = picture else {
            at += 1;
            continue;
        };
        parts.push((false, markdown[from..at].trim().to_owned()));
        let words = match words.is_empty() {
            true => "Picture".into(),
            false => format!("Picture: {words}"),
        };
        parts.push((true, words));
        at = markdown.len() - after.len();
        from = at;
    }
    if parts.is_empty() {
        return None;
    }
    parts.push((false, markdown[from..].trim().to_owned()));
    parts.retain(|(_, words)| !words.is_empty());
    Some(parts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_gives_its_words_and_leaves_the_text_around_it() {
        let parts = cut("Before:\n\n![The old page](a.png)\n\nand ![](b.png)").unwrap();
        let text = |words: &str| (false, words.to_string());
        let picture = |words: &str| (true, words.to_string());
        let all = [
            text("Before:"),
            picture("Picture: The old page"),
            text("and"),
            picture("Picture"),
        ];
        assert_eq!(parts, all);
    }

    #[test]
    fn code_that_shows_how_to_write_one_is_text() {
        assert_eq!(cut("Write `![words](path)` in a Text!"), None);
    }
}
