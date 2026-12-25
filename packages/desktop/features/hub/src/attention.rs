//! From the present client, apps/vibest-desktop/crates/app/src/ui/hub/attention.rs and needs.rs at aa0908a79; changed:
//! Rune's elements, and what is read and sent are jobs that a tick takes the answers of.
//!
//! The Attention page: the open items by project on the left, and the selected one on the right with its issue, the
//! session that asks and the answer.

use std::collections::HashMap;

use rune::{Color, El, TextStyle, Tx, col, row, spacer, text};
use rune_kit::Kit;
use vibest_api::types::{AttentionResolveInput, AttentionResolvePage};
use vibest_api::{Error, Target};
use vibest_client::live::now;
use vibest_client::model::{AskSection, ask_sections, asker, issue_line};
use vibest_client::store::{AskKey, Next, Page, STORE, Store, ask_key};
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::attention::{attention_target, one_line};
use vibest_state::automations::ago;
use vibest_state::focus::OpenAsk;
use vibest_state::model::{Session, environment_place, is_disconnected, millis};
use vibest_state::watch::List;
use vibest_ui::apps::harness_label;
use vibest_ui::parts::{icon_button, pill, raised};
use vibest_ui::style::{BODY, CARD_INSET_X, INLINE_GAP, META, RADIUS, SECTION};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages, motion};

use crate::form::{self, Form};
use crate::last_reply::LastReply;
use crate::{PART_GAP, empty, heading, line, list_and_detail, page, part, prose, scrolled, sheet, tile};

#[cfg(test)]
mod tests;

/// The last message scrolls past this height.
const REPLY_MAX: f32 = 240.0;
const ROW_GAP: f32 = 2.0;
const ROW_PAD: f32 = 8.0;
const HEAD_PAD: f32 = 4.0;
/// The chosen item's own words, a little larger than a text.
const SUMMARY: TextStyle = TextStyle::new(15.0, 400.0).lh(22.0);

const TITLE: &str = "Attention";
const ABOUT: &str = "Decisions, reviews and blockers your agents are waiting on, in every project.";

pub(crate) static ATTENTION: Slot<Attention> = Slot::new();

#[derive(Default)]
pub(crate) struct Attention {
    /// The item last shown, picked or not.
    selected: Option<AskKey>,
    /// The project the person comes from, until an item is chosen on the page.
    from: Option<String>,
    sent: Vec<Sent>,
    pub forms: HashMap<AskKey, Form>,
    /// The last reply of the session the selected item asks from.
    reply: LastReply,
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
    /// works on and said last is left out.
    fn has_form(&self, store: &Store, ask: &OpenAsk) -> bool {
        let form = self.forms.get(&key_of(ask));
        ask.ask.info.ui.is_some() && answering(store, ask).is_some() && form.is_none_or(Form::is_there)
    }

    fn has_news(&self) -> bool {
        self.reply.has_news() || self.forms.values().any(Form::has_news)
    }

    /// Reads what the shown item needs: its form the first time, or without one the last reply of the session that asks.
    fn follow(&mut self, store: &Store) {
        self.forms.values_mut().for_each(Form::take);
        self.reply.take();
        if *store.page() != Page::Attention {
            self.from = store.group().map(|group| group.key.clone());
            return;
        }
        let open = store.open_asks();
        // Opened from a project, the page begins with an item of that one.
        if let Some(from) = self.from.take() {
            let own: Vec<OpenAsk> = open.iter().filter(|ask| ask.group.key == from).copied().collect();
            let own = chosen(&own, self.selected.as_ref()).map(key_of);
            self.selected = own.or(self.selected.take());
        }
        self.forms.retain(|key, _| open.iter().any(|ask| key_of(ask) == *key));
        let Some(ask) = chosen(&open, self.selected.as_ref()) else {
            return;
        };
        let key = key_of(ask);
        if let Some(session) = answering(store, ask) {
            if ask.ask.info.ui.is_some() && !self.forms.contains_key(&key) {
                let form = Form::read(store, &key, ask.ask.info.project_id.as_str());
                self.forms.insert(key.clone(), form);
            }
            if !self.has_form(store, ask) {
                self.reply.follow(session, store);
            }
        }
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

/// The selected item, else the first of the list.
fn chosen<'o, 'g, 's>(open: &'o [OpenAsk<'g, 's>], selected: Option<&AskKey>) -> Option<&'o OpenAsk<'g, 's>> {
    let selected = open.iter().find(|ask| Some(&key_of(ask)) == selected);
    selected.or_else(|| ask_sections(open).first()?.asks.first().copied())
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
            Some(Ok(_)) => app[&STORE].answered(ask),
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
    has_changed
}

