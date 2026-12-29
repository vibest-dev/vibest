//! The Attention page and a project's bottom question pane: what waits for the person across projects or in one project,
//! its open question at the bottom with leading words cut to four lines, whole controls, evidence chips ("To look at")
//! that open above it, hover quick-look previews, and right-split opening from 800 points.

use std::collections::{BTreeMap, HashMap, HashSet};

use rune::{Cx, El, Image, Key, KeyEvent, Mods, ScrollSpec, Tx, col, row, text};
use rune_kit::{KitCx as _, MenuState};
use vibest_api::types::{AttentionInfo, AttentionResolveInput, AttentionResolvePage};
use vibest_api::{Error, Target};
use vibest_client::evidence::EvidenceCache;
use vibest_client::model::ask_sections;
use vibest_client::store::{AskKey, Next, Page, STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::evidence::Evidence;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::identity::ProjectKey;
use vibest_state::model::{HERE, environment_place, is_disconnected};
use vibest_state::panel_tabs::{IssueRef, PanelTab};
use vibest_state::pulls::PullRow;
use vibest_state::watch::{List, unread_lines};
use vibest_ui::parts::pane;
use vibest_ui::style::{
    LIST_ROW_PADDING, PANE_GAP, SIZE_READ, SPACING_0_5, SPACING_1, SPACING_2, SPACING_3, TEXT_BASE_SEMIBOLD,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::Arriving;
use vibest_ui::{messages, reading};

use self::choice::{
    Choice, EvidenceKey, Known, Place, chosen, evidence_key, find, item_evidence_key, key_of, waiting_key,
};
use self::evidence::{MenuOf, OpenedChip, PanelSlots, PendingPanelOpen, drain_panel_closes, ensure_evidence_loaded};
use self::hub_slots::{HubEvidence, HubTarget, hub_slot_view, sync_hub_viewers};
use self::item::answer_key;
use self::list::{asks, section_of};
use crate::form::Form;
use crate::{Asking, PAGE_X, PART_GAP, SECTION_GAP, Viewers, empty, unread};

mod agent;
mod choice;
mod evidence;
mod hub_slots;
mod inline;
mod item;
mod list;
mod pane;
mod quick_look;
#[cfg(test)]
mod tests;
pub(crate) mod words;

pub(crate) use evidence::menus;
pub use evidence::step_evidence;
pub use inline::view as overview_section;
pub(crate) use item::{Typed, answer_bar};
pub(crate) use quick_look::view as quick_look_view;

const ROW_GAP: f32 = SPACING_0_5;
const HEAD_PAD: f32 = SPACING_1;
const LIST_X: f32 = SPACING_2;
const TEXT_WIDTH: f32 = SIZE_READ;
const TEXT_GAP: f32 = SPACING_3;
/// What is written or said in the answer bar goes over the buttons rather than getting narrower than this.
const ANSWER_FIELD: f32 = 230.0;
const TITLE: &str = "Attention";
const HUB_PAGE_KEY: &str = "attention-page";
const HUB_PANES_KEY: &str = "attention-panes";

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
    menu_of: Option<MenuOf>,
    /// The version of the store that what is read was last chosen by.
    followed: Option<u64>,
    /// Scroll the "N waiting for you" section to the top of Overview once mounted.
    scroll_to_section: bool,
    scroll_section_mounted: bool,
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
        let prev = self.choices.get(&place).and_then(|c| c.key.clone());
        let is_another = prev.as_ref() != Some(&ask);
        let prev_ev = is_another
            .then(|| self.choices.get(&place).and_then(|c| c.evidence_key.clone()))
            .flatten();
        if let Some(prev_ev) = prev_ev {
            self.note_left(&place, prev_ev);
        }
        let choice = self.choices.entry(place).or_default();
        choice.key = Some(ask);
        if is_another {
            choice.evidence_key = None;
        }
        choice.is_open = true;
        choice.dismissed = false;
        if is_another {
            self.leave();
        }
        self.from = None;
        self.followed = None;
    }

    /// Opens a question in a project's bottom pane, or puts it away on a second press on the same row.
    pub(crate) fn toggle_overview(&mut self, project: ProjectKey, ask: AskKey) {
        let place = Place::Overview(project);
        let is_same = self
            .choices
            .get(&place)
            .is_some_and(|choice| choice.is_open && choice.key.as_ref() == Some(&ask));
        if is_same {
            self.put_away(place);
            return;
        }
        self.select(place, ask);
    }

    /// Puts the open question pane away without answering it.
    fn put_away(&mut self, place: Place) {
        let is_page = place == Place::Page;
        let prev_ev = self.choices.get(&place).and_then(|c| c.evidence_key.clone());
        if let Some(choice) = self.choices.get_mut(&place) {
            choice.key = None;
            choice.evidence_key = None;
            choice.is_open = false;
            choice.dismissed = is_page;
        }
        if let Some(prev) = prev_ev {
            self.note_left(&place, prev);
        }
        self.leave();
        self.followed = None;
    }

    /// Opens an item in a project's question pane for a story capture before the project has loaded.
    pub(crate) fn open_story(&mut self, project: ProjectKey, ask: AskKey) {
        self.select(Place::Overview(project), ask);
    }

    fn toggle_expanded(&mut self, ask: AskKey) {
        if !self.expanded.remove(&ask) {
            self.expanded.insert(ask);
        }
    }

    fn open_menu(&mut self, of: MenuOf) {
        self.menu = MenuState::with_open(true);
        self.menu_of = Some(of);
    }

    pub(crate) fn take_section_scroll(&mut self) -> bool {
        if self.scroll_to_section {
            self.scroll_to_section = false;
            self.scroll_section_mounted = false;
            return true;
        }
        false
    }

    fn decoded_image(&self, on: Option<&str>, path: &str) -> Option<&Image> {
        self.decoded
            .get(&(on.map(str::to_owned), path.to_owned()))
            .and_then(|arriving| arriving.image.as_ref())
    }

    fn toggle_hub_issue(&mut self, owner: EvidenceKey, at: IssueRef) {
        if let Some(choice) = self.choices.get_mut(&Place::Page)
            && choice.evidence_key.is_none()
            && choice.key.as_ref().is_some_and(|k| k.0 == owner.0 && k.1 == owner.1)
        {
            choice.evidence_key = Some(owner.clone());
        }
        let target = HubTarget::Issue(at);
        let slot = self.hub_evidence.entry(owner).or_default();
        if slot.right.as_ref() == Some(&target) {
            slot.right = None;
        } else if slot.front.as_ref() == Some(&target) {
            slot.front = None;
        } else {
            slot.front = Some(target);
        }
    }

    fn close_hub_front(&mut self) {
        if let Some(key) = self.choices.get(&Place::Page).and_then(|c| c.evidence_key.clone())
            && let Some(slot) = self.hub_evidence.get_mut(&key)
        {
            slot.front = None;
        }
    }

    fn close_hub_right(&mut self) {
        if let Some(key) = self.choices.get(&Place::Page).and_then(|c| c.evidence_key.clone())
            && let Some(slot) = self.hub_evidence.get_mut(&key)
        {
            slot.right = None;
        }
    }

    fn is_issue_open(&self, app: &App, is_page: bool, owner: &EvidenceKey, at: &IssueRef) -> bool {
        if is_page {
            return self.hub_evidence.get(owner).is_some_and(|slot| {
                let target = HubTarget::Issue(at.clone());
                slot.front.as_ref() == Some(&target) || slot.right.as_ref() == Some(&target)
            });
        }
        let chip = OpenedChip::Issue(at.clone());
        self.is_panel_chip_visible(app, owner, &chip)
    }

    fn is_evidence_open(&self, app: &App, is_page: bool, owner: &EvidenceKey, ev: &Evidence) -> bool {
        if is_page {
            return self.hub_evidence.get(owner).is_some_and(|slot| {
                let matches_target = |t: &Option<HubTarget>| {
                    matches!(t, Some(HubTarget::Evidence { evidence, .. }) if evidence.kind == ev.kind)
                };
                matches_target(&slot.front) || matches_target(&slot.right)
            });
        }
        let chip = OpenedChip::Evidence(ev.kind.clone());
        self.is_panel_chip_visible(app, owner, &chip)
    }

    fn is_panel_chip_visible(&self, app: &App, owner: &EvidenceKey, chip: &OpenedChip) -> bool {
        let Some(slot) = self.panel_opened.get(owner) else {
            return false;
        };
        let is_vis = |opened: &Option<evidence::PanelOpened>| {
            opened
                .as_ref()
                .is_some_and(|o| o.chip == *chip && app[&STORE].panel().shows_item(&o.item))
        };
        is_vis(&slot.front) || is_vis(&slot.right)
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
    fn listed<'a>(
        &'a self,
        place: &Place,
        store: &'a Store,
        room: bool,
    ) -> (Vec<Waiting<'a, 'a>>, Option<Waiting<'a, 'a>>) {
        let listed = place.listed(store, store.waiting(), &self.known);
        let choice = self.choices.get(place).filter(|choice| room || choice.is_open);
        let shown = choice.and_then(|choice| find(&listed, choice.key.as_ref())).copied();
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
                find(&own, selected)
                    .or_else(|| find(&listed, selected))
                    .or_else(|| listed.get(choice.index))
                    .or_else(|| chosen(&own, None))
                    .or_else(|| chosen(&listed, None))
                    .copied()
            }
            Place::Overview(_) => {
                // Once open, answering or closing an item brings the next waiting one into the same place.
                choice
                    .is_open
                    .then(|| {
                        find(&listed, selected)
                            .or_else(|| listed.get(choice.index))
                            .or_else(|| listed.first())
                    })
                    .flatten()
                    .copied()
            }
        };
        let Some(next) = next else {
            choice.key = None;
            choice.evidence_key = None;
            choice.is_open = false;
            choice.index = 0;
            if let Some(prev) = previous_ev {
                self.note_left(&at, prev);
            }
            return;
        };
        let key = waiting_key(&next);
        let ev_key = evidence_key(store, &next);
        choice.index = listed.iter().position(|each| waiting_key(each) == key).unwrap_or(0);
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

