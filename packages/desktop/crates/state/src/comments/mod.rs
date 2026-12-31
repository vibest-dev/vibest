//! The comments a person writes on changed lines or passages of a document, the message that takes them to an agent, and
//! the files the person has seen. The desktop client alone has them.

mod diff;
mod feedback;
mod page;
mod parse_message;
mod passage;
#[cfg(test)]
mod tests;
mod text_lines;

use std::collections::HashMap;
use std::ops::{Range, RangeInclusive};

use serde::{Deserialize, Serialize};
use vibest_api::types::IssueInfo;

use crate::changes::{GroupKind, Selection};
use crate::file_meta::relative_file_path;
use crate::groups::{ProjectGroup, main_session};
use crate::identity::RowId;
use crate::model::Session;
use crate::panel_data::artifact_rel_path;
use crate::panel_tabs::{PanelFile, file_name};
use crate::worktrees::holding;

pub use self::diff::{CHANGED, Line, LineAnchor, Lines, Side, shown_lines, split_file_patches};
pub use self::feedback::{TurnStage, TurnTracker};
pub use self::page::{
    CHANGED_PART, FieldPlace, FieldSide, GONE_PART, PageAnchor, PageDrawing, PageElement, PagePicture, PagePoint,
    PageRect, PageShape, StrokePoint, cut_quote, distinct_file_names, kind_for_tag, line_of, short_name,
};
pub use self::parse_message::{ParsedPageComment, ParsedPageComments, parse_page_comments_message};
pub use self::passage::{CHANGED_PASSAGE, Passage, short_quote};
pub use self::text_lines::{TextLines, format_line_range};

/// What a comment hangs on: lines of a diff, lines of a text file, words of a Markdown document, or an element of a
/// live HTML page.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Anchor {
    Lines(LineAnchor),
    TextLines(TextLines),
    Passage(Passage),
    Page(PageAnchor),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Comment {
    /// 0 until a review has it.
    pub id: u64,
    #[serde(flatten)]
    pub anchor: Anchor,
    pub text: String,
    /// The text that went to an agent last.
    pub sent: Option<String>,
}

/// Where the lines, words, or page element of a comment are now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Place {
    Lines { group: Option<GroupKind>, lines: Lines },
    TextLines(RangeInclusive<usize>),
    Passage(Range<usize>),
    Page(PageRect),
}

impl Place {
    pub fn lines(&self) -> Option<(Option<GroupKind>, Lines)> {
        match self {
            Self::Lines { group, lines } => Some((*group, *lines)),
            Self::TextLines(_) | Self::Passage(_) | Self::Page(_) => None,
        }
    }

    pub fn text_lines(&self) -> Option<&RangeInclusive<usize>> {
        match self {
            Self::TextLines(range) => Some(range),
            Self::Lines { .. } | Self::Passage(_) | Self::Page(_) => None,
        }
    }

    pub fn passage(&self) -> Option<&Range<usize>> {
        match self {
            Self::Passage(range) => Some(range),
            Self::Lines { .. } | Self::TextLines(_) | Self::Page(_) => None,
        }
    }

    pub fn page(&self) -> Option<PageRect> {
        match self {
            Self::Page(rect) => Some(*rect),
            Self::Lines { .. } | Self::TextLines(_) | Self::Passage(_) => None,
        }
    }
}

impl Comment {
    /// A comment on these lines of a changed file's patch, which says nothing yet. None when the patch does not have them.
    pub fn on(file: Selection, lines: Lines, patch: &str) -> Option<Self> {
        let anchor = LineAnchor::on(Some(file.group), file.path, lines, patch)?;
        Some(Self {
            id: 0,
            anchor: Anchor::Lines(anchor),
            text: String::new(),
            sent: None,
        })
    }

    /// A comment on these lines of a pull request's patch, which says nothing yet.
    pub fn on_diff(path: String, lines: Lines, patch: &str) -> Option<Self> {
        let anchor = LineAnchor::on(None, path, lines, patch)?;
        Some(Self {
            id: 0,
            anchor: Anchor::Lines(anchor),
            text: String::new(),
            sent: None,
        })
    }

    /// A comment on these lines of a text file, which says nothing yet.
    pub fn on_text_lines(file: String, lines: RangeInclusive<usize>, text: &str) -> Option<Self> {
        let anchor = TextLines::on(file, lines, text)?;
        Some(Self {
            id: 0,
            anchor: Anchor::TextLines(anchor),
            text: String::new(),
            sent: None,
        })
    }

