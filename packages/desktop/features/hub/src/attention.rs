//! The Attention page and a project's Overview waiting list: each question unfolds inline under its own row, sharing
//! the same card, body, "To look at" evidence chips, hover quick-looks, and forms.

use std::collections::{BTreeMap, HashMap, HashSet};

use rune::{Image, Tx};
use rune_kit::MenuState;
use vibest_api::types::{AttentionInfo, AttentionResolveInput, AttentionResolvePage};
use vibest_api::{Error, Target};
use vibest_client::evidence::EvidenceCache;
use vibest_client::store::{AskKey, Next, Page, STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::identity::ProjectKey;
use vibest_state::model::{HERE, environment_place, is_disconnected};
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::PullRow;
use vibest_state::watch::{List, reading};
use vibest_ui::style::{SIZE_READ, SPACING_0_5};
use vibest_ui::tile::Arriving;
use vibest_ui::{messages, reading as scroll_memory};

use self::choice::{
    Choice, EvidenceKey, Known, Place, chosen, evidence_key, find, item_evidence_key, key_of, waiting_key,
};
use self::evidence::{EvidenceMenu, PanelSlots, PendingPanelOpen, drain_panel_closes, ensure_evidence_loaded};
use self::hub_slots::{HubEvidence, sync_hub_viewers};
use self::item::answer_key;
use crate::form::Form;
use crate::{Asking, Viewers};

mod agent;
mod choice;
mod evidence;
mod hub_slots;
mod inline;
mod item;
mod list;
mod quick_look;
#[cfg(test)]
mod tests;
pub(crate) mod words;

pub(crate) use evidence::menus;
pub use evidence::step_evidence;
pub use hub_slots::{attention_view, close_active_hub_evidence as close_attention_evidence};
pub use inline::view as overview_section;
pub(crate) use item::{Typed, answer_bar};
pub(crate) use quick_look::view as quick_look_view;

const ROW_GAP: f32 = SPACING_0_5;
const TEXT_WIDTH: f32 = SIZE_READ;
/// What is written or said in the answer bar goes over the buttons rather than getting narrower than this.
const ANSWER_FIELD: f32 = 230.0;
const TITLE: &str = "Attention";

pub(crate) static ATTENTION: Slot<Attention> = Slot::new();

#[derive(Default)]
pub(crate) struct Attention {
    /// The place on screen. Only `follow` sets it.
    at: Option<Place>,
    choices: BTreeMap<Place, Choice>,
    /// What was shown, for when it is closed elsewhere before the person's words for it are sent.
    known: HashMap<AskKey, Known>,
    pub asking: Option<Asking>,
    pub pulls_fn: Option<fn(&App) -> &[PullRow]>,
    pub viewers: Option<Viewers>,
    /// The project the person comes from, until an item is chosen on the page.
    from: Option<ProjectKey>,
    sent: Vec<Sent>,
    /// What is written and chosen in an item, wherever it is shown.
    pub forms: HashMap<AskKey, Form>,
    /// Questions whose leading words are expanded past four lines ("Show more").
    expanded: HashSet<AskKey>,
    /// What stands above a question on the page Attention (in front, and optionally in the right split).
    hub_evidence: HashMap<EvidenceKey, HubEvidence>,
    /// Bounded on-demand cache of folders, files and PRs for hover quick-looks and artifact path resolution.
    evidence: EvidenceCache,
    /// Decoded picture previews keyed by (machine, full path) for hover quick-looks.
    decoded: HashMap<(Option<String>, String), Arriving>,
    /// Exact panel items opened by each question in a project's panel, closed when switching away or answering.
    panel_opened: HashMap<EvidenceKey, PanelSlots>,
    /// Artifact open waiting on `project_current` for a project's panel.
    pending_panel_open: Option<PendingPanelOpen>,
    /// Panel previews queued for closing after leaving or answering a project's question.
    close_in_panel: Vec<(ProjectKey, EvidenceKey)>,
    /// Last hovered evidence anchor so re-hovering a chip reads fresh.
    last_hover: Option<String>,
    /// Context menu state (right-click "Open to the right").
    menu: MenuState,
    menu_of: Option<EvidenceMenu>,
    /// The version of the store that what is read was last chosen by.
    followed: Option<u64>,
    /// Where Overview should scroll once mounted or once a form finishes loading.
    scroll_to: Option<ScrollTarget>,
    scroll_mounted: bool,
}

enum ScrollTarget {
    Section,
    Item { ask: AskKey, to_top: bool },
}

/// An item that is being closed, and not answered by vibestd yet.
struct Sent {
    ask: AskKey,
    /// What the person did with it.
    what: &'static str,
    job: Job<Result<AttentionResolvePage, Error>>,
}

impl Attention {
    fn pulls<'a>(&self, app: &'a App) -> &'a [PullRow] {
        self.pulls_fn.map_or(&[], |f| f(app))
    }

    fn note_left(&mut self, place: &Place, prev: EvidenceKey) {
        match place {
            Place::Page => {
                self.hub_evidence.remove(&prev);
            }
            Place::Overview(project) => {
                self.close_in_panel.push((project.clone(), prev));
            }
        }
    }

    fn select(&mut self, place: Place, ask: AskKey) {
        let choice = self.choices.entry(place.clone()).or_default();
        let is_another = choice.key.as_ref() != Some(&ask);
        let prev_ev = is_another.then(|| choice.evidence_key.take()).flatten();
        choice.key = Some(ask);
        choice.is_open = true;
        choice.dismissed = false;
        if let Some(prev_ev) = prev_ev {
            self.note_left(&place, prev_ev);
        }
        if is_another {
            self.leave();
        }
        self.from = None;
        self.followed = None;
    }

    fn close_place(&mut self, place: Place, dismissed: bool) {
        let prev_ev = self.choices.get(&place).and_then(|c| c.evidence_key.clone());
        if let Some(choice) = self.choices.get_mut(&place) {
            choice.key = None;
            choice.evidence_key = None;
            choice.is_open = false;
            choice.dismissed = dismissed;
        }
        if let Some(prev) = prev_ev {
            self.note_left(&place, prev);
        }
        self.leave();
        self.followed = None;
    }

    pub(crate) fn toggle(&mut self, place: Place, ask: AskKey) {
        let is_same = self
            .choices
            .get(&place)
            .is_some_and(|choice| choice.is_open && choice.key.as_ref() == Some(&ask));
        if is_same {
            self.scroll_to = None;
            let dismissed = place == Place::Page;
            self.close_place(place, dismissed);
            return;
        }
        self.select(place, ask.clone());
        self.scroll_to = Some(ScrollTarget::Item { ask, to_top: false });
        self.scroll_mounted = false;
    }

    pub(crate) fn open_story(&mut self, project: ProjectKey, ask: AskKey) {
        self.select(Place::Overview(project), ask);
    }

    fn toggle_expanded(&mut self, ask: AskKey) {
        if !self.expanded.remove(&ask) {
            self.expanded.insert(ask);
        }
    }

    fn open_menu(&mut self, of: EvidenceMenu) {
        self.menu = MenuState::with_open(true);
        self.menu_of = Some(of);
    }

    fn is_reading(&self, store: &Store, ask: &AskKey) -> bool {
        if let Some(form) = self.forms.get(ask) {
            return matches!(form, Form::Reading(_));
        }
        store.waiting().into_iter().any(|each| {
            matches!(each, Waiting::Item(open) if waiting_key(&each) == *ask && asks_form(open.ask.info) && !is_away(store, &open))
        })
    }

    pub(crate) fn take_section_scroll(&mut self) -> bool {
        self.scroll_to
            .take_if(|target| matches!(target, ScrollTarget::Section))
            .is_some()
    }

    /// Called when an unfolded card body mounts in Overview: scrolls now, and keeps `scroll_to` armed while a form
    /// loads so the jump runs again once its full height arrives.
    pub(crate) fn on_item_mount(&mut self, store: &Store, ask: &AskKey) -> Option<bool> {
        let reading = self.is_reading(store, ask);
        let Some(ScrollTarget::Item { ask: wanted, to_top }) = &self.scroll_to else {
            return None;
        };
        if wanted != ask {
            return None;
        }
        let to_top = *to_top;
        self.scroll_mounted = reading;
        if !reading {
            self.scroll_to = None;
        }
        Some(to_top)
    }

    fn decoded_image(&self, on: Option<&str>, path: &str) -> Option<&Image> {
        self.decoded
            .get(&(on.map(str::to_owned), path.to_owned()))
            .and_then(|arriving| arriving.image.as_ref())
    }

    /// Lets go of what was closed elsewhere, once the person was told that their words were not sent.
    fn leave(&mut self) {
        self.known.retain(|_, known| !known.is_told);
    }

    /// Hears that this is on screen.
    pub fn told(&mut self, ask: &AskKey) {
        if let Some(known) = self.known.get_mut(ask) {
            known.is_told = true;
        }
    }

    pub fn read_again(&mut self, ask: &AskKey) {
        self.forms.remove(ask);
        self.followed = None;
    }

    fn is_sent(&self, ask: &AskKey) -> bool {
        self.sent.iter().any(|sent| sent.ask == *ask)
    }

    /// Whether the form of the item is drawn, or still read. It says all the person needs, so what the session that asks
    /// works on is left out.
    fn has_form(&self, store: &Store, ask: &OpenAsk) -> bool {
        let form = self.forms.get(&key_of(ask));
        asks_form(ask.ask.info) && form.map_or(!is_away(store, ask), Form::is_there)
    }

    /// What is shown in the place on screen, or will be.
    fn current(&self) -> Option<&AskKey> {
        let choice = self.choices.get(self.at.as_ref()?)?;
        choice.is_open.then_some(choice.key.as_ref()?)
    }

    /// The specific item or active agent request currently shown in the place on screen.
    fn current_evidence(&self) -> Option<&EvidenceKey> {
        let choice = self.choices.get(self.at.as_ref()?)?;
        choice.is_open.then_some(choice.evidence_key.as_ref()?)
    }

    /// What the list of a place has, and which of it is shown.
    fn listed<'a>(&'a self, place: &Place, store: &'a Store) -> (Vec<Waiting<'a, 'a>>, Option<Waiting<'a, 'a>>) {
        let listed = place.listed(store, store.waiting(), &self.known);
        let shown = self
            .choices
            .get(place)
            .filter(|choice| choice.is_open)
            .and_then(|choice| find(&listed, choice.key.as_ref()))
            .copied();
        (listed, shown)
    }

    fn has_news(&self) -> bool {
        let mut known = self.known.iter();
        self.forms.values().any(Form::has_news)
            || self.evidence.has_news()
            || !self.close_in_panel.is_empty()
            || known.any(|(key, known)| known.is_closed && !known.has_unsent(self.forms.get(key)))
    }

    /// Chooses what is shown in the place on screen, advances to the next waiting item when an open one closes, and
    /// reads the form of an item the first time.
    fn follow(&mut self, store: &Store) {
        self.forms.values_mut().for_each(Form::take);
        let at = Place::on_screen(store);
        if self.at != at {
            self.leave();
            self.at = at;
        }
        if self.at != Some(Place::Page) {
            self.from = store.group().map(|group| group.key.clone());
            // Re-entering the Attention page opens the first waiting item fresh unless explicitly dismissed there.
            if let Some(page) = self.choices.get_mut(&Place::Page) {
                page.dismissed = false;
            }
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
        self.known
            .retain(|key, known| !known.is_closed || known.has_unsent(forms.get(key)));
        let known = &self.known;
        self.forms.retain(|key, _| known.contains_key(key));
        self.expanded.retain(|key| known.contains_key(key));

        let Some(at) = self.at.clone() else { return };
        let listed = at.listed(store, waiting, &self.known);
        if let Place::Overview(_) = &at
            && !self.choices.contains_key(&at)
            && let Some(saved) = store.panel().open_question.clone()
        {
            if find(&listed, Some(&saved)).is_some() {
                self.choices.insert(
                    at.clone(),
                    Choice {
                        key: Some(saved.clone()),
                        is_open: true,
                        ..Choice::default()
                    },
                );
                if self.scroll_to.is_none() {
                    self.scroll_to = Some(ScrollTarget::Item {
                        ask: saved,
                        to_top: false,
                    });
                    self.scroll_mounted = false;
                }
            } else if still_loading(&store.snapshot().state, &saved) {
                return;
            }
        }
        let choice = self.choices.entry(at.clone()).or_default();
        let previous_ev = choice.evidence_key.clone();
        let selected = choice.key.as_ref();
        let next = match &at {
            Place::Page if choice.dismissed && !choice.is_open => None,
            Place::Page => {
                // Opened from a project, the page begins with an item of that one.
                let from = self.from.take();
                let is_own = |each: &&Waiting| from.as_ref() == Some(&each.group().key);
                let own: Vec<Waiting> = listed.iter().filter(is_own).copied().collect();
                chosen(&own, selected).or(chosen(&listed, selected)).copied()
            }
            Place::Overview(_) => choice.is_open.then(|| find(&listed, selected)).flatten().copied(),
        };
        let Some(next) = next else {
            choice.key = None;
            choice.evidence_key = None;
            choice.is_open = false;
            if let Some(prev) = previous_ev {
                self.note_left(&at, prev);
            }
            return;
        };
        let key = waiting_key(&next);
        let ev_key = evidence_key(store, &next);
        choice.key = Some(key.clone());
        choice.evidence_key = Some(ev_key.clone());
        choice.is_open = true;
        let left = previous_ev.filter(|prev| prev != &ev_key);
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
        if let Some(prev) = left {
            self.note_left(&at, prev);
        }
    }

    /// Closes an item, with an answer for its session when its form gave one.
    fn send(&mut self, store: &Store, ask: &AskKey, project_id: &str, message: Option<String>) {
        if self.is_sent(ask) {
            return;
        }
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
        let ask = ask.clone();
        self.sent.push(Sent { ask, what, job });
    }
}

