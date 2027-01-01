//! Attention state, actions, keyboard navigation, and polling — shared by `Page::Attention` and a project's
//! `Attention` tab.

use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};

use rune::{Image, Tx, WakeKey};
use vibest_api::types::{AttentionInfo, AttentionResolveInput, AttentionResolvePage};
use vibest_api::{Error, Target};
use vibest_client::model::asker;
use vibest_client::store::{AskKey, Next, Page, STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::attention::one_line;
use vibest_state::comments::{Comment, append_attention_comments};
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::identity::ProjectKey;
use vibest_state::model::{HERE, environment_place, is_disconnected};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::PullRow;
use vibest_ui::messages::{self, Kind, Message};
use vibest_ui::still;

pub use self::nav::on_key;
use self::nav::step_flyout_timer;
pub(crate) use self::nav::{
    close_comments_list, close_flyout, close_open, enter_question, flyout_hover, fold_card_if_open, on_key_preview,
    open_file, open_target, open_web, pick_question, step_question, toggle_card, toggle_comments_list, toggle_flyout,
};
use self::state::{
    FileLookup, Known, OwnDraft, Place, ScopeState, find, key_of, neighbor_after_removal, still_loading, sync_viewers,
    waiting_key,
};
use crate::form::Form;
use crate::{Asking, Viewers};

mod agent;
pub(crate) mod comments;
mod head;
pub(crate) mod links;
mod list;
mod nav;
mod question;
mod stage;
pub(crate) mod state;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_comments;
#[cfg(test)]
mod tests_doc_comments;
#[cfg(test)]
mod tests_restart;
#[cfg(test)]
mod tests_web;
mod view;

pub use view::{attention_view, overview_section, project_attention_view};

const TITLE: &str = "Attention";
const HOLD_WAKE: WakeKey = WakeKey::new(0x6174_745f_686f_6c64);
pub(crate) const REVEAL_WAKE: WakeKey = WakeKey::new(0x6174_745f_7265_766c);
/// Guard after dismissing or answering a question so a double click never hits the next question that takes its place.
const HOLD_DURATION: f64 = 0.5;

pub(crate) static ATTENTION: Slot<Attention> = Slot::new();

#[derive(Default)]
pub(crate) struct Attention {
    /// The Attention place currently on screen, if any.
    at: Option<Place>,
    pub(crate) scopes: BTreeMap<Place, ScopeState>,
    /// What was shown, preserved while closed elsewhere with unsent user words.
    pub(crate) known: HashMap<AskKey, Known>,
    pub asking: Option<Asking>,
    pub pulls_fn: Option<fn(&App) -> &[PullRow]>,
    pub viewers: Option<Viewers>,
    sent: Vec<Sent>,
    /// A2UI forms with what the person chose and typed, shared across all places.
    pub forms: HashMap<AskKey, Form>,
    /// Program's own field drafts for items without a form, shared across all places.
    pub drafts: HashMap<AskKey, OwnDraft>,
    /// Active confined file lookup for an open file link.
    pub(crate) file_lookup: Option<FileLookup>,
    /// Pages opened per question (in visit order) so multi-page comments stay ordered and jumpable.
    pub(crate) opened_pages: HashMap<AskKey, Vec<comments::OpenedPage>>,
    /// Comment mark waiting to be revealed once its page finishes loading.
    pub(crate) pending_reveal: Option<comments::PendingReveal>,
    /// Tracks whether the open HTML page was capturing keys on the previous tick (folds card when marking starts).
    was_page_marking: bool,
    /// Question whose open HTML page currently has an active mid-drag drawing.
    pub(crate) drawing_ask: Option<AskKey>,
    /// Decoded picture thumbnails keyed by `PROSE_FILES` image id.
    pub(crate) thumbnails: RefCell<HashMap<u64, Image>>,
    /// Clock deadline while the next question's pane is held inert after a question resolves.
    pub(crate) hold_until: Option<f64>,
    /// Last store version followed.
    followed: Option<u64>,
}

struct Sent {
    ask: AskKey,
    what: &'static str,
    title: String,
    detail: String,
    sent_comments: Vec<(String, Vec<Comment>)>,
    clear_all_comments: bool,
    job: Job<Result<AttentionResolvePage, Error>>,
}

fn notice_for(store: &Store, ask: &AskKey, is_dismiss: bool) -> (String, String) {
    let found = store.open_asks().into_iter().find(|open| key_of(open) == *ask);
    let title = found
        .as_ref()
        .map(|open| one_line(open.ask.info.summary.as_str()))
        .filter(|summary| !summary.is_empty())
        .unwrap_or_else(|| TITLE.to_owned());
    let detail = if is_dismiss {
        "Dismissed".to_owned()
    } else {
        match found
            .as_ref()
            .and_then(|open| asker(open.group, open.ask.info, open.ask.environment_id))
            .map(|session| session.session.title.trim())
            .filter(|name| !name.is_empty())
        {
            Some(name) => format!("Sent to {name}"),
            None => "Sent".to_owned(),
        }
    };
    (title, detail)
}

impl Attention {
    pub(crate) fn pulls<'a>(&self, app: &'a App) -> &'a [PullRow] {
        self.pulls_fn.map_or(&[], |f| f(app))
    }

    pub(crate) fn is_holding(&self) -> bool {
        self.hold_until.is_some()
    }

    pub(crate) fn is_text_drafted(&self, ask: &AskKey) -> bool {
        self.forms.get(ask).is_some_and(Form::is_filled_in) || self.drafts.get(ask).is_some_and(OwnDraft::is_filled)
    }

    pub(crate) fn has_unsent_comments(&self, store: &Store, ask: &AskKey) -> bool {
        store.has_unsent_attention_comments(ask) || self.drawing_ask.as_ref() == Some(ask)
    }

    pub(crate) fn is_drafted(&self, store: &Store, ask: &AskKey) -> bool {
        self.is_text_drafted(ask) || self.has_unsent_comments(store, ask)
    }

    pub(crate) fn open_story(&mut self, project: ProjectKey, ask: AskKey) {
        let scope = self.scopes.entry(Place::Project(project)).or_default();
        scope.selected = Some(ask);
        scope.open = None;
        scope.close_flyout();
        self.followed = None;
    }

    pub(crate) fn leave(&mut self) -> Vec<AskKey> {
        let mut drop_keys = vec![];
        self.known.retain(|key, known| {
            if known.is_told {
                drop_keys.push(key.clone());
                false
            } else {
                true
            }
        });
        for key in &drop_keys {
            self.forms.remove(key);
            self.drafts.remove(key);
            self.opened_pages.remove(key);
        }
        drop_keys
    }

    pub(crate) fn told(&mut self, ask: &AskKey) {
        if let Some(known) = self.known.get_mut(ask) {
            known.is_told = true;
        }
    }

    pub(crate) fn read_again(&mut self, ask: &AskKey) {
        self.forms.remove(ask);
        self.followed = None;
    }

    fn is_sent(&self, ask: &AskKey) -> bool {
        self.sent.iter().any(|sent| sent.ask == *ask)
    }

    pub(crate) fn listed<'a>(
        &'a self,
        place: &Place,
        store: &'a Store,
    ) -> (Vec<Waiting<'a, 'a>>, Option<Waiting<'a, 'a>>) {
        let listed = place.listed(store, store.waiting(), &self.known);
        let selected = self.scopes.get(place).and_then(|scope| scope.selected.as_ref());
        let shown = find(&listed, selected).or_else(|| listed.first()).copied();
        (listed, shown)
    }

    fn has_news(&self, store: &Store) -> bool {
        self.forms.values().any(Form::has_news)
            || self.file_lookup.as_ref().is_some_and(FileLookup::is_ready)
            || self.known.iter().any(|(key, known)| {
                known.is_closed
                    && !known.has_unsent(
                        self.forms.get(key),
                        self.drafts.get(key),
                        self.has_unsent_comments(store, key),
                    )
            })
    }

    /// Which list is on screen and the question open in it; an answered one gives way to the next by itself.
    fn open_question(&self) -> (Option<Place>, Option<AskKey>) {
        let selected = self.at.as_ref().and_then(|at| self.scopes.get(at)?.selected.clone());
        (self.at.clone(), selected)
    }

    fn follow(&mut self, store: &Store) -> Vec<AskKey> {
        self.forms.values_mut().for_each(Form::take);
        let at = Place::on_screen(store);
        let dropped = if self.at != at {
            self.at = at;
            self.leave()
        } else {
            vec![]
        };
        let waiting = store.waiting();
        for (key, known) in &mut self.known {
            known.is_closed = !known.stands(store, key);
        }
        for each in &waiting {
            if let Some(known) = self.known.get_mut(&waiting_key(each)) {
                known.waits(store, each);
            }
        }
        let forms = &self.forms;
        let drafts = &self.drafts;
        let drawing_ask = &self.drawing_ask;
        self.known.retain(|key, known| {
            !known.is_closed
                || known.has_unsent(
                    forms.get(key),
                    drafts.get(key),
                    store.has_unsent_attention_comments(key) || drawing_ask.as_ref() == Some(key),
                )
        });
        let known = &self.known;
        self.forms
            .retain(|key, form| known.contains_key(key) || form.is_filled_in());
        self.drafts
            .retain(|key, draft| known.contains_key(key) || draft.is_filled());

        if let Some(group) = store.group()
            && store
                .panel()
                .layout
                .place_of(&PanelItem::Tab(PanelTab::Attention))
                .is_none()
        {
            self.scopes.remove(&Place::Project(group.key.clone()));
        }

        let Some(at) = self.at.clone() else { return dropped };
        let listed = at.listed(store, waiting, &self.known);

        if let Place::Project(_) = &at
            && !self.scopes.contains_key(&at)
            && let Some(saved) = store.panel().open_question.clone()
        {
            if find(&listed, Some(&saved)).is_some() {
                let scope = self.scopes.entry(at.clone()).or_default();
                scope.selected = Some(saved);
            } else if still_loading(&store.snapshot().state, &saved) {
                return dropped;
            }
        }

        let scope = self.scopes.entry(at.clone()).or_default();

        let current_keys: Vec<AskKey> = listed.iter().map(waiting_key).collect();
        let prev_selected = scope.selected.clone();
        let next_key = match prev_selected.as_ref() {
            Some(sel) if current_keys.contains(sel) => Some(sel.clone()),
            Some(sel) => neighbor_after_removal(&scope.last_order, &current_keys, sel),
            None => current_keys.first().cloned(),
        };
        if next_key != prev_selected {
            scope.open = None;
            scope.comments_list_open = false;
            scope.reveal_link = None;
        }
        scope.selected = next_key.clone();
        scope.last_order = current_keys;

        let Some(next) = find(&listed, next_key.as_ref()).copied() else {
            scope.open = None;
            scope.comments_list_open = false;
            scope.reveal_link = None;
            scope.close_flyout();
            return dropped;
        };
        let key = waiting_key(&next);
        if let Waiting::Item(ask) = &next
            && asks_form(ask.ask.info)
            && !is_away(store, ask)
            && !self.forms.contains_key(&key)
        {
            let form = Form::read(store, &key, ask.ask.info.project_id.as_str());
            self.forms.insert(key.clone(), form);
        }
        let fresh = Known::new(store, &next);
        self.known.entry(key).or_insert(fresh);
        dropped
    }

    #[allow(clippy::too_many_arguments)]
    fn send(
        &mut self,
        store: &Store,
        ask: &AskKey,
        project_id: &str,
        message: Option<String>,
        collected: Vec<comments::CollectedPage>,
        clear_all_comments: bool,
        tx: Option<&mut Tx>,
    ) {
        if self.is_sent(ask) || self.is_holding() {
            return;
        }
        if let Some(tx) = tx {
            let until = tx.clock() + HOLD_DURATION;
            self.hold_until = Some(until);
            tx.wake_at_key(HOLD_WAKE, until);
        }
        let what = if clear_all_comments { "resolve" } else { "answer" };
        let (title, detail) = notice_for(store, ask, clear_all_comments);
        let sent_comments: Vec<(String, Vec<Comment>)> = collected
            .iter()
            .map(|page| {
                (
                    page.review_key.clone(),
                    page.comments.iter().map(|(comment, _)| comment.clone()).collect(),
                )
            })
            .collect();
        let client = store.client().clone();
        let exec = store.exec().clone();
        let to = Target::project(&ask.0, project_id);
        let attention_id = ask.1.clone();
        let job = store.work().start(async move {
            let final_message = if clear_all_comments || collected.is_empty() {
                message
            } else {
                let text = comments::format_collected(exec, &collected).await;
                append_attention_comments(message, &text)
            };
            let input = AttentionResolveInput {
                attention_id: Some(attention_id),
                all: None,
                message: final_message,
            };
            client.attention_resolve(&to, &input).await
        });
        self.sent.push(Sent {
            ask: ask.clone(),
            what,
            title,
            detail,
            sent_comments,
            clear_all_comments,
            job,
        });
    }
}

