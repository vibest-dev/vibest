//! From the present client, apps/vibest-desktop/crates/app/src/ui/hub/attention.rs and needs.rs at aa0908a79; changed:
//! Rune's elements, what is read and sent are jobs that a tick takes the answers of, and two columns without a card, with
//! the answer over the end of the text.
//!
//! The Attention page: on the left the open items and the agents that wait in their terminals, by project, and on the
//! right the selected one, with its issue, the session that asks and its text, over whose end the answer floats.

use std::collections::HashMap;

use rune::{Cx, El, ScrollSpec, Tx, col, el, row, text};
use rune_kit::{Button, ControlSize, Kit, KitCx as _};
use vibest_api::types::{AttentionInfo, AttentionResolveInput, AttentionResolvePage, IssueInfo};
use vibest_api::{Error, Target};
use vibest_client::live::now;
use vibest_client::model::{AskSection, ask_sections, asker, issue_of};
use vibest_client::store::{AskKey, Next, Page, STORE, Store, ask_key};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::agents::pane_of;
use vibest_state::asked::{Asked, asked};
use vibest_state::attention::{attention_target, one_line};
use vibest_state::automations::ago;
use vibest_state::focus::{self, OpenAsk, Waiting};
use vibest_state::model::{HERE, HERE_WITHIN, Session, environment_place, is_disconnected, millis, relative_time};
use vibest_state::panel_tabs::IssueRef;
use vibest_state::watch::{List, unread_lines};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::parts::{bar, icon_button, issue_badge, pill};
use vibest_ui::style::{
    BADGE_ROUNDED, BORDER_LINE, BUTTON_ICON_XS_ROUNDED, BUTTON_SM_HEIGHT, CARD_INSET_X, COMPOSER_HEIGHT,
    COMPOSER_PADDING, COMPOSER_ROUNDED, INLINE_GAP, INPUT_PADDING, LIST_ROW_HEIGHT, RADIUS_MD, SIZE_ICON, SIZE_READ,
    SPACING_0_5, SPACING_1, SPACING_2, SPACING_3, SPACING_6, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM,
    TEXT_XL_SEMIBOLD, TEXT_XS, TEXT_XS_MEDIUM, reading_look,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages, motion};

use crate::form::{self, Form};
use crate::{LIST_WIDTH, PAGE_X, PART_GAP, SECTION_GAP, TILE, empty, note, part, written};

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

pub(crate) static ATTENTION: Slot<Attention> = Slot::new();

#[derive(Default)]
pub(crate) struct Attention {
    /// The item or the session last shown, picked or not.
    selected: Option<AskKey>,
    /// It as it was when it was last open, and the key of its project.
    last: Option<(String, AttentionInfo)>,
    /// Whether the page says that it was closed elsewhere.
    is_told: bool,
    /// The project the person comes from, until an item is chosen on the page.
    from: Option<String>,
    sent: Vec<Sent>,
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
    fn select(&mut self, ask: AskKey) {
        self.selected = Some(ask);
        self.from = None;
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
        ask.ask.info.ui.is_some() && answering(store, ask).is_some() && form.is_none_or(Form::is_there)
    }

