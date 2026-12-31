//! Comments written on changed lines, pull requests, documents, and live HTML pages, kept in state.json under
//! `"reviews"` (non-page) and `"pageReviews"` (live pages) and sent to an agent as one ordinary message.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use vibest_api::Target as At;
use vibest_api::types::{SessionSendInput, SessionSendInputFilesItem};
use vibest_state::chat::new_request;
use vibest_state::comments::{
    Comment, PageDrawing, PageElement, PagePoint, PageShape, Review, TurnStage, chosen_agent, document_agent,
    pull_agent,
};
use vibest_state::composer::Letter;
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::identity::RowId;
use vibest_state::model::{Session, Watched};
use vibest_state::panel_tabs::PanelFile;
use vibest_state::pulls::github_pull;
use vibest_state::worktrees::holding;
use vibest_ui::comments::ReviewStore;

use super::{AskKey, Store, project};

pub(super) const REVIEWS: &str = "reviews";
pub(super) const PAGE_REVIEWS: &str = "pageReviews";

/// Canonical key in `state.json` `"reviews"` for a pull request, using its repository and number so links with
/// `/files` or `#discussion_r...` share one review with the pull request list.
pub fn pull_review_key(url: &str) -> String {
    match github_pull(url) {
        Some(pull) => format!("pull\0{}#{}", pull.repository, pull.number),
        None => format!("pull\0{url}"),
    }
}

/// Key in `state.json` `"reviews"` for a Markdown document.
pub fn doc_review_key(file: &PanelFile) -> String {
    format!("doc\0{}\0{}", file.on.as_deref().unwrap_or_default(), file.path)
}

/// Key in `Store::reviews` for page comments on `file` opened from Attention item `ask`.
/// Distinct from `doc_review_key` so Attention comments stay with their question and never mix with Files.
pub fn attention_review_key(ask: &AskKey, file: &PanelFile) -> String {
    format!(
        "att\0{}\0{}\0{}\0{}",
        ask.0,
        ask.1,
        file.on.as_deref().unwrap_or_default(),
        file.path
    )
}

/// Key in `Store::reviews` for page comments on web address `url` (stripped of its fragment) opened from Attention
/// item `ask`. Shares the `"att\0<env>\0<ask>\0"` prefix so counts, sending, and clearing cover files and web pages
/// together without colliding with local paths.
pub fn attention_web_review_key(ask: &AskKey, url: &str) -> String {
    let canonical = vibest_state::attention_links::canonical_web_url(url);
    format!("att\0{}\0{}\0\0{canonical}", ask.0, ask.1)
}

/// Parses an Attention page review key into `(env_id, ask_id, file_on, file_path)`.
pub fn parse_attention_review_key(key: &str) -> Option<(&str, &str, Option<&str>, &str)> {
    let rest = key.strip_prefix("att\0")?;
    let (env_id, rest) = rest.split_once('\0')?;
    let (ask_id, rest) = rest.split_once('\0')?;
    let (on, path) = rest.split_once('\0')?;
    let on = (!on.is_empty()).then_some(on);
    Some((env_id, ask_id, on, path))
}

#[derive(Default)]
pub(super) struct Reviews {
    pub(super) by_key: BTreeMap<String, Review>,
    pub(super) sending: HashSet<String>,
    pub(super) last_send_ok: HashMap<String, bool>,
    /// Incremented whenever the active editor target changes (`write`, `edit`, `keep`, `stop`, `restore`).
    pub(super) turn: u64,
    /// Incremented whenever review structure or recipient changes (not on individual typed letters).
    pub(super) structure_turn: u64,
    pub(super) sent_turn: u64,
    /// Incremented only when `keep_comment_words` updates active editor text.
    pub(super) words_turn: u64,
    pub(super) next_mark_id: u64,
    pub(super) next_picture_seq: u64,
    pub(super) pictures_dir: Option<PathBuf>,
    pub(super) picture_bytes: HashMap<String, Arc<[u8]>>,
    pub(super) restored_attention: HashSet<AskKey>,
}

