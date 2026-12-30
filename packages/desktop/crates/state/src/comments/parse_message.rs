//! Parses an unchanged outgoing live-page comments message back into structured items so the Chat view can show
//! a clickable numbered list and collapsible "What the agent gets" raw view without changing what goes to the agent.

use super::page::{CHANGED_PART, GONE_PART, PageShape, kind_for_tag, short_name};
use crate::panel_tabs::file_name;

const PREFIX: &str = "Please go through these comments on ";
const CHAT_QUOTE_CHARS: usize = 40;

/// One numbered page comment parsed from a user message sent from a live HTML page.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedPageComment {
    pub shape: PageShape,
    /// CSS selector for the marked element (`None` when the part was already gone when sent).
    pub selector: Option<String>,
    /// 1-based line number in the HTML source when known at send time.
    pub line: Option<usize>,
    /// Quoted text from the element (`> ...`), if included.
    pub quote: Option<String>,
    /// The person's comment text.
    pub comment: String,
    /// Whether the part had already changed/gone when the message was sent.
    pub is_gone: bool,
}

impl ParsedPageComment {
    /// Human-readable subtitle shown beneath the comment text in the Chat numbered list.
    pub fn subtitle(&self) -> String {
        if self.is_gone {
            return GONE_PART.into();
        }
        let kind = self.selector.as_deref().and_then(tag_kind_of_selector);
        match (&self.shape, self.quote.as_deref().filter(|q| !q.is_empty())) {
            (PageShape::Point, Some(quote)) => match kind {
                Some(kind) => short_name_limit(kind, quote, CHAT_QUOTE_CHARS),
                None => format!("“{}”", cut_chat_words(quote, CHAT_QUOTE_CHARS)),
            },
            (PageShape::Point, None) => kind
                .map(str::to_owned)
                .or_else(|| self.selector.clone())
                .unwrap_or_else(|| "Part".into()),
            (PageShape::Box, Some(quote)) => format!("Box around “{}”", cut_chat_words(quote, CHAT_QUOTE_CHARS)),
            (PageShape::Arrow, Some(quote)) => format!("Arrow to “{}”", cut_chat_words(quote, CHAT_QUOTE_CHARS)),
            (PageShape::Pen, Some(quote)) => format!("Line at “{}”", cut_chat_words(quote, CHAT_QUOTE_CHARS)),
            (PageShape::Box, None) => {
                format!(
                    "Box around {}",
                    kind.map(str::to_lowercase)
                        .or_else(|| self.selector.clone())
                        .unwrap_or_else(|| "part".into())
                )
            }
            (PageShape::Arrow, None) => {
                format!(
                    "Arrow to {}",
                    kind.map(str::to_lowercase)
                        .or_else(|| self.selector.clone())
                        .unwrap_or_else(|| "part".into())
                )
            }
            (PageShape::Pen, None) => {
                format!(
                    "Line at {}",
                    kind.map(str::to_lowercase)
                        .or_else(|| self.selector.clone())
                        .unwrap_or_else(|| "part".into())
                )
            }
        }
    }
}

/// Structured representation of a live-page comments message sent to an agent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedPageComments {
    /// Full file path from the opening sentence (`Please go through these comments on <path>.`).
    pub path: String,
    /// Display filename (`file_name(&path)`).
    pub file: String,
    pub items: Vec<ParsedPageComment>,
}

/// Parses `text` if and only if it matches the exact live-page comments message format produced by
/// [`super::document_message`] for HTML page marks (returning `None` for plain messages, diff comments, text-line
/// comments, and Markdown passage comments).
pub fn parse_page_comments_message(text: &str) -> Option<ParsedPageComments> {
    let mut lines = text.lines();
    let first = lines.next()?.trim_end();
    let rest_first = first.strip_prefix(PREFIX)?;
    let path = rest_first.strip_suffix('.')?;
    if path.is_empty() {
        return None;
    }
    let file = file_name(path);
    if file.is_empty() {
        return None;
    }

    let remaining: Vec<&str> = lines.collect();
    if remaining.len() < 2 || !remaining[0].is_empty() {
        return None;
    }

    struct HeaderMatch {
        line_idx: usize,
        shape: PageShape,
        selector: Option<String>,
        line: Option<usize>,
        is_gone: bool,
    }

    let mut headers = Vec::new();
    for (idx, &raw) in remaining.iter().enumerate() {
        let preceded_by_blank = idx > 0 && remaining[idx - 1].is_empty();
        if !preceded_by_blank {
            continue;
        }
        if let Some((shape, selector, line, is_gone)) = parse_item_header(raw, file) {
            headers.push(HeaderMatch {
                line_idx: idx,
                shape,
                selector,
                line,
                is_gone,
            });
        }
    }

    // The very first block after the blank line MUST be a valid page-comment header.
    if headers.first().is_none_or(|first_hdr| first_hdr.line_idx != 1) {
        return None;
    }

    let mut items = Vec::with_capacity(headers.len());
    for (pos, hdr) in headers.iter().enumerate() {
        let body_start = hdr.line_idx + 1;
        let body_end = headers
            .get(pos + 1)
            .map_or(remaining.len(), |next| next.line_idx.saturating_sub(1));
        if body_start >= body_end {
            return None;
        }
        let mut cursor = body_start;
        let quote = remaining.get(cursor).and_then(|line| {
            line.strip_prefix("> ")
                .map(str::to_owned)
                .or_else(|| (*line == ">").then(String::new))
        });
        if quote.is_some() {
            cursor += 1;
        }
        if cursor >= body_end {
            return None;
        }
        let mut comment_lines = &remaining[cursor..body_end];
        while comment_lines.last().is_some_and(|line| line.is_empty()) {
            comment_lines = &comment_lines[..comment_lines.len() - 1];
        }
        let comment = comment_lines.join("\n");
        if comment.trim().is_empty() {
            return None;
        }
        // Reject mixed messages that include a non-page block (e.g. text-line comment after a blank line).
        if comment_lines
            .iter()
            .any(|line| looks_like_other_file_header(line, file))
        {
            return None;
        }
        items.push(ParsedPageComment {
            shape: hdr.shape,
            selector: hdr.selector.clone(),
            line: hdr.line,
            quote,
            comment,
            is_gone: hdr.is_gone,
        });
    }

    (!items.is_empty()).then(|| ParsedPageComments {
        path: path.to_owned(),
        file: file.to_owned(),
        items,
    })
}

