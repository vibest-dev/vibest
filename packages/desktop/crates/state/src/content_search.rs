//! Matching lines, in file order, as written by git grep or grep --null.

pub const LIMIT: usize = 100;
/// How many letters before a match are kept: more than the widest list shows.
const BEFORE: usize = 120;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Hit {
    pub path: String,
    pub line: usize,
    pub snippet: String,
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Default)]
pub struct Matches {
    pub hits: Vec<Hit>,
    pub more: bool,
}

impl Matches {
    pub fn line_of(&self, opened: &Hit) -> Option<usize> {
        self.hits
            .iter()
            .filter(|hit| hit.path == opened.path && hit.snippet == opened.snippet)
            .map(|hit| hit.line)
            .min_by_key(|line| line.abs_diff(opened.line))
    }

    pub fn read(output: &str, query: &str, truncated: bool) -> Self {
        let query = query.to_lowercase();
        let mut hits = vec![];
        for row in output.lines() {
            let Some((path, rest)) = row.split_once('\0') else {
                continue;
            };
            let Some((line, text)) = rest.split_once(['\0', ':']) else {
                continue;
            };
            let Ok(line) = line.parse() else { continue };
            if hits.len() == LIMIT {
                return Self { hits, more: true };
            }
            let path = path.strip_prefix("./").unwrap_or(path);
            let text = text.trim();
            let at = text.floor_char_boundary(text.to_lowercase().find(&query).unwrap_or_default());
            let before = text[..at].char_indices().rev().take(BEFORE).last();
            let from = before.map_or(0, |(from, _)| from);
            let snippet: String = text[from..].chars().take(BEFORE + 160).collect();
            let start = snippet.floor_char_boundary(at - from);
            let end = snippet.floor_char_boundary(at - from + query.len());
            hits.push(Hit {
                path: path.into(),
                line,
                snippet,
                start,
                end,
            });
        }
        Self { hits, more: truncated }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_open_hit_follows_its_text_in_its_file_not_its_row_or_old_number() {
        let before = Matches::read("notes\x00152\0A deck", "deck", false);
        let opened = &before.hits[0];
        let after = Matches::read(
            "readme\x001\0A deck\nnotes\x002\0A deck\nnotes\x00152\0Another deck\nnotes\x00153\0A deck",
            "deck",
            false,
        );
        assert_eq!(after.line_of(opened), Some(153));
        let gone = Matches::read("readme\x001\0A deck\nnotes\x00152\0Another deck", "deck", false);
        assert_eq!(gone.line_of(opened), None);
    }

    #[test]
    fn file_names_and_lines_can_contain_colons() {
        let found = Matches::read(
            "a:b\0\x32\0  Card: red\na:b\0\x35\0card\n./b\0\x37:use cards::Deck;\n",
            "card",
            false,
        );
        assert_eq!(
            found
                .hits
                .iter()
                .map(|hit| (hit.path.as_str(), hit.line, hit.snippet.as_str()))
                .collect::<Vec<_>>(),
            [
                ("a:b", 2, "Card: red"),
                ("a:b", 5, "card"),
                ("b", 7, "use cards::Deck;")
            ]
        );
        assert!(!found.more);
    }

    #[test]
    fn a_line_is_parted_into_what_stands_before_the_match_the_match_and_after_it() {
        let parts = |output, query| {
            let hit = Matches::read(output, query, false).hits.remove(0);
            let (before, rest) = hit.snippet.split_at(hit.start);
            let (matched, after) = rest.split_at(hit.end - hit.start);
            [before, matched, after].map(String::from)
        };
        assert_eq!(
            parts("sign\x001\0  Pickup available at 17:00\n", "17:00"),
            ["Pickup available at ", "17:00", ""]
        );
        assert_eq!(
            parts("sign\x002\0本店取货时间到 17:00\n", "取货"),
            ["本店", "取货", "时间到 17:00"]
        );
    }

    #[test]
    fn only_an_extra_line_or_a_cut_answer_means_there_is_more() {
        let row = format!("file\0\x31\0{}needle\n", "字".repeat(200));
        let full = Matches::read(&row.repeat(LIMIT), "needle", false);
        assert_eq!(full.hits[0].snippet, "字".repeat(BEFORE) + "needle");
        assert!(!full.more);
        let longer = Matches::read(&row.repeat(LIMIT + 1), "needle", false);
        assert_eq!(longer.hits.len(), LIMIT);
        assert!(longer.more);
        assert!(Matches::read(&row, "needle", true).more);
    }
}