    /// A comment on these words of a Markdown document, which says nothing yet.
    pub fn on_passage(file: String, quote: String, range: Range<usize>, document: &str) -> Option<Self> {
        let anchor = Passage::on(file, quote, range, document)?;
        Some(Self {
            id: 0,
            anchor: Anchor::Passage(anchor),
            text: String::new(),
            sent: None,
        })
    }

    /// A comment on an element of a live HTML page, which says nothing yet.
    pub fn on_page(file: String, mark_id: u64, at: [f32; 2]) -> Self {
        Self::on_page_shape(file, mark_id, PageShape::Point, at)
    }

    /// A comment on an element of a live HTML page marked by a click or drawn shape.
    pub fn on_page_shape(file: String, mark_id: u64, shape: PageShape, at: [f32; 2]) -> Self {
        Self {
            id: 0,
            anchor: Anchor::Page(PageAnchor::on_shape(file, mark_id, shape, at)),
            text: String::new(),
            sent: None,
        }
    }

    /// Whether the next message takes it along: it is new, or it was edited since the last one.
    pub fn is_unsent(&self) -> bool {
        self.sent.as_ref() != Some(&self.text)
    }

    pub fn line_anchor(&self) -> Option<&LineAnchor> {
        match &self.anchor {
            Anchor::Lines(anchor) => Some(anchor),
            Anchor::TextLines(_) | Anchor::Passage(_) | Anchor::Page(_) => None,
        }
    }

    pub fn text_lines(&self) -> Option<&TextLines> {
        match &self.anchor {
            Anchor::TextLines(lines) => Some(lines),
            Anchor::Lines(_) | Anchor::Passage(_) | Anchor::Page(_) => None,
        }
    }

    pub fn passage(&self) -> Option<&Passage> {
        match &self.anchor {
            Anchor::Passage(passage) => Some(passage),
            Anchor::Lines(_) | Anchor::TextLines(_) | Anchor::Page(_) => None,
        }
    }

    pub fn page(&self) -> Option<&PageAnchor> {
        match &self.anchor {
            Anchor::Page(page) => Some(page),
            Anchor::Lines(_) | Anchor::TextLines(_) | Anchor::Passage(_) => None,
        }
    }

    pub fn page_mut(&mut self) -> Option<&mut PageAnchor> {
        match &mut self.anchor {
            Anchor::Page(page) => Some(page),
            Anchor::Lines(_) | Anchor::TextLines(_) | Anchor::Passage(_) => None,
        }
    }

    pub fn path(&self) -> &str {
        match &self.anchor {
            Anchor::Lines(line) => &line.path,
            Anchor::TextLines(lines) => &lines.file,
            Anchor::Passage(passage) => &passage.file,
            Anchor::Page(page) => &page.file,
        }
    }

    /// Where its lines are in the diffs of its file now: in the group it was written in, else in another one. None when
    /// they changed, or when the lines around do not tell which of several places it is.
    pub fn place(&self, diffs: Vec<(GroupKind, &str)>) -> Option<Place> {
        let (group, lines) = self.line_anchor()?.place(diffs)?;
        Some(Place::Lines {
            group: Some(group),
            lines,
        })
    }

    /// Where its lines are in one file's diff now (for a pull request).
    pub fn place_in_diff(&self, patch: &str) -> Option<Place> {
        let lines = self.line_anchor()?.unique_in(patch)?;
        Some(Place::Lines { group: None, lines })
    }

    /// Where its lines or words are in an open text file now (`document` is the frontmatter-stripped Markdown body, if any).
    pub fn place_in_text(&self, text: &str, document: Option<&str>) -> Option<Place> {
        match &self.anchor {
            Anchor::TextLines(lines) => lines.place(text).map(Place::TextLines),
            Anchor::Passage(passage) => passage.place(document?).map(Place::Passage),
            Anchor::Lines(_) | Anchor::Page(_) => None,
        }
    }

