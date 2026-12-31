//! Comments anchored to an element of a live HTML page, and the message that takes them to an agent.

use serde::{Deserialize, Serialize};

use crate::panel_tabs::file_name;

/// What stands in the agent message for an element of an HTML page that is no longer there.
pub const CHANGED_PART: &str = "this part has changed since";

/// What stands on screen (list, tag, card) when the element of a comment is no longer on the page.
pub const GONE_PART: &str = "This part is gone";

/// Maximum characters of an element's text quoted in the message.
const QUOTE: usize = 200;

/// Maximum characters of an element's words shown in its on-screen name.
const NAME_WORDS: usize = 30;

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
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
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

/// Which side of the marked part the comment field was placed on by `page.js`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum FieldSide {
    Right,
    Left,
    #[default]
    Below,
    Above,
    At,
}

/// Field offset `[dx, dy]` relative to the part's outline upper-left corner, chosen once when the part is marked or
/// changed so the field follows scrolling without jumping while typing.
#[derive(Clone, Copy, Debug, Default)]
pub struct FieldPlace {
    pub side: FieldSide,
    pub dx: f32,
    pub dy: f32,
}

impl FieldPlace {
    pub fn new(side: FieldSide, dx: f32, dy: f32) -> Self {
        Self {
            side,
            dx: normalize_zero(dx),
            dy: normalize_zero(dy),
        }
    }
}

impl PartialEq for FieldPlace {
    fn eq(&self, other: &Self) -> bool {
        self.side == other.side
            && normalize_zero(self.dx).to_bits() == normalize_zero(other.dx).to_bits()
            && normalize_zero(self.dy).to_bits() == normalize_zero(other.dy).to_bits()
    }
}

impl Eq for FieldPlace {}

fn normalize_zero(v: f32) -> f32 {
    if v == 0.0 { 0.0 } else { v }
}

fn normalize_zero_f64(v: f64) -> f64 {
    if v == 0.0 { 0.0 } else { v }
}

/// One sampled point of a persisted freehand pen stroke relative to its anchored element.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub struct StrokePoint {
    pub at: PagePoint,
    pub time: f64,
}

impl StrokePoint {
    pub fn new(at: [f32; 2], time: f64) -> Self {
        Self {
            at: PagePoint::from_array(at),
            time: normalize_zero_f64(time),
        }
    }
}

impl PartialEq for StrokePoint {
    fn eq(&self, other: &Self) -> bool {
        self.at == other.at && normalize_zero_f64(self.time).to_bits() == normalize_zero_f64(other.time).to_bits()
    }
}

impl Eq for StrokePoint {}

/// Drawn shape geometry stored relative to the anchored element's top-left corner so it survives reloads and restarts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PageDrawing {
    Box { rect: PageRect },
    Arrow { from: PagePoint, to: PagePoint },
    Pen { samples: Vec<StrokePoint> },
}

/// Metadata for a mark's bare PNG screenshot stored as a file beside `state.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PagePicture {
    /// Filename inside the mark-pictures folder beside `state.json` (plain basename only).
    pub file: String,
    /// Element's viewport rectangle `[x, y, width, height]` when the picture was taken.
    pub rect: PageRect,
    /// Page scroll position `[x, y]` when the picture was taken (used by "Before").
    pub scroll: PagePoint,
    /// Logical viewport size `[width, height]` in points when the picture was taken.
    pub size: PagePoint,
    /// Whether the page was rendered in dark mode when the picture was taken.
    #[serde(default)]
    pub dark: bool,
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
    /// Human-readable kind (`Heading`, `Button`, `Text`, `Picture`, ...).
    #[serde(default)]
    pub kind: String,
    /// Human-readable label shown on screen (kind plus first words, never the CSS path).
    #[serde(default)]
    pub name: String,
}

impl PageElement {
    /// Human-readable kind (`Heading`, `Button`, `Text`, `Area`, ...).
    pub fn kind_name(&self) -> &str {
        if self.kind.is_empty() {
            kind_for_tag(&self.tag)
        } else {
            self.kind.as_str()
        }
    }

    /// Human-readable name shown on tags, cards, and the list (never the CSS selector path).
    pub fn display_name(&self) -> String {
        if !self.name.is_empty() {
            return self.name.clone();
        }
        short_name(self.kind_name(), &self.text)
    }
}

/// Human-readable kind name for an HTML tag, matching `page.js`.
pub fn kind_for_tag(tag: &str) -> &'static str {
    match tag {
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => "Heading",
        "p" => "Text",
        "a" => "Link",
        "button" => "Button",
        "img" | "picture" | "canvas" | "video" => "Picture",
        "iframe" => "Embedded page",
        "li" | "label" => "Row",
        "ul" | "ol" => "List",
        "pre" | "code" => "Code",
        "input" | "textarea" | "select" => "Field",
        "header" => "Header",
        "footer" => "Footer",
        "nav" => "Menu",
        "table" => "Table",
        "article" => "Card",
        "svg" => "Icon",
        _ => "Area",
    }
}