fn still_loading(state: &vibest_state::model::Watched, saved: &AskKey) -> bool {
    if state.local_environment_id.is_none() {
        return true;
    }
    let lists: &[List] = if saved.1.starts_with("att_") {
        &[List::Attention]
    } else {
        &[List::Attention, List::Sessions, List::Statuses]
    };
    lists.iter().any(|list| reading(state, list).any(|id| id == saved.0))
}

fn sync_saved_question(app: &mut App, project: &ProjectKey) {
    let Some(choice) = app[&ATTENTION].choices.get(&Place::Overview(project.clone())) else {
        return;
    };
    let wanted = choice.is_open.then(|| choice.key.clone()).flatten();
    if app[&STORE].group().is_some_and(|group| group.key == *project) && app[&STORE].panel().open_question != wanted {
        app[&STORE].update_panel(project, |panel| panel.open_question = wanted);
    }
}

fn select_ask(app: &mut App, place: Place, ask: AskKey) {
    let project = match &place {
        Place::Overview(project) => Some(project.clone()),
        Place::Page => None,
    };
    app[&ATTENTION].select(place, ask.clone());
    app[&ATTENTION].scroll_to = Some(ScrollTarget::Item { ask, to_top: false });
    app[&ATTENTION].scroll_mounted = false;
    if let Some(project) = project {
        sync_saved_question(app, &project);
    }
    drain_panel_closes(app);
    sync_hub_viewers(app);
}

