//! From the present client, apps/vibest-desktop/crates/app/src/ui/hub/attention.rs and needs.rs at aa0908a79; changed:
//! Rune's elements, what is read and sent are jobs that a tick takes the answers of, and two columns without a card, with
//! the answer over the end of the text.
//!
//! The Attention page: on the left the open items and the agents that wait in their terminals, by project, and on the
//! right the selected one, with its issue, the session that asks and its text, over whose end the answer floats. The tab
//! Attention of a project has the same for that one alone.

use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};

use rune::{Cx, El, ScrollSpec, Tx, col, el, row, spacer, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, KitCx as _};
use vibest_api::types::{AttentionInfo, AttentionResolveInput, AttentionResolvePage, IssueInfo};
use vibest_api::{Error, Target};
use vibest_client::live::now;
use vibest_client::model::{ask_sections, asker, issue_of};
use vibest_client::store::{AskKey, Next, Page, STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::attention::attention_target;
use vibest_state::automations::ago;
use vibest_state::focus::{OpenAsk, Waiting};
use vibest_state::identity::ProjectKey;
use vibest_state::model::{HERE, HERE_WITHIN, Session, environment_place, is_disconnected, millis};
use vibest_state::panel_data::LOADING;
use vibest_state::panel_tabs::{IssueRef, PanelTab};
use vibest_state::watch::{List, reading, unread_lines, unread_lines_of};
use vibest_ui::parts::{self, issue_badge, pane_text, pill};
use vibest_ui::prose::readable;
use vibest_ui::reading::remember;
use vibest_ui::style::{
    BADGE_ROUNDED, BORDER_LINE, BUTTON_ICON_XS_ROUNDED, BUTTON_SM_HEIGHT, BUTTON_XS_PADDING, COMPOSER_HEIGHT,
    COMPOSER_PADDING, COMPOSER_ROUNDED, EDGE, INLINE_GAP, INPUT_PADDING, LIST_ROW_PADDING, SIZE_BAR, SIZE_READ,
    SPACING_0_5, SPACING_1, SPACING_2, SPACING_3, SPACING_6, TEXT_LG_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM,
    TEXT_XL_SEMIBOLD,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, lines, messages, motion};

use self::choice::{Choice, Known, Place, chosen, find, key_of, waiting_key};
use self::list::{asks, list_row, section_of};
use crate::form::{self, Form};
use crate::{Asking, LIST_WIDTH, PAGE_X, PART_GAP, SECTION_GAP, TILE, empty, mark_of, part, prose, unread};

mod agent;
mod choice;
mod list;
#[cfg(test)]
mod tests;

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

    /// Goes from the chosen one back to the list.
    fn back(&mut self) {
        if let Some(choice) = self.at.as_ref().and_then(|at| self.choices.get_mut(at)) {
            choice.is_open = false;
        }
        self.leave();
        self.followed = None;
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
        self.choices.get(self.at.as_ref()?)?.key.as_ref()
    }

    /// What the list of a place has, and which of it is shown: where there is `room` for both always one, else the one
    /// that the person opened.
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
        // What the bot on screen asks stands in its conversation, each with its form.
        let bot = store.bot_pane().map(|pane| store.questions(pane));
        let is_asked = |key: &AskKey| bot.iter().flatten().any(|asked| asked.is_open && asked.key == *key);
        for each in &waiting {
            let key = waiting_key(each);
            if is_asked(&key) {
                read_form(&mut self.forms, store, each);
                self.known.entry(key).or_insert_with(|| Known::new(store, each));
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
        // Opened from a project, the page begins with an item of that one.
        let from = self.from.take_if(|_| *at == Place::Page);
        let is_own = |each: &&Waiting| from.as_ref() == Some(&each.group().key);
        let own: Vec<Waiting> = listed.iter().filter(is_own).copied().collect();
        // It stays when a newer one comes before it: the person may be filling in its form. It also stays when nothing
        // is open, for when it is asked again.
        let selected = choice.key.as_ref();
        let Some(next) = chosen(&own, selected).or(chosen(&listed, selected)) else {
            choice.is_open = false;
            return;
        };
        let key = waiting_key(next);
        // One that follows another that went was not opened.
        choice.is_open &= selected == Some(&key);
        choice.key = Some(key.clone());
        read_form(&mut self.forms, store, next);
        let fresh = Known::new(store, next);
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

/// Reads the form of an item that is shown, the first time.
fn read_form(forms: &mut HashMap<AskKey, Form>, store: &Store, shown: &Waiting) {
    let key = waiting_key(shown);
    if let Waiting::Item(ask) = shown
        && asks_form(ask.ask.info)
        && !is_away(store, ask)
        && !forms.contains_key(&key)
    {
        let form = Form::read(store, &key, ask.ask.info.project_id.as_str());
        forms.insert(key, form);
    }
}

fn answer_key(id: &str) -> String {
    format!("attention-answer-{id}")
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

/// What an open question of a bot has in its conversation: what its form says and asks, and the buttons that answer it.
/// Neither where the summary says it all.
pub fn question(app: &App, ask: &AskKey, k: &Kit) -> (Option<El>, Option<El>) {
    let store = &app[&STORE];
    let asks = store.open_asks();
    let open = asks.iter().find(|open| key_of(open) == *ask);
    let Some(open) = open.filter(|open| asks_form(open.ask.info)) else {
        return (None, None);
    };
    let away = why_away(store, open);
    form::question(app, ask, open.ask.info.project_id.as_str(), away.as_deref(), k)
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

/// Shows an item in the tab of its project while the person is in that one, else on the page.
pub fn show_ask(app: &mut App, ask: AskKey) {
    let store = &mut app[&STORE];
    let tab = store.group().map(|group| Place::Tab(group.key.clone()));
    let is_there = |tab: &Place| {
        let mut waiting = store.waiting().into_iter();
        waiting.any(|each| tab.has(&each) && waiting_key(&each) == ask)
    };
    let tab = tab.filter(is_there);
    match tab {
        Some(_) => store.show_tab(PanelTab::Attention),
        None => store.open(Page::Attention),
    }
    app[&ATTENTION].select(tab.unwrap_or(Place::Page), ask);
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
    has_changed
}

/// Two columns as high as the page: the open items, and the one that is shown.
pub(crate) fn view(app: &App, cx: &Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (listed, shown) = app[&ATTENTION].listed(&Place::Page, store, true);
    let selected = shown.as_ref().map(waiting_key);
    let bar = match store.sidebar_open(cx.window_size().0) {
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
        .pb(PAGE_X)
        .children(unread.into_iter().map(|line| line.px(LIST_ROW_PADDING)))
        .child(list)
        .scroll(ScrollSpec::default());
    let list = col().child(bar.gap(PART_GAP).child(title)).child(k.scroll_bar(list));
    let top = parts::bar().justify_end();
    let shown = shown.map(|shown| chosen_one(app, cx, &shown, top, &k));
    columns(Some(list), shown, &p)
}

/// The tab of the project in use: what waits there, and the chosen one beside it as on the page. Where both do not fit,
/// the one that was opened takes the place of the list, with the way back.
pub fn tab(app: &App, cx: &Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let Some(group) = store.group() else { return col() };
    let place = Place::Tab(group.key.clone());
    let has_both = cx
        .layout_size(TAB)
        .is_some_and(|[width, _]| width >= LIST_WIDTH + ITEM_LEAST);
    let (listed, shown) = app[&ATTENTION].listed(&place, store, has_both);
    let selected = shown.as_ref().map(waiting_key);
    let list = (has_both || shown.is_none()).then(|| {
        let state = &store.snapshot().state;
        let is_of = |id: &str| group.members.iter().any(|member| member.place.environment_id == id);
        let lines = unread_lines_of(state, &List::Attention, is_of);
        let is_reading = reading(state, &List::Attention).any(is_of);
        let nothing = match is_reading {
            true => LOADING,
            false => "Nothing needs you in this project.",
        };
        let list = match listed.is_empty() {
            // Why it is not known stands there then.
            true if !is_reading && !lines.is_empty() => el(),
            true => pane_text(nothing, p.muted_foreground),
            false => {
                let rows = listed.iter();
                let rows = rows.map(|waiting| list_row(app, waiting, selected.as_ref(), &k));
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
            .children(unread.map(|line| line.px(PAGE_X).pt(LIST_X)))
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
        // The icon that leads back stands over the text.
        let top = row().w_full().h(SIZE_BAR).pl(TEXT_X - BUTTON_XS_PADDING).pr(EDGE);
        let top = top.gap(INLINE_GAP).center_y();
        chosen_one(app, cx, &shown, top.children(back).child(spacer()), &k)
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
fn chosen_one(app: &App, cx: &Cx<App>, shown: &Waiting, top: El, k: &Kit) -> El {
    let known = app[&ATTENTION].known.get(&waiting_key(shown));
    match shown {
        Waiting::Item(ask) => detail(app, cx, ask, known.is_some_and(|known| known.is_closed), top, k),
        Waiting::Agent { session, .. } => agent::view(app, cx, session, known, top, k),
    }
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
    let form = form.then(|| form::view(app, cx, &key, project_id, is_kept, away.as_deref(), k));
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
        .children(asker.map(|session| mark_of(session, TILE, k)))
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
    floating(Some(words), open.into_iter().collect(), false, None, k)
}

/// The field of an answer, with what is written in it.
pub(crate) struct Typed<'a> {
    pub cx: &'a Cx<App>,
    pub id: &'a str,
    pub words: Cow<'a, str>,
}

/// What stands over the end of the text: a field or words, and the buttons beside it, or under it where there is no
/// room or the field has more than one line.
pub(crate) fn floating(first: Option<El>, buttons: Vec<El>, is_wrong: bool, typed: Option<Typed>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let frame = typed.as_ref().map(|typed| format!("attention-frame-{}", typed.id));
    let is_tall = typed.zip(frame.as_deref()).is_some_and(|(typed, frame)| {
        let between = typed.cx.layout_size(frame).and_then(|[wide, _]| {
            let [buttons, _] = typed.cx.layout_size_in(frame, "buttons")?;
            Some(wide - 2.0 * BORDER_LINE - COMPOSER_PADDING - INLINE_GAP - buttons - 2.0 * INPUT_PADDING)
        });
        lines::wraps(&typed.words, between, TEXT_SM)
    });
    let first = first.map(|first| {
        let first = readable(el().grow(1.0).min_w(0.0).child(first));
        match is_tall {
            // As wide as this ever is, so that it has a line to itself.
            true => first.flex_basis(TEXT_WIDTH + 2.0 * INPUT_PADDING),
            false => first.flex_basis(ANSWER_FIELD),
        }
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
        .children(buttons.into_iter().map(|button| button.radius(BUTTON_ICON_XS_ROUNDED)))
        .key("buttons");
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
    let answer = match frame {
        Some(frame) => answer.key(frame),
        None => answer,
    };
    k.elevate(answer, &k.elevation.floating)
}