pub(crate) fn sync_saved_question(app: &mut App, project: &ProjectKey) {
    let Some(scope) = app[&ATTENTION].scopes.get(&Place::Project(project.clone())) else {
        return;
    };
    let wanted = scope.selected.clone();
    let store = &app[&STORE];
    if store.group().is_some_and(|group| group.key == *project)
        && store
            .panel()
            .layout
            .place_of(&PanelItem::Tab(PanelTab::Attention))
            .is_some()
        && store.panel().open_question != wanted
    {
        app[&STORE].update_panel(project, |panel| panel.open_question = wanted);
    }
}

/// Whether no Attention file lookup is in flight (for `App::settle_ready`).
pub fn ready(app: &App) -> bool {
    !app[&ATTENTION].file_lookup.as_ref().is_some_and(FileLookup::is_pending)
}

/// Where toast notifications must not sit on top of Attention's answer area or floating card.
pub(crate) fn answers(app: &App) -> Vec<String> {
    let Some(place) = Place::on_screen(&app[&STORE]) else {
        return vec![];
    };
    let Some(scope) = app[&ATTENTION].scopes.get(&place) else {
        return vec![];
    };
    if scope.open.is_some() {
        return vec!["attention-card".into()];
    }
    scope
        .selected
        .as_ref()
        .map(|ask| vec![format!("attention-answer-{}", ask.1)])
        .unwrap_or_default()
}

