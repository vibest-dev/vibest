//! Persistence of live-page reviews (`"pageReviews"` in `state.json`), their mark pictures on disk, and cleanup when
//! comments are removed, sent, or their session or project is archived.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::json;
use vibest_api::types::AttentionInfoResolvedAt;
use vibest_state::comments::{Comment, PagePicture, PagePoint, PageRect, Review};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::environment_down;
use vibest_state::panel_tabs::FileProject;
use vibest_state::session_archive::is_archived;
use vibest_state::watch::List;

use super::reviews::{PAGE_REVIEWS, REVIEWS, Reviews, parse_attention_review_key, path_project_id};
use super::{AskKey, Store};
use crate::saved::{self, Saved};
use crate::work::Job;

/// Reads a saved bare mark picture from `dir` (validating that `file` is a plain basename).
pub fn read_page_picture(dir: &Path, file: &str) -> Option<Vec<u8>> {
    saved::read_picture(dir, file)
}

impl Reviews {
    pub(super) fn restore(&mut self, saved: &mut Saved) {
        self.by_key.clear();
        self.picture_bytes.clear();
        self.restored_attention.clear();
        if let Some(mut by_key) = saved::take::<BTreeMap<String, Review>>(saved, REVIEWS) {
            by_key.retain(|key, _| !key.starts_with("att\0"));
            self.by_key = by_key;
        }
        if let Some(page_by_key) = saved::take::<BTreeMap<String, Review>>(saved, PAGE_REVIEWS) {
            for (key, review) in page_by_key {
                if key.starts_with("att\0") {
                    let mut att_review = review.only_attention_comments();
                    att_review.keep_writing();
                    if att_review.comments.is_empty() {
                        continue;
                    }
                    self.by_key.insert(key, att_review);
                    continue;
                }
                let page_review = review.only_page_comments();
                if page_review.is_empty() {
                    continue;
                }
                match self.by_key.get_mut(&key) {
                    Some(existing) => existing.merge_page_review(page_review),
                    None => {
                        self.by_key.insert(key, page_review);
                    }
                }
            }
        }
        for key in self.by_key.keys() {
            if let Some((env_id, ask_id, _, _)) = parse_attention_review_key(key) {
                self.restored_attention.insert((env_id.to_owned(), ask_id.to_owned()));
            }
        }
        let max_mark = self
            .by_key
            .values()
            .flat_map(Review::all)
            .filter_map(Comment::page)
            .map(|page| page.mark_id)
            .max()
            .unwrap_or(0);
        self.next_mark_id = self.next_mark_id.max(max_mark + 1);
        self.turn += 1;
        self.structure_turn += 1;
    }

    pub(super) fn save(&self, saved: &mut Saved) {
        let mut non_page: BTreeMap<&String, Review> = BTreeMap::new();
        let mut page_only: BTreeMap<&String, Review> = BTreeMap::new();
        for (key, review) in &self.by_key {
            if key.starts_with("att\0") {
                let att = review.only_attention_comments();
                if !att.is_empty() {
                    page_only.insert(key, att);
                }
                continue;
            }
            let kept = review.without_page_comments();
            if !kept.is_empty() {
                non_page.insert(key, kept);
            }
            let pages = review.only_page_comments();
            if !pages.is_empty() {
                page_only.insert(key, pages);
            }
        }
        if !non_page.is_empty() {
            saved.insert(REVIEWS.into(), json!(non_page));
        }
        if !page_only.is_empty() {
            saved.insert(PAGE_REVIEWS.into(), json!(page_only));
        }
    }

    pub(super) fn prune_picture_bytes(&mut self) {
        if self.picture_bytes.is_empty() {
            return;
        }
        let referenced: HashSet<String> = self
            .by_key
            .values()
            .flat_map(Review::page_picture_files)
            .map(str::to_owned)
            .collect();
        self.picture_bytes.retain(|file, _| referenced.contains(file));
    }

    fn next_picture_file(&mut self) -> String {
        let referenced: HashSet<&str> = self.by_key.values().flat_map(Review::page_picture_files).collect();
        let now = crate::live::now();
        loop {
            let seq = self.next_picture_seq.max(1);
            self.next_picture_seq = seq + 1;
            let file = format!("mark-{now}-{seq}.png");
            if !referenced.contains(file.as_str()) && !self.picture_bytes.contains_key(&file) {
                return file;
            }
        }
    }
}

