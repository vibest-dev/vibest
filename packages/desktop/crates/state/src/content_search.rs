//! Matching lines, in file order, as written by git grep or grep --null.

pub const LIMIT: usize = 100;

#[derive(Debug, PartialEq, Eq)]
pub struct Hit {
    pub path: String,
    pub line: usize,
    pub snippet: String,
}

#[derive(Debug, Default)]
pub struct Matches {
    pub hits: Vec<Hit>,
    pub more: bool,
}

impl Matches {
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
            let at = text.to_lowercase().find(&query).unwrap_or_default();
            let start = text.floor_char_boundary(at.saturating_sub(12).min(text.len()));
            let snippet = text[start..].chars().take(160).collect();
            hits.push(Hit {
                path: path.into(),
                line,
                snippet,
            });
        }
        Self { hits, more: truncated }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn only_an_extra_line_or_a_cut_answer_means_there_is_more() {
        let row = format!("file\0\x31\0{}needle\n", "字".repeat(200));
        let full = Matches::read(&row.repeat(LIMIT), "needle", false);
        assert_eq!(full.hits[0].snippet, "字字字字needle");
        assert!(!full.more);
        let longer = Matches::read(&row.repeat(LIMIT + 1), "needle", false);
        assert_eq!(longer.hits.len(), LIMIT);
        assert!(longer.more);
        assert!(Matches::read(&row, "needle", true).more);
    }
}