pub(crate) fn asks_form(info: &AttentionInfo) -> bool {
    info.ui.is_some() && info.session_id.is_some()
}

pub(crate) fn is_away(store: &Store, ask: &OpenAsk) -> bool {
    is_disconnected(&store.snapshot().state, ask.ask.environment_id)
}

pub(crate) fn why_away(store: &Store, ask: &OpenAsk) -> Option<String> {
    let (state, on) = (&store.snapshot().state, ask.ask.environment_id);
    let machine = is_disconnected(state, on).then(|| environment_place(state, on).label)?;
    let machine = machine.unwrap_or_else(|| HERE.into());
    Some(format!("{machine} is disconnected. Answer when it is back."))
}

pub(crate) fn sending(app: &App, ask: &AskKey) -> bool {
    app[&ATTENTION].is_sent(ask)
}

pub(crate) fn is_closed(app: &App, ask: &AskKey) -> bool {
    app[&ATTENTION].known.get(ask).is_some_and(|known| known.is_closed) && !sending(app, ask)
}

pub(crate) fn resolve(app: &mut App, ask: &AskKey, project_id: &str, message: Option<String>, tx: &mut Tx) {
    let collected = comments::collect_for_answer(app, ask);
    let mut page = std::mem::take(&mut app[&ATTENTION]);
    page.send(&app[&STORE], ask, project_id, message, collected, false, Some(tx));
    app[&ATTENTION] = page;
}

