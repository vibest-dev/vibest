//! From the present client, apps/vibest-desktop/crates/app/src/ui/hub/attention.rs and needs.rs at aa0908a79; changed:
//! Rune's elements, what is read and sent are jobs that a tick takes the answers of, and two columns without a card, with
//! the answer over the end of the text.
//!
//! The Attention page: on the left the open items and the agents that wait in their terminals, by project, and on the
//! right the selected one, with its issue, the session that asks and its text, over whose end the answer floats. The tab
//! Attention of a project has the same for that one alone.

use std::collections::{BTreeMap, HashMap};
use vibest_state::identity::ProjectKey;

use rune::{Cx, El, ScrollSpec, Tx, col, el, row, spacer, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, KitCx as _};
use vibest_api::types::{AttentionInfo, AttentionResolveInput, AttentionResolvePage, IssueInfo};
use vibest_api::{Error, Target};
use vibest_client::live::now;
use vibest_client::model::{AskSection, ask_sections, asker, issue_of};
use vibest_client::store::{AskKey, Next, Page, STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::attention::{attention_target, one_line};
use vibest_state::automations::ago;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::model::{HERE, HERE_WITHIN, Session, environment_place, is_disconnected, millis, relative_time};
use vibest_state::panel_data::LOADING;
use vibest_state::panel_tabs::{IssueRef, PanelTab};
use vibest_state::watch::{List, reading, unread_lines, unread_lines_of};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::parts::{self, icon_button, issue_badge, pane_text, pill};
use vibest_ui::prose::readable;
use vibest_ui::reading::remember;
use vibest_ui::style::{
    BADGE_ROUNDED, BORDER_LINE, BUTTON_ICON_XS_ROUNDED, BUTTON_SM_HEIGHT, COMPOSER_HEIGHT, COMPOSER_PADDING,
    COMPOSER_ROUNDED, EDGE, INLINE_GAP, INPUT_PADDING, LIST_ROW_HEIGHT, RADIUS_MD, SIZE_BAR, SIZE_ICON, SIZE_READ,
    SPACING_0_5, SPACING_1, SPACING_2, SPACING_3, SPACING_6, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM,
    TEXT_XL_SEMIBOLD, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages, motion};

use self::choice::{Choice, Place, Shown, What, chosen, key_of, waiting_key};
use crate::form::{self, Form};
use crate::{Asking, LIST_WIDTH, PAGE_X, PART_GAP, SECTION_GAP, TILE, empty, part, prose, unread};

mod agent;
mod choice;
#[cfg(test)]
mod tests;

const ROW_GAP: f32 = SPACING_0_5;
const ROW_PAD: f32 = SPACING_2;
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
/// The key of the tab, whose width says whether both columns fit.
const TAB: &str = "attention-tab";
/// The room that the chosen one needs beside the list.
const ITEM_LEAST: f32 = 400.0;

pub(crate) static ATTENTION: Slot<Attention> = Slot::new();

#[derive(Default)]
pub(crate) struct Attention {
    /// The place on screen. Only `follow` sets it.
    at: Option<Place>,
    choices: BTreeMap<Place, Choice>,
    pub asking: Option<Asking>,
    /// The project the person comes from, until an item is chosen on the page.
    from: Option<ProjectKey>,
    sent: Vec<Sent>,
    /// What is written and chosen in an item, wherever it is shown.
    pub forms: HashMap<AskKey, Form>,
    /// The version of the store that what is read was last chosen by.
    followed: Option<u64>,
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
        choice.picked = Some(ask);
        choice.is_open = true;
        self.from = None;
        self.followed = None;
    }

    /// Goes from the chosen one back to the list.
    fn back(&mut self) {
        if let Some(choice) = self.choice_mut() {
            choice.leave();
            choice.is_open = false;
        }
        self.followed = None;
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

    /// What the person chose in the place on screen.
    fn choice(&self) -> Option<&Choice> {
        self.choices.get(self.at.as_ref()?)
    }

    fn choice_mut(&mut self) -> Option<&mut Choice> {
        self.choices.get_mut(self.at.as_ref()?)
    }

    fn has_news(&self) -> bool {
        let lets_go = |choice: &Choice| {
            let is_closed = choice.shown.as_ref().is_some_and(|shown| shown.is_closed);
            is_closed && !choice.has_unsent(&self.forms)
        };
        self.forms.values().any(Form::has_news) || self.choice().is_some_and(lets_go)
    }

    /// Chooses what is shown in the place on screen, and reads the form of an item the first time.
    fn follow(&mut self, store: &Store) {
        self.forms.values_mut().for_each(Form::take);
        self.at = Place::on_screen(store);
        for (place, choice) in &mut self.choices {
            if self.at.as_ref() != Some(place) {
                choice.leave();
            }
        }
        if self.at != Some(Place::Page) {
            self.from = store.group().map(|group| group.key.clone());
        }
        let Some(at) = self.at.clone() else { return };
        let open = at.open(store);
        // An answer to one that is closed by now is told of where it was written.
        let elsewhere = self.choices.iter().filter(|(place, _)| **place != at);
        let elsewhere = elsewhere.filter_map(|(_, choice)| Some(choice.shown.as_ref()?.key.clone()));
        let elsewhere: Vec<AskKey> = elsewhere.collect();
        let choice = self.choices.entry(at.clone()).or_default();
        if choice.keeps_closed(store, &open, &self.forms) {
            return;
        }
        // Opened from a project, the page begins with an item of that one.
        if at == Place::Page
            && let Some(from) = self.from.take()
        {
            let own: Vec<Waiting> = open.iter().filter(|each| each.group().key == from).copied().collect();
            let own = chosen(&own, choice.key()).map(waiting_key);
            choice.picked = own.or(choice.picked.take());
        }
        let all: Vec<AskKey> = store.waiting().iter().map(waiting_key).collect();
        self.forms.retain(|key, _| all.contains(key) || elsewhere.contains(key));
        // It stays when a newer one comes before it: the person may be filling in its form. It also stays when nothing
        // is open, for when it is asked again.
        let Some(next) = chosen(&open, choice.key()) else {
            choice.is_open = false;
            return;
        };
        let key = waiting_key(next);
        let what = match next {
            Waiting::Item(ask) => {
                if asks_form(ask.ask.info) && !is_away(store, ask) && !self.forms.contains_key(&key) {
                    let form = Form::read(store, &key, ask.ask.info.project_id.as_str());
                    self.forms.insert(key.clone(), form);
                }
                What::Item(Box::new(ask.ask.info.clone()))
            }
            Waiting::Agent { session, .. } => What::Agent(agent::asked_by_agent_in(store, session).line),
        };
        choice.show(Shown {
            key,
            group: next.group().key.clone(),
            what,
            is_closed: false,
            lost: None,
        });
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

fn answer_key(id: &str) -> String {
    format!("attention-answer-{id}")
}

/// Where the shown item is answered.
pub(crate) fn answers(app: &App) -> Vec<String> {
    let shown = app[&ATTENTION].choice().and_then(Choice::key).into_iter();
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

/// Shows an item in the tab of its project while the person is in that one, else on the page.
pub fn show_ask(app: &mut App, ask: AskKey) {
    let store = &mut app[&STORE];
    let tab = store.group().map(|group| Place::Tab(group.key.clone()));
    let tab = tab.filter(|tab| tab.open(store).iter().any(|each| waiting_key(each) == ask));
    match tab {
        Some(_) => store.show_tab(PanelTab::Attention),
        None => store.open(Page::Attention),
    }
    app[&ATTENTION].select(tab.unwrap_or(Place::Page), ask);
}

/// Goes to what needs the person next, over all projects.
pub(crate) fn next(app: &mut App, tx: &mut Tx) {
    let page = app[&ATTENTION].choices.get(&Place::Page);
    let shown = page.and_then(Choice::key).cloned();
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
        agent::follow_card(app, tx);
        let mut page = std::mem::take(&mut app[&ATTENTION]);
        page.followed = Some(version);
        page.follow(&app[&STORE]);
        app[&ATTENTION] = page;
        agent::follow_card(app, tx);
        has_changed = true;
    }
    has_changed
}

/// Two columns as high as the page: the open items, and the one that is shown.
pub(crate) fn view(app: &App, cx: &Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let open = Place::Page.open(store);
    let choice = app[&ATTENTION].choices.get(&Place::Page);
    let shown = choice.and_then(|choice| choice.on_show(store, &open));
    let bar = match store.sidebar_open() {
        true => bar.pl(LIST_X + SPACING_3),
        false => bar,
    };
    let title = text(TITLE).font(TEXT_BASE_SEMIBOLD).color(p.foreground).truncate();
    let unread = unread(unread_lines(&store.snapshot().state, &List::Attention), &p);
    let list = match open.is_empty() {
        true => empty(app, &List::Attention, ("Nothing needs you right now.", ""), &p).px(SPACING_3),
        false => {
            let selected = choice.and_then(Choice::key);
            let sections = ask_sections(&open);
            let sections = sections.iter().map(|section| section_of(app, section, selected, &k));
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
        .pb(PAGE_X)
        .children(unread.into_iter().map(|line| line.px(SPACING_3)))
        .child(list)
        .scroll(ScrollSpec::default());
    let list = col().child(bar.gap(PART_GAP).child(title)).child(k.scroll_bar(list));
    let top = parts::bar().justify_end();
    let shown = shown.map(|shown| chosen_one(app, cx, shown, top, &k));
    columns(Some(list), shown, &p)
}

/// The tab of the project in use: what waits there, and the chosen one beside it as on the page. Where both do not fit,
/// the one that was opened takes the place of the list, with the way back.
pub(crate) fn tab(app: &App, cx: &Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let Some(group) = store.group() else { return col() };
    let place = Place::Tab(group.key.clone());
    let open = place.open(store);
    let choice = app[&ATTENTION].choices.get(&place);
    let has_both = cx
        .layout_size(TAB)
        .is_some_and(|[width, _]| width >= LIST_WIDTH + ITEM_LEAST);
    let shown = choice.filter(|choice| has_both || choice.is_open);
    let shown = shown.and_then(|choice| choice.on_show(store, &open));
    let list = (has_both || shown.is_none()).then(|| {
        let state = &store.snapshot().state;
        let is_of = |id: &str| group.members.iter().any(|member| member.place.environment_id == id);
        let lines = unread_lines_of(state, &List::Attention, is_of);
        let is_reading = reading(state, &List::Attention).any(is_of);
        let nothing = match is_reading {
            true => LOADING,
            false => "Nothing needs you in this project.",
        };
        let list = match open.is_empty() {
            // Why it is not known stands there then.
            true if !is_reading && !lines.is_empty() => el(),
            true => pane_text(nothing, p.muted_foreground),
            false => {
                let selected = choice.and_then(Choice::key).filter(|_| has_both);
                let rows = open.iter().map(|waiting| list_row(app, waiting, selected, &k));
                let list = asks(rows.collect()).gap(ROW_GAP).padding(LIST_X);
                // Alone, the list would go with the first one that an arrow leads to.
                if has_both { list.focus_follows() } else { list }
            }
        };
        let unread = unread(lines, &p).into_iter();
        let list = col()
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .children(unread.map(|line| line.px(LIST_X + SPACING_3).pt(LIST_X)))
            .child(list)
            .scroll(ScrollSpec::default());
        col().child(k.scroll_bar(remember(list, Some(group.key.clone()), "attention-tab-list")))
    });
    let shown = shown.map(|shown| {
        let back = (!has_both).then(|| {
            Button::new("All")
                .variant(ButtonVariant::GhostMuted)
                .control_size(ControlSize::Small)
                .icon(&icons::CHEVRON_LEFT)
                .help("Back to the list")
                .on_press(|app: &mut App| app[&ATTENTION].back())
                .build(&k)
                .key("attention-back")
        });
        let top = row().w_full().h(SIZE_BAR).px(EDGE).gap(INLINE_GAP).center_y();
        chosen_one(app, cx, shown, top.children(back).child(spacer()), &k)
    });
    // Another page of the panel is there at once.
    motion::at_once(columns(list, shown, &p).key(TAB))
}

/// The list, and the chosen one beside it with a line between them, or one of them alone.
fn columns(list: Option<El>, shown: Option<El>, p: &Palette) -> El {
    let list = list.map(|list| {
        let list = list.key("attention-list-column").h_full().min_w(0.0);
        match shown {
            None => list.grow(1.0).shrink(),
            Some(_) => list.w(LIST_WIDTH).border_sides([0.0, BORDER_LINE, 0.0, 0.0], p.border),
        }
    });
    row()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .children(list)
        .children(shown)
}

/// The chosen one under this row, in which stands what leads to its session.
fn chosen_one(app: &App, cx: &Cx<App>, (shown, waiting): (&Shown, Waiting), top: El, k: &Kit) -> El {
    match waiting {
        Waiting::Item(ask) => detail(app, cx, &ask, shown.is_closed, top, k),
        Waiting::Agent { session, .. } => agent::view(app, cx, session, shown, top, k),
    }
}

/// The list that the arrows walk through.
fn asks(rows: Vec<El>) -> El {
    col()
        .key("asks")
        .label(TITLE)
        .role("list")
        .focus_group()
        .w_full()
        .children(rows)
}

/// The items of one project under its name.
fn section_of(app: &App, section: &AskSection, selected: Option<&AskKey>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let head = text(section.group.label.as_str())
        .font(TEXT_XS_MEDIUM)
        .color(p.muted_foreground)
        .truncate()
        .max_w_full();
    let rows = section.asks.iter();
    let rows = rows.map(|ask| list_row(app, ask, selected, k));
    col()
        .key(format!("asks-{}", section.group.key))
        .w_full()
        .gap(ROW_GAP)
        .child(row().w_full().h(LIST_ROW_HEIGHT).px(SPACING_3).center_y().child(head))
        .children(rows)
}

fn list_row(app: &App, waiting: &Waiting, selected: Option<&AskKey>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let state = &app[&STORE].snapshot().state;
    let key = waiting_key(waiting);
    let is_on = selected == Some(&key);
    let on = key.0.as_str();
    let is_away = is_disconnected(state, on);
    let tone = if is_away { p.muted_foreground } else { p.foreground };
    let fact = |words: &str| text(words).font(TEXT_XS).color(p.muted_foreground);
    let (summary, asker, project_id, is_named) = match waiting {
        Waiting::Item(OpenAsk { ask, group }) => {
            let info = ask.info;
            (
                one_line(&info.summary),
                asker(group, info, on),
                Some(info.project_id.to_string()),
                false,
            )
        }
        Waiting::Agent { session, .. } => {
            let asked = agent::asked_by_agent(app, session);
            (one_line(&asked.line), Some(*session), None, asked.names_agent)
        }
    };
    let facts = row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .children(asker.map(|session| tile(row_of(&session.session.harness), SIZE_ICON, None, k)))
        .children(
            asker
                .filter(|_| !is_named)
                .map(|session| fact(&session.session.title).truncate().shrink().min_w(0.0)),
        )
        .child(fact(&relative_time(Some(waiting.at() as i64), now())))
        .children(environment_place(state, on).label.map(|machine| fact(&machine)))
        .children(is_away.then(|| fact("disconnected")));
    let words = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(HEAD_PAD)
        .child(text(summary.as_str()).font(TEXT_SM).color(tone).max_lines(2).w_full())
        .child(facts);
    // An agent waits until it is answered in its terminal: only an item can be resolved.
    let resolves = project_id.filter(|_| !is_away && !sending(app, &key));
    let button = resolves.map(|project_id| {
        let key = key.clone();
        let name = format!("resolve-{}", key.1);
        icon_button(&icons::CHECK, "Resolve", false)
            .on_press(move |app: &mut App| resolve(app, &key, &project_id, None))
            .build(k)
            .key(name)
            .focus_group_item(false)
            .group_opacity(if is_on { 1.0 } else { 0.0 }, 1.0)
    });
    let row = row()
        .key(format!("ask-{}", key.1))
        .label(summary)
        .w_full()
        .items_start()
        .gap(INLINE_GAP)
        .px(SPACING_3)
        .py(ROW_PAD)
        .radius(RADIUS_MD)
        .hover_group()
        .transition(motion::fade())
        .child(words)
        .children(button);
    let row = match is_on {
        true => row.fill(p.selected),
        false => row.hover_fill(p.accent),
    };
    row.focusable(true)
        .focus_on_press()
        .focus_selected(is_on)
        .on_press(move |app: &mut App| {
            let page = &mut app[&ATTENTION];
            if let Some(at) = page.at.clone() {
                page.select(at, key.clone());
            }
        })
}

/// The chosen item: its text, which scrolls, and the answer, which stays over the end of it. One that is kept is open no
/// more, and the session that asked can be gone.
fn detail(app: &App, cx: &Cx<App>, ask: &OpenAsk, is_kept: bool, top: El, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    let id = info.attention_id.as_str();
    let away = why_away(store, ask);
    let tone = if away.is_some() { p.dim } else { p.foreground };
    let asker = asker(ask.group, info, on);
    let issue = issue_of(store.snapshot(), info, on);
    let head = col()
        .w_full()
        .gap(TEXT_GAP)
        .children(issue.map(|issue| issue_line(ask, issue, k, &p)))
        .child(
            text(info.summary.to_string())
                .font(TEXT_XL_SEMIBOLD)
                .color(tone)
                .wrap()
                .w_full(),
        )
        .child(asked_by(app, asker, on, millis(&info.updated_at), false, k));
    let has_form = is_kept || app[&ATTENTION].has_form(store, ask);
    let task = asker.and_then(|session| session.session.task.as_deref());
    let task = task.filter(|task| !has_form && !task.trim().is_empty());
    let task = task.map(|task| {
        let task = prose(app, &format!("attention-task-{id}"), task, k);
        part("Working on", task, &p)
    });
    let form = is_kept || asks_form(info);
    let (key, project_id) = (key_of(ask), info.project_id.as_str());
    let form = form.then(|| form::view(app, &key, project_id, is_kept, away.as_deref(), k));
    let (words, answer, open) = match form.flatten() {
        Some((words, answer)) => (Some(words), answer, to_session(store, ask)),
        None => (None, Some(without_form(app, ask, k)), None),
    };
    let words = [Some(head), task, words].into_iter().flatten().collect();
    let open = open.map(|open| open.build(k).key(format!("attention-open-{id}")));
    column(cx, id, words, answer, top.children(open), k)
}

/// The column of the chosen one: its first row, its text, and the answer over the end of that.
fn column(cx: &Cx<App>, id: &str, words: Vec<El>, answer: Option<El>, top: El, k: &Kit) -> El {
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
        .child(top)
        .child(k.scroll_bar(words))
        .children(answer)
}

/// The issue an item is about. A click opens its page in its project, beside the conversation the person is in there.
fn issue_line(ask: &OpenAsk, issue: &IssueInfo, k: &Kit, p: &Palette) -> El {
    let (project, at) = (ask.group.key.clone(), IssueRef::of(ask.ask.environment_id, issue));
    let name = format!("I-{} {}", issue.number, issue.title);
    row()
        .key(format!("attention-issue-{}", ask.ask.info.attention_id.as_str()))
        .label(name.as_str())
        .self_start()
        .max_w_full()
        .pr(SPACING_3)
        .gap(INLINE_GAP)
        .center_y()
        .radius(BADGE_ROUNDED)
        .hover_fill(p.accent)
        .child(issue_badge(issue.status, k))
        .child(
            text(name)
                .font(TEXT_SM)
                .color(p.muted_foreground)
                .truncate()
                .shrink()
                .min_w(0.0),
        )
        .focusable(true)
        .on_press(move |app: &mut App| {
            if app[&STORE].group().is_none_or(|group| group.key != project) {
                app[&STORE].open(Page::Project(project.clone()));
            }
            app[&STORE].show_issue(&at);
        })
}

/// The session that asks, when, and on which machine. One that the headline names has only its mark here.
fn asked_by(app: &App, asker: Option<&Session>, on: &str, at: f64, is_named: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let fact = |words: String| text(words).font(TEXT_SM).color(p.muted_foreground);
    let place = environment_place(&app[&STORE].snapshot().state, on);
    let machine = place.label.unwrap_or_else(|| HERE_WITHIN.into());
    let title = |session: &Session| {
        let title = text(session.session.title.as_str()).font(TEXT_SM_MEDIUM);
        title.color(p.foreground).truncate().max_w_full()
    };
    row()
        .w_full()
        .flex_wrap()
        .gap(INLINE_GAP)
        .center_y()
        .children(asker.map(|session| tile(row_of(&session.session.harness), TILE, None, k)))
        .children(asker.filter(|_| !is_named).map(title))
        .child(fact(ago(at as i64, now())))
        .child(fact(format!("on {machine}")))
}

/// Leads to the session that asks, or to the project's own when none does, while its machine can be reached.
fn to_session(store: &Store, ask: &OpenAsk) -> Option<Button> {
    if is_away(store, ask) {
        return None;
    }
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    let target = match info.session_id {
        Some(_) => asker(ask.group, info, on),
        None => attention_target(ask.group, on, info.project_id.as_str(), None).session,
    };
    target.map(open_button)
}

fn open_button(session: &Session) -> Button {
    let (on, session) = (session.environment_id().to_owned(), session.id().to_owned());
    let open = move |app: &mut App| app[&STORE].open_session(&on, &session);
    pill("Open session", false).on_press(open)
}

/// What to do with an item that has no form to answer.
fn without_form(app: &App, ask: &OpenAsk, k: &Kit) -> El {
    let info = ask.ask.info;
    let words = why_away(&app[&STORE], ask).unwrap_or_else(|| match info.session_id {
        Some(_) if info.ui.is_some() => "This form cannot be shown here. Open the session to answer.".into(),
        Some(_) => "No form for this one. Answer in the session, in your own words.".into(),
        None => "No session asked this, so there is no one to answer. Resolve it when it is done.".into(),
    });
    let words = text(words)
        .font(TEXT_SM)
        .color(k.ext::<Palette>().muted_foreground)
        .wrap();
    let words = words.w_full().px(INPUT_PADDING).py(INPUT_PADDING);
    let open = to_session(&app[&STORE], ask).map(|open| {
        let key = format!("attention-answer-open-{}", info.attention_id.as_str());
        open.control_size(ControlSize::Regular).build(k).key(key)
    });
    floating(Some(words), open.into_iter().collect(), false, k)
}

/// What stands over the end of the text: a field or words, and the buttons beside it, or under it where there is no
/// room.
pub(crate) fn floating(first: Option<El>, buttons: Vec<El>, is_wrong: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let first = first.map(|first| {
        let first = readable(el().grow(1.0).min_w(0.0).child(first));
        first.flex_basis(ANSWER_FIELD)
    });
    let buttons = row()
        .flex_wrap()
        .max_w_full()
        .justify_end()
        .center_y()
        .gap(INLINE_GAP)
        .py((COMPOSER_HEIGHT - BUTTON_SM_HEIGHT) / 2.0)
        // Words that stand alone where the buttons were are level with the field too.
        .min_h(COMPOSER_HEIGHT)
        .children(buttons.into_iter().map(|button| button.radius(BUTTON_ICON_XS_ROUNDED)));
    // Why nothing can be sent stands among them.
    let buttons = readable(buttons);
    // The field of the answer is a composer: its text brings the inset on the left.
    let answer = row()
        .w_full()
        .flex_wrap()
        .items_end()
        .justify_end()
        .gaps(0.0, INLINE_GAP)
        .pr(COMPOSER_PADDING)
        .radius(COMPOSER_ROUNDED)
        .border(BORDER_LINE, if is_wrong { p.destructive_foreground } else { p.border })
        .fill(p.raised)
        .children(first)
        .child(buttons);
    k.elevate(answer, &k.elevation.floating)
}
