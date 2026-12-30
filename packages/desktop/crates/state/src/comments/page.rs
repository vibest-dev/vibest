//! Comments anchored to an element of a live HTML page, and the message that takes them to an agent.

use serde::{Deserialize, Serialize};

use crate::panel_tabs::file_name;

/// What stands for an element of an HTML page that is no longer there.
pub const CHANGED_PART: &str = "this part has changed since";

/// Maximum characters of an element's text quoted in the message.
const QUOTE: usize = 200;

/// A 2D point in logical CSS pixels with total equality (normalizing `-0.0` to `0.0`).
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub struct PagePoint {
    pub x: f32,
    pub y: f32,
}

impl PagePoint {
    pub fn new(x: f32, y: f32) -> Self {
        Self {
            x: normalize_zero(x),
            y: normalize_zero(y),
        }
    }

    pub fn from_array([x, y]: [f32; 2]) -> Self {
        Self::new(x, y)
    }

    pub fn array(self) -> [f32; 2] {
        [self.x, self.y]
    }
}

impl PartialEq for PagePoint {
    fn eq(&self, other: &Self) -> bool {
        normalize_zero(self.x).to_bits() == normalize_zero(other.x).to_bits()
            && normalize_zero(self.y).to_bits() == normalize_zero(other.y).to_bits()
    }
}

impl Eq for PagePoint {}

/// Viewport bounding rectangle of an HTML element (`[x, y, width, height]`) with total equality.
#[derive(Clone, Copy, Debug, Default)]
pub struct PageRect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl PageRect {
    pub fn from_array([x, y, w, h]: [f32; 4]) -> Self {
        Self {
            x: normalize_zero(x),
            y: normalize_zero(y),
            w: normalize_zero(w),
            h: normalize_zero(h),
        }
    }

    pub fn array(self) -> [f32; 4] {
        [self.x, self.y, self.w, self.h]
    }
}

impl PartialEq for PageRect {
    fn eq(&self, other: &Self) -> bool {
        normalize_zero(self.x).to_bits() == normalize_zero(other.x).to_bits()
            && normalize_zero(self.y).to_bits() == normalize_zero(other.y).to_bits()
            && normalize_zero(self.w).to_bits() == normalize_zero(other.w).to_bits()
            && normalize_zero(self.h).to_bits() == normalize_zero(other.h).to_bits()
    }
}

impl Eq for PageRect {}

fn normalize_zero(v: f32) -> f32 {
    if v == 0.0 { 0.0 } else { v }
}

/// What our isolated-world script in the page says of a clicked element.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PageElement {
    /// CSS selector that finds the element again.
    pub path: String,
    /// Lowercase tag name (`article`, `p`, ...).
    pub tag: String,
    /// 0-based index among all elements of `tag` in the document, and total count.
    pub nth: usize,
    pub count: usize,
    /// Visible words inside the element (without scripts, styles, or form inputs).
    pub text: String,
}

/// An element of a live HTML page that a comment hangs on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PageAnchor {
    /// The file name shown on cards and in the message.
    pub file: String,
    /// Stable runtime identifier linking this comment to the page script and its screenshot across `id: 0 -> N`.
    pub mark_id: u64,
    /// Before `about` arrives: the clicked viewport point. Once `about` arrives: offset from the element's top-left corner.
    pub offset: PagePoint,
    /// None until the page script answers `kept` with the clicked element.
    pub about: Option<PageElement>,
}

impl PageAnchor {
    pub fn on(file: String, mark_id: u64, at: [f32; 2]) -> Self {
        Self {
            file,
            mark_id,
            offset: PagePoint::from_array(at),
            about: None,
        }
    }

    /// Viewport position of the mark right now. Returns `None` once the element is known and no longer in the page.
    pub fn mark_at(&self, rect: Option<PageRect>) -> Option<[f32; 2]> {
        if self.about.is_none() {
            return Some(self.offset.array());
        }
        rect.map(|rect| [rect.x + self.offset.x, rect.y + self.offset.y])
    }
}