pub(crate) fn view(app: &App, k: &Kit, bar: El) -> El {
    let store = &app[&STORE];
    let open = store.open_asks();
    let body = match chosen(&open, app[&ATTENTION].selected.as_ref()) {
        None => empty(
            app,
            &List::Attention,
            "Nothing needs you right now.",
            &k.ext::<Palette>(),
        ),
        Some(shown) => {
            let sections = ask_sections(&open);
            let list = sections.iter().map(|section| section_of(app, section, shown, k));
            list_and_detail("attention", list.collect(), Some(detail(app, shown, k)), k)
        }
    };
    page(app, bar, (TITLE, ABOUT), &List::Attention, body, k)
}

/// The items of one project under its name.
fn section_of(app: &App, section: &AskSection, shown: &OpenAsk, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let small = |words: &str| text(words).font(META).color(p.dim);
    let machine = section.group.machine.as_deref();
    let head = row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .px(HEAD_PAD)
        .pb(HEAD_PAD)
        .child(tile(app, section.group))
        .child(
            text(section.group.label.as_str())
                .font(SECTION)
                .color(p.muted)
                .truncate(),
        )
        .children(machine.map(|machine| small(machine).truncate()))
        .child(spacer())
        .child(small(&section.asks.len().to_string()));
    let rows = section.asks.iter();
    let rows = rows.map(|ask| list_row(app, ask, std::ptr::eq(*ask, shown), k));
    col()
        .key(format!("asks-{}", section.group.key))
        .w_full()
        .gap(ROW_GAP)
        .child(head)
        .children(rows)
}

fn list_row(app: &App, ask: &OpenAsk, is_on: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let state = &app[&STORE].snapshot().state;
    let (info, on) = (ask.ask.info, ask.ask.environment_id);
    let key = key_of(ask);
    let is_away = is_disconnected(state, on);
    let facts = [
        is_away.then(|| "disconnected".into()),
        info.ui.is_some().then(|| "Form".into()),
        Some(ago(millis(&info.updated_at) as i64, now())),
        environment_place(state, on).label,
    ];
    let facts: Vec<String> = facts.into_iter().flatten().collect();
    let tone = if is_away { p.dim } else { p.foreground };
    let words = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(ROW_GAP)
        .child(
            text(one_line(&info.summary))
                .font(BODY)
                .color(tone)
                .max_lines(2)
                .w_full(),
        )
        .child(text(facts.join(" · ")).font(META).color(p.dim).truncate());
    let resolves = !is_away && !sending(app, &key);
    let button = resolves.then(|| {
        let (key, project_id) = (key.clone(), info.project_id.to_string());
        icon_button(&icons::CHECK, "Resolve", false)
            .on_press(move |app: &mut App| resolve(app, &key, &project_id, None))
            .build(k)
            .key(format!("resolve-{}", info.attention_id.as_str()))
            .group_opacity(if is_on { 1.0 } else { 0.0 }, 1.0)
    });
    let row = row()
        .key(format!("ask-{}", key.1))
        .w_full()
        .items_start()
        .gap(INLINE_GAP)
        .px(CARD_INSET_X)
        .py(ROW_PAD)
        .hover_group()
        .transition(motion::fade())
        .child(words)
        .children(button);
    let row = match is_on {
        true => raised(row, &p),
        false => row.radius(RADIUS).border(1.0, Color::TRANSPARENT).hover_fill(p.hover),
    };
    row.focusable(true)
        .on_press(move |app: &mut App| app[&ATTENTION].select(key.clone()))
}