fn toggle_ask(app: &mut App, place: Place, ask: AskKey) {
    let project = match &place {
        Place::Overview(project) => Some(project.clone()),
        Place::Page => None,
    };
    app[&ATTENTION].toggle(place, ask);
    if let Some(project) = project {
        sync_saved_question(app, &project);
        drain_panel_closes(app);
    } else {
        sync_hub_viewers(app);
    }
}

/// Where the shown item is answered.
pub(crate) fn answers(app: &App) -> Vec<String> {
    let shown = app[&ATTENTION].current().into_iter();
    shown.map(|ask| answer_key(&ask.1)).collect()
}

/// Whether the item has a form and a session to answer with it. That one need not run: the answer starts it again. With
/// none to send the answer to, vibestd refuses it, so none is offered.
fn asks_form(info: &AttentionInfo) -> bool {
    info.ui.is_some() && info.session_id.is_some()
}

fn is_away(store: &Store, ask: &OpenAsk) -> bool {
    is_disconnected(&store.snapshot().state, ask.ask.environment_id)
}

/// Why the item takes no answer now: its machine is away.
fn why_away(store: &Store, ask: &OpenAsk) -> Option<String> {
    let (state, on) = (&store.snapshot().state, ask.ask.environment_id);
    let machine = is_disconnected(state, on).then(|| environment_place(state, on).label)?;
    let machine = machine.unwrap_or_else(|| HERE.into());
    Some(format!("{machine} is disconnected. Answer when it is back."))
}