fn is_unsent_writing(comment: &Comment) -> bool {
    let trimmed = comment.text.trim();
    (!trimmed.is_empty() && comment.sent.as_deref() != Some(trimmed))
        || comment
            .page()
            .is_some_and(|page| page.shape != PageShape::Point && comment.sent.is_none())
}

pub(super) fn path_project_id(path: &str) -> Option<&str> {
    if let Some((before, _)) = path.rsplit_once("/artifacts/")
        && let Some(id) = before.trim_end_matches('/').rsplit('/').next()
        && !id.is_empty()
    {
        return Some(id);
    }
    path.rsplit_once("/projects/")
        .and_then(|(_, after)| after.split('/').next())
        .filter(|id| !id.is_empty())
}

fn file_project_id(file: &PanelFile) -> Option<&str> {
    if let Some(project) = &file.project {
        return project
            .directory
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .filter(|id| !id.is_empty());
    }
    path_project_id(&file.path)
}

impl Store {
    pub fn review(&self, key: &str) -> Option<&Review> {
        self.reviews.by_key.get(key)
    }

    pub fn reviews(&self) -> &BTreeMap<String, Review> {
        &self.reviews.by_key
    }

    /// Number of unsent comments saved on `file`.
    pub fn unsent_comments_on(&self, file: &PanelFile) -> usize {
        self.review(&doc_review_key(file)).map_or(0, |review| {
            review.comments.iter().filter(|comment| comment.is_unsent()).count()
        })
    }