    /// The shown item when it is open no more and the person has filled in something that was not sent. It stays on the
    /// page until they go to another one or leave the page.
    fn kept<'a>(&'a self, store: &'a Store) -> Option<OpenAsk<'a, 'a>> {
        let (key, (project, info)) = (self.selected.as_ref()?, self.last.as_ref()?);
        let is_last = info.attention_id.as_str() == key.1;
        let is_open = store.open_asks().iter().any(|ask| key_of(ask) == *key);
        if !is_last || is_open || !self.forms.get(key).is_some_and(Form::is_filled_in) {
            return None;
        }
        let environment_id = key.0.as_str();
        let ask = focus::Attention { info, environment_id };
        store.group_of(project).map(|group| OpenAsk { ask, group })
    }

    fn has_news(&self) -> bool {
        self.forms.values().any(Form::has_news)
    }

    /// Reads the form of the shown item the first time.
    fn follow(&mut self, store: &Store) {
        self.forms.values_mut().for_each(Form::take);
        if *store.page() != Page::Attention {
            // One that was closed while they were away is not told yet, and stays for when they are back.
            if std::mem::take(&mut self.is_told) {
                self.last = None;
            }
            self.from = store.group().map(|group| group.key.clone());
            return;
        }
        self.is_told = self.kept(store).is_some();
        if self.is_told {
            return;
        }
        let open = store.waiting();
        // Opened from a project, the page begins with an item of that one.
        if let Some(from) = self.from.take() {
            let own: Vec<Waiting> = open.iter().filter(|each| each.group().key == from).copied().collect();
            let own = chosen(&own, self.selected.as_ref()).map(waiting_key);
            self.selected = own.or(self.selected.take());
        }
        self.forms
            .retain(|key, _| open.iter().any(|each| waiting_key(each) == *key));
        let Some(shown) = chosen(&open, self.selected.as_ref()) else {
            return;
        };
        let key = waiting_key(shown);
        let Waiting::Item(ask) = shown else {
            self.selected = Some(key);
            return;
        };
        if ask.ask.info.ui.is_some() && answering(store, ask).is_some() && !self.forms.contains_key(&key) {
            let form = Form::read(store, &key, ask.ask.info.project_id.as_str());
            self.forms.insert(key.clone(), form);
        }
        self.last = Some((ask.group.key.clone(), ask.ask.info.clone()));
        // It stays when a newer one comes before it: the person may be filling in its form.
        self.selected = Some(key);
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

fn key_of(ask: &OpenAsk) -> AskKey {
    ask_key(ask.ask.environment_id, ask.ask.info)
}

/// An agent goes by its session, whose id is never that of an item.
fn waiting_key(waiting: &Waiting) -> AskKey {
    match waiting {
        Waiting::Item(ask) => key_of(ask),
        Waiting::Agent { session, .. } => (session.environment_id().into(), session.id().into()),
    }
}

/// The selected one, else the first of the list.
fn chosen<'o, 'g, 's>(open: &'o [Waiting<'g, 's>], selected: Option<&AskKey>) -> Option<&'o Waiting<'g, 's>> {
    let selected = open.iter().find(|each| Some(&waiting_key(each)) == selected);
    selected.or(open.first())
}

fn answer_key(id: &str) -> String {
    format!("attention-answer-{id}")
}

/// Where the shown item is answered.
pub(crate) fn answers(app: &App) -> Vec<String> {
    let shown = app[&ATTENTION].selected.iter();
    shown.map(|ask| answer_key(&ask.1)).collect()
}

