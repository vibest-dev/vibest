//! Shared comment field ownership, loading/flushing, recipient caching, actions, and menu overlay used across
//! Changes, Pull Requests, and Markdown documents.

use std::rc::Rc;

use rune::{Cx, El, TextEdit, Tx};
use rune_kit::MenuState;
use vibest_kernel::{App, Slot};
use vibest_state::comments::Review;
use vibest_state::identity::RowId;
use vibest_state::model::{Session, Watched};

use super::{Action, ByIdTx, CommentActions, agent_name, agent_options, agents_menu};

/// Minimal store interface that `CommentBox` uses to own the comment field and its lifecycle once across all views.
pub trait ReviewStore {
    fn review(&self, key: &str) -> Option<&Review>;
    fn review_turn(&self) -> u64;
    fn review_structure_turn(&self) -> u64;
    fn review_sent_turn(&self) -> u64;
    fn is_sending_comments(&self, key: &str) -> bool;
    fn keep_comment_words(&mut self, key: &str, words: &str);
    fn keep_writing_comment(&mut self, key: &str) -> Option<u64>;
    fn stop_writing_comment(&mut self, key: &str);
    fn remove_comment(&mut self, key: &str, id: u64);
    fn choose_comment_agent(&mut self, key: &str, agent: RowId);
    fn sessions(&self) -> &[Session];
    fn watched(&self) -> &Watched;
    fn active_session_key(&self) -> Option<RowId>;
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct FieldOwner {
    key: String,
    turn: u64,
    id: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct AgentCacheKey {
    store_version: u64,
    key: String,
    structure_turn: u64,
    data_version: u64,
}

/// Outcome of polling `CommentBox` against the store.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PollOutcome {
    /// Text was typed into the currently owned field (only words updated; comment places need not be rebuilt).
    pub typed: bool,
    /// Review key, comment list, active writing target, send state, or chosen agent changed.
    pub structure_changed: bool,
}

impl PollOutcome {
    pub fn any(self) -> bool {
        self.typed || self.structure_changed
    }
}

/// UI state and ownership for the inline comments editor, list fold, cached bar recipient, and agent menu in one view.
#[derive(Default)]
pub struct CommentBox {
    pub words: TextEdit,
    owner: Option<FieldOwner>,
    loaded_key: String,
    loaded_turn: u64,
    loaded_structure: u64,
    loaded_sent: u64,
    was_sending: bool,
    pub unfolded: bool,
    pub agents: MenuState,
    pub reveal: Option<u64>,
    agent_cache_key: Option<AgentCacheKey>,
    cached_agent: Option<(String, Option<String>)>,
}

impl CommentBox {
    pub fn words(&self) -> &str {
        &self.words.text
    }

    pub fn fold(&mut self) {
        self.unfolded = false;
    }

    /// Cached recipient label for the bottom bar (populated only when the bar has comments to show).
    pub fn bar_agent(&self) -> Option<(String, Option<String>)> {
        self.cached_agent.clone()
    }

    /// Writes the field's text back only to the review that currently owns it, never to an incoming review.
    pub fn flush<S: ReviewStore>(&self, store: &mut S) {
        let Some(owner) = &self.owner else {
            return;
        };
        if store.review_turn() != owner.turn {
            return;
        }
        let matches = store
            .review(&owner.key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.id == owner.id);
        if matches {
            store.keep_comment_words(&owner.key, &self.words.text);
        }
    }

    /// Loads the incoming review's active writing text into `words` and tracks send-completion folding.
    /// Returns true if review structure (key, active writing target, comments, send state, or chosen agent) changed.
    pub fn load<S: ReviewStore>(&mut self, store: &S, key: &str) -> bool {
        let turn = store.review_turn();
        let structure = store.review_structure_turn();
        let sent_turn = store.review_sent_turn();
        let sending = store.is_sending_comments(key);
        let writing = store.review(key).and_then(|review| review.writing.as_ref());
        let desired = writing.map(|comment| FieldOwner {
            key: key.into(),
            turn,
            id: comment.id,
        });
        let switched = self.loaded_key != key || self.loaded_turn != turn || self.owner != desired;
        if switched {
            self.words
                .replace_text(writing.map_or("", |comment| comment.text.as_str()));
            self.owner = desired;
            self.reveal = None;
        }
        if self.was_sending && !sending && self.loaded_sent != sent_turn {
            self.unfolded = false;
        }
        let structure_changed = switched
            || self.loaded_structure != structure
            || self.loaded_sent != sent_turn
            || self.was_sending != sending;
        self.loaded_key = key.into();
        self.loaded_turn = turn;
        self.loaded_structure = structure;
        self.loaded_sent = sent_turn;
        self.was_sending = sending;
        structure_changed
    }