    fn attention_range<'a>(
        &'a self,
        ask: &AskKey,
    ) -> impl Iterator<Item = (&'a str, Option<&'a str>, &'a str, &'a Review)> {
        let prefix = format!("att\0{}\0{}\0", ask.0, ask.1);
        self.reviews
            .by_key
            .range(prefix.clone()..)
            .take_while(move |(key, _)| key.starts_with(&prefix))
            .filter_map(|(key, review)| {
                let (_, _, on, path) = parse_attention_review_key(key)?;
                Some((key.as_str(), on, path, review))
            })
    }

    /// All Attention page reviews belonging to `ask`.
    pub fn attention_reviews<'a>(&'a self, ask: &AskKey) -> Vec<(&'a str, Option<&'a str>, &'a str, &'a Review)> {
        self.attention_range(ask).collect()
    }

    /// Total unsent kept page comments across all pages opened from Attention item `ask`.
    pub fn attention_comment_count(&self, ask: &AskKey) -> usize {
        self.attention_range(ask)
            .map(|(_, _, _, review)| review.comments.iter().filter(|comment| comment.is_unsent()).count())
            .sum()
    }

    /// Whether `ask` has any unsent kept page comment, non-empty comment being typed, or unfinished drawn mark.
    pub fn has_unsent_attention_comments(&self, ask: &AskKey) -> bool {
        self.attention_range(ask).any(|(_, _, _, review)| {
            review.comments.iter().any(Comment::is_unsent) || review.writing.as_ref().is_some_and(is_unsent_writing)
        })
    }

    /// Total unsent comments on `ask`, counting kept comments plus any unsent in-progress text or unfinished drawing.
    pub fn unsent_attention_comment_count(&self, ask: &AskKey) -> usize {
        self.attention_range(ask)
            .map(|(_, _, _, review)| {
                let kept = review.comments.iter().filter(|comment| comment.is_unsent()).count();
                let writing = review.writing.as_ref().is_some_and(|comment| {
                    let already_counted = comment.id != 0
                        && review
                            .comments
                            .iter()
                            .any(|existing| existing.id == comment.id && existing.is_unsent());
                    !already_counted && is_unsent_writing(comment)
                });
                kept + usize::from(writing)
            })
            .sum()
    }

    /// Marks Attention comments sent across every review key included in an answered question, dropping finished
    /// Attention reviews while preserving any comment edited in flight.
    pub fn mark_attention_comments_sent(&mut self, sent: &[(String, Vec<Comment>)]) {
        let mut changed = false;
        let mut turned = false;
        for (key, went) in sent {
            let had_writing = self
                .review(key)
                .and_then(|review| review.writing.as_ref())
                .map(|comment| comment.id);
            self.change_review(key, |review| review.sent(went));
            let done = self
                .review(key)
                .is_some_and(|review| review.writing.is_none() && !review.comments.iter().any(Comment::is_unsent));
            if done {
                self.reviews.by_key.remove(key);
            }
            let has_writing = self
                .review(key)
                .and_then(|review| review.writing.as_ref())
                .map(|comment| comment.id);
            if had_writing != has_writing {
                turned = true;
            }
            changed = true;
        }
        if turned {
            self.reviews.turn += 1;
        }
        if changed {
            self.reviews.structure_turn += 1;
        }
    }

    /// Drops all Attention page comments kept for `ask` (on dismiss or after leaving a question closed elsewhere).
    pub fn clear_attention_comments(&mut self, ask: &AskKey) {
        self.reviews.restored_attention.remove(ask);
        let prefix = format!("att\0{}\0{}\0", ask.0, ask.1);
        let keys: Vec<String> = self
            .reviews
            .by_key
            .range(prefix.clone()..)
            .take_while(|(key, _)| key.starts_with(&prefix))
            .map(|(key, _)| key.clone())
            .collect();
        if keys.is_empty() {
            return;
        }
        for key in keys {
            self.reviews.by_key.remove(&key);
        }
        self.reviews.turn += 1;
        self.reviews.structure_turn += 1;
    }

    /// Another number each time the editor opens, switches, or closes a comment.
    pub fn review_turn(&self) -> u64 {
        self.reviews.turn
    }

    /// Another number each time comments, active editor target, send state, or chosen recipient change.
    pub fn review_structure_turn(&self) -> u64 {
        self.reviews.structure_turn
    }

    /// Another number each time a message of comments finishes sending.
    pub fn review_sent_turn(&self) -> u64 {
        self.reviews.sent_turn
    }

    /// Another number each time active comment editor words change while typing.
    pub fn review_words_turn(&self) -> u64 {
        self.reviews.words_turn
    }

    pub fn is_sending_comments(&self, key: &str) -> bool {
        self.reviews.sending.contains(key)
    }

    /// Whether the most recent send for `key` succeeded (`false` on failure or if none has completed yet).
    pub fn review_send_succeeded(&self, key: &str) -> bool {
        self.reviews.last_send_ok.get(key).copied().unwrap_or(false)
    }

    pub fn change_review(&mut self, key: &str, change: impl FnOnce(&mut Review)) {
        if key.is_empty() {
            return;
        }
        change(self.reviews.by_key.entry(key.into()).or_default());
        self.reviews.by_key.retain(|_, review| {
            if review.comments.is_empty() && review.writing.is_none() && review.seen.is_empty() {
                review.session = None;
                review.project = None;
            }
            !review.is_empty()
        });
        self.reviews.prune_picture_bytes();
    }

    /// Keeps any in-progress comment, then opens the editor on `comment`. Returns the new id of the kept comment if any.
    pub fn write_comment(&mut self, key: &str, comment: Comment) -> Option<u64> {
        let kept = self.keep_writing_comment(key);
        self.change_review(key, |review| review.writing = Some(comment));
        self.reviews.turn += 1;
        self.reviews.structure_turn += 1;
        kept
    }

    /// Keeps any in-progress comment, then opens the editor on an existing comment by id.
    pub fn edit_comment(&mut self, key: &str, id: u64) -> Option<u64> {
        let kept = self.keep_writing_comment(key);
        if let Some(comment) = self.review(key).and_then(|review| review.get(id)).cloned() {
            self.change_review(key, |review| review.writing = Some(comment));
            self.reviews.turn += 1;
            self.reviews.structure_turn += 1;
        }
        kept
    }

    /// Updates the in-progress text of the comment in the editor without bumping `structure_turn`.
    pub fn keep_comment_words(&mut self, key: &str, words: &str) {
        let differs = self
            .review(key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.text != words);
        if differs {
            self.change_review(key, |review| {
                if let Some(comment) = &mut review.writing {
                    comment.text = words.into();
                }
            });
            self.reviews.words_turn += 1;
        }
    }

    /// Moves the comment out of the editor into the list. Returns the newly assigned id if a new comment was added.
    pub fn keep_writing_comment(&mut self, key: &str) -> Option<u64> {
        if self.review(key).is_none_or(|review| review.writing.is_none()) {
            return None;
        }
        let mut id = None;
        self.change_review(key, |review| id = review.keep_writing());
        self.reviews.turn += 1;
        self.reviews.structure_turn += 1;
        id
    }

    pub fn stop_writing_comment(&mut self, key: &str) {
        if self.review(key).is_some_and(|review| review.writing.is_some()) {
            self.change_review(key, |review| review.writing = None);
            self.reviews.turn += 1;
            self.reviews.structure_turn += 1;
        }
    }

    pub fn remove_comment(&mut self, key: &str, id: u64) {
        let was_writing = self
            .review(key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.id == id);
        self.change_review(key, |review| review.remove(id));
        if was_writing {
            self.reviews.turn += 1;
        }
        self.reviews.structure_turn += 1;
    }

    pub fn choose_comment_agent(&mut self, key: &str, agent: RowId) {
        self.change_review(key, |review| {
            review.agent = Some(agent.clone());
            review.session = Some(agent);
        });
        self.reviews.structure_turn += 1;
    }

    /// Fills in a page comment's element details, element-relative offset, and optional drawn shape once the page
    /// script answers `kept`, without bumping `turn` so any words already typed in the editor stay untouched.
    pub fn set_page_anchor(
        &mut self,
        key: &str,
        mark_id: u64,
        offset: PagePoint,
        about: PageElement,
        drawing: Option<PageDrawing>,
    ) -> bool {
        let has_mark = self.review(key).is_some_and(|review| {
            review
                .all()
                .any(|comment| comment.page().is_some_and(|page| page.mark_id == mark_id))
        });
        if !has_mark {
            return false;
        }
        self.change_review(key, |review| {
            for comment in review.comments.iter_mut().chain(&mut review.writing) {
                if let Some(page) = comment.page_mut().filter(|page| page.mark_id == mark_id) {
                    page.offset = offset;
                    page.about = Some(about.clone());
                    if let Some(drawing) = &drawing {
                        page.drawing = Some(drawing.clone());
                    }
                }
            }
        });
        self.reviews.structure_turn += 1;
        true
    }

    /// The chosen recipient for `key` if one was picked (None when that session is gone), else `fallback`.
    pub fn comment_agent<'a>(&'a self, key: &str, fallback: Option<&'a Session>) -> Option<&'a Session> {
        if let Some(chosen) = self.review(key).and_then(|review| review.agent.as_ref()) {
            let sessions = self.group().map_or(&[][..], |group| group.sessions.as_slice());
            return chosen_agent(sessions, Some(chosen));
        }
        fallback
    }

    /// Default recipient for comments on a pull request: chosen one, else the session on its branch, else the project's main agent.
    pub fn pull_comment_agent<'a>(
        &'a self,
        key: &str,
        branch: &str,
        worker: Option<&'a Session>,
    ) -> Option<&'a Session> {
        let fallback = self.group().and_then(|group| pull_agent(group, branch, worker));
        self.comment_agent(key, fallback)
    }

    /// Default recipient for comments on a document: chosen one, else the session that wrote it (looked up in the
    /// project that owns the file, not whichever conversation is in front), else the main agent.
    pub fn document_comment_agent<'a>(&'a self, key: &str, file: &PanelFile) -> Option<&'a Session> {
        if let Some(chosen) = self.review(key).and_then(|review| review.agent.as_ref()) {
            let sessions = self.group().map_or(&[][..], |group| group.sessions.as_slice());
            if let Some(session) = chosen_agent(sessions, Some(chosen)) {
                return Some(session);
            }
            for group in &self.groups {
                if let Some(session) = chosen_agent(&group.sessions, Some(chosen)) {
                    return Some(session);
                }
            }
            return None;
        }
        let env = self.document_env(file);
        let Some((owner_group, owner_member)) = self.document_owner(file, env) else {
            return self.group().and_then(|group| document_agent(group, &[], file, None));
        };
        let issues = owner_member
            .map(|member| project::issues_of(&self.snapshot, member))
            .unwrap_or_default();
        document_agent(owner_group, &issues, file, env)
    }

    /// Live sessions of the project that owns `file`, including when viewing a document from Attention where no
    /// project is currently active in the sidebar.
    pub fn document_sessions(&self, file: &PanelFile) -> &[Session] {
        let env = self.document_env(file);
        if let Some((owner_group, _)) = self.document_owner(file, env) {
            return owner_group.sessions.as_slice();
        }
        self.group().map_or(&[][..], |group| group.sessions.as_slice())
    }

    fn document_env(&self, file: &PanelFile) -> Option<&str> {
        match file.on.as_deref() {
            None => self.snapshot.state.local_environment_id.as_deref(),
            Some(machine) => self.environment_for(Some(machine)),
        }
    }

    /// Finds the `(ProjectGroup, ProjectMember)` that owns `path` (or `project_id`) on `env` by longest containing
    /// project or session worktree directory. When `require_env` is true, an unknown environment matches nothing.
    pub(super) fn find_owner_on<'a>(
        &'a self,
        path: &str,
        project_id: Option<&str>,
        env: Option<&str>,
        require_env: bool,
    ) -> Option<(&'a ProjectGroup, &'a ProjectMember)> {
        if require_env && env.is_none() {
            return None;
        }
        let on_env = |member: &ProjectMember| env.is_none_or(|id| member.place.environment_id == id);
        let groups = || self.group().into_iter().chain(self.groups.iter());
        if let Some(project_id) = project_id {
            for group in groups() {
                if let Some(member) = group
                    .members
                    .iter()
                    .find(|member| on_env(member) && member.project.id() == project_id)
                {
                    return Some((group, member));
                }
            }
        }
        let mut best: Option<(usize, &'a ProjectGroup, &'a ProjectMember)> = None;
        for group in groups() {
            for member in group.members.iter().filter(|member| on_env(member)) {
                let mut dirs = vec![member.project.project.directory.as_str()];
                for session in &group.sessions {
                    if session.environment_id() == member.place.environment_id
                        && session.session.project_id.as_str() == member.project.id()
                    {
                        dirs.push(session.session.directory.as_str());
                    }
                }
                if let Some(dir) = holding(dirs, path)
                    && best.is_none_or(|(len, ..)| dir.len() > len)
                {
                    best = Some((dir.len(), group, member));
                }
            }
        }
        best.map(|(_, group, member)| (group, member))
    }

    /// Finds the `(ProjectGroup, Option<ProjectMember>)` that owns `file` on `env`.
    fn document_owner<'a>(
        &'a self,
        file: &PanelFile,
        env: Option<&str>,
    ) -> Option<(&'a ProjectGroup, Option<&'a ProjectMember>)> {
        if let Some((group, member)) = self.find_owner_on(&file.path, file_project_id(file), env, false) {
            return Some((group, Some(member)));
        }
        Some((self.group()?, None))
    }

    pub(super) fn environment_for(&self, machine: Option<&str>) -> Option<&str> {
        match machine {
            None => self.snapshot.state.local_environment_id.as_deref(),
            Some(machine) => self
                .snapshot
                .state
                .environments
                .iter()
                .find(|env| vibest_state::model::hc_machine(env).as_deref() == Some(machine))
                .map(|env| env.environment_id.as_str())
                .or_else(|| {
                    self.group()
                        .into_iter()
                        .chain(self.groups.iter())
                        .flat_map(|group| &group.members)
                        .find(|member| member.place.machine.as_deref() == Some(machine))
                        .map(|member| member.place.environment_id.as_str())
                }),
        }
    }

    /// Builds and sends one ordinary message with all unsent comments for `key` to `agent`.
    /// Refuses to send while a comment is still open in the editor.
    pub fn send_comments<F>(&mut self, key: String, agent: &Session, build: F)
    where
        F: Future<Output = Result<(Vec<Comment>, String), String>> + Send + 'static,
    {
        self.send_comments_with_files(key, agent, async move {
            let (went, text) = build.await?;
            Ok((went, Letter { text, files: vec![] }))
        });
    }

    /// Builds and sends one ordinary message (with optional attached files, such as page screenshots) for `key` to
    /// `agent`. Refuses to send while a comment is still open in the editor.
    pub fn send_comments_with_files<F>(&mut self, key: String, agent: &Session, build: F)
    where
        F: Future<Output = Result<(Vec<Comment>, Letter), String>> + Send + 'static,
    {
        self.dispatch_comments_send(key, agent, false, build);
    }

    /// Sends live-page comments with a unique idempotency `request_id` registered in `TurnTracker` before the HTTP
    /// request is dispatched, returning that `request_id` so the page feedback overlay can follow the exact turn.
    pub fn send_page_comments<F>(&mut self, key: String, agent: &Session, build: F) -> Option<String>
    where
        F: Future<Output = Result<(Vec<Comment>, Letter), String>> + Send + 'static,
    {
        self.dispatch_comments_send(key, agent, true, build)
    }

    fn dispatch_comments_send<F>(&mut self, key: String, agent: &Session, track_turn: bool, build: F) -> Option<String>
    where
        F: Future<Output = Result<(Vec<Comment>, Letter), String>> + Send + 'static,
    {
        if key.is_empty()
            || self.reviews.sending.contains(&key)
            || self.review(&key).is_some_and(|review| review.writing.is_some())
        {
            return None;
        }
        self.reviews.sending.insert(key.clone());
        self.reviews.structure_turn += 1;
        let tracked_request = track_turn.then(|| {
            let req = new_request(crate::live::now());
            self.page_turns.begin(req.clone(), agent.key());
            req
        });
        let request_id_for_send = tracked_request.clone();
        let (client, to, session) = (
            self.client.clone(),
            At::environment(agent.environment_id()),
            agent.id().to_string(),
        );
        let work = async move {
            let (went, letter) = build.await?;
            if went.is_empty() {
                return Ok((went, false));
            }
            let input = SessionSendInput {
                text: letter.text.clone(),
                actor: None,
                delivery: None,
                files: super::chat::files(letter, |name, content| SessionSendInputFilesItem { name, content }),
                request_id: request_id_for_send.and_then(|req| req.parse().ok()),
            };
            client
                .session_send(&to, &session, &input)
                .await
                .map_err(|error| error.message())?;
            Ok((went, true))
        };
        let done_key = key.clone();
        let done_request = tracked_request.clone();
        self.after(work, move |store, result: Result<(Vec<Comment>, bool), String>| {
            store.reviews.sending.remove(&done_key);
            match result {
                Ok((went, sent_http)) => {
                    let had_writing = store
                        .review(&done_key)
                        .and_then(|review| review.writing.as_ref())
                        .map(|comment| comment.id);
                    store.change_review(&done_key, |review| review.sent(&went));
                    let has_writing = store
                        .review(&done_key)
                        .and_then(|review| review.writing.as_ref())
                        .map(|comment| comment.id);
                    if had_writing != has_writing {
                        store.reviews.turn += 1;
                    }
                    store.reviews.last_send_ok.insert(done_key, true);
                    store.reviews.sent_turn += 1;
                    if let Some(req) = done_request {
                        store.page_turns.on_http_finished(&req, sent_http);
                        if matches!(store.page_turns.stage(&req), Some(TurnStage::Confirming)) {
                            let expire_req = req;
                            store
                                .after(
                                    async move { tokio::time::sleep(Duration::from_millis(350)).await },
                                    move |store, ()| {
                                        store.page_turns.expire_confirming_request(&expire_req);
                                    },
                                )
                                .detach();
                        }
                    }
                }
                Err(why) => {
                    store.reviews.last_send_ok.insert(done_key, false);
                    if let Some(req) = done_request {
                        store.page_turns.on_http_finished(&req, false);
                    }
                    store.fail("Couldn't send the comments", why);
                }
            }
            store.reviews.structure_turn += 1;
        })
        .detach();
        tracked_request
    }

    /// Current tracked turn stage for a page-comments send `request_id`.
    pub fn page_turn(&self, request_id: &str) -> Option<TurnStage> {
        self.page_turns.stage(request_id)
    }

    /// Drops a finished page-comments turn record once its overlay has cleared.
    pub fn forget_page_turn(&mut self, request_id: &str) {
        self.page_turns.forget(request_id);
    }

    /// Reconciles active `Waiting`/`Working` page-comments sends on `environment_id` (or all environments) after an
    /// SSE reconnect or broadcast lag by reading each target session's newest messages and inbox once.
    pub(super) fn reconcile_page_turns(&mut self, environment_id: Option<&str>) {
        let targets = self.page_turns.reconcile_targets(environment_id);
        for (pane, request_ids) in targets {
            let Some((client, target, session_id)) = self.session_call(&pane) else {
                request_ids.iter().for_each(|id| self.page_turns.lose(id));
                continue;
            };
            let work = async move {
                let inbox = client.session_inbox_list(&target, &session_id).await.ok()?;
                let page = client.session_message_list(&target, &session_id, None).await.ok()?;
                Some((page.data, inbox))
            };
            self.after(work, move |store, result| {
                for request_id in &request_ids {
                    match &result {
                        Some((messages, inbox)) => store.page_turns.reconcile_from_chat(request_id, messages, inbox),
                        None => store.page_turns.lose(request_id),
                    }
                }
            })
            .detach();
        }
    }
}