/// Whether the item is on its way to vibestd.
pub(crate) fn sending(app: &App, ask: &AskKey) -> bool {
    app[&ATTENTION].is_sent(ask)
}

pub(crate) fn resolve(app: &mut App, ask: &AskKey, project_id: &str, message: Option<String>) {
    let mut page = std::mem::take(&mut app[&ATTENTION]);
    page.send(&app[&STORE], ask, project_id, message);
    app[&ATTENTION] = page;
}

/// Whether it was closed elsewhere, and still has words of the person that were not sent.
fn is_closed(app: &App, ask: &AskKey) -> bool {
    app[&ATTENTION].known.get(ask).is_some_and(|known| known.is_closed) && !sending(app, ask)
}

/// Shows an item unfolded in Overview of its project while the person is in that project, scrolled into view, else on
/// the page Attention.
pub fn show_ask(app: &mut App, ask: AskKey) {
    let store = &app[&STORE];
    let overview = store.group().map(|group| Place::Overview(group.key.clone()));
    let is_there = |place: &Place| {
        let mut waiting = store.waiting().into_iter();
        waiting.any(|each| place.has(&each) && waiting_key(&each) == ask)
    };
    let overview = overview.filter(is_there);
    let place = overview.unwrap_or(Place::Page);
    let already_open = app[&ATTENTION].at.as_ref() == Some(&place)
        && (place == Place::Page || app[&STORE].shows(PanelTab::Overview))
        && app[&ATTENTION]
            .choices
            .get(&place)
            .is_some_and(|choice| choice.is_open && choice.key.as_ref() == Some(&ask));
    match &place {
        Place::Overview(project) => {
            scroll_memory::forget(app, Some(project.clone()), "overview");
            app[&STORE].show_tab(PanelTab::Overview);
        }
        Place::Page => {
            scroll_memory::forget(app, "attention", "attention-list");
            app[&STORE].open(Page::Attention);
        }
    }
    select_ask(app, place, ask.clone());
    app[&ATTENTION].scroll_to = Some(ScrollTarget::Item { ask, to_top: true });
    app[&ATTENTION].scroll_mounted = already_open;
}

