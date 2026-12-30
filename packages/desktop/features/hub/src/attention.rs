//! Attention state, actions, keyboard navigation, and polling — shared by `Page::Attention` and a project's `Overview`
//! tab.

use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};

use rune::{Image, Key, KeyEvent, Mods, Tx, WakeKey};
use rune_kit::headless::{TooltipEffect, TooltipEvent};
use vibest_api::types::{AttentionInfo, AttentionResolveInput, AttentionResolvePage};
use vibest_api::{Error, Target};
use vibest_client::store::{AskKey, Next, Page, STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::identity::ProjectKey;
use vibest_state::model::{HERE, environment_place, is_disconnected};
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::PullRow;
use vibest_ui::{messages, reading as scroll_memory};

use self::links::{in_place_links, link_focus_key};
use self::state::{
    FileLookup, Flyout, Known, OpenTarget, OpenThing, OwnDraft, Place, RevealLink, ScopeState, find,
    neighbor_after_removal, still_loading, sync_viewers, waiting_key,
};
use crate::form::Form;
use crate::{Asking, Viewers};

mod agent;
pub(crate) mod links;
mod list;
mod question;
mod stage;
pub(crate) mod state;
#[cfg(test)]
mod tests;
mod view;

pub use view::{attention_view, overview_section, project_attention_view};

const TITLE: &str = "Attention";
const FLYOUT_WAKE: WakeKey = WakeKey::new(0x6174_745f_666c_796f);
const SAID_WAKE: WakeKey = WakeKey::new(0x6174_745f_7361_6964);
pub(crate) const REVEAL_WAKE: WakeKey = WakeKey::new(0x6174_745f_7265_766c);
const SAID_DURATION: f64 = 3.0;
/// Guard after dismissing or answering a question so a double click never hits the next question at the same spot.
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
    /// Decoded picture thumbnails keyed by `PROSE_FILES` image id.
    pub(crate) thumbnails: RefCell<HashMap<u64, Image>>,
    /// Brief "Sent" / "Dismissed" note shown at the right of the agent line until timeout or next navigation.
    pub(crate) said: Option<(String, f64)>,
    /// Clock deadline while double clicks on Dismiss or answer buttons are ignored after a question resolves.
    hold_until: f64,
    /// Last store version followed.
    followed: Option<u64>,
}

struct Sent {
    ask: AskKey,
    what: &'static str,
    said: String,
    job: Job<Result<AttentionResolvePage, Error>>,
}