/// Formats `kind` plus the first words of `text` (cut at a word boundary before 30 characters), or `kind` alone when
/// `text` is empty.
pub fn short_name(kind: &str, text: &str) -> String {
    let words = collapse_spaces(text);
    if words.is_empty() {
        return kind.to_owned();
    }
    format!("{kind} “{}”", cut_words(&words, NAME_WORDS))
}

pub(super) fn cut_words(text: &str, limit: usize) -> String {
    let Some((end, _)) = text.char_indices().nth(limit) else {
        return text.into();
    };
    let head = &text[..end];
    let cut = match head.rfind(char::is_whitespace) {
        Some(space) => head[..space].trim_end(),
        None => head,
    };
    let kept = if cut.is_empty() { head } else { cut };
    format!("{kept}…")
}

/// How a person marked a part of a live HTML page.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PageShape {
    #[default]
    Point,
    Box,
    Arrow,
    Pen,
}

impl PageShape {
    /// Prefix placed before the CSS selector in the agent message (`proposal.md`).
    pub fn message_prefix(self) -> &'static str {
        match self {
            Self::Point => "element",
            Self::Box => "box around",
            Self::Arrow => "arrow to",
            Self::Pen => "free line at",
        }
    }

    /// On-screen label for `about`: full element name for a click, or `"Box around <kind>"`, `"Arrow to <kind>"`,
    /// `"Line at <kind>"` for drawn shapes.
    pub fn label(self, about: &PageElement) -> String {
        match self.lead() {
            None => about.display_name(),
            Some(lead) => format!("{lead} {}", about.kind_name().to_lowercase()),
        }
    }

    /// The words a drawn shape's name starts with; a click has none.
    pub(super) fn lead(self) -> Option<&'static str> {
        match self {
            Self::Point => None,
            Self::Box => Some("Box around"),
            Self::Arrow => Some("Arrow to"),
            Self::Pen => Some("Line at"),
        }
    }
}

/// An element of a live HTML page that a comment hangs on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PageAnchor {
    /// The file name shown on cards and in the message.
    pub file: String,
    /// Stable runtime identifier linking this comment to the page script and its screenshot across `id: 0 -> N`.
    pub mark_id: u64,
    /// Whether this mark came from a click (`Point`) or a drawn shape (`Box`, `Arrow`, `Pen`).
    #[serde(default)]
    pub shape: PageShape,
    /// Before `about` arrives: the clicked viewport point. Once `about` arrives: offset from the element's top-left corner.
    pub offset: PagePoint,
    /// None until the page script answers `kept` with the clicked element.
    pub about: Option<PageElement>,
    /// Drawn shape geometry relative to the anchored element's top-left corner (`Box`, `Arrow`, `Pen`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drawing: Option<PageDrawing>,
    /// Saved bare screenshot metadata whose PNG file lives beside `state.json`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picture: Option<PagePicture>,
}

impl PageAnchor {
    pub fn on(file: String, mark_id: u64, at: [f32; 2]) -> Self {
        Self::on_shape(file, mark_id, PageShape::Point, at)
    }

    pub fn on_shape(file: String, mark_id: u64, shape: PageShape, at: [f32; 2]) -> Self {
        Self {
            file,
            mark_id,
            shape,
            offset: PagePoint::from_array(at),
            about: None,
            drawing: None,
            picture: None,
        }
    }

    /// On-screen label for this anchor (or file name while waiting for `about`).
    pub fn display_name(&self) -> String {
        match &self.about {
            Some(about) => self.shape.label(about),
            None => self.file.clone(),
        }
    }
}

/// Shortest trailing path suffix for each path in `paths` that tells distinct paths apart (`v1/index.html` and
/// `v2/index.html` when basenames collide; just `v1.html` and `v2.html` when basenames are unique).
pub fn distinct_file_names(paths: &[&str]) -> Vec<String> {
    let parts: Vec<Vec<&str>> = paths
        .iter()
        .map(|path| path.split(['/', '\\']).filter(|part| !part.is_empty()).collect())
        .collect();
    parts
        .iter()
        .enumerate()
        .map(|(i, own)| {
            if own.is_empty() {
                return paths[i].to_owned();
            }
            let take = (1..=own.len())
                .find(|&k| {
                    let suffix = &own[own.len() - k..];
                    !parts.iter().enumerate().any(|(j, other)| {
                        j != i && other != own && other.len() >= k && &other[other.len() - k..] == suffix
                    })
                })
                .unwrap_or(own.len());
            own[own.len() - take..].join("/")
        })
        .collect()
}

/// Formats one page comment block for the agent message, matching `proposal.md` letter for letter.
pub(super) fn format_page_comment(
    page: &PageAnchor,
    label: &str,
    html: &str,
    is_gone: bool,
    picture: Option<&str>,
    said: &str,
) -> String {
    let name = if !label.is_empty() {
        label
    } else if !page.file.is_empty() {
        page.file.as_str()
    } else {
        file_name(label)
    };
    let mut head = vec![name.to_string()];
    match (&page.about, is_gone) {
        (Some(about), false) => {
            if let Some(line) = line_of(html, about) {
                head.push(format!("line {line}"));
            }
            head.push(format!("{} {}", page.shape.message_prefix(), about.path));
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

pub(super) fn collapse_spaces(text: &str) -> String {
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
#[path = "page_tests.rs"]
mod tests;