impl ReviewStore for Store {
    fn review(&self, key: &str) -> Option<&Review> {
        self.review(key)
    }

    fn review_turn(&self) -> u64 {
        self.review_turn()
    }

    fn review_structure_turn(&self) -> u64 {
        self.review_structure_turn()
    }

    fn review_sent_turn(&self) -> u64 {
        self.review_sent_turn()
    }

    fn is_sending_comments(&self, key: &str) -> bool {
        self.is_sending_comments(key)
    }

    fn keep_comment_words(&mut self, key: &str, words: &str) {
        self.keep_comment_words(key, words);
    }

    fn keep_writing_comment(&mut self, key: &str) -> Option<u64> {
        self.keep_writing_comment(key)
    }

    fn stop_writing_comment(&mut self, key: &str) {
        self.stop_writing_comment(key);
    }

    fn remove_comment(&mut self, key: &str, id: u64) {
        self.remove_comment(key, id);
    }

    fn choose_comment_agent(&mut self, key: &str, agent: RowId) {
        self.choose_comment_agent(key, agent);
    }

    fn sessions(&self) -> &[Session] {
        self.group().map_or(&[][..], |group| group.sessions.as_slice())
    }

    fn sessions_for_session(&self, session: &Session) -> &[Session] {
        let key = session.key();
        self.groups
            .iter()
            .find(|group| group.sessions.iter().any(|each| each.key() == key))
            .map_or_else(|| self.sessions(), |group| group.sessions.as_slice())
    }

    fn watched(&self) -> &Watched {
        &self.snapshot.state
    }

    fn active_session_key(&self) -> Option<RowId> {
        self.session().map(Session::key)
    }
}