fn parse_item_header(raw: &str, file: &str) -> Option<(PageShape, Option<String>, Option<usize>, bool)> {
    let body = raw.strip_suffix(':')?;
    let rest = body.strip_prefix(file)?.strip_prefix(", ")?;
    // Strip optional trailing ", comment-<n>.png".
    let rest = strip_picture_suffix(rest);
    // Strip optional leading "line <n>, ".
    let (line, target) = if let Some(after_line) = rest.strip_prefix("line ") {
        let (digits, after) = after_line.split_once(", ")?;
        if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        (digits.parse::<usize>().ok(), after)
    } else {
        (None, rest)
    };
    if target == CHANGED_PART {
        return Some((PageShape::Point, None, None, true));
    }
    let (shape, selector) = if let Some(sel) = target.strip_prefix("element ") {
        (PageShape::Point, sel)
    } else if let Some(sel) = target.strip_prefix("box around ") {
        (PageShape::Box, sel)
    } else if let Some(sel) = target.strip_prefix("arrow to ") {
        (PageShape::Arrow, sel)
    } else if let Some(sel) = target.strip_prefix("free line at ") {
        (PageShape::Pen, sel)
    } else {
        return None;
    };
    if selector.is_empty() {
        return None;
    }
    Some((shape, Some(selector.to_owned()), line, false))
}

fn strip_picture_suffix(s: &str) -> &str {
    let Some((before, suffix)) = s.rsplit_once(", ") else {
        return s;
    };
    let is_pic = suffix
        .strip_prefix("comment-")
        .and_then(|rest| rest.strip_suffix(".png"))
        .is_some_and(|digits| !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()));
    if is_pic { before } else { s }
}

fn looks_like_other_file_header(line: &str, file: &str) -> bool {
    let Some(body) = line.strip_suffix(':') else {
        return false;
    };
    body == file
        || body
            .strip_prefix(file)
            .and_then(|rest| rest.strip_prefix(", "))
            .is_some_and(|rest| {
                rest.starts_with("line ") || rest.starts_with("lines ") || rest == "this passage has changed since"
            })
}

fn tag_kind_of_selector(selector: &str) -> Option<&'static str> {
    let tail = selector.rsplit(" > ").next()?.trim();
    if tail.starts_with('#') || tail.starts_with('.') {
        return None;
    }
    let tag = tail.split([':', '.', '#']).next()?;
    if tag.is_empty() || !tag.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return None;
    }
    let kind = kind_for_tag(&tag.to_ascii_lowercase());
    (kind != "Area").then_some(kind)
}

fn short_name_limit(kind: &str, quote: &str, limit: usize) -> String {
    let cut = cut_chat_words(quote, limit);
    if cut.is_empty() {
        short_name(kind, quote)
    } else {
        format!("{kind} “{cut}”")
    }
}