    /// The place shown at the top of a card or editor.
    pub fn location_label(&self, place: Option<&Place>, with_file: bool) -> String {
        match &self.anchor {
            Anchor::Lines(line) => {
                let at = match place.and_then(Place::lines) {
                    Some((_, lines)) => lines.label(),
                    None => CHANGED.into(),
                };
                match with_file {
                    true => format!("{}, {at}", line.path),
                    false => at,
                }
            }
            Anchor::TextLines(lines) => {
                let at = match place.and_then(Place::text_lines) {
                    Some(range) => format_line_range(range),
                    None => CHANGED_PASSAGE.into(),
                };
                match with_file {
                    true => format!("{}, {at}", lines.file),
                    false => at,
                }
            }
            Anchor::Passage(passage) => match (place.is_some(), with_file) {
                (true, true) => format!("{}, “{}”", passage.file, short_quote(&passage.quote)),
                (true, false) => format!("“{}”", passage::one_line(&passage.quote)),
                (false, true) => format!("{}, {CHANGED_PASSAGE}", passage.file),
                (false, false) => CHANGED_PASSAGE.into(),
            },
            Anchor::Page(page) => match (&page.about, place.and_then(Place::page).is_some()) {
                (None, _) => page.file.clone(),
                (Some(_), true) => page.display_name(),
                (Some(_), false) => GONE_PART.into(),
            },
        }
    }

    fn sort_key(&self) -> (&str, u8, usize) {
        match &self.anchor {
            Anchor::Page(page) => (&page.file, 0, usize::try_from(self.id).unwrap_or(usize::MAX)),
            Anchor::Lines(line) => (&line.path, 1, line.lines.start.number),
            Anchor::TextLines(lines) => (&lines.file, 1, lines.start),
            Anchor::Passage(passage) => (&passage.file, 1, passage.offset),
        }
    }
}

/// A file the person has seen, in the group they saw it in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Seen {
    #[serde(flatten)]
    pub file: Selection,
    /// The version of its diff.
    pub version: String,
}

/// What tells one version of a file's diff from another: what git writes above the lines, with the hashes of both sides.
pub fn version(patch: &str) -> String {
    let above: Vec<&str> = patch.lines().take_while(|line| !line.starts_with("@@")).collect();
    above.join("\n")
}

/// What a person said about a branch, a pull request or a document, and what they have seen of a branch.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Review {
    pub comments: Vec<Comment>,
    /// The comment in the editor, with its text so far.
    pub writing: Option<Comment>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub seen: Vec<Seen>,
    /// The session the person chose to get the comments, by its key.
    #[serde(rename = "recipient")]
    pub agent: Option<RowId>,
    /// The session these comments belong to, used to clear unsent comments and pictures when it is archived.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<RowId>,
}

impl Review {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    pub fn get(&self, id: u64) -> Option<&Comment> {
        self.comments.iter().find(|comment| comment.id == id)
    }

    /// The comments and the one in the editor.
    pub fn all(&self) -> impl Iterator<Item = &Comment> {
        self.comments.iter().chain(&self.writing)
    }

    /// Takes the comment out of the editor into the list: its new text, or the comment itself, after those above it in
    /// its file. One that says nothing is dropped; a kept page comment whose words were deleted is removed. Returns
    /// the number of a new one.
    pub fn keep_writing(&mut self) -> Option<u64> {
        let mut comment = self.writing.take()?;
        comment.text = comment.text.trim().into();
        if comment.text.is_empty() {
            if comment.id != 0 && comment.page().is_some() {
                self.comments.retain(|each| each.id != comment.id);
            }
            return None;
        }
        if let Some(before) = self.comments.iter_mut().find(|each| each.id == comment.id) {
            before.text = comment.text;
            return None;
        }
        let id = self.comments.iter().map(|each| each.id).max().unwrap_or(0) + 1;
        comment.id = id;
        self.comments.push(comment);
        self.comments.sort_by(|a, b| a.sort_key().cmp(&b.sort_key()));
        Some(id)
    }

    /// Takes a comment away, also out of the editor.
    pub fn remove(&mut self, id: u64) {
        self.comments.retain(|comment| comment.id != id);
        self.writing.take_if(|comment| comment.id == id);
    }

    /// What the next message takes along.
    pub fn unsent(&self) -> Vec<Comment> {
        self.comments
            .iter()
            .filter(|comment| comment.is_unsent())
            .cloned()
            .collect()
    }

    /// 1-based sequential number of `comment` in the next outgoing message (page comments in creation order, then
    /// source-line comments; taking one away closes the gap). Returns `None` for already-sent comments.
    pub fn message_number(&self, comment: &Comment) -> Option<usize> {
        if comment.id == 0 {
            if comment.page().is_some() {
                let pages = self
                    .comments
                    .iter()
                    .filter(|each| each.is_unsent() && each.page().is_some())
                    .count();
                return Some(pages + 1);
            }
            return Some(self.comments.iter().filter(|each| each.is_unsent()).count() + 1);
        }
        self.comments
            .iter()
            .filter(|each| each.is_unsent())
            .position(|each| each.id == comment.id)
            .map(|index| index + 1)
    }