pub(crate) fn resolve_dismiss(app: &mut App, ask: &AskKey, project_id: &str, tx: &mut Tx) {
    let mut page = std::mem::take(&mut app[&ATTENTION]);
    page.send(&app[&STORE], ask, project_id, None, vec![], true, Some(tx));
    app[&ATTENTION] = page;
}

pub(crate) fn clear_dropped_comments(app: &mut App, dropped: Vec<AskKey>) {
    for key in dropped {
        app[&STORE].clear_attention_comments(&key);
    }
}

/// Shows an item in its project's Attention tab while in that project, else on the page Attention.
pub fn show_ask(app: &mut App, ask: AskKey) {
    let place = {
        let store = &app[&STORE];
        let project = store.group().map(|group| Place::Project(group.key.clone()));
        let is_there = |place: &Place| {
            app[&ATTENTION]
                .listed(place, store)
                .0
                .iter()
                .any(|each| waiting_key(each) == ask)
        };
        project.filter(is_there).unwrap_or(Place::Page)
    };
    match &place {
        Place::Project(_) => {
            app[&STORE].show_tab(PanelTab::Attention);
        }
        Place::Page => {
            app[&STORE].open(Page::Attention);
        }
    }
    enter_question(app, place, ask);
}

/// Opens the project's Attention tab with `ask` selected.
pub(crate) fn open_project_ask(app: &mut App, project: ProjectKey, ask: AskKey) {
    app[&STORE].show_tab(PanelTab::Attention);
    enter_question(app, Place::Project(project), ask);
}

/// Opens the newest waiting item or request of a session in its project's Attention tab (or `Page::Attention`).
pub fn show_session_ask(app: &mut App, environment_id: &str, session_id: &str) {
    let ask = app[&STORE]
        .waiting()
        .into_iter()
        .find(|each| match each {
            Waiting::Item(ask) => {
                ask.ask.environment_id == environment_id
                    && ask
                        .ask
                        .info
                        .session_id
                        .as_ref()
                        .is_some_and(|id| id.as_str() == session_id)
            }
            Waiting::Agent { session, .. } => session.is(environment_id, session_id),
        })
        .map(|each| waiting_key(&each));
    if let Some(ask) = ask {
        show_ask(app, ask);
    }
}

