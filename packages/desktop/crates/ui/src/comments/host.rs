//! Shared comment field ownership, loading/flushing, recipient caching, actions, and menu overlay used across
//! Changes, Pull Requests, text files, and Markdown documents.

use std::rc::Rc;
use std::time::Duration;

use rune::{Cx, El, TextEdit, Tx, WakeKey};
use rune_kit::MenuState;
use vibest_kernel::{App, Slot};
use vibest_state::comments::{Comment, Review};
use vibest_state::identity::RowId;
use vibest_state::model::{Session, Watched};

use super::{Action, ByIdTx, CommentActions, agent_name, agent_options, agents_menu};

const COMMENT_SAVE_WAKE: WakeKey = WakeKey::new(0x7669_6265_636f_6d6d);
/// Matches `DRAFTS` in `features/chat`: wait before flushing typed comment words to `Store`.
const SAVE_DELAY: f64 = 0.6;
/// Matches `DRAFTS` in `features/chat`: minimum interval between consecutive comment flushes while typing.
const SAVE_INTERVAL: f64 = 1.0;

struct PendingSave {
    due: f64,
    ready: Box<dyn Fn() -> bool>,
}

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
    fn sessions_for_session(&self, _session: &Session) -> &[Session] {
        self.sessions()
    }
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
enum AgentCache {
    NoneUnsent {
        key: String,
        structure_turn: u64,
        sent_turn: u64,
    },
    Resolved {
        store_version: u64,
        key: String,
        structure_turn: u64,
        sent_turn: u64,
        data_version: u64,
    },
}

impl AgentCache {
    fn matches(&self, store_version: u64, key: &str, structure_turn: u64, sent_turn: u64, data_version: u64) -> bool {
        match self {
            Self::NoneUnsent {
                key: cached_key,
                structure_turn: cached_structure,
                sent_turn: cached_sent,
            } => cached_key == key && *cached_structure == structure_turn && *cached_sent == sent_turn,
            Self::Resolved {
                store_version: cached_store,
                key: cached_key,
                structure_turn: cached_structure,
                sent_turn: cached_sent,
                data_version: cached_data,
            } => {
                *cached_store == store_version
                    && cached_key == key
                    && *cached_structure == structure_turn
                    && *cached_sent == sent_turn
                    && *cached_data == data_version
            }
        }
    }
}

/// Outcome of polling `CommentBox` against the store.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PollOutcome {
    /// Text was typed into the currently owned field (only words updated; comment places need not be rebuilt).
    pub typed: bool,
    /// Unchanged field pulled newer draft words written by another view of the same review.
    pub pulled: bool,
    /// Review key, comment list, active writing target, send state, or chosen agent changed.
    pub structure_changed: bool,
}

impl PollOutcome {
    pub fn any(self) -> bool {
        self.typed || self.pulled || self.structure_changed
    }
}

/// UI state and ownership for the inline comments editor, list fold, cached bar recipient, and agent menu in one view.
#[derive(Default)]
pub struct CommentBox {
    pub words: TextEdit,
    /// Last words this box loaded from or wrote to the store, so an unchanged view never overwrites another view's draft.
    synced_words: String,
    owner: Option<FieldOwner>,
    loaded_key: String,
    loaded_turn: u64,
    loaded_structure: u64,
    loaded_sent: u64,
    was_sending: bool,
    pub unfolded: bool,
    pub agents: MenuState,
    pub reveal: Option<u64>,
    agent_cache: Option<AgentCache>,
    cached_agent: Option<(String, Option<String>)>,
    pending_save: Option<PendingSave>,
    last_flush: Option<f64>,
}

impl CommentBox {
    pub fn words(&self) -> &str {
        &self.words.text
    }

    pub fn fold(&mut self) {
        self.unfolded = false;
    }

    /// Whether this box has no un-flushed typed words waiting to be handed to `store`.
    pub fn is_settled<S: ReviewStore>(&self, store: &S) -> bool {
        self.pending_write(store).is_none() && self.pending_save.is_none()
    }

    /// Cached recipient label for the bottom bar (populated only when the bar has comments to show).
    pub fn bar_agent(&self) -> Option<(String, Option<String>)> {
        self.cached_agent.clone()
    }