    /// Notes what went to an agent. Sent page comments leave the store unless edited in the meantime; other comments
    /// record the sent text and stay unsent if edited in the meantime.
    pub fn sent(&mut self, went: &[Comment]) {
        let writing = self.writing.as_ref();
        let mut drop_writing = false;
        self.comments.retain_mut(|comment| {
            let Some(sent_copy) = went.iter().find(|each| each.id == comment.id) else {
                return true;
            };
            if comment.page().is_some() {
                let changed_here = comment.text != sent_copy.text;
                let changed_in_editor = writing.is_some_and(|w| w.id == comment.id && w.text.trim() != sent_copy.text);
                if changed_here || changed_in_editor {
                    return true;
                }
                if writing.is_some_and(|w| w.id == comment.id) {
                    drop_writing = true;
                }
                return false;
            }
            comment.sent = Some(sent_copy.text.clone());
            true
        });
        if drop_writing {
            self.writing = None;
        }
    }

    /// A copy with all live-page comments left out so older clients can still read `state.json`.
    pub fn without_page_comments(&self) -> Self {
        let comments: Vec<Comment> = self
            .comments
            .iter()
            .filter(|comment| comment.page().is_none())
            .cloned()
            .collect();
        let writing = self
            .writing
            .as_ref()
            .filter(|comment| comment.page().is_none())
            .cloned();
        let had_page = self.comments.len() != comments.len()
            || self.writing.as_ref().is_some_and(|comment| comment.page().is_some());
        let empty_non_page = comments.is_empty() && writing.is_none() && self.seen.is_empty();
        let agent = if had_page && empty_non_page {
            None
        } else {
            self.agent.clone()
        };
        let session = if comments.is_empty() && writing.is_none() {
            None
        } else {
            self.session.clone()
        };
        Self {
            comments,
            writing,
            seen: self.seen.clone(),
            agent,
            session,
        }
    }

    /// A copy holding only unsent live-page comments (and any non-empty or edited live-page draft) for persistence
    /// under `"pageReviews"` in `state.json`.
    pub fn only_page_comments(&self) -> Self {
        let comments: Vec<Comment> = self
            .comments
            .iter()
            .filter(|comment| comment.page().is_some() && comment.is_unsent())
            .cloned()
            .collect();
        let writing = self
            .writing
            .as_ref()
            .filter(|comment| comment.page().is_some() && (comment.id != 0 || !comment.text.trim().is_empty()))
            .cloned();
        if comments.is_empty() && writing.is_none() {
            return Self::default();
        }
        Self {
            comments,
            writing,
            seen: vec![],
            agent: self.agent.clone(),
            session: self.session.clone(),
        }
    }

    /// Merges restored live-page comments into an existing review, reassigning any comment ids that collided with
    /// comments saved by an older client.
    pub fn merge_page_review(&mut self, page_review: Self) {
        let mut next_id = self.comments.iter().map(|comment| comment.id).max().unwrap_or(0) + 1;
        let mut remapped = HashMap::new();
        for mut comment in page_review.comments {
            if comment.page().is_none() || !comment.is_unsent() {
                continue;
            }
            if comment.id == 0 || self.comments.iter().any(|existing| existing.id == comment.id) {
                let old_id = comment.id;
                comment.id = next_id;
                next_id += 1;
                if old_id != 0 {
                    remapped.insert(old_id, comment.id);
                }
            } else {
                next_id = next_id.max(comment.id + 1);
            }
            self.comments.push(comment);
        }
        self.comments.sort_by(|a, b| a.sort_key().cmp(&b.sort_key()));
        if let Some(mut writing) = page_review
            .writing
            .filter(|comment| comment.page().is_some() && (comment.id != 0 || !comment.text.trim().is_empty()))
        {
            if let Some(&new_id) = remapped.get(&writing.id) {
                writing.id = new_id;
            }
            if self.writing.is_none() {
                self.writing = Some(writing);
            } else if writing.id == 0 && !writing.text.trim().is_empty() {
                writing.id = next_id;
                writing.text = writing.text.trim().into();
                self.comments.push(writing);
                self.comments.sort_by(|a, b| a.sort_key().cmp(&b.sort_key()));
            }
        }
        if self.agent.is_none() {
            self.agent = page_review.agent;
        }
        if self.session.is_none() {
            self.session = page_review.session;
        }
    }