impl Store {
    /// Sets the folder beside `state.json` where mark screenshots are read from and kept.
    pub fn set_pictures_dir(&mut self, dir: Option<PathBuf>) {
        self.reviews.pictures_dir = dir;
    }

    pub fn pictures_dir(&self) -> Option<&Path> {
        self.reviews.pictures_dir.as_deref()
    }

    /// Allocates a runtime mark id that never collides with restored page comments.
    pub fn next_mark_id(&mut self) -> u64 {
        let id = self.reviews.next_mark_id.max(1);
        self.reviews.next_mark_id = id + 1;
        id
    }

    /// In-memory PNG bytes for a newly captured mark picture not yet discarded.
    pub fn page_picture_bytes(&self, file: &str) -> Option<Arc<[u8]>> {
        self.reviews.picture_bytes.get(file).cloned()
    }

    /// Reads a saved mark picture off the UI thread, waking the window when ready.
    pub fn read_page_picture_job(&self, file: &str) -> Option<Job<Option<Vec<u8>>>> {
        let dir = self.reviews.pictures_dir.clone()?;
        let file = file.to_owned();
        Some(
            self.work
                .start(crate::work::blocking(move || saved::read_picture(&dir, &file))),
        )
    }

    /// Records the bare screenshot metadata and PNG bytes for `mark_id` on `key`, replacing any earlier picture for
    /// that mark (e.g. after widening or narrowing).
    #[allow(clippy::too_many_arguments)]
    pub fn set_page_picture(
        &mut self,
        key: &str,
        mark_id: u64,
        rect: PageRect,
        scroll: PagePoint,
        size: PagePoint,
        dark: bool,
        bytes: Arc<[u8]>,
    ) -> Option<String> {
        if key.is_empty() || key.starts_with("att\0") {
            return None;
        }
        let has_mark = self.review(key).is_some_and(|review| {
            review
                .all()
                .any(|comment| comment.page().is_some_and(|page| page.mark_id == mark_id))
        });
        if !has_mark {
            return None;
        }
        let file = self.reviews.next_picture_file();
        let picture = PagePicture {
            file: file.clone(),
            rect,
            scroll,
            size,
            dark,
        };
        self.reviews.picture_bytes.insert(file.clone(), bytes);
        self.change_review(key, |review| {
            for comment in review.comments.iter_mut().chain(&mut review.writing) {
                if let Some(page) = comment.page_mut().filter(|page| page.mark_id == mark_id) {
                    page.picture = Some(picture.clone());
                }
            }
        });
        Some(file)
    }

    /// Records the owning session of a review when no explicit recipient or owning session is set yet.
    pub fn note_comment_session(&mut self, key: &str, session: Option<RowId>) {
        let Some(session) = session else { return };
        if key.is_empty() || key.starts_with("att\0") {
            return;
        }
        if let Some(review) = self.reviews.by_key.get_mut(key)
            && review.agent.is_none()
            && review.session.is_none()
        {
            review.session = Some(session);
        }
    }

    /// Records the owning project of an Attention file review so reopening the page from a comment after a restart
    /// keeps its `artifacts/` root for sibling assets such as `../style.css`.
    pub fn note_comment_project(&mut self, key: &str, project: Option<FileProject>) {
        let Some(project) = project else { return };
        if !key.starts_with("att\0") {
            return;
        }
        if let Some(review) = self.reviews.by_key.get_mut(key) {
            review.project = Some(project);
        }
    }

    /// Drops unsent comments (and their pictures) belonging to sessions that have been archived.
    pub(super) fn drop_archived_reviews(&mut self, removed_rows: &[RowId]) {
        let state = &self.snapshot.state;
        let is_gone = |row: &RowId| {
            removed_rows.contains(row)
                || row
                    .session_ids()
                    .is_some_and(|(machine, id)| is_archived(state, machine, id))
        };
        let mut changed = false;
        let mut turned = false;
        for (key, review) in &mut self.reviews.by_key {
            if key.starts_with("att\0") {
                continue;
            }
            let owner = review.agent.as_ref().or(review.session.as_ref());
            if owner.is_some_and(is_gone) {
                if review.writing.is_some() {
                    turned = true;
                }
                if !review.comments.is_empty()
                    || review.writing.is_some()
                    || review.agent.is_some()
                    || review.session.is_some()
                {
                    review.comments.clear();
                    review.writing = None;
                    review.agent = None;
                    review.session = None;
                    changed = true;
                }
            }
        }
        if changed {
            self.reviews.by_key.retain(|_, review| !review.is_empty());
            self.reviews.prune_picture_bytes();
            if turned {
                self.reviews.turn += 1;
            }
            self.reviews.structure_turn += 1;
        }
    }