    /// Flushes typed words only to the review that owns the field, then loads any incoming review or structure change.
    pub fn poll<S: ReviewStore>(&mut self, store: &mut S, key: &str) -> PollOutcome {
        let turn = store.review_turn();
        let current_writing = store.review(key).and_then(|review| review.writing.as_ref());
        let same_owner = self.owner.as_ref().is_some_and(|owner| {
            owner.key == key && owner.turn == turn && current_writing.is_some_and(|comment| comment.id == owner.id)
        });
        let mut typed = false;
        if same_owner {
            if current_writing.is_some_and(|comment| comment.text != self.words.text) {
                store.keep_comment_words(key, &self.words.text);
                typed = true;
            }
        } else if self.owner.as_ref().is_some_and(|owner| owner.key != key) {
            self.flush(store);
        }
        let structure_changed = self.load(store, key);
        PollOutcome {
            typed,
            structure_changed,
        }
    }

    /// Reads the owned field text from `box_ref(app)` and flushes it to `store_slot` without overlapping `App` borrows.
    pub fn flush_in<S: ReviewStore + 'static>(
        app: &mut App,
        store_slot: &'static Slot<S>,
        box_ref: impl Fn(&App) -> &CommentBox,
    ) {
        let Some(owner) = box_ref(app).owner.clone() else {
            return;
        };
        let words = box_ref(app).words.text.clone();
        let store = &mut app[store_slot];
        if store.review_turn() != owner.turn {
            return;
        }
        let matches = store
            .review(&owner.key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.id == owner.id);
        if matches {
            store.keep_comment_words(&owner.key, &words);
        }
    }

    /// Loads the incoming review into `box_mut(app)` without overlapping `App` borrows.
    pub fn load_in<S: ReviewStore + 'static>(
        app: &mut App,
        store_slot: &'static Slot<S>,
        key: &str,
        box_mut: impl Fn(&mut App) -> &mut CommentBox,
    ) -> bool {
        let mut box_state = std::mem::take(box_mut(app));
        let changed = box_state.load(&app[store_slot], key);
        *box_mut(app) = box_state;
        changed
    }

    /// Polls `box_mut(app)` against `store_slot` without overlapping `App` borrows.
    pub fn poll_in<S: ReviewStore + 'static>(
        app: &mut App,
        store_slot: &'static Slot<S>,
        key: &str,
        box_mut: impl Fn(&mut App) -> &mut CommentBox,
    ) -> PollOutcome {
        let mut box_state = std::mem::take(box_mut(app));
        let outcome = box_state.poll(&mut app[store_slot], key);
        *box_mut(app) = box_state;
        outcome
    }

    /// Updates the cached bottom-bar recipient on `box_mut(app)` without overlapping `App` borrows.
    pub fn sync_agent_in<S: ReviewStore + 'static>(
        app: &mut App,
        store_slot: &'static Slot<S>,
        key: &str,
        data_version: u64,
        box_ref: impl Fn(&App) -> &CommentBox,
        box_mut: impl Fn(&mut App) -> &mut CommentBox,
        resolve: impl FnOnce(&App) -> Option<&Session>,
    ) {
        let store_version = app.version(store_slot);
        let store = &app[store_slot];
        let shows_foot = store.review(key).is_some_and(|review| !review.comments.is_empty());
        if !shows_foot {
            let box_state = box_mut(app);
            box_state.agent_cache_key = None;
            box_state.cached_agent = None;
            return;
        }
        let cache_key = AgentCacheKey {
            store_version,
            key: key.into(),
            structure_turn: store.review_structure_turn(),
            data_version,
        };
        if box_ref(app).agent_cache_key.as_ref() == Some(&cache_key) {
            return;
        }
        let resolved = resolve(app).map(|session| {
            let store = &app[store_slot];
            agent_name(store.sessions(), store.watched(), session)
        });
        let box_state = box_mut(app);
        box_state.cached_agent = resolved;
        box_state.agent_cache_key = Some(cache_key);
    }

    /// Updates the cached bottom-bar recipient only when the bar shows comments and the underlying data changed.
    pub fn sync_agent<'a, S: ReviewStore>(
        &mut self,
        store: &'a S,
        store_version: u64,
        key: &str,
        data_version: u64,
        resolve: impl FnOnce() -> Option<&'a Session>,
    ) {
        let shows_foot = store.review(key).is_some_and(|review| !review.comments.is_empty());
        if !shows_foot {
            self.agent_cache_key = None;
            self.cached_agent = None;
            return;
        }
        let cache_key = AgentCacheKey {
            store_version,
            key: key.into(),
            structure_turn: store.review_structure_turn(),
            data_version,
        };
        if self.agent_cache_key.as_ref() == Some(&cache_key) {
            return;
        }
        self.cached_agent = resolve().map(|session| agent_name(store.sessions(), store.watched(), session));
        self.agent_cache_key = Some(cache_key);
    }
}