    /// Filenames of saved mark pictures referenced by this review.
    pub fn page_picture_files(&self) -> impl Iterator<Item = &str> {
        self.all()
            .filter_map(|comment| comment.page()?.picture.as_ref().map(|pic| pic.file.as_str()))
    }
}

/// What the comments in one message are about.
#[derive(Clone, Copy, Debug)]
pub enum Subject<'a> {
    Branch { branch: &'a str, folder: &'a str },
    Pull { number: u64, title: &'a str, head: &'a str },
    Document { path: &'a str },
}

/// The message an agent gets: what the comments are about, and for each comment its file, where its lines or words are
/// now, and their text.
pub fn message(subject: Subject<'_>, comments: &[(&Comment, Option<&Place>)]) -> String {
    let entries: Vec<_> = comments
        .iter()
        .map(|&(comment, place)| (comment, place, None))
        .collect();
    format_message(subject, "", &entries)
}

/// The message an agent gets for a document or live HTML page, naming each page comment's line (when certain), element
/// selector, and screenshot filename (when taken), while also supporting any text-line or passage comments on the same file.
pub fn document_message(path: &str, body: &str, comments: &[(&Comment, Option<&Place>, Option<&str>)]) -> String {
    format_message(Subject::Document { path }, body, comments)
}

/// Formats unsent comments on one file opened from an Attention question into plain text blocks (`label`, line or
/// element or passage, quoted words, remark) without screenshot filenames, for appending below the question's answer.
pub fn attention_file_comments_message(
    label: &str,
    body: &str,
    document: Option<&str>,
    comments: &[(&Comment, bool)],
) -> String {
    let mut out = String::new();
    for &(comment, is_gone) in comments {
        let said = &comment.text;
        match &comment.anchor {
            Anchor::Page(page) => {
                out += &page::format_page_comment(page, label, body, is_gone, None, said);
            }
            Anchor::TextLines(lines) => {
                let name = if label.is_empty() { lines.file.as_str() } else { label };
                let place = comment.place_in_text(body, document);
                out += &format_text_lines_comment(lines, name, place.as_ref(), said);
            }
            Anchor::Passage(passage) => {
                let name = if label.is_empty() { passage.file.as_str() } else { label };
                let place = comment.place_in_text(body, document);
                out += &format_passage_comment(passage, name, place.as_ref(), said);
            }
            Anchor::Lines(_) => {}
        }
    }
    out
}

/// Appends formatted Attention page comments below an answer message, or returns the comments alone when the answer
/// text is empty (e.g. pressing Send on a question without a form after writing page comments).
pub fn append_attention_comments(base: Option<String>, comments: &str) -> Option<String> {
    let comments = comments.trim();
    if comments.is_empty() {
        return base;
    }
    match base {
        Some(text) if !text.trim().is_empty() => Some(format!("{}\n\n{comments}", text.trim_end())),
        _ => Some(comments.to_owned()),
    }
}

fn format_message(subject: Subject<'_>, body: &str, comments: &[(&Comment, Option<&Place>, Option<&str>)]) -> String {
    let mut text = match subject {
        Subject::Branch { branch, folder } => {
            format!("Please go through these comments on the changes of {branch} in {folder}.\n")
        }
        Subject::Pull { number, title, head } => {
            format!("Please go through these comments on pull request #{number} ({title}) on {head}.\n")
        }
        Subject::Document { path } => format!("Please go through these comments on {path}.\n"),
    };
    let doc_path = match subject {
        Subject::Document { path } => path,
        _ => "",
    };
    for &(comment, place, picture) in comments {
        let said = &comment.text;
        match &comment.anchor {
            Anchor::Lines(line) => {
                // Longer than any fence in the lines themselves.
                let mut fence = "```".to_string();
                while line.marked.contains(&fence) {
                    fence.push('`');
                }
                let lines = match place.and_then(Place::lines) {
                    Some((_, lines)) => lines.label(),
                    None => CHANGED.into(),
                };
                text += &format!(
                    "\n{}, {lines}:\n{fence}diff\n{}\n{fence}\n{said}\n",
                    line.path, line.marked
                );
            }
            Anchor::TextLines(lines) => {
                text += &format_text_lines_comment(lines, &lines.file, place, said);
            }
            Anchor::Passage(passage) => {
                text += &format_passage_comment(passage, &passage.file, place, said);
            }
            Anchor::Page(page) => {
                let is_gone = place.and_then(Place::page).is_none();
                let label = if page.file.is_empty() {
                    file_name(doc_path)
                } else {
                    page.file.as_str()
                };
                text += &page::format_page_comment(page, label, body, is_gone, picture, said);
            }
        }
    }
    text
}