    /// Drops reviews (and their pictures) owned by an archived project on its environments or by any of its sessions.
    pub(super) fn drop_project_reviews(&mut self, project: &ProjectKey, removed_rows: &[RowId]) {
        let to_drop: Vec<String> = self
            .reviews
            .by_key
            .iter()
            .filter_map(|(key, review)| {
                if key.starts_with("att\0") || review.is_empty() {
                    return None;
                }
                let owner_removed = review
                    .agent
                    .as_ref()
                    .or(review.session.as_ref())
                    .is_some_and(|row| removed_rows.contains(row));
                let owned_by_project = if let Some(rest) = key.strip_prefix("doc\0")
                    && let Some((machine, path)) = rest.split_once('\0')
                {
                    let env = self.environment_for((!machine.is_empty()).then_some(machine));
                    self.find_owner_on(path, path_project_id(path), env, true)
                        .is_some_and(|(group, _)| &group.key == project)
                } else if let Some(rest) = key.strip_prefix("pull\0") {
                    let repo = rest.split('#').next().unwrap_or(rest);
                    matches!(
                        project,
                        ProjectKey::Repositories { repositories } if repositories.iter().any(|each| each == repo)
                    )
                } else if let Some((machine, branch_key)) = key.split_once(':') {
                    let env = self.environment_for((!machine.is_empty()).then_some(machine));
                    let repo_path = branch_key.split(':').next().unwrap_or(branch_key);
                    self.find_owner_on(repo_path, None, env, true)
                        .is_some_and(|(group, _)| &group.key == project)
                } else {
                    false
                };
                (owner_removed || owned_by_project).then(|| key.clone())
            })
            .collect();
        if to_drop.is_empty() {
            return;
        }
        let mut turned = false;
        for key in to_drop {
            if self
                .reviews
                .by_key
                .remove(&key)
                .is_some_and(|review| review.writing.is_some())
            {
                turned = true;
            }
        }
        self.reviews.prune_picture_bytes();
        if turned {
            self.reviews.turn += 1;
        }
        self.reviews.structure_turn += 1;
    }

    /// Drops restored Attention comments whose question is no longer open once that computer has answered with its
    /// list of questions (never on an offline or disconnected start).
    pub(super) fn drop_closed_restored_attention(&mut self) {
        if self.reviews.restored_attention.is_empty() {
            return;
        }
        let state = &self.snapshot.state;
        if state.local_environment_id.is_none() {
            return;
        }
        let loaded = |env_id: &str, list: List| matches!(state.lists.get(&(env_id.to_owned(), list)), Some(Ok(())));
        let mut checked: Vec<AskKey> = vec![];
        let mut closed: Vec<AskKey> = vec![];
        for ask in &self.reviews.restored_attention {
            let (env_id, ask_id) = ask;
            if environment_down(state, env_id).is_some() || !loaded(env_id, List::Attention) {
                continue;
            }
            let still_open = if ask_id.starts_with("att_") {
                let Some(list) = self.snapshot.attention.get(env_id) else {
                    continue;
                };
                list.iter().any(|info| {
                    info.attention_id.as_str() == ask_id.as_str()
                        && matches!(info.resolved_at, AttentionInfoResolvedAt::Null)
                })
            } else {
                if !loaded(env_id, List::Sessions) || !loaded(env_id, List::Statuses) || !loaded(env_id, List::Projects)
                {
                    continue;
                }
                self.waiting_agents.contains(&RowId::session(env_id, ask_id))
            };
            checked.push(ask.clone());
            if !still_open {
                closed.push(ask.clone());
            }
        }
        for ask in checked {
            self.reviews.restored_attention.remove(&ask);
        }
        for ask in closed {
            self.clear_attention_comments(&ask);
        }
    }
}