type BoxMut = Rc<dyn Fn(&mut App) -> &mut CommentBox>;
type KeyFn = Rc<dyn Fn(&App) -> Option<String>>;
type EscapeFn = Rc<dyn Fn(&mut App, &mut Tx)>;

/// Shared descriptor used to build `CommentActions` once across Changes, Pull Requests, and Markdown documents.
pub struct CommentHooks<S: ReviewStore + 'static> {
    pub store: &'static Slot<S>,
    pub box_mut: BoxMut,
    pub key: KeyFn,
    pub edit: ByIdTx,
    pub open: ByIdTx,
    pub send: Action,
    pub after_change: Action,
    pub cancel_escape: Option<EscapeFn>,
}

impl<S: ReviewStore + 'static> CommentHooks<S> {
    pub fn actions(self) -> CommentActions {
        let store = self.store;
        let box_words = self.box_mut.clone();
        let box_keep = self.box_mut.clone();
        let key_keep = self.key.clone();
        let after_keep = self.after_change.clone();
        let key_cancel = self.key.clone();
        let after_cancel = self.after_change.clone();
        let key_cancel_esc = self.key.clone();
        let after_cancel_esc = self.after_change.clone();
        let custom_esc = self.cancel_escape;
        let key_remove = self.key.clone();
        let after_remove = self.after_change.clone();
        let box_list = self.box_mut.clone();
        let box_agents = self.box_mut;

        CommentActions {
            edit_words: Rc::new(move |app: &mut App| &mut (box_words)(app).words),
            keep: Rc::new(move |app: &mut App| {
                let words = (box_keep)(app).words().to_string();
                let owner = (box_keep)(app).owner.clone();
                if let Some(owner) = owner
                    && app[store].review_turn() == owner.turn
                    && app[store]
                        .review(&owner.key)
                        .and_then(|review| review.writing.as_ref())
                        .is_some_and(|comment| comment.id == owner.id)
                {
                    app[store].keep_comment_words(&owner.key, &words);
                }
                if let Some(key) = (key_keep)(app) {
                    app[store].keep_writing_comment(&key);
                }
                (after_keep)(app);
            }),
            cancel: Rc::new(move |app: &mut App| {
                if let Some(key) = (key_cancel)(app) {
                    app[store].stop_writing_comment(&key);
                }
                (after_cancel)(app);
            }),
            cancel_escape: Rc::new(move |app: &mut App, tx: &mut Tx| {
                if let Some(custom) = &custom_esc {
                    (custom)(app, tx);
                } else {
                    if let Some(key) = (key_cancel_esc)(app) {
                        app[store].stop_writing_comment(&key);
                    }
                    (after_cancel_esc)(app);
                }
            }),
            edit: self.edit,
            remove: Rc::new(move |app: &mut App, number| {
                if let Some(key) = (key_remove)(app) {
                    app[store].remove_comment(&key, number);
                }
                (after_remove)(app);
            }),
            open: self.open,
            toggle_list: Rc::new(move |app: &mut App| {
                let comments = (box_list)(app);
                comments.unfolded = !comments.unfolded;
            }),
            toggle_agents: Rc::new(move |app: &mut App| {
                let agents = &mut (box_agents)(app).agents;
                *agents = MenuState::with_open(!agents.is_open());
            }),
            send: self.send,
        }
    }
}