fn cut_chat_words(text: &str, limit: usize) -> String {
    let words = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let Some((end, _)) = words.char_indices().nth(limit) else {
        return words;
    };
    let head = &words[..end];
    let cut = match head.rfind(char::is_whitespace) {
        Some(space) => head[..space].trim_end(),
        None => head,
    };
    let kept = if cut.is_empty() { head } else { cut };
    format!("{kept}…")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::comments::{Comment, PageElement, PageRect, Place, document_message};

    #[test]
    fn round_trips_click_box_arrow_pen_and_gone_page_comments() {
        let html = "<!doctype html>\n<html>\n<body>\n<h1 id=\"hero\">Big headline</h1>\n<article><p>Team $10</p></article>\n<button id=\"cta\">Start now</button>\n<footer>Fine print</footer>\n</body>\n</html>\n";
        let mut c1 = Comment::on_page("index.html".into(), 1, [10.0, 10.0]);
        c1.text = "Shorter headline.".into();
        c1.page_mut().unwrap().about = Some(PageElement {
            path: "#hero".into(),
            tag: "h1".into(),
            nth: 0,
            count: 1,
            text: "Big headline".into(),
            kind: "Heading".into(),
            name: "Heading “Big headline”".into(),
        });

        let mut c2 = Comment::on_page_shape("index.html".into(), 2, PageShape::Box, [10.0, 20.0]);
        c2.text = "More padding\non top too.".into();
        c2.page_mut().unwrap().about = Some(PageElement {
            path: "body > article".into(),
            tag: "article".into(),
            nth: 0,
            count: 1,
            text: "Team $10".into(),
            kind: "Card".into(),
            name: "Card “Team $10”".into(),
        });

        let mut c3 = Comment::on_page_shape("index.html".into(), 3, PageShape::Arrow, [10.0, 30.0]);
        c3.text = "Stronger contrast.".into();
        c3.page_mut().unwrap().about = Some(PageElement {
            path: "#cta".into(),
            tag: "button".into(),
            nth: 0,
            count: 1,
            text: "Start now".into(),
            kind: "Button".into(),
            name: "Button “Start now”".into(),
        });

        let mut c4 = Comment::on_page_shape("index.html".into(), 4, PageShape::Pen, [10.0, 40.0]);
        c4.text = "Remove this.".into();
        c4.page_mut().unwrap().about = Some(PageElement {
            path: "body > footer".into(),
            tag: "footer".into(),
            nth: 0,
            count: 1,
            text: String::new(),
            kind: "Footer".into(),
            name: "Footer".into(),
        });

        let mut c5 = Comment::on_page("index.html".into(), 5, [10.0, 50.0]);
        c5.text = "Did you remove this?".into();
        c5.page_mut().unwrap().about = Some(PageElement {
            path: "#old".into(),
            tag: "div".into(),
            nth: 0,
            count: 1,
            text: "Old banner".into(),
            kind: "Text".into(),
            name: "Text “Old banner”".into(),
        });

        let place = Place::Page(PageRect::default());
        let msg = document_message(
            "/work/site/index.html",
            html,
            &[
                (&c1, Some(&place), Some("comment-1.png")),
                (&c2, Some(&place), Some("comment-2.png")),
                (&c3, Some(&place), None),
                (&c4, Some(&place), Some("comment-4.png")),
                (&c5, None, Some("comment-5.png")),
            ],
        );

        let parsed = parse_page_comments_message(&msg).expect("should parse page comments");
        assert_eq!(parsed.path, "/work/site/index.html");
        assert_eq!(parsed.file, "index.html");
        assert_eq!(parsed.items.len(), 5);

        assert_eq!(parsed.items[0].shape, PageShape::Point);
        assert_eq!(parsed.items[0].selector.as_deref(), Some("#hero"));
        assert_eq!(parsed.items[0].line, Some(4));
        assert_eq!(parsed.items[0].quote.as_deref(), Some("Big headline"));
        assert_eq!(parsed.items[0].comment, "Shorter headline.");
        assert_eq!(parsed.items[0].subtitle(), "“Big headline”");

        assert_eq!(parsed.items[1].shape, PageShape::Box);
        assert_eq!(parsed.items[1].selector.as_deref(), Some("body > article"));
        assert_eq!(parsed.items[1].comment, "More padding\non top too.");
        assert_eq!(parsed.items[1].subtitle(), "Box around “Team $10”");

        assert_eq!(parsed.items[2].shape, PageShape::Arrow);
        assert_eq!(parsed.items[2].selector.as_deref(), Some("#cta"));
        assert_eq!(parsed.items[2].line, Some(6));
        assert_eq!(parsed.items[2].subtitle(), "Arrow to “Start now”");

        assert_eq!(parsed.items[3].shape, PageShape::Pen);
        assert_eq!(parsed.items[3].selector.as_deref(), Some("body > footer"));
        assert_eq!(parsed.items[3].quote, None);
        assert_eq!(parsed.items[3].subtitle(), "Line at footer");

        assert!(parsed.items[4].is_gone);
        assert_eq!(parsed.items[4].selector, None);
        assert_eq!(parsed.items[4].comment, "Did you remove this?");
        assert_eq!(parsed.items[4].subtitle(), GONE_PART);
    }

    #[test]
    fn rejects_text_line_markdown_and_plain_messages() {
        let text_lines = "Please go through these comments on /work/build.log.\n\nbuild.log, lines 5-6:\n> err\nWhy?\n";
        assert_eq!(parse_page_comments_message(text_lines), None);

        let markdown = "Please go through these comments on /work/notes.md.\n\nnotes.md:\n> hello\nClarify.\n";
        assert_eq!(parse_page_comments_message(markdown), None);

        let plain = "Please update index.html to make the heading shorter.";
        assert_eq!(parse_page_comments_message(plain), None);
    }
}