/// Opens Overview and scrolls Attention (or the currently unfolded question) to the top of the view.
pub fn show_waiting(app: &mut App) {
    let mounted = app[&STORE].shows(PanelTab::Overview);
    let project = app[&STORE].group().map(|group| group.key.clone());
    let open = project.as_ref().and_then(|project| {
        let place = Place::Overview(project.clone());
        app[&ATTENTION]
            .listed(&place, &app[&STORE])
            .1
            .map(|shown| waiting_key(&shown))
    });
    if let Some(project) = project {
        scroll_memory::forget(app, Some(project), "overview");
    }
    app[&STORE].show_tab(PanelTab::Overview);
    app[&ATTENTION].scroll_to = Some(match open {
        Some(ask) => ScrollTarget::Item { ask, to_top: true },
        None => ScrollTarget::Section,
    });
    app[&ATTENTION].scroll_mounted = mounted;
}

/// Opens the newest waiting item or request of a session unfolded in its project's Overview.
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
    let page = app[&ATTENTION].choices.get(&Place::Page);
    let shown = page.and_then(|choice| choice.key.clone());
    match app[&STORE].go_to_next_needed(shown.as_ref()) {
        Next::Session => {}
        Next::Ask(ask) => select_ask(app, Place::Page, ask),
        Next::Nothing(why) => messages::done(app, why, tx),
    }
}

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let mut has_changed = false;
    while let Some(at) = app[&ATTENTION].sent.iter().position(|sent| sent.job.is_ready()) {
        let Sent { ask, what, mut job } = app[&ATTENTION].sent.remove(at);
        match job.take() {
            Some(Ok(_)) => {
                let ev_key = item_evidence_key(&ask);
                app[&ATTENTION].forms.remove(&ask);
                app[&ATTENTION].hub_evidence.remove(&ev_key);
                if let Some(project) = app[&STORE].group().map(|group| group.key.clone()) {
                    evidence::close_panel_opened(app, &project, &ev_key);
                }
                app[&STORE].answered(ask);
            }
            Some(Err(error)) => messages::failed(app, format!("Couldn't {what} the request"), error.message(), tx),
            None => {}
        }
        has_changed = true;
    }
    if app[&ATTENTION].evidence.has_news() {
        has_changed |= app[&ATTENTION].evidence.poll();
    }
    // Before the place follows, so that the card of an agent that waits no more is closed while it is still shown.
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
        drain_panel_closes(app);
        agent::follow_cards(app, tx);
        has_changed = true;
    }
    has_changed |= ensure_evidence_loaded(app, tx);
    if let Some(at) = app[&ATTENTION].at.clone()
        && app[&ATTENTION].scroll_mounted
    {
        let is_page = at == Place::Page;
        let ready = match &app[&ATTENTION].scroll_to {
            Some(ScrollTarget::Section) => !is_page,
            Some(ScrollTarget::Item { ask, .. }) => !app[&ATTENTION].is_reading(&app[&STORE], ask),
            None => false,
        };
        if ready && let Some(target) = app[&ATTENTION].scroll_to.take() {
            app[&ATTENTION].scroll_mounted = false;
            match target {
                ScrollTarget::Section => inline::scroll_section(tx),
                ScrollTarget::Item { ask, to_top } => inline::scroll_item(tx, &ask, is_page, to_top),
            }
        }
    }
    has_changed
}