/// Renders the open recipient agent menu overlay using one shared implementation across Changes, Pulls, and Files.
#[allow(clippy::too_many_arguments)]
pub fn agents_overlay<S: ReviewStore + 'static>(
    app: &App,
    store_slot: &'static Slot<S>,
    menu_key: &str,
    state: &MenuState,
    chosen: Option<RowId>,
    now_ms: i64,
    open_mut: impl Fn(&mut App) -> &mut MenuState + 'static,
    review_key: impl Fn(&App) -> Option<String> + 'static,
    after_choose: impl Fn(&mut App) + 'static,
    cx: &mut Cx<App>,
    over: &mut Vec<El>,
) {
    if !state.is_open() {
        return;
    }
    let store = &app[store_slot];
    let sessions = store.sessions();
    if sessions.is_empty() {
        return;
    }
    let open = store.active_session_key();
    let options = agent_options(sessions, store.watched(), chosen.as_ref(), open.as_ref(), now_ms);
    let review_key = Rc::new(review_key);
    let after_choose = Rc::new(after_choose);
    agents_menu(
        menu_key,
        state,
        open_mut,
        options,
        move |app: &mut App, key| {
            if let Some(review) = (review_key)(app) {
                app[store_slot].choose_comment_agent(&review, key);
                (after_choose)(app);
            }
        },
        cx,
        over,
    );
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use vibest_state::comments::{Comment, Line, Lines, Review, Side};

    use super::*;

    struct FakeStore {
        reviews: BTreeMap<String, Review>,
        turn: u64,
        structure_turn: u64,
        sent_turn: u64,
        watched: Watched,
    }

    impl Default for FakeStore {
        fn default() -> Self {
            Self {
                reviews: BTreeMap::new(),
                turn: 0,
                structure_turn: 0,
                sent_turn: 0,
                watched: Watched {
                    projects: vec![],
                    sessions: vec![],
                    earlier: Default::default(),
                    local_environment_id: None,
                    environments: vec![],
                    local_kind: None,
                    note: String::new(),
                    harnesses: vec![],
                    issues: vec![],
                    replies: vec![],
                    lists: Default::default(),
                },
            }
        }
    }

    impl FakeStore {
        fn start_writing(&mut self, key: &str, text: &str) {
            let patch = "@@ -1,1 +1,1 @@\n-old\n+new\n";
            let mut comment = Comment::on_diff(
                "a.rs".into(),
                Lines {
                    start: Line {
                        side: Side::New,
                        number: 1,
                    },
                    end: Line {
                        side: Side::New,
                        number: 1,
                    },
                },
                patch,
            )
            .unwrap();
            comment.text = text.into();
            self.reviews.entry(key.into()).or_default().writing = Some(comment);
            self.turn += 1;
            self.structure_turn += 1;
        }
    }

    impl ReviewStore for FakeStore {
        fn review(&self, key: &str) -> Option<&Review> {
            self.reviews.get(key)
        }

        fn review_turn(&self) -> u64 {
            self.turn
        }

        fn review_structure_turn(&self) -> u64 {
            self.structure_turn
        }

        fn review_sent_turn(&self) -> u64 {
            self.sent_turn
        }

        fn is_sending_comments(&self, _: &str) -> bool {
            false
        }

        fn keep_comment_words(&mut self, key: &str, words: &str) {
            if let Some(comment) = self.reviews.get_mut(key).and_then(|review| review.writing.as_mut()) {
                comment.text = words.into();
            }
        }

        fn keep_writing_comment(&mut self, key: &str) -> Option<u64> {
            let id = self.reviews.get_mut(key)?.keep_writing();
            self.turn += 1;
            self.structure_turn += 1;
            id
        }

        fn stop_writing_comment(&mut self, key: &str) {
            if let Some(review) = self.reviews.get_mut(key) {
                review.writing = None;
                self.turn += 1;
                self.structure_turn += 1;
            }
        }

        fn remove_comment(&mut self, key: &str, id: u64) {
            if let Some(review) = self.reviews.get_mut(key) {
                review.remove(id);
                self.structure_turn += 1;
            }
        }

        fn choose_comment_agent(&mut self, key: &str, agent: RowId) {
            self.reviews.entry(key.into()).or_default().agent = Some(agent);
            self.structure_turn += 1;
        }

        fn sessions(&self) -> &[Session] {
            &[]
        }

        fn watched(&self) -> &Watched {
            &self.watched
        }

        fn active_session_key(&self) -> Option<RowId> {
            None
        }
    }

    #[test]
    fn reopening_a_review_loads_half_written_text_instead_of_overwriting_it_with_empty() {
        let mut store = FakeStore::default();
        store.start_writing("pull\0acme/shop#31", "Check edge discount");

        // Fresh page (empty field) opens the same pull request again.
        let mut field = CommentBox::default();
        let out = field.poll(&mut store, "pull\0acme/shop#31");
        assert!(out.structure_changed);
        assert!(!out.typed);
        assert_eq!(field.words(), "Check edge discount");
        assert_eq!(
            store
                .review("pull\0acme/shop#31")
                .unwrap()
                .writing
                .as_ref()
                .unwrap()
                .text,
            "Check edge discount"
        );
    }

    #[test]
    fn switching_between_two_kept_documents_preserves_each_half_written_draft() {
        let mut store = FakeStore::default();
        store.start_writing("doc\0\0/a.md", "Draft on A");
        store.start_writing("doc\0\0/b.md", "Draft on B");

        // Single shared field starts on B, user types more into B, then switches back to A.
        let mut field = CommentBox::default();
        field.poll(&mut store, "doc\0\0/b.md");
        assert_eq!(field.words(), "Draft on B");

        field.words.replace_text("Draft on B updated");
        let switched = field.poll(&mut store, "doc\0\0/a.md");
        assert!(switched.structure_changed);
        assert_eq!(field.words(), "Draft on A");
        assert_eq!(
            store.review("doc\0\0/a.md").unwrap().writing.as_ref().unwrap().text,
            "Draft on A"
        );
        assert_eq!(
            store.review("doc\0\0/b.md").unwrap().writing.as_ref().unwrap().text,
            "Draft on B updated"
        );

        // User edits A, then returns to B: both drafts stay intact.
        field.words.replace_text("Draft on A updated");
        field.poll(&mut store, "doc\0\0/b.md");
        assert_eq!(field.words(), "Draft on B updated");
        assert_eq!(
            store.review("doc\0\0/a.md").unwrap().writing.as_ref().unwrap().text,
            "Draft on A updated"
        );
    }

    #[test]
    fn typing_a_letter_does_not_flag_structure_changed() {
        let mut store = FakeStore::default();
        store.start_writing("doc\0\0/a.md", "Hi");
        let mut field = CommentBox::default();
        assert!(field.poll(&mut store, "doc\0\0/a.md").structure_changed);

        field.words.replace_text("Hi!");
        let out = field.poll(&mut store, "doc\0\0/a.md");
        assert!(out.typed);
        assert!(!out.structure_changed);
        assert_eq!(
            store.review("doc\0\0/a.md").unwrap().writing.as_ref().unwrap().text,
            "Hi!"
        );
    }

    #[test]
    fn recipient_lookup_is_skipped_without_comments_and_cached_per_data_change() {
        let mut store = FakeStore::default();
        let mut field = CommentBox::default();
        let mut calls = 0usize;

        field.sync_agent(&store, 1, "doc\0\0/a.md", 0, || {
            calls += 1;
            None
        });
        assert_eq!(calls, 0);

        store.start_writing("doc\0\0/a.md", "Note");
        // Still writing only (no saved comments yet -> bar foot is hidden).
        field.sync_agent(&store, 1, "doc\0\0/a.md", 0, || {
            calls += 1;
            None
        });
        assert_eq!(calls, 0);

        store.keep_writing_comment("doc\0\0/a.md");
        field.sync_agent(&store, 1, "doc\0\0/a.md", 0, || {
            calls += 1;
            None
        });
        assert_eq!(calls, 1);

        // Repeated calls with unchanged store/structure/data versions do not re-query.
        field.sync_agent(&store, 1, "doc\0\0/a.md", 0, || {
            calls += 1;
            None
        });
        assert_eq!(calls, 1);

        // Changing store version re-queries once.
        field.sync_agent(&store, 2, "doc\0\0/a.md", 0, || {
            calls += 1;
            None
        });
        assert_eq!(calls, 2);
    }
}