fn format_text_lines_comment(lines: &TextLines, name: &str, place: Option<&Place>, said: &str) -> String {
    let quoted = quote_lines(lines.marked.split('\n'));
    let head = match place.and_then(Place::text_lines) {
        Some(range) => format!("{name}, {}:", format_line_range(range)),
        None => format!("{name}, {CHANGED_PASSAGE}:"),
    };
    format!("\n{head}\n{quoted}\n{said}\n")
}

fn format_passage_comment(passage: &Passage, name: &str, place: Option<&Place>, said: &str) -> String {
    let quoted = quote_lines(passage.quote.lines());
    let head = match place {
        Some(_) => format!("{name}:"),
        None => format!("{name}, {CHANGED_PASSAGE}:"),
    };
    format!("\n{head}\n{quoted}\n{said}\n")
}

fn quote_lines<'a>(lines: impl Iterator<Item = &'a str>) -> String {
    lines
        .map(|line| {
            if line.is_empty() {
                ">".into()
            } else {
                format!("> {line}")
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The session a person explicitly chose for a review, if it is still live.
pub fn chosen_agent<'a>(sessions: &'a [Session], chosen: Option<&RowId>) -> Option<&'a Session> {
    let chosen = chosen?;
    sessions.iter().find(|session| session.key() == *chosen)
}

/// The main live session of a project.
pub fn default_agent(group: &ProjectGroup) -> Option<&Session> {
    main_session(&group.tops)
        .or_else(|| group.tops.first())
        .or_else(|| group.sessions.first())
}

/// The default session for comments on a pull request: the session on its branch, else the main agent of the project.
pub fn pull_agent<'a>(group: &'a ProjectGroup, branch: &str, worker: Option<&'a Session>) -> Option<&'a Session> {
    worker
        .or_else(|| {
            (!branch.is_empty())
                .then(|| group.sessions.iter().find(|session| session.branch == branch))
                .flatten()
        })
        .or_else(|| default_agent(group))
}

fn artifact_tail(file: &PanelFile) -> Option<&str> {
    if let Some(rel) = relative_file_path(file, None) {
        return artifact_rel_path(rel);
    }
    file.path
        .rsplit_once("/artifacts/")
        .map(|(_, tail)| tail)
        .filter(|tail| !tail.is_empty())
}

/// The default session for comments on a document: the session that wrote it when Vibest knows it (from an issue linking
/// the artifact, or from the worktree holding the file), else the main agent of the project.
pub fn document_agent<'a>(
    group: &'a ProjectGroup,
    issues: &[IssueInfo],
    file: &PanelFile,
    environment_id: Option<&str>,
) -> Option<&'a Session> {
    if let Some(rel) = artifact_tail(file) {
        let mut live: Vec<&Session> = issues
            .iter()
            .filter(|issue| {
                issue
                    .artifacts
                    .iter()
                    .any(|reference| artifact_rel_path(reference) == Some(rel))
            })
            .flat_map(|issue| &issue.sessions)
            .filter_map(|reference| {
                group
                    .sessions
                    .iter()
                    .find(|session| session.is(reference.environment_id.as_str(), reference.session_id.as_str()))
            })
            .collect();
        live.sort_by(|a, b| b.active_at().total_cmp(&a.active_at()));
        if let Some(writer) = live.first().copied() {
            return Some(writer);
        }
    }
    if file.project.is_none() {
        let on_machine = |session: &&Session| environment_id.is_none_or(|env| session.environment_id() == env);
        let folders: Vec<&str> = group
            .sessions
            .iter()
            .filter(on_machine)
            .map(|session| session.session.directory.as_str())
            .collect();
        if let Some(folder) = holding(folders, &file.path) {
            let mut in_folder: Vec<&Session> = group
                .sessions
                .iter()
                .filter(on_machine)
                .filter(|session| session.session.directory == folder)
                .collect();
            if in_folder.len() == 1 {
                return in_folder.pop();
            }
            if let Some(main) = main_session(in_folder.iter().copied()) {
                return Some(main);
            }
            if let Some(first) = in_folder.first().copied() {
                return Some(first);
            }
        }
    }
    default_agent(group)
}