    /// Returns `(owner_key, words)` only when this box's field was edited locally and still owns the store's active comment.
    fn pending_write<S: ReviewStore>(&self, store: &S) -> Option<(&str, &str)> {
        if self.words.text == self.synced_words {
            return None;
        }
        let owner = self.owner.as_ref()?;
        if store.review_turn() != owner.turn {
            return None;
        }
        let matches = store
            .review(&owner.key)
            .and_then(|review| review.writing.as_ref())
            .is_some_and(|comment| comment.id == owner.id);
        matches.then_some((owner.key.as_str(), self.words.text.as_str()))
    }

    /// Read-only check for whether `load` would change this box's state against `store`.
    fn needs_load<S: ReviewStore>(&self, store: &S, key: &str) -> bool {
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
        let external_words = !switched
            && self.words.text == self.synced_words
            && writing.is_some_and(|comment| comment.text != self.synced_words);
        switched
            || external_words
            || self.loaded_structure != structure
            || self.loaded_sent != sent_turn
            || self.was_sending != sending
    }

    fn load_with_pulled<S: ReviewStore>(&mut self, store: &S, key: &str) -> (bool, bool) {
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
        let external_words = !switched
            && self.words.text == self.synced_words
            && writing.is_some_and(|comment| comment.text != self.synced_words);
        if switched {
            let text = writing.map_or("", |comment| comment.text.as_str());
            self.words.replace_text(text);
            self.synced_words = text.into();
            self.owner = desired;
            self.reveal = None;
            self.pending_save = None;
        } else if external_words {
            let text = writing.map_or("", |comment| comment.text.as_str());
            self.words.replace_text(text);
            self.synced_words = text.into();
            self.pending_save = None;
        }
        if self.was_sending && !sending && self.loaded_sent != sent_turn {
            self.unfolded = false;
            self.agents = MenuState::default();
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
        (structure_changed, external_words)
    }

    /// Writes the field's text back only when edited locally and still owning the review's active comment.
    pub fn flush<S: ReviewStore>(&mut self, store: &mut S) {
        self.pending_save = None;
        let Some((key, words)) = self
            .pending_write(store)
            .map(|(key, words)| (key.to_string(), words.to_string()))
        else {
            return;
        };
        store.keep_comment_words(&key, &words);
        self.synced_words = words;
    }

    /// Loads the incoming review's active writing text into `words` and tracks send-completion folding.
    /// Returns true if review structure (key, active writing target, comments, send state, or chosen agent) changed.
    pub fn load<S: ReviewStore>(&mut self, store: &S, key: &str) -> bool {
        self.load_with_pulled(store, key).0
    }

    /// Flushes locally edited words to the owning review, then loads any incoming review, external draft update, or structure change.
    pub fn poll<S: ReviewStore>(&mut self, store: &mut S, key: &str) -> PollOutcome {
        let mut typed = false;
        if let Some((owner_key, words)) = self
            .pending_write(store)
            .map(|(owner_key, words)| (owner_key.to_string(), words.to_string()))
        {
            store.keep_comment_words(&owner_key, &words);
            self.synced_words = words;
            typed = owner_key == key;
        }
        let (structure_changed, pulled) = self.load_with_pulled(store, key);
        PollOutcome {
            typed,
            pulled,
            structure_changed,
        }
    }

    /// Flushes locally edited words from `box_ref(app)` to `store_slot`, taking `store_slot` mutably only when a write is needed.
    pub fn flush_in<S: ReviewStore + 'static>(
        app: &mut App,
        store_slot: &'static Slot<S>,
        box_ref: impl Fn(&App) -> &CommentBox,
        box_mut: impl Fn(&mut App) -> &mut CommentBox,
    ) {
        let pending = box_ref(app)
            .pending_write(&app[store_slot])
            .map(|(key, words)| (key.to_string(), words.to_string()));
        let had_timer = box_ref(app).pending_save.is_some();
        if let Some((key, words)) = pending {
            app[store_slot].keep_comment_words(&key, &words);
            let box_state = box_mut(app);
            box_state.synced_words = words;
            box_state.pending_save = None;
        } else if had_timer {
            box_mut(app).pending_save = None;
        }
    }