/// Formats one page comment block for the agent message, matching `proposal.md` letter for letter.
pub(super) fn format_page_comment(
    page: &PageAnchor,
    path: &str,
    html: &str,
    is_gone: bool,
    picture: Option<&str>,
    said: &str,
) -> String {
    let name = if page.file.is_empty() {
        file_name(path)
    } else {
        page.file.as_str()
    };
    let mut head = vec![name.to_string()];
    match (&page.about, is_gone) {
        (Some(about), false) => {
            if let Some(line) = line_of(html, about) {
                head.push(format!("line {line}"));
            }
            head.push(format!("element {}", about.path));
        }
        _ => head.push(CHANGED_PART.into()),
    }
    if let Some(picture) = picture {
        head.push(picture.to_string());
    }
    let mut out = format!("\n{}:\n", head.join(", "));
    if let Some(about) = &page.about {
        let words = collapse_spaces(&about.text);
        if !words.is_empty() && !["html", "body"].contains(&about.tag.as_str()) {
            out += &format!("> {}\n", cut_quote(&words));
        }
    }
    out += &format!("{said}\n");
    out
}

fn collapse_spaces(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Cuts an element's quoted text to at most 200 characters, appending `…` when truncated.
pub fn cut_quote(text: &str) -> String {
    match text.char_indices().nth(QUOTE) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.into(),
    }
}

/// The line of an element in `html` (1-based). Returns `None` when the file does not hold as many tags of that name as
/// the live page (for example, when a script added or removed nodes).
pub fn line_of(html: &str, about: &PageElement) -> Option<usize> {
    if about.tag.is_empty() {
        return None;
    }
    let starts = starts_of(html, &about.tag);
    let start = *starts.get(about.nth).filter(|_| starts.len() == about.count)?;
    Some(html[..start].matches('\n').count() + 1)
}

