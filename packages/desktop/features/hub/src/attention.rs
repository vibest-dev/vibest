//! From the present client, apps/vibest-desktop/crates/app/src/ui/hub/attention.rs and needs.rs at aa0908a79; changed:
//! Rune's elements, what is read and sent are jobs that a tick takes the answers of, and two columns without a card, with
//! the answer over the end of the text.
//!
//! The Attention page: on the left the open items and the agents that wait in their terminals, by project, and on the
//! right the selected one, with the session that asks, its issue number and its text, over whose end the answer floats.
//! A project's Overview shares the same item and answer views, unfolded in place.

use std::collections::{BTreeMap, HashMap};

use rune::{Cx, El, ScrollSpec, Tx, col, row, spacer, text};
use rune_kit::{Kit, KitCx as _};
use vibest_api::types::{AttentionInfo, AttentionResolveInput, AttentionResolvePage};
use vibest_api::{Error, Target};
use vibest_client::model::{ask_sections, asker, issue_of};
use vibest_client::store::{AskKey, Next, Page, STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::identity::ProjectKey;
use vibest_state::model::{HERE, environment_place, is_disconnected, millis};
use vibest_state::panel_tabs::PanelTab;
use vibest_state::watch::{List, unread_lines};
use vibest_ui::beside::{ListWidth, Side, beside};
use vibest_ui::prose::readable;
use vibest_ui::style::{
    INPUT_PADDING, LIST_ROW_PADDING, SIZE_READ, SPACING_0_5, SPACING_1, SPACING_2, SPACING_3, SPACING_6,
    TEXT_LG_SEMIBOLD, TEXT_SM, TEXT_XL_SEMIBOLD,
};
use vibest_ui::theme::Palette;
use vibest_ui::{messages, reading};

use self::choice::{Choice, Known, Place, chosen, find, key_of, waiting_key};
use self::item::{answer_key, asked_by, issue_link, item_parts};
use self::list::{asks, section_of};
use crate::form::Form;
use crate::{Asking, LIST_WIDTH, PAGE_X, PART_GAP, SECTION_GAP, empty, unread};

mod agent;
mod choice;
mod inline;
mod item;
mod list;
#[cfg(test)]
mod tests;

pub use inline::view as overview_section;
pub(crate) use item::{Typed, answer_bar};

const ROW_GAP: f32 = SPACING_0_5;
const HEAD_PAD: f32 = SPACING_1;
/// Between the list's rows and the edges of its column.
const LIST_X: f32 = SPACING_2;

/// Between the text of the chosen item and the edges of its column.
const TEXT_X: f32 = SPACING_6;
const TEXT_WIDTH: f32 = SIZE_READ;
/// Between the parts at the head of it.
const TEXT_GAP: f32 = SPACING_3;

/// From the answer over the end of the text to the edges of the column: the words in it stand where those of the text do.
const ANSWER_AWAY: f32 = TEXT_X - INPUT_PADDING;
/// What is written or said in it goes over the buttons rather than getting narrower than this.
const ANSWER_FIELD: f32 = 230.0;

const TITLE: &str = "Attention";

pub(crate) static ATTENTION: Slot<Attention> = Slot::new();

pub(crate) struct Attention {
    /// The place on screen. Only `follow` sets it.
    at: Option<Place>,
    choices: BTreeMap<Place, Choice>,
    /// What was shown, for when it is closed elsewhere before the person's words for it are sent.
    known: HashMap<AskKey, Known>,
    pub asking: Option<Asking>,
    /// The project the person comes from, until an item is chosen on the page.
    from: Option<ProjectKey>,
    sent: Vec<Sent>,
    /// What is written and chosen in an item, wherever it is shown.
    pub forms: HashMap<AskKey, Form>,
    /// The version of the store that what is read was last chosen by.
    followed: Option<u64>,
    /// Where Overview should scroll once mounted or updated.
    scroll_to: Option<ScrollTarget>,
    list_width: ListWidth,
}

enum ScrollTarget {
    /// Scroll the "N waiting for you" section to the top of Overview.
    Section { mounted: bool },
    /// Scroll an unfolded card into view, or straight to the top of Overview when opened from elsewhere.
    Item { ask: AskKey, to_top: bool, mounted: bool },
}

impl Default for Attention {
    fn default() -> Self {
        Self {
            at: None,
            choices: BTreeMap::new(),
            known: HashMap::new(),
            asking: None,
            from: None,
            sent: vec![],
            forms: HashMap::new(),
            followed: None,
            scroll_to: None,
            list_width: ListWidth::of(LIST_WIDTH),
        }
    }
}

/// An item that is being closed, and not answered by vibestd yet.
struct Sent {
    ask: AskKey,
    /// What the person did with it.
    what: &'static str,
    job: Job<Result<AttentionResolvePage, Error>>,
}

impl Attention {
    fn select(&mut self, place: Place, ask: AskKey) {
        let choice = self.choices.entry(place).or_default();
        let is_another = choice.key.as_ref() != Some(&ask);
        (choice.key, choice.is_open) = (Some(ask), true);
        if is_another {
            self.leave();
        }
        self.from = None;
        self.followed = None;
    }

    /// Unfolds a folded card in Overview, or folds it again on a second press on its head.
    pub(crate) fn toggle_overview(&mut self, project: ProjectKey, ask: AskKey) {
        let place = Place::Overview(project);
        let is_same = self
            .choices
            .get(&place)
            .is_some_and(|choice| choice.is_open && choice.key.as_ref() == Some(&ask));
        if is_same {
            if let Some(choice) = self.choices.get_mut(&place) {
                (choice.key, choice.is_open) = (None, false);
            }
            self.scroll_to = None;
            self.leave();
            self.followed = None;
            return;
        }
        self.select(place, ask.clone());
        self.scroll_to = Some(ScrollTarget::Item {
            ask,
            to_top: false,
            mounted: false,
        });
    }

    /// Opens an item in Overview for a story capture before the project has loaded.
    pub(crate) fn open_story(&mut self, project: ProjectKey, ask: AskKey) {
        self.select(Place::Overview(project), ask);
    }

    /// Whether an item's form is still being fetched from vibestd (or about to be).
    pub(crate) fn is_reading(&self, store: &Store, ask: &AskKey) -> bool {
        if self.forms.get(ask).is_some_and(Form::is_reading) {
            return true;
        }
        !self.forms.contains_key(ask)
            && store.waiting().into_iter().any(|each| match each {
                Waiting::Item(open) => waiting_key(&each) == *ask && asks_form(open.ask.info) && !is_away(store, &open),
                Waiting::Agent { .. } => false,
            })
    }

    pub(crate) fn take_section_scroll(&mut self) -> bool {
        self.scroll_to
            .take_if(|target| matches!(target, ScrollTarget::Section { .. }))
            .is_some()
    }

    /// Called when an unfolded card body mounts: returns `Some(to_top)` to scroll now, keeping `scroll_to` armed while
    /// the form is still loading so the jump runs again once its full height arrives.
    pub(crate) fn on_item_mount(&mut self, store: &Store, ask: &AskKey) -> Option<bool> {
        let reading = self.is_reading(store, ask);
        let ScrollTarget::Item {
            ask: wanted,
            to_top,
            mounted,
        } = self.scroll_to.as_mut()?
        else {
            return None;
        };
        if wanted != ask {
            return None;
        }
        let to_top = *to_top;
        if reading {
            *mounted = true;
        } else {
            self.scroll_to = None;
        }
        Some(to_top)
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

    /// What the list of a place has, and which of it is shown: on the page always one, in Overview only the unfolded one.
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
            || known.any(|(key, known)| known.is_closed && !known.has_unsent(self.forms.get(key)))
    }

    /// Chooses what is shown in the place on screen, and reads the form of an item the first time.
    fn follow(&mut self, store: &Store) {
        self.forms.values_mut().for_each(Form::take);
        let at = Place::on_screen(store);
        if self.at != at {
            self.leave();
            self.at = at;
        }
        if self.at != Some(Place::Page) {
            self.from = store.group().map(|group| group.key.clone());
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

        let Some(at) = &self.at else { return };
        let listed = at.listed(store, waiting, &self.known);
        let choice = self.choices.entry(at.clone()).or_default();
        let selected = choice.key.as_ref();
        let next = match at {
            Place::Page => {
                // Opened from a project, the page begins with an item of that one.
                let from = self.from.take();
                let is_own = |each: &&Waiting| from.as_ref() == Some(&each.group().key);
                let own: Vec<Waiting> = listed.iter().filter(is_own).copied().collect();
                chosen(&own, selected).or(chosen(&listed, selected)).copied()
            }
            Place::Overview(_) => {
                // Only what the person unfolded stays open; answering it leaves the rest folded so nothing jumps.
                choice.is_open.then(|| find(&listed, selected)).flatten().copied()
            }
        };
        let Some(next) = next else {
            choice.key = None;
            choice.is_open = false;
            return;
        };
        let key = waiting_key(&next);
        choice.key = Some(key.clone());
        choice.is_open = true;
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

/// Shows an item in Overview of its project while the person is in that one, unfolded at the top of the view, else on
/// the page Attention.
pub fn show_ask(app: &mut App, ask: AskKey) {
    let store = &app[&STORE];
    let overview = store.group().map(|group| Place::Overview(group.key.clone()));
    let is_there = |place: &Place| {
        let mut waiting = store.waiting().into_iter();
        waiting.any(|each| place.has(&each) && waiting_key(&each) == ask)
    };
    let overview = overview.filter(is_there);
    let already_open = overview.as_ref().is_some_and(|place| {
        app[&ATTENTION].at.as_ref() == Some(place)
            && app[&ATTENTION]
                .choices
                .get(place)
                .is_some_and(|choice| choice.is_open && choice.key.as_ref() == Some(&ask))
    });
    match &overview {
        Some(Place::Overview(project)) => {
            reading::forget(app, Some(project.clone()), "overview");
            app[&STORE].show_tab(PanelTab::Overview);
        }
        Some(Place::Page) | None => app[&STORE].open(Page::Attention),
    }
    let is_overview = overview.is_some();
    app[&ATTENTION].select(overview.unwrap_or(Place::Page), ask.clone());
    if is_overview {
        app[&ATTENTION].scroll_to = Some(ScrollTarget::Item {
            ask,
            to_top: true,
            mounted: already_open,
        });
    }
}

/// Opens Overview and scrolls Attention (or the currently unfolded item, if it still waits) to the top of the view.
pub fn show_waiting(app: &mut App) {
    let mounted = app[&STORE].shows(PanelTab::Overview);
    let project = app[&STORE].group().map(|group| group.key.clone());
    let open = project.as_ref().and_then(|project| {
        let place = Place::Overview(project.clone());
        app[&ATTENTION]
            .listed(&place, &app[&STORE], false)
            .1
            .map(|shown| waiting_key(&shown))
    });
    if let Some(project) = project {
        reading::forget(app, Some(project), "overview");
    }
    app[&STORE].show_tab(PanelTab::Overview);
    app[&ATTENTION].scroll_to = Some(match open {
        Some(ask) => ScrollTarget::Item {
            ask,
            to_top: true,
            mounted,
        },
        None => ScrollTarget::Section { mounted },
    });
}

/// Opens the newest waiting item or request of a session in its project's Overview.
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
        Next::Ask(ask) => app[&ATTENTION].select(Place::Page, ask),
        Next::Nothing(why) => messages::done(app, why, tx),
    }
}

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let mut has_changed = false;
    while let Some(at) = app[&ATTENTION].sent.iter().position(|sent| sent.job.is_ready()) {
        let Sent { ask, what, mut job } = app[&ATTENTION].sent.remove(at);
        match job.take() {
            Some(Ok(_)) => {
                app[&ATTENTION].forms.remove(&ask);
                app[&STORE].answered(ask);
            }
            Some(Err(error)) => messages::failed(app, format!("Couldn't {what} the request"), error.message(), tx),
            None => {}
        }
        has_changed = true;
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
        agent::follow_cards(app, tx);
        has_changed = true;
    }
    if matches!(app[&ATTENTION].at, Some(Place::Overview(_))) {
        let ready = match &app[&ATTENTION].scroll_to {
            Some(ScrollTarget::Section { mounted }) => *mounted,
            Some(ScrollTarget::Item { ask, mounted, .. }) => *mounted && !app[&ATTENTION].is_reading(&app[&STORE], ask),
            None => false,
        };
        if ready && let Some(target) = app[&ATTENTION].scroll_to.take() {
            match target {
                ScrollTarget::Section { .. } => inline::scroll_section(tx),
                ScrollTarget::Item { ask, to_top, .. } => inline::scroll_item(tx, &ask, to_top),
            }
        }
    }
    has_changed
}

/// The page Attention: one top bar, and under it the open items beside the selected one with a draggable edge.
pub(crate) fn view(app: &App, cx: &Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (listed, shown) = app[&ATTENTION].listed(&Place::Page, store, true);
    let selected = shown.as_ref().map(waiting_key);
    let bar = match store.sidebar_open() {
        true => bar.pl(PAGE_X),
        false => bar,
    };
    let title = text(TITLE).font(TEXT_LG_SEMIBOLD).color(p.foreground).truncate();
    let unread = unread(unread_lines(&store.snapshot().state, &List::Attention), &p);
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
    let list = col()
        .key("attention-list")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(LIST_X)
        .pt(HEAD_PAD)
        .pb(PAGE_X)
        .child(list)
        .scroll(ScrollSpec::default());
    let list = col()
        .key("attention-list-column")
        .h_full()
        .min_w(0.0)
        .child(k.scroll_bar(list));
    let (open, shown) = match shown {
        Some(shown) => {
            let (open, column) = chosen_one(app, cx, &shown, &k);
            (open, Some(column))
        }
        None => (None, None),
    };
    let top = bar.gap(PART_GAP).child(title).child(spacer()).children(open);
    let body = match shown {
        Some(shown) => beside(
            Side::Left,
            shown,
            Some(list),
            "attention-list-edge",
            app[&ATTENTION].list_width,
            |app| &mut app[&ATTENTION].list_width,
        ),
        None => list.grow(1.0).shrink(),
    };
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(top)
        .children(unread.into_iter().map(|line| line.px(PAGE_X)))
        .child(body)
}

/// The chosen one and the action that leads to its session in the page's top bar.
fn chosen_one(app: &App, cx: &Cx<App>, shown: &Waiting, k: &Kit) -> (Option<El>, El) {
    let known = app[&ATTENTION].known.get(&waiting_key(shown));
    match shown {
        Waiting::Item(ask) => detail(app, cx, ask, known.is_some_and(|known| known.is_closed), k),
        Waiting::Agent { session, .. } => agent::view(app, cx, session, known, k),
    }
}

/// The chosen item on the page Attention: its text, which scrolls, and the answer, which stays over the end of it.
fn detail(app: &App, cx: &Cx<App>, ask: &OpenAsk, is_kept: bool, k: &Kit) -> (Option<El>, El) {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    let id = info.attention_id.as_str();
    let tone = if why_away(store, ask).is_some() {
        p.dim
    } else {
        p.foreground
    };
    let asker = asker(ask.group, info, on);
    let issue = issue_of(store.snapshot(), info, on).map(|issue| issue_link(ask, issue, TEXT_SM, &p));
    let head = col()
        .w_full()
        .gap(TEXT_GAP)
        .child(
            text(info.summary.to_string())
                .font(TEXT_XL_SEMIBOLD)
                .color(tone)
                .wrap()
                .w_full(),
        )
        .child(asked_by(app, asker, on, millis(&info.updated_at), false, issue, k));
    let parts = item_parts(app, cx, ask, is_kept, false, k);
    let words = std::iter::once(head).chain(parts.words).collect();
    (parts.open, column(cx, id, words, parts.answer, k))
}

/// The column of the chosen one: its text, which begins at the same height as the list, and the answer over the end of it.
fn column(cx: &Cx<App>, id: &str, words: Vec<El>, answer: Option<El>, k: &Kit) -> El {
    let answer_key = answer_key(id);
    // The text goes on under the answer, and its end can be scrolled clear of it.
    let room = answer.as_ref().and_then(|_| cx.layout_size(&answer_key));
    let room = room.map_or(0.0, |size| size[1] + ANSWER_AWAY) + TEXT_X;
    let answer = answer.map(|answer| {
        let widest = TEXT_WIDTH + 2.0 * INPUT_PADDING;
        let answer = col().key(answer_key).w_full().max_w(widest).child(answer);
        row()
            .pin(Some(ANSWER_AWAY), None, Some(ANSWER_AWAY), Some(ANSWER_AWAY))
            .child(answer)
    });
    let words = col()
        .w_full()
        .max_w(TEXT_WIDTH)
        .gap(PART_GAP + HEAD_PAD)
        .children(words);
    let words = readable(words);
    let words = col()
        .key(format!("attention-detail-{id}"))
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(TEXT_X)
        .pt(HEAD_PAD)
        .pb(room)
        .scroll_margin(room)
        .child(words)
        .scroll(ScrollSpec::default());
    col()
        .key("attention-detail-column")
        .h_full()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(k.scroll_bar(words))
        .children(answer)
}