    /// Loads the incoming review into `box_mut(app)` when anything changed, without taking `store_slot` mutably.
    pub fn load_in<S: ReviewStore + 'static>(
        app: &mut App,
        store_slot: &'static Slot<S>,
        key: &str,
        box_ref: impl Fn(&App) -> &CommentBox,
        box_mut: impl Fn(&mut App) -> &mut CommentBox,
    ) -> bool {
        if !box_ref(app).needs_load(&app[store_slot], key) {
            return false;
        }
        let mut box_state = std::mem::take(box_mut(app));
        let changed = box_state.load(&app[store_slot], key);
        *box_mut(app) = box_state;
        changed
    }

    /// Polls `box_ref(app)` against `store_slot` read-only first, taking `store_slot` mutably only when this box has local edits to write.
    pub fn poll_in<S: ReviewStore + 'static>(
        app: &mut App,
        store_slot: &'static Slot<S>,
        key: &str,
        box_ref: impl Fn(&App) -> &CommentBox,
        box_mut: impl Fn(&mut App) -> &mut CommentBox,
    ) -> PollOutcome {
        let pending = box_ref(app)
            .pending_write(&app[store_slot])
            .map(|(owner_key, words)| (owner_key.to_string(), words.to_string()));
        if pending.is_none() && !box_ref(app).needs_load(&app[store_slot], key) {
            return PollOutcome::default();
        }
        let mut typed = false;
        if let Some((owner_key, words)) = pending {
            app[store_slot].keep_comment_words(&owner_key, &words);
            box_mut(app).synced_words = words;
            typed = owner_key == key;
        }
        if !box_ref(app).needs_load(&app[store_slot], key) {
            return PollOutcome {
                typed,
                pulled: false,
                structure_changed: false,
            };
        }
        let mut box_state = std::mem::take(box_mut(app));
        let (structure_changed, pulled) = box_state.load_with_pulled(&app[store_slot], key);
        *box_mut(app) = box_state;
        PollOutcome {
            typed,
            pulled,
            structure_changed,
        }
    }

    /// Polls `box_ref(app)` against `store_slot`, throttling same-comment typing flushes with the same cadence as
    /// chat drafts (`SAVE_DELAY` / `SAVE_INTERVAL`) while flushing immediately on switch or structure changes.
    #[allow(clippy::too_many_arguments)]
    pub fn poll_throttled_in<S: ReviewStore + 'static>(
        app: &mut App,
        store_slot: &'static Slot<S>,
        key: &str,
        now: f64,
        tx: &mut Tx,
        start_timer: impl FnOnce(&App, Duration) -> Box<dyn Fn() -> bool>,
        box_ref: impl Fn(&App) -> &CommentBox,
        box_mut: impl Fn(&mut App) -> &mut CommentBox,
    ) -> PollOutcome {
        let pending = box_ref(app)
            .pending_write(&app[store_slot])
            .map(|(owner_key, words)| (owner_key.to_string(), words.to_string()));
        let needs_load = box_ref(app).needs_load(&app[store_slot], key);
        if pending.is_none() && !needs_load {
            if box_ref(app).pending_save.is_some() {
                box_mut(app).pending_save = None;
            }
            return PollOutcome::default();
        }
        let mut typed = false;
        if let Some((owner_key, words)) = pending {
            let switching = owner_key != key || needs_load;
            let is_due = box_ref(app)
                .pending_save
                .as_ref()
                .is_some_and(|pending| now >= pending.due || (pending.ready)());
            if switching || is_due {
                app[store_slot].keep_comment_words(&owner_key, &words);
                let box_state = box_mut(app);
                box_state.synced_words = words;
                box_state.pending_save = None;
                if !switching {
                    box_state.last_flush = Some(now);
                }
                typed = owner_key == key;
            } else if box_ref(app).pending_save.is_none() {
                let due = match box_ref(app).last_flush {
                    Some(last) => (now + SAVE_DELAY).max(last + SAVE_INTERVAL),
                    None => now + SAVE_DELAY,
                };
                let delay = Duration::from_secs_f64((due - now).max(0.0));
                let ready = start_timer(app, delay);
                box_mut(app).pending_save = Some(PendingSave { due, ready });
                tx.wake_at_key(COMMENT_SAVE_WAKE, due);
            }
        }
        if !box_ref(app).needs_load(&app[store_slot], key) {
            return PollOutcome {
                typed,
                pulled: false,
                structure_changed: false,
            };
        }
        let mut box_state = std::mem::take(box_mut(app));
        let (structure_changed, pulled) = box_state.load_with_pulled(&app[store_slot], key);
        *box_mut(app) = box_state;
        PollOutcome {
            typed,
            pulled,
            structure_changed,
        }
    }

    /// Updates the cached bottom-bar recipient on `box_mut(app)` without overlapping `App` borrows or idle slot writes.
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
        let structure_turn = store.review_structure_turn();
        let sent_turn = store.review_sent_turn();
        if box_ref(app)
            .agent_cache
            .as_ref()
            .is_some_and(|cache| cache.matches(store_version, key, structure_turn, sent_turn, data_version))
        {
            return;
        }
        let Some(review) = store.review(key) else {
            if box_ref(app).agent_cache.is_some() || box_ref(app).cached_agent.is_some() {
                let box_state = box_mut(app);
                box_state.agent_cache = None;
                box_state.cached_agent = None;
            }
            return;
        };
        if !review.comments.iter().any(Comment::is_unsent) {
            let box_state = box_mut(app);
            box_state.cached_agent = None;
            box_state.agent_cache = Some(AgentCache::NoneUnsent {
                key: key.into(),
                structure_turn,
                sent_turn,
            });
            return;
        }
        let resolved = resolve(app).map(|session| {
            let store = &app[store_slot];
            agent_name(store.sessions_for_session(session), store.watched(), session)
        });
        let box_state = box_mut(app);
        box_state.cached_agent = resolved;
        box_state.agent_cache = Some(AgentCache::Resolved {
            store_version,
            key: key.into(),
            structure_turn,
            sent_turn,
            data_version,
        });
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
        let structure_turn = store.review_structure_turn();
        let sent_turn = store.review_sent_turn();
        if self
            .agent_cache
            .as_ref()
            .is_some_and(|cache| cache.matches(store_version, key, structure_turn, sent_turn, data_version))
        {
            return;
        }
        let Some(review) = store.review(key) else {
            self.agent_cache = None;
            self.cached_agent = None;
            return;
        };
        if !review.comments.iter().any(Comment::is_unsent) {
            self.cached_agent = None;
            self.agent_cache = Some(AgentCache::NoneUnsent {
                key: key.into(),
                structure_turn,
                sent_turn,
            });
            return;
        }
        self.cached_agent =
            resolve().map(|session| agent_name(store.sessions_for_session(session), store.watched(), session));
        self.agent_cache = Some(AgentCache::Resolved {
            store_version,
            key: key.into(),
            structure_turn,
            sent_turn,
            data_version,
        });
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
                let (words, edited, owner) = {
                    let comments = (box_keep)(app);
                    (
                        comments.words().to_string(),
                        comments.words.text != comments.synced_words,
                        comments.owner.clone(),
                    )
                };
                if edited
                    && let Some(owner) = owner
                    && app[store].review_turn() == owner.turn
                    && app[store]
                        .review(&owner.key)
                        .and_then(|review| review.writing.as_ref())
                        .is_some_and(|comment| comment.id == owner.id)
                {
                    app[store].keep_comment_words(&owner.key, &words);
                    let comments = (box_keep)(app);
                    comments.synced_words = words;
                    comments.pending_save = None;
                } else {
                    (box_keep)(app).pending_save = None;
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
    let sessions = app[store_slot].sessions();
    agents_overlay_in(
        app,
        store_slot,
        sessions,
        menu_key,
        state,
        chosen,
        now_ms,
        open_mut,
        review_key,
        after_choose,
        cx,
        over,
    );
}

/// Renders the open recipient agent menu overlay for an explicit project's session list (used for documents opened
/// from Attention where no project is selected in the sidebar).
#[allow(clippy::too_many_arguments)]
pub fn agents_overlay_in<S: ReviewStore + 'static>(
    app: &App,
    store_slot: &'static Slot<S>,
    sessions: &[Session],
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
    if !state.is_open() || sessions.is_empty() {
        return;
    }
    let store = &app[store_slot];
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
mod tests;