fn detail(app: &App, ask: &OpenAsk, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let (info, on, group) = (ask.ask.info, ask.ask.environment_id, ask.group);
    let id = info.attention_id.as_str();
    let is_away = is_disconnected(state, on);
    let machine = environment_place(state, on)
        .label
        .unwrap_or_else(|| "This machine".into());
    let age = ago(millis(&info.updated_at) as i64, now());
    let tone = if is_away { p.dim } else { p.foreground };
    let summary = text(info.summary.to_string()).font(SUMMARY).color(tone).wrap().w_full();
    let head = col()
        .w_full()
        .gap(INLINE_GAP)
        .child(heading(app, Some(group), &format!("{machine} · {age}"), &p))
        .child(summary);
    let issue = issue_line(store.snapshot(), info, on);
    let issue = issue.map(|issue| part("Issue", line(issue, &p).wrap().w_full(), &p));

    let session_id = info.session_id.as_ref().map(|id| id.as_str());
    let target = attention_target(group, on, info.project_id.as_str(), session_id).session;
    let open = target.map(|target| {
        let (on, session) = (target.environment_id().to_owned(), target.id().to_owned());
        pill("Open session", false)
            .on_press(move |app: &mut App| app[&STORE].open_session(&on, &session))
            .build(k)
            .key(format!("attention-open-{id}"))
    });
    // "Open session" sits with the session that asks, or with the answer when there is none.
    let asked_by = asker(group, info, on);
    let (by_asker, by_answer) = match asked_by {
        Some(_) => (open, None),
        None => (None, open),
    };
    let has_form = app[&ATTENTION].has_form(store, ask);
    let asked = asked_by.map(|session| asked(app, session, id, has_form, by_asker, k));

    let form = answering(store, ask).filter(|_| info.ui.is_some());
    let form = form.and_then(|_| form::view(app, &key_of(ask), info.project_id.as_str(), k));
    let has_label = form.is_none();
    let answer = form.unwrap_or_else(|| {
        let words = match info.session_id {
            _ if is_away => format!("{machine} is disconnected. Answer when it is back."),
            Some(_) => "No form for this one. Answer in the session, in your own words.".into(),
            None => "No session asked this, so there is no one to answer. Resolve it when it is done.".into(),
        };
        text(words).font(BODY).color(p.muted).wrap().w_full()
    });
    let answer = row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .child(col().grow(1.0).shrink().min_w(0.0).child(answer))
        .children(by_answer);
    sheet(&p)
        .child(head)
        .children(issue)
        .children(asked)
        .child(match has_label {
            true => part("Your answer", answer, &p),
            false => answer,
        })
}

/// Who asks, and without a form what it works on and what it said last.
fn asked(app: &App, session: &Session, id: &str, has_form: bool, open: Option<El>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let of = &session.session;
    let who = line(format!("{} · {}", harness_label(&of.harness), of.title), &p).truncate();
    let task = of.task.as_deref().filter(|task| !has_form && !task.trim().is_empty());
    let task = task.map(|task| part("Working on", prose(format!("attention-task-{id}"), task, k), &p));
    let reply = app[&ATTENTION].reply.text(session);
    let reply = reply.filter(|reply| !has_form && !reply.trim().is_empty());
    let reply = reply.map(|reply| {
        let said = scrolled(format!("attention-reply-{id}"), reply, REPLY_MAX, k);
        part("Last message", said, &p)
    });
    let open = open.map(|open| row().key("asked-open").w_full().justify_end().child(open));
    col()
        .key("asked")
        .w_full()
        .gap(PART_GAP)
        .child(part("Asked by", who, &p))
        .children(task)
        .children(reply)
        .children(open)
}