fn select_ask(app: &mut App, place: Place, ask: AskKey) {
    app[&ATTENTION].select(place, ask);
    drain_panel_closes(app);
    sync_hub_viewers(app);
}

fn put_away_ask(app: &mut App, place: Place) {
    app[&ATTENTION].put_away(place);
    drain_panel_closes(app);
    sync_hub_viewers(app);
}

fn toggle_overview_ask(app: &mut App, project: ProjectKey, ask: AskKey) {
    app[&ATTENTION].toggle_overview(project, ask);
    drain_panel_closes(app);
}

fn toggle_hub_issue_ask(app: &mut App, owner: EvidenceKey, at: IssueRef) {
    app[&ATTENTION].toggle_hub_issue(owner, at);
    sync_hub_viewers(app);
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

/// Shows an item in its project's question pane while the person is in that project, else on the page Attention.
pub fn show_ask(app: &mut App, ask: AskKey) {
    let store = &app[&STORE];
    let overview = store.group().map(|group| Place::Overview(group.key.clone()));
    let is_there = |place: &Place| {
        let mut waiting = store.waiting().into_iter();
        waiting.any(|each| place.has(&each) && waiting_key(&each) == ask)
    };
    let overview = overview.filter(is_there);
    match &overview {
        Some(Place::Overview(_)) => app[&STORE].show_tab(PanelTab::Overview),
        Some(Place::Page) | None => app[&STORE].open(Page::Attention),
    }
    select_ask(app, overview.unwrap_or(Place::Page), ask);
}

/// Opens Overview and scrolls the "N waiting for you" section to the top of the view.
pub fn show_waiting(app: &mut App) {
    let mounted = app[&STORE].shows(PanelTab::Overview);
    if let Some(project) = app[&STORE].group().map(|group| group.key.clone()) {
        reading::forget(app, Some(project), "overview");
    }
    app[&STORE].show_tab(PanelTab::Overview);
    app[&ATTENTION].scroll_to_section = true;
    app[&ATTENTION].scroll_section_mounted = mounted;
}

/// Opens the newest waiting item or request of a session in its project's question pane.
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
        drain_panel_closes(app);
        agent::follow_cards(app, tx);
        has_changed = true;
    }
    has_changed |= ensure_evidence_loaded(app, tx);
    if matches!(app[&ATTENTION].at, Some(Place::Overview(_)))
        && app[&ATTENTION].scroll_to_section
        && app[&ATTENTION].scroll_section_mounted
    {
        app[&ATTENTION].scroll_to_section = false;
        app[&ATTENTION].scroll_section_mounted = false;
        inline::scroll_section(tx);
    }
    has_changed
}