/// Goes to what needs the person next, over all projects.
pub(crate) fn next(app: &mut App, tx: &mut Tx) {
    let shown = app[&ATTENTION]
        .scopes
        .get(&Place::Page)
        .and_then(|scope| scope.selected.clone());
    match app[&STORE].go_to_next_needed(shown.as_ref()) {
        Next::Session => {}
        Next::Ask(ask) => enter_question(app, Place::Page, ask),
        Next::Nothing(why) => messages::done(app, why, tx),
    }
}

pub(crate) fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut has_changed = false;

    while let Some(at) = app[&ATTENTION].sent.iter().position(|sent| sent.job.is_ready()) {
        let Sent {
            ask,
            what,
            title,
            detail,
            sent_comments,
            clear_all_comments,
            mut job,
        } = app[&ATTENTION].sent.remove(at);
        match job.take() {
            Some(Ok(_)) => {
                app[&ATTENTION].forms.remove(&ask);
                app[&ATTENTION].drafts.remove(&ask);
                app[&ATTENTION].opened_pages.remove(&ask);
                if clear_all_comments {
                    app[&STORE].clear_attention_comments(&ask);
                } else if !sent_comments.is_empty() {
                    app[&STORE].mark_attention_comments_sent(&sent_comments);
                }
                comments::reconcile(app, &ask);
                messages::show(app, Message::new(Kind::Done, title).text(detail), tx);
                app[&STORE].answered(ask);
            }
            Some(Err(error)) => {
                app[&ATTENTION].hold_until = None;
                messages::failed(app, format!("Couldn't {what} the request"), error.message(), tx);
            }
            None => {}
        }
        has_changed = true;
    }

    if let Some(until) = app[&ATTENTION].hold_until
        && now >= until
    {
        app[&ATTENTION].hold_until = None;
        has_changed = true;
    }

    if let Some(lookup) = app[&ATTENTION].file_lookup.as_mut()
        && lookup.poll()
    {
        has_changed = true;
    }

    for scope in app[&ATTENTION].scopes.values_mut() {
        let before = scope.flyout;
        step_flyout_timer(scope, now, tx);
        if scope.flyout != before {
            has_changed = true;
        }
        if scope.open.is_none()
            && scope.reveal_link.as_ref().is_some_and(|reveal| reveal.mounted)
            && let Some(reveal) = scope.reveal_link.take()
        {
            match reveal.link.block_path {
                Some(path) => {
                    tx.focus_in_path(path.clone(), reveal.link.key, reveal.ring);
                    tx.scroll_into_view_in("attention-question", path);
                }
                None => {
                    tx.focus_in_and_reveal(reveal.link.scope, reveal.link.key, reveal.ring);
                }
            }
            has_changed = true;
        }
    }

    if (Place::on_screen(&app[&STORE]).is_some() || app[&STORE].shows(PanelTab::Overview))
        && app[&STORE].has_unread_asked()
    {
        app[&STORE].read_asked();
    }

    let drawing_ask = app[&ATTENTION].viewers.and_then(|viewers| (viewers.drawing_ask)(app));
    if app[&ATTENTION].drawing_ask != drawing_ask {
        app[&ATTENTION].drawing_ask = drawing_ask;
        has_changed = true;
    }

    let version = app.version(&STORE);
    if app[&ATTENTION].followed != Some(version) || app[&ATTENTION].has_news(&app[&STORE]) {
        agent::follow_cards(app, tx);
        let mut page = std::mem::take(&mut app[&ATTENTION]);
        page.followed = Some(version);
        let was = page.open_question();
        let dropped = page.follow(&app[&STORE]);
        app[&ATTENTION] = page;
        if was != app[&ATTENTION].open_question() {
            still::forget(app);
        }
        clear_dropped_comments(app, dropped);
        if let Some(Place::Project(project)) = app[&ATTENTION].at.clone() {
            sync_saved_question(app, &project);
        }
        agent::follow_cards(app, tx);
        has_changed = true;
    }

    has_changed |= sync_viewers(app);
    has_changed |= comments::poll_reveal(app, tx);
    let page_marking = app[&ATTENTION]
        .viewers
        .is_some_and(|viewers| (viewers.file_captures_keys)(app));
    if page_marking
        && !app[&ATTENTION].was_page_marking
        && let Some(place) = Place::on_screen(&app[&STORE])
    {
        fold_card_if_open(app, &place);
        close_comments_list(app, &place);
    }
    app[&ATTENTION].was_page_marking = page_marking;
    has_changed
}