impl Attention {
    pub(crate) fn pulls<'a>(&self, app: &'a App) -> &'a [PullRow] {
        self.pulls_fn.map_or(&[], |f| f(app))
    }

    pub(crate) fn is_drafted(&self, ask: &AskKey) -> bool {
        self.forms.get(ask).is_some_and(Form::is_filled_in) || self.drafts.get(ask).is_some_and(OwnDraft::is_filled)
    }

    pub(crate) fn open_story(&mut self, project: ProjectKey, ask: AskKey) {
        let scope = self.scopes.entry(Place::Overview(project)).or_default();
        scope.inside = true;
        scope.selected = Some(ask);
        scope.open = None;
        scope.close_flyout();
        self.followed = None;
    }

    pub(crate) fn leave(&mut self) {
        let mut drop_keys = vec![];
        self.known.retain(|key, known| {
            if known.is_told {
                drop_keys.push(key.clone());
                false
            } else {
                true
            }
        });
        for key in drop_keys {
            self.forms.remove(&key);
            self.drafts.remove(&key);
        }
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

    fn active_place(&self, store: &Store) -> Option<Place> {
        let place = Place::on_screen(store)?;
        if matches!(place, Place::Overview(_)) && !self.scopes.get(&place).is_some_and(|s| s.inside) {
            return None;
        }
        Some(place)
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

    fn has_news(&self) -> bool {
        self.forms.values().any(Form::has_news)
            || self.file_lookup.as_ref().is_some_and(FileLookup::is_ready)
            || self
                .known
                .iter()
                .any(|(key, known)| known.is_closed && !known.has_unsent(self.forms.get(key), self.drafts.get(key)))
    }

    fn follow(&mut self, store: &Store) {
        self.forms.values_mut().for_each(Form::take);
        let at = Place::on_screen(store);
        if self.at != at {
            self.leave();
            self.at = at;
        }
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
        self.known
            .retain(|key, known| !known.is_closed || known.has_unsent(forms.get(key), drafts.get(key)));
        let known = &self.known;
        self.forms
            .retain(|key, form| known.contains_key(key) || form.is_filled_in());
        self.drafts
            .retain(|key, draft| known.contains_key(key) || draft.is_filled());

        let Some(at) = self.at.clone() else { return };
        let listed = at.listed(store, waiting, &self.known);

        if let Place::Overview(_) = &at
            && !self.scopes.contains_key(&at)
            && let Some(saved) = store.panel().open_question.clone()
        {
            if find(&listed, Some(&saved)).is_some() {
                let scope = self.scopes.entry(at.clone()).or_default();
                scope.inside = true;
                scope.selected = Some(saved);
            } else if still_loading(&store.snapshot().state, &saved) {
                return;
            }
        }

        let scope = self.scopes.entry(at.clone()).or_default();
        if matches!(at, Place::Overview(_)) && !scope.inside {
            scope.last_order = listed.iter().map(waiting_key).collect();
            return;
        }

        let current_keys: Vec<AskKey> = listed.iter().map(waiting_key).collect();
        let prev_selected = scope.selected.clone();
        let next_key = match prev_selected.as_ref() {
            Some(sel) if current_keys.contains(sel) => Some(sel.clone()),
            Some(sel) => neighbor_after_removal(&scope.last_order, &current_keys, sel),
            None => current_keys.first().cloned(),
        };
        if next_key != prev_selected {
            scope.open = None;
            scope.reveal_link = None;
        }
        scope.selected = next_key.clone();
        scope.last_order = current_keys;

        let Some(next) = find(&listed, next_key.as_ref()).copied() else {
            scope.open = None;
            scope.reveal_link = None;
            scope.close_flyout();
            return;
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
    }

    fn send(&mut self, store: &Store, ask: &AskKey, project_id: &str, message: Option<String>, said: String, now: f64) {
        if self.is_sent(ask) || now < self.hold_until {
            return;
        }
        self.hold_until = now + HOLD_DURATION;
        let what = if message.is_some() { "answer" } else { "resolve" };
        let client = store.client().clone();
        let to = Target::project(&ask.0, project_id);
        let input = AttentionResolveInput {
            attention_id: Some(ask.1.clone()),
            all: None,
            message,
        };
        let job = store
            .work()
            .start(async move { client.attention_resolve(&to, &input).await });
        self.sent.push(Sent {
            ask: ask.clone(),
            what,
            said,
            job,
        });
    }
}

fn sync_saved_question(app: &mut App, project: &ProjectKey) {
    let Some(scope) = app[&ATTENTION].scopes.get(&Place::Overview(project.clone())) else {
        return;
    };
    let wanted = scope.inside.then(|| scope.selected.clone()).flatten();
    if app[&STORE].group().is_some_and(|group| group.key == *project) && app[&STORE].panel().open_question != wanted {
        app[&STORE].update_panel(project, |panel| panel.open_question = wanted);
    }
}

/// Whether no Attention file lookup is in flight (for `App::settle_ready`).
pub fn ready(app: &App) -> bool {
    !app[&ATTENTION].file_lookup.as_ref().is_some_and(FileLookup::is_pending)
}

/// Where toast notifications must not sit on top of Attention's answer area or floating card.
pub(crate) fn answers(app: &App) -> Vec<String> {
    let Some(place) = app[&ATTENTION].active_place(&app[&STORE]) else {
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

pub(crate) fn is_held(app: &App, now: f64) -> bool {
    now < app[&ATTENTION].hold_until
}

pub(crate) fn resolve(
    app: &mut App,
    ask: &AskKey,
    project_id: &str,
    message: Option<String>,
    said: impl Into<String>,
    now: f64,
) {
    let mut page = std::mem::take(&mut app[&ATTENTION]);
    page.send(&app[&STORE], ask, project_id, message, said.into(), now);
    app[&ATTENTION] = page;
}

pub(crate) fn enter_question(app: &mut App, place: Place, ask: AskKey) {
    pick_question(app, place, ask, true);
}

pub(crate) fn pick_question(app: &mut App, place: Place, ask: AskKey, close_flyout: bool) {
    let project = match &place {
        Place::Overview(project) => Some(project.clone()),
        Place::Page => None,
    };
    app[&ATTENTION].said = None;
    let is_another = {
        let scope = app[&ATTENTION].scopes.entry(place).or_default();
        let is_another = scope.selected.as_ref() != Some(&ask);
        scope.inside = true;
        scope.selected = Some(ask);
        scope.open = None;
        scope.reveal_link = None;
        if close_flyout {
            scope.close_flyout();
        }
        is_another
    };
    if is_another {
        app[&ATTENTION].leave();
    }
    app[&ATTENTION].followed = None;
    if let Some(project) = project {
        sync_saved_question(app, &project);
    }
    sync_viewers(app);
}

pub(crate) fn go_back(app: &mut App, place: &Place) {
    let Place::Overview(project) = place else { return };
    let project = project.clone();
    if let Some(scope) = app[&ATTENTION].scopes.get_mut(place) {
        scope.inside = false;
        scope.open = None;
        scope.reveal_link = None;
        scope.close_flyout();
    }
    app[&ATTENTION].said = None;
    app[&ATTENTION].leave();
    sync_saved_question(app, &project);
    sync_viewers(app);
}

/// Opens a Markdown link, thumbnail, or agent-line issue in place; folds the floating card if it was unfolded.
pub(crate) fn open_target(app: &mut App, place: &Place, ask: &AskKey, target: OpenTarget) {
    app[&ATTENTION].said = None;
    let scope = app[&ATTENTION].scopes.entry(place.clone()).or_default();
    scope.selected = Some(ask.clone());
    scope.reveal_link = None;
    scope.close_flyout();
    scope.open = Some(OpenThing {
        target,
        unfolded: false,
    });
    sync_viewers(app);
}

pub(crate) fn toggle_card(app: &mut App, place: &Place) {
    if let Some(open) = app[&ATTENTION].scopes.get_mut(place).and_then(|s| s.open.as_mut()) {
        open.unfolded = !open.unfolded;
    }
}

pub(crate) fn fold_card_if_open(app: &mut App, place: &Place) -> bool {
    if let Some(open) = app[&ATTENTION].scopes.get_mut(place).and_then(|s| s.open.as_mut())
        && open.unfolded
    {
        open.unfolded = false;
        return true;
    }
    false
}

pub(crate) fn close_open(app: &mut App, place: &Place, tx: &mut Tx) -> bool {
    let focus_key = {
        let Some(open) = app[&ATTENTION].scopes.get(place).and_then(|s| s.open.as_ref()) else {
            return false;
        };
        let (_, shown) = app[&ATTENTION].listed(place, &app[&STORE]);
        shown
            .map(|waiting| link_focus_key(app, &waiting, &open.target))
            .unwrap_or_else(|| match &open.target {
                OpenTarget::Issue(_) => "attention-issue-link".into(),
                OpenTarget::Link(link) => link.target.clone(),
            })
    };
    let ring = tx.by_keys();
    if let Some(scope) = app[&ATTENTION].scopes.get_mut(place) {
        scope.open = None;
        scope.reveal_link = Some(RevealLink {
            key: focus_key,
            ring,
            mounted: false,
        });
    }
    sync_viewers(app);
    tx.blur();
    true
}

pub(crate) fn toggle_flyout(app: &mut App, place: &Place) {
    let scope = app[&ATTENTION].scopes.entry(place.clone()).or_default();
    if scope.flyout == Flyout::Held {
        scope.close_flyout();
    } else {
        scope.flyout = Flyout::Held;
    }
}

pub(crate) fn close_flyout(app: &mut App, place: &Place) -> bool {
    let Some(scope) = app[&ATTENTION].scopes.get_mut(place) else {
        return false;
    };
    if !scope.flyout.is_open() {
        return false;
    }
    scope.close_flyout();
    true
}

pub(crate) fn flyout_hover(app: &mut App, place: &Place, is_trigger: bool, inside: bool, tx: &mut Tx) {
    let now = tx.clock();
    let scope = app[&ATTENTION].scopes.entry(place.clone()).or_default();
    if is_trigger {
        scope.trigger_hovered = inside;
    } else {
        scope.flyout_hovered = inside;
    }
    if scope.flyout == Flyout::Held {
        tx.live_only();
        return;
    }
    let was = scope.flyout;
    step_flyout_timer(scope, now, tx);
    if scope.flyout == was {
        tx.live_only();
    }
}

fn step_flyout_timer(scope: &mut ScopeState, now: f64, tx: &mut Tx) {
    if scope.flyout == Flyout::Held {
        return;
    }
    let wanted = scope.trigger_hovered || (scope.flyout == Flyout::Hover && scope.flyout_hovered);
    let event = match wanted {
        true => TooltipEvent::TriggerEnter { now },
        false => TooltipEvent::TriggerLeave { now },
    };
    for ev in [event, TooltipEvent::Tick { now }] {
        for effect in scope.flyout_timer.step(ev) {
            match effect {
                TooltipEffect::WakeAt(due) => tx.wake_at_key(FLYOUT_WAKE, due),
                TooltipEffect::Opened => {
                    scope.flyout = Flyout::Hover;
                    tx.animated();
                }
                TooltipEffect::Closed => {
                    if scope.flyout == Flyout::Hover {
                        scope.flyout = Flyout::Closed;
                        tx.animated();
                    }
                }
            }
        }
    }
}

pub(crate) fn step_question(app: &mut App, place: &Place, delta: isize, tx: Option<&mut Tx>) -> bool {
    let next = (|| {
        let store = &app[&STORE];
        let (listed, shown) = app[&ATTENTION].listed(place, store);
        let shown = shown?;
        let current = waiting_key(&shown);
        let at = listed.iter().position(|w| waiting_key(w) == current)?;
        let target = at.checked_add_signed(delta)?;
        listed.get(target).map(waiting_key)
    })();
    let Some(next) = next else { return false };
    let row_key = format!("ask-{}", next.1);
    pick_question(app, place.clone(), next, false);
    if let Some(tx) = tx {
        tx.focus(row_key, tx.by_keys());
    }
    true
}

fn step_link(app: &mut App, place: &Place, delta: isize) -> bool {
    let next = (|| {
        let store = &app[&STORE];
        let (_, shown) = app[&ATTENTION].listed(place, store);
        let shown = shown?;
        let open = app[&ATTENTION].scopes.get(place).and_then(|s| s.open.as_ref())?;
        let links = in_place_links(app, &shown);
        if links.len() < 2 {
            return None;
        }
        let at = links.iter().position(|l| open.target.matches_link(l))?;
        let target = at.checked_add_signed(delta)?;
        Some((waiting_key(&shown), links.get(target)?.clone()))
    })();
    let Some((ask, link)) = next else { return false };
    open_target(app, place, &ask, OpenTarget::Link(link));
    true
}

/// Preview-phase keys inside an Attention view: `Alt+Up`/`Alt+Down` step questions and `Escape` closes the flyout,
/// folds the floating card, closes the open thing, or returns to Overview, keeping keyboard focus inside the panel.
pub(crate) fn on_key_preview(app: &mut App, place: &Place, event: &KeyEvent, tx: &mut Tx) -> bool {
    if event.mods == Mods::ALT {
        return match event.key {
            Key::Up => step_question(app, place, -1, Some(tx)),
            Key::Down => step_question(app, place, 1, Some(tx)),
            _ => false,
        };
    }
    if event.mods == Mods::default() && event.key == Key::Escape {
        return handle_escape(app, place, tx);
    }
    false
}

fn handle_escape(app: &mut App, place: &Place, tx: &mut Tx) -> bool {
    if close_flyout(app, place) {
        tx.focus("attention-list-toggle", tx.by_keys());
        return true;
    }
    if fold_card_if_open(app, place) {
        tx.focus("attention-card-handle", tx.by_keys());
        return true;
    }
    if close_open(app, place, tx) {
        return true;
    }
    if matches!(place, Place::Overview(_)) {
        let row = app[&ATTENTION]
            .scopes
            .get(place)
            .and_then(|s| s.selected.as_ref())
            .map(|k| format!("ask-{}", k.1));
        go_back(app, place);
        if let Some(row) = row {
            tx.focus(row, tx.by_keys());
        }
        return true;
    }
    false
}

/// Unhandled window keys when Attention is active (on `Page::Attention`, or inside a project's Overview tab).
/// Runs after focused inputs/radiogroups have had first chance to consume arrows and Enter.
pub fn on_key(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let Some(place) = app[&ATTENTION].active_place(store) else {
        return false;
    };
    // Inside a project, only handle bare arrows/Enter/Escape when focus is in the panel (not a terminal beside it).
    if matches!(place, Place::Overview(_)) && !store.in_panel() {
        return false;
    }
    if event.mods == Mods::ALT {
        return match event.key {
            Key::Up => step_question(app, &place, -1, Some(tx)),
            Key::Down => step_question(app, &place, 1, Some(tx)),
            _ => false,
        };
    }
    if event.mods != Mods::default() {
        return false;
    }
    match event.key {
        Key::Escape => handle_escape(app, &place, tx),
        Key::Enter => {
            if let Some(open) = app[&ATTENTION].scopes.get_mut(&place).and_then(|s| s.open.as_mut())
                && !open.unfolded
            {
                open.unfolded = true;
                return true;
            }
            false
        }
        Key::Left => step_link(app, &place, -1),
        Key::Right => step_link(app, &place, 1),
        Key::Up => step_question(app, &place, -1, Some(tx)),
        Key::Down => step_question(app, &place, 1, Some(tx)),
        _ => false,
    }
}

/// Shows an item in its project's Attention view while in that project, else on the page Attention.
pub fn show_ask(app: &mut App, ask: AskKey) {
    let store = &app[&STORE];
    let overview = store.group().map(|group| Place::Overview(group.key.clone()));
    let is_there = |place: &Place| {
        store
            .waiting()
            .into_iter()
            .any(|each| place.has(&each) && waiting_key(&each) == ask)
    };
    let place = overview.filter(is_there).unwrap_or(Place::Page);
    match &place {
        Place::Overview(project) => {
            scroll_memory::forget(app, Some(project.clone()), "overview");
            app[&STORE].show_tab(PanelTab::Overview);
        }
        Place::Page => {
            app[&STORE].open(Page::Attention);
        }
    }
    enter_question(app, place, ask);
}

/// Clicking the Overview tab: returns to Overview's landing page when already showing a project's Attention view,
/// otherwise switches to Overview.
pub fn show_waiting(app: &mut App) {
    let is_showing = app[&STORE].shows(PanelTab::Overview);
    let project = app[&STORE].group().map(|group| group.key.clone());
    if is_showing
        && let Some(project) = project
        && app[&ATTENTION]
            .scopes
            .get(&Place::Overview(project.clone()))
            .is_some_and(|scope| scope.inside)
    {
        go_back(app, &Place::Overview(project));
        return;
    }
    app[&STORE].show_tab(PanelTab::Overview);
}

/// Opens the newest waiting item or request of a session in its project's Attention view (or `Page::Attention`).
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
            said,
            mut job,
        } = app[&ATTENTION].sent.remove(at);
        match job.take() {
            Some(Ok(_)) => {
                app[&ATTENTION].forms.remove(&ask);
                app[&ATTENTION].drafts.remove(&ask);
                app[&ATTENTION].said = Some((said, now + SAID_DURATION));
                app[&ATTENTION].hold_until = app[&ATTENTION].hold_until.max(now + HOLD_DURATION);
                tx.wake_at_key(SAID_WAKE, now + SAID_DURATION);
                app[&STORE].answered(ask);
            }
            Some(Err(error)) => {
                app[&ATTENTION].hold_until = 0.0;
                messages::failed(app, format!("Couldn't {what} the request"), error.message(), tx);
            }
            None => {}
        }
        has_changed = true;
    }

    if let Some((_, until)) = &app[&ATTENTION].said
        && now >= *until
    {
        app[&ATTENTION].said = None;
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
            tx.focus_in_and_reveal("attention-question", reveal.key, reveal.ring);
            has_changed = true;
        }
    }

    if Place::on_screen(&app[&STORE]).is_some() && app[&STORE].has_unread_asked() {
        app[&STORE].read_asked();
    }

    let version = app.version(&STORE);
    if app[&ATTENTION].followed != Some(version) || app[&ATTENTION].has_news() {
        agent::follow_cards(app, tx);
        let mut page = std::mem::take(&mut app[&ATTENTION]);
        page.followed = Some(version);
        page.follow(&app[&STORE]);
        app[&ATTENTION] = page;
        if let Some(Place::Overview(project)) = app[&ATTENTION].at.clone() {
            sync_saved_question(app, &project);
        }
        agent::follow_cards(app, tx);
        has_changed = true;
    }

    has_changed |= sync_viewers(app);
    has_changed
}