/// Byte offsets where opening tags named `tag` begin, skipping comments and raw text elements.
fn starts_of(html: &str, tag: &str) -> Vec<usize> {
    let (mut starts, mut at) = (vec![], 0);
    // ASCII letters alone change length 1:1, keeping every byte offset aligned with `html`.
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
    use crate::comments::{Comment, Place, Review, document_message};
    use crate::identity::RowId;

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

    fn page_comment(mark_id: u64, about: PageElement, said: &str) -> Comment {
        let mut comment = Comment::on_page("index.html".into(), mark_id, [10.0, 20.0]);
        comment.page_mut().unwrap().about = Some(about);
        comment.text = said.into();
        comment
    }

    #[test]
    fn page_comment_message_matches_proposal_letter_for_letter() {
        let team = page_comment(
            1,
            PageElement {
                path: "#plans > article:nth-of-type(2)".into(),
                tag: "article".into(),
                nth: 1,
                count: 2,
                text: "Team $10 Shared projects. Per person, each month.".into(),
            },
            "Say how many people it is for.",
        );
        let dynamic = page_comment(
            2,
            PageElement {
                path: "#plans > article:nth-of-type(3)".into(),
                tag: "article".into(),
                nth: 2,
                count: 3,
                text: "Enterprise".into(),
            },
            "Add contact link.",
        );
        let no_pic = page_comment(
            3,
            PageElement {
                path: "#lead".into(),
                tag: "p".into(),
                nth: 0,
                count: 1,
                text: "No card needed to start.".into(),
            },
            "Shorter.",
        );
        let gone_with_pic = page_comment(
            4,
            PageElement {
                path: "#lead".into(),
                tag: "p".into(),
                nth: 0,
                count: 1,
                text: "No card needed to start.".into(),
            },
            "Bring this back.",
        );
        let gone_without_pic = page_comment(
            5,
            PageElement {
                path: "#removed".into(),
                tag: "div".into(),
                nth: 0,
                count: 1,
                text: "Old banner".into(),
            },
            "Check spacing.",
        );
        let body = page_comment(
            6,
            PageElement {
                path: "body".into(),
                tag: "body".into(),
                nth: 0,
                count: 1,
                text: "Whole page text".into(),
            },
            "Too wide.",
        );

        let present = Place::Page(PageRect::from_array([0.0, 0.0, 100.0, 40.0]));
        assert_eq!(
            team.location_label(Some(&present), true),
            "index.html, #plans > article:nth-of-type(2)"
        );
        assert_eq!(
            team.location_label(Some(&present), false),
            "#plans > article:nth-of-type(2)"
        );
        assert_eq!(
            gone_with_pic.location_label(None, true),
            "index.html, this part has changed since"
        );
        assert_eq!(gone_with_pic.location_label(None, false), "this part has changed since");

        let msg = document_message(
            "/work/artifacts/pricing/index.html",
            PAGE,
            &[
                (&team, Some(&present), Some("comment-1.png")),
                (&dynamic, Some(&present), Some("comment-2.png")),
                (&no_pic, Some(&present), None),
                (&gone_with_pic, None, Some("comment-4.png")),
                (&gone_without_pic, None, None),
                (&body, Some(&present), Some("comment-6.png")),
            ],
        );
        assert_eq!(
            msg,
            "Please go through these comments on /work/artifacts/pricing/index.html.

index.html, line 8, element #plans > article:nth-of-type(2), comment-1.png:
> Team $10 Shared projects. Per person, each month.
Say how many people it is for.

index.html, element #plans > article:nth-of-type(3), comment-2.png:
> Enterprise
Add contact link.

index.html, line 4, element #lead:
> No card needed to start.
Shorter.

index.html, this part has changed since, comment-4.png:
> No card needed to start.
Bring this back.

index.html, this part has changed since:
> Old banner
Check spacing.

index.html, element body, comment-6.png:
Too wide.
"
        );
    }

    #[test]
    fn a_page_that_a_script_changed_gives_no_line_and_long_quotes_cut_at_200_chars() {
        assert_eq!(
            line_of(
                PAGE,
                &PageElement {
                    path: String::new(),
                    tag: "article".into(),
                    nth: 1,
                    count: 3,
                    text: String::new(),
                }
            ),
            None
        );
        assert_eq!(
            line_of(
                "<!-- open",
                &PageElement {
                    path: String::new(),
                    tag: "p".into(),
                    nth: 0,
                    count: 1,
                    text: String::new(),
                }
            ),
            None
        );
        assert_eq!(cut_quote(&"é".repeat(201)).chars().count(), 201);
        assert!(cut_quote(&"é".repeat(201)).ends_with('…'));
        assert_eq!(cut_quote("short"), "short");
    }

    #[test]
    fn without_page_comments_strips_page_anchors_and_preserves_other_comments() {
        let line_comment = Comment::on_text_lines("index.html".into(), 4..=4, PAGE).unwrap();
        let page = page_comment(
            1,
            PageElement {
                path: "#lead".into(),
                tag: "p".into(),
                nth: 0,
                count: 1,
                text: "No card needed to start.".into(),
            },
            "Keep this",
        );

        let mut page_only = Review {
            writing: Some(page.clone()),
            agent: Some(RowId::session("here", "ses_1")),
            ..Review::default()
        };
        page_only.keep_writing();
        page_only.writing = Some(Comment::on_page("index.html".into(), 2, [5.0, 5.0]));
        assert!(page_only.without_page_comments().is_empty());

        let mut mixed = Review {
            writing: Some(Comment {
                text: "Fix line 4".into(),
                ..line_comment
            }),
            agent: Some(RowId::session("here", "ses_1")),
            ..Review::default()
        };
        mixed.keep_writing();
        mixed.writing = Some(page);
        mixed.keep_writing();
        mixed.writing = Some(Comment::on_page("index.html".into(), 3, [8.0, 8.0]));

        let stripped = mixed.without_page_comments();
        assert_eq!(stripped.comments.len(), 1);
        assert!(stripped.comments[0].text_lines().is_some());
        assert!(stripped.writing.is_none());
        assert_eq!(stripped.agent, Some(RowId::session("here", "ses_1")));
    }
}