/// The session that asks, on a machine that answers. A form answers its session: with none to send the answer to,
/// vibestd refuses it, so none is offered.
fn answering<'g>(store: &Store, ask: &OpenAsk<'g, '_>) -> Option<&'g Session> {
    let on = ask.ask.environment_id;
    asker(ask.group, ask.ask.info, on).filter(|_| !is_disconnected(&store.snapshot().state, on))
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

/// Shows an item on the page.
pub fn show_ask(app: &mut App, ask: AskKey) {
    app[&STORE].open(Page::Attention);
    app[&ATTENTION].select(ask);
}

/// Goes to what needs the person next, over all projects.
pub(crate) fn next(app: &mut App, tx: &mut Tx) {
    let selected = app[&ATTENTION].selected.clone();
    match app[&STORE].go_to_next_needed(selected.as_ref()) {
        Next::Session => {}
        Next::Ask(ask) => app[&ATTENTION].select(ask),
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
    let version = app.version(&STORE);
    if app[&ATTENTION].followed != Some(version) || app[&ATTENTION].has_news() {
        let mut page = std::mem::take(&mut app[&ATTENTION]);
        page.followed = Some(version);
        page.follow(&app[&STORE]);
        app[&ATTENTION] = page;
        has_changed = true;
    }
    if *app[&STORE].page() == Page::Attention && app[&STORE].has_unread_asked() {
        app[&STORE].read_asked();
    }
    has_changed
}

/// Two columns as high as the page, with a line between them: the open items, and the one that is shown.
pub(crate) fn view(app: &App, cx: &Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let open = store.waiting();
    let kept = app[&ATTENTION].kept(store).map(Waiting::Item);
    let shown = kept.as_ref();
    let shown = shown.or_else(|| chosen(&open, app[&ATTENTION].selected.as_ref()));
    let bar = match store.sidebar_open() {
        true => bar.pl(LIST_X + CARD_INSET_X),
        false => bar,
    };
    let title = text(TITLE).font(TEXT_BASE_SEMIBOLD).color(p.foreground).truncate();
    let unread = unread_lines(&store.snapshot().state, &List::Attention);
    let unread = unread.into_iter().map(|line| note(line, &p).wrap().w_full());
    let list = match shown.filter(|_| !open.is_empty()) {
        None => empty(app, &List::Attention, ("Nothing needs you right now.", ""), &p).px(CARD_INSET_X),
        Some(shown) => {
            let sections = ask_sections(&open);
            let sections = sections.iter().map(|section| section_of(app, section, shown, &k));
            col()
                .key("asks")
                .label(TITLE)
                .role("list")
                .focus_group()
                .focus_follows()
                .w_full()
                .gap(SECTION_GAP)
                .children(sections)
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
        .children(unread.map(|line| line.px(CARD_INSET_X)))
        .child(list)
        .scroll(ScrollSpec::default());
    let list = col()
        .key("attention-list-column")
        .h_full()
        .min_w(0.0)
        .child(bar.gap(PART_GAP).child(title))
        .child(k.scroll_bar(list));
    let list = match shown {
        None => list.grow(1.0).shrink(),
        Some(_) => list.w(LIST_WIDTH).border_sides([0.0, BORDER_LINE, 0.0, 0.0], p.border),
    };
    row()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(list)
        .children(shown.map(|shown| match shown {
            Waiting::Item(ask) => detail(app, cx, ask, kept.is_some(), &k),
            Waiting::Agent { session, .. } => agent_detail(app, cx, session, &k),
        }))
}

/// The items of one project under its name.
fn section_of(app: &App, section: &AskSection, shown: &Waiting, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let head = text(section.group.label.as_str())
        .font(TEXT_XS_MEDIUM)
        .color(p.muted_foreground)
        .truncate()
        .max_w_full();
    let rows = section.asks.iter();
    let rows = rows.map(|ask| list_row(app, ask, std::ptr::eq(*ask, shown), k));
    col()
        .key(format!("asks-{}", section.group.key))
        .w_full()
        .gap(ROW_GAP)
        .child(
            row()
                .w_full()
                .h(LIST_ROW_HEIGHT)
                .px(CARD_INSET_X)
                .center_y()
                .child(head),
        )
        .children(rows)
}

fn list_row(app: &App, waiting: &Waiting, is_on: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let state = &app[&STORE].snapshot().state;
    let key = waiting_key(waiting);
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
            let asked = asked_by_agent(app, session);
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
        .px(CARD_INSET_X)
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
        .on_press(move |app: &mut App| app[&ATTENTION].select(key.clone()))
}

/// The chosen item: its text, which scrolls, and the answer, which stays over the end of it. One that is kept is open no
/// more, and the session that asked can be gone.
fn detail(app: &App, cx: &Cx<App>, ask: &OpenAsk, is_kept: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    let id = info.attention_id.as_str();
    let tone = match is_disconnected(&store.snapshot().state, on) {
        true => p.dim,
        false => p.foreground,
    };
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
        let task = written(format!("attention-task-{id}"), task, &reading_look(k));
        part("Working on", task, &p)
    });
    let form = is_kept || (info.ui.is_some() && answering(store, ask).is_some());
    let form = form.then(|| form::view(app, &key_of(ask), info.project_id.as_str(), is_kept, k));
    let (words, answer, open) = match form.flatten() {
        Some((words, answer)) => (Some(words), answer, to_session(ask)),
        None => (None, Some(without_form(app, ask, k)), None),
    };
    let words = [Some(head), task, words].into_iter().flatten().collect();
    let open = open.map(|open| open.build(k).key(format!("attention-open-{id}")));
    column(cx, id, words, answer, open, k)
}

/// What an agent asks in its terminal.
fn asked_by_agent(app: &App, session: &Session) -> Asked {
    asked(session, app[&STORE].asked(&pane_of(session)))
}

/// The chosen agent: what it asks, and the way to it.
fn agent_detail(app: &App, cx: &Cx<App>, session: &Session, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let id = session.id();
    let asked = asked_by_agent(app, session);
    let line = asked.head.map_or(asked.line, Into::into);
    let (names_agent, facts, why, more) = (asked.names_agent, asked.facts, asked.why, asked.more);
    let head = col()
        .w_full()
        .gap(TEXT_GAP)
        .child(text(line).font(TEXT_XL_SEMIBOLD).color(p.foreground).wrap().w_full())
        .child(asked_by(
            app,
            Some(session),
            session.environment_id(),
            session.active_at(),
            names_agent,
            k,
        ));
    let more = more.map(|more| written(format!("attention-asked-{id}"), &more, &reading_look(k)));
    let why = why.map(|why| text(why).font(TEXT_SM).color(p.muted_foreground).truncate().w_full());
    // What would run, and right under it why and what else a yes allows.
    let facts = facts.into_iter();
    let facts = facts.map(|fact| text(fact).font(TEXT_SM).color(p.muted_foreground).wrap().w_full());
    let more = [more, why].into_iter().flatten().chain(facts).collect::<Vec<_>>();
    let more = (!more.is_empty()).then(|| col().w_full().gap(TEXT_GAP).children(more));
    let words = match focus::is_asking(session) {
        true => "Answer in the session.",
        false => "Go on in the session.",
    };
    let words = text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full();
    let words = words.px(INPUT_PADDING).py(INPUT_PADDING);
    let open = open_button(session).control_size(ControlSize::Regular).build(k);
    let open = open.key(format!("attention-answer-open-{id}"));
    let answer = floating(Some(words), vec![open], false, k);
    let words = [Some(head), more].into_iter().flatten().collect();
    column(cx, id, words, Some(answer), None, k)
}

/// The column of the chosen one: its text, the answer over the end of that, and a button in the first bar.
fn column(cx: &Cx<App>, id: &str, words: Vec<El>, answer: Option<El>, open: Option<El>, k: &Kit) -> El {
    let answer_key = answer_key(id);
    // The text goes on under the answer, and its end can be scrolled clear of it.
    let room = cx.layout_size(&answer_key);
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
        .child(bar().justify_end().children(open))
        .child(k.scroll_bar(words))
        .children(answer)
}

/// The issue an item is about. A click opens its page in its project.
fn issue_line(ask: &OpenAsk, issue: &IssueInfo, k: &Kit, p: &Palette) -> El {
    let (project, at) = (ask.group.key.clone(), IssueRef::of(ask.ask.environment_id, issue));
    let name = format!("I-{} {}", issue.number, issue.title);
    row()
        .key(format!("attention-issue-{}", ask.ask.info.attention_id.as_str()))
        .label(name.as_str())
        .self_start()
        .max_w_full()
        .pr(CARD_INSET_X)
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
            app[&STORE].open(Page::Project(project.clone()));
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

/// Leads to the session that asks, or to the project's own when none does.
fn to_session(ask: &OpenAsk) -> Option<Button> {
    let info = ask.ask.info;
    let session_id = info.session_id.as_ref().map(|id| id.as_str());
    let on = ask.ask.environment_id;
    let target = attention_target(ask.group, on, info.project_id.as_str(), session_id).session?;
    Some(open_button(target))
}

fn open_button(session: &Session) -> Button {
    let (on, session) = (session.environment_id().to_owned(), session.id().to_owned());
    let open = move |app: &mut App| app[&STORE].open_session(&on, &session);
    pill("Open session", false).on_press(open)
}

/// What to do with an item that has no form to answer.
fn without_form(app: &App, ask: &OpenAsk, k: &Kit) -> El {
    let info = ask.ask.info;
    let state = &app[&STORE].snapshot().state;
    let is_away = is_disconnected(state, ask.ask.environment_id);
    let words = match info.session_id {
        _ if is_away => {
            let machine = environment_place(state, ask.ask.environment_id).label;
            let machine = machine.unwrap_or_else(|| HERE.into());
            format!("{machine} is disconnected. Answer when it is back.")
        }
        Some(_) => "No form for this one. Answer in the session, in your own words.".into(),
        None => "No session asked this, so there is no one to answer. Resolve it when it is done.".into(),
    };
    let words = text(words)
        .font(TEXT_SM)
        .color(k.ext::<Palette>().muted_foreground)
        .wrap();
    let words = words.w_full().px(INPUT_PADDING).py(INPUT_PADDING);
    let open = to_session(ask).map(|open| {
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
        let first = el().grow(1.0).min_w(0.0).child(first);
        first.flex_basis(ANSWER_FIELD)
    });
    let buttons = row()
        .flex_wrap()
        .max_w_full()
        .justify_end()
        .center_y()
        .gap(INLINE_GAP)
        .py((COMPOSER_HEIGHT - BUTTON_SM_HEIGHT) / 2.0)
        .children(buttons.into_iter().map(|button| button.radius(BUTTON_ICON_XS_ROUNDED)));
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
