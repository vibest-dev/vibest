//! Persistence projections for [`Review`] across `"reviews"` (older-client-safe non-page comments) and `"pageReviews"`
//! (live-page comments and Attention question comments).

use std::collections::HashMap;

use super::{Comment, Review};

impl Review {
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
            project: None,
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
            project: None,
        }
    }

    /// A copy holding all unsent Attention comments (live-page, Markdown passage, and code lines) and any non-empty
    /// or edited draft, without pictures, for persistence under `"pageReviews"` in `state.json`.
    pub fn only_attention_comments(&self) -> Self {
        let strip_picture = |mut comment: Comment| {
            if let Some(page) = comment.page_mut() {
                page.picture = None;
            }
            comment
        };
        let comments: Vec<Comment> = self
            .comments
            .iter()
            .filter(|comment| comment.is_unsent())
            .cloned()
            .map(strip_picture)
            .collect();
        let writing = self
            .writing
            .as_ref()
            .filter(|comment| comment.id != 0 || !comment.text.trim().is_empty())
            .cloned()
            .map(strip_picture);
        if comments.is_empty() && writing.is_none() {
            return Self::default();
        }
        Self {
            comments,
            writing,
            seen: vec![],
            agent: None,
            session: None,
            project: self.project.clone(),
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
