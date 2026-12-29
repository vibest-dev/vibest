//! The comments a person writes on a live HTML page, and the message that takes them to an agent.

use serde::Deserialize;

use crate::panel_tabs::file_name;

/// The words of an element that stand in the message.
const QUOTE: usize = 200;

/// What our script in the page says of an element.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct About {
    /// A selector that finds it.
    pub path: String,
    pub tag: String,
    /// Its place among the elements of its tag, from 0, and how many there are.
    pub nth: usize,
    pub count: usize,
    pub text: String,
}

/// What the person drew.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    Point,
    Box,
    Arrow,
    Pen,
}

impl Shape {
    fn words(self) -> &'static str {
        match self {
            Self::Point => "element",
            Self::Box => "box around",
            Self::Arrow => "arrow to",
            Self::Pen => "free line at",
        }
    }
}

/// One comment on its way to an agent.
pub struct Noted<'a> {
    pub shape: Shape,
    pub about: &'a About,
    /// The element is not in the page any more.
    pub is_gone: bool,
    /// The name of its picture.
    pub picture: Option<String>,
    pub said: &'a str,
}

/// The message an agent gets for the comments on the page `path`, whose file holds `html`.
pub fn message(path: &str, html: &str, comments: &[Noted<'_>]) -> String {
    let mut text = format!("Please go through these comments on {path}.\n");
    let name = file_name(path);
    for comment in comments {
        let about = comment.about;
        let mut head = vec![name.to_string()];
        if comment.is_gone {
            head.push("this part has changed since".into());
        } else {
            head.extend(line_of(html, about).map(|line| format!("line {line}")));
            head.push(format!("{} {}", comment.shape.words(), about.path));
        }
        head.extend(comment.picture.clone());
        text += &format!("\n{}:\n", head.join(", "));
        // The words of the whole page would say nothing.
        if !about.text.is_empty() && !["html", "body"].contains(&about.tag.as_str()) {
            text += &format!("> {}\n", cut(&about.text));
        }
        text += &format!("{}\n", comment.said);
    }
    text
}

fn cut(text: &str) -> String {
    match text.char_indices().nth(QUOTE) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.into(),
    }
}

/// The line of an element in the file, from 1. None when the page does not hold as many of its tag as the file, as when a
/// script made some: nobody could tell which one it is.
fn line_of(html: &str, about: &About) -> Option<usize> {
    let starts = starts_of(html, &about.tag);
    let start = *starts.get(about.nth).filter(|_| starts.len() == about.count)?;
    Some(html[..start].matches('\n').count() + 1)
}

/// Where the tags of this name begin, without those in comments and in what is no markup.
fn starts_of(html: &str, tag: &str) -> Vec<usize> {
    let (mut starts, mut at) = (vec![], 0);
    // ASCII letters alone change, so that every place stays.
    let lower = html.to_ascii_lowercase();
    while let Some(found) = lower[at..].find('<').map(|found| at + found) {
        let rest = &lower[found + 1..];
        if let Some(comment) = rest.strip_prefix("!--") {
            at = found + 4 + comment.find("-->").map_or(comment.len(), |end| end + 3);
            continue;
        }
        let name = &rest[..rest
            .find(|c: char| !c.is_ascii_alphanumeric() && c != '-')
            .unwrap_or(rest.len())];
        if name == tag {
            starts.push(found);
        }
        at = found + 1 + name.len();
        if ["script", "style", "textarea", "title"].contains(&name) {
            at += lower[at..].find(&format!("</{name}")).unwrap_or(lower.len() - at);
        }
    }
    starts
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = "<!doctype html>
<style>article > p { color: red }</style>
<!-- <article>old</article> -->
<p id=\"lead\">No card needed to start.</p>
<script>const row = '<article>'</script>
<div id=\"plans\">
  <article>Solo $0</article>
  <ARTICLE class=\"team\">Team $10</ARTICLE>
</div>
";

    fn about(path: &str, tag: &str, nth: usize, count: usize, text: &str) -> About {
        About {
            path: path.into(),
            tag: tag.into(),
            nth,
            count,
            text: text.into(),
        }
    }

    #[test]
    fn a_message_says_where_each_comment_is() {
        let team = about("#plans > article:nth-of-type(2)", "article", 1, 2, "Team $10");
        let lead = about("#lead", "p", 0, 1, "No card needed to start.");
        let noted = |shape, about, picture: &str, said| Noted {
            shape,
            about,
            is_gone: false,
            picture: Some(picture.into()),
            said,
        };
        let page = about("body", "body", 0, 1, "No card needed to start. Solo $0 Team $10");
        let gone = Noted {
            is_gone: true,
            ..noted(Shape::Pen, &lead, "comment-3.png", "Shorter.")
        };
        let comments = [
            noted(Shape::Point, &team, "comment-1.png", "Say how many people it is for."),
            noted(Shape::Arrow, &lead, "comment-2.png", "Say how long the trial is."),
            gone,
            noted(Shape::Pen, &page, "comment-4.png", "Leave this out."),
        ];
        assert_eq!(
            message("/work/artifacts/pricing/index.html", PAGE, &comments),
            "Please go through these comments on /work/artifacts/pricing/index.html.

index.html, line 8, element #plans > article:nth-of-type(2), comment-1.png:
> Team $10
Say how many people it is for.

index.html, line 4, arrow to #lead, comment-2.png:
> No card needed to start.
Say how long the trial is.

index.html, this part has changed since, comment-3.png:
> No card needed to start.
Shorter.

index.html, free line at body, comment-4.png:
Leave this out.
"
        );
    }

    #[test]
    fn a_page_that_a_script_changed_gives_no_line() {
        assert_eq!(line_of(PAGE, &about("", "article", 1, 3, "")), None);
        assert_eq!(line_of("<!-- open", &about("", "p", 0, 1, "")), None);
        assert_eq!(line_of("<script>", &about("", "p", 0, 1, "")), None);
    }

    #[test]
    fn long_words_are_cut() {
        assert_eq!(cut(&"é".repeat(201)).chars().count(), 201);
        assert_eq!(cut("short"), "short");
    }
}