/// The bottom question pane of a project's panel, rendered under `features/project/src/places.rs`.
pub fn question_pane(app: &App, cx: &Cx<App>, upper_w: f32, panel_h: f32) -> Option<El> {
    let group = app[&STORE].group()?;
    pane::view(app, cx, &Place::Overview(group.key.clone()), upper_w, panel_h)
}

/// The page Attention: top rounded pane with the single-column list (or opened evidence above, plus optional right split
/// from 800 points) and bottom rounded pane with the open question.
pub fn attention_view(app: &App, cx: &mut Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (listed, shown) = app[&ATTENTION].listed(&Place::Page, store, false);
    let selected = shown.as_ref().map(waiting_key);
    let selected_ev = shown.as_ref().map(|waiting| evidence_key(store, waiting));
    let window = cx.window_size();
    let page_h = cx
        .layout_size(HUB_PAGE_KEY)
        .map_or((window.1 - 2.0 * PANE_GAP).max(320.0), |[_, h]| h);
    let upper_w = cx
        .layout_size(HUB_PANES_KEY)
        .map_or((window.0 - 280.0).max(320.0), |[w, _]| w);

    let active_hub = selected_ev
        .as_ref()
        .and_then(|key| app[&ATTENTION].hub_evidence.get(key));
    let front = active_hub.and_then(|slot| slot.front.as_ref());
    let right = active_hub
        .filter(|_| upper_w >= pane::SPLIT_MIN)
        .and_then(|slot| slot.right.as_ref());

    let bar = match store.sidebar_open() {
        true => bar.pl(PAGE_X),
        false => bar,
    };
    let title = text(TITLE).font(TEXT_BASE_SEMIBOLD).color(p.foreground).truncate();
    let unread = unread(unread_lines(&store.snapshot().state, &List::Attention), &p);
    let top_bar = bar.gap(PART_GAP).child(title);

    let main_body = match (front, shown.as_ref()) {
        (Some(target), Some(waiting)) => hub_slot_view(app, cx, waiting.group(), target, 0),
        _ => {
            let list = match listed.is_empty() {
                true => empty(app, &List::Attention, ("Nothing needs you right now.", ""), &p).px(LIST_ROW_PADDING),
                false => {
                    let sections = ask_sections(&listed);
                    let sections = sections
                        .iter()
                        .map(|section| section_of(app, section, selected.as_ref(), &k));
                    asks(sections.collect()).focus_follows().gap(SECTION_GAP)
                }
            };
            let centered = row()
                .w_full()
                .justify_center()
                .child(col().w_full().max_w(SIZE_READ).child(list));
            let scroll = col()
                .key("attention-list")
                .w_full()
                .grow(1.0)
                .shrink()
                .min_h(0.0)
                .px(LIST_X)
                .pt(HEAD_PAD)
                .pb(PAGE_X)
                .child(centered)
                .scroll(ScrollSpec::default());
            k.scroll_bar(scroll)
        }
    };
    let main_pane = pane(
        &k,
        col()
            .w_full()
            .h_full()
            .min_h(0.0)
            .child(top_bar)
            .children(unread.into_iter().map(|line| line.px(PAGE_X)))
            .child(main_body),
    )
    .grow(1.0)
    .shrink()
    .min_w(0.0);

    let right_pane = right.zip(shown.as_ref()).map(|(target, waiting)| {
        pane(
            &k,
            col()
                .key("attention-right-pane")
                .w_full()
                .h_full()
                .min_h(0.0)
                .child(hub_slot_view(app, cx, waiting.group(), target, 1)),
        )
        .grow(1.0)
        .shrink()
        .min_w(0.0)
    });

    let upper = row()
        .key(HUB_PANES_KEY)
        .w_full()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .min_h(0.0)
        .gap(PANE_GAP)
        .child(main_pane)
        .children(right_pane);

    let question = pane::view(app, cx, &Place::Page, upper_w, page_h);

    let page = col()
        .key(HUB_PAGE_KEY)
        .w_full()
        .h_full()
        .min_w(0.0)
        .min_h(0.0)
        .gap(PANE_GAP)
        .on_key(|app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            if event.mods != Mods::NONE {
                return false;
            }
            match event.key {
                Key::Escape => {
                    let key = app[&ATTENTION]
                        .choices
                        .get(&Place::Page)
                        .and_then(|c| c.evidence_key.clone());
                    if let Some(key) = key
                        && let Some(slot) = app[&ATTENTION].hub_evidence.get_mut(&key)
                    {
                        if slot.front.is_some() {
                            slot.front = None;
                            sync_hub_viewers(app);
                            return true;
                        }
                        if slot.right.is_some() {
                            slot.right = None;
                            sync_hub_viewers(app);
                            return true;
                        }
                    }
                    false
                }
                Key::Left => step_evidence(app, true, -1, tx),
                Key::Right => step_evidence(app, true, 1, tx),
                _ => false,
            }
        })
        .child(upper)
        .children(question);
    col().w_full().h_full().min_w(0.0).min_h(0.0).child(page)
}
