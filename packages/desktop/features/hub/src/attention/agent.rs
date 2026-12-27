//! The part of the page that is about an agent which waits in its terminal: what it asks, and the card to answer it
//! with.

use rune::{Cx, El, Tx, col, row, text};
use rune_kit::{ControlSize, Kit};
use vibest_client::store::{AskKey, Page, STORE, Store};
use vibest_kernel::App;
use vibest_state::agents::pane_of;
use vibest_state::asked::{Asked, asked};
use vibest_state::focus::{self, Waiting};
use vibest_state::model::Session;
use vibest_ui::style::{INLINE_GAP, INPUT_PADDING, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XL_SEMIBOLD, reading_look};
use vibest_ui::theme::Palette;

use super::{ATTENTION, Attention, TEXT_GAP, asked_by, column, floating, open_button, waiting_key};
use crate::written;

/// Of the column's height, what the card may take.
const CARD_HIGHEST: f32 = 0.7;

/// The agent that is shown, kept while the page shows it.
pub(super) struct Shown {
    pub key: AskKey,
    pub group: String,
    pub pane: String,
    /// What it asked, in one line: the headline once it waits no more.
    pub line: String,
}

impl Attention {
    /// The shown agent when what it asked was answered elsewhere while the person wrote their answer: the page keeps
    /// it, as an item.
    pub(super) fn kept_agent<'a>(&self, app: &'a App) -> Option<Waiting<'a, 'a>> {
        let shown = self
            .agent
            .as_ref()
            .filter(|shown| self.selected.as_ref() == Some(&shown.key))?;
        (self.asking?.lost)(app, &shown.pane)?;
        let store = &app[&STORE];
        if store.waiting().iter().any(|each| waiting_key(each) == shown.key) {
            return None;
        }
        let group = store.group_of(&shown.group)?;
        let mut sessions = group.sessions.iter();
        let session =
            sessions.find(|session| (session.environment_id(), session.id()) == (&*shown.key.0, &*shown.key.1))?;
        Some(Waiting::Agent { session, group })
    }
}

/// Has the card of the shown agent follow what it asks.
pub(super) fn follow_card(app: &mut App, tx: &mut Tx) {
    if *app[&STORE].page() != Page::Attention {
        return;
    }
    let shown = app[&ATTENTION].agent.as_ref().map(|shown| shown.pane.clone());
    if let Some((asking, pane)) = app[&ATTENTION].asking.zip(shown) {
        (asking.follow)(app, &pane, tx);
    }
}

/// What an agent asks in its terminal.
pub(super) fn asked_by_agent(app: &App, session: &Session) -> Asked {
    asked_by_agent_in(&app[&STORE], session)
}

pub(super) fn asked_by_agent_in(store: &Store, session: &Session) -> Asked {
    asked(session, store.asked(&pane_of(session)))
}

/// The chosen agent: what it asks, the card to answer it with, and the way to it.
pub(super) fn view(app: &App, cx: &Cx<App>, session: &Session, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let id = session.id();
    let pane = pane_of(session);
    let asked = asked_by_agent(app, session);
    // The card says what would run or what is asked, and what a yes allows: each stands once.
    let asking = app[&ATTENTION].asking;
    let card = asking.and_then(|asking| (asking.view)(app, cx, &pane));
    let is_question = app[&STORE]
        .asked(&pane)
        .is_some_and(|ask| !ask.questions().is_empty() && ask.plan().is_none());
    let is_gone = !app[&STORE]
        .waiting()
        .iter()
        .any(|each| matches!(each, Waiting::Agent { session: other, .. } if pane_of(other) == pane));
    let shown = app[&ATTENTION].agent.as_ref().filter(|_| is_gone);
    let (line, names_agent) = match asked.head {
        _ if shown.is_some() => (shown.map(|shown| shown.line.clone()).unwrap_or_default(), false),
        _ if card.is_some() && is_question => (format!("{} asks", session.session.title), true),
        Some(head) => (head.into(), asked.names_agent),
        None => (asked.line, asked.names_agent),
    };
    let (facts, why, more) = match card {
        Some(_) => Default::default(),
        None => (asked.facts, asked.why, asked.more),
    };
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
    let lost = asking.and_then(|asking| (asking.lost)(app, &pane)).map(|lost| {
        let told = text("Closed elsewhere. Your answer was not sent.").font(TEXT_SM_MEDIUM);
        let lost = text(lost)
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .wrap()
            .w_full()
            .selectable(true);
        col()
            .w_full()
            .gap(TEXT_GAP)
            .child(told.color(p.foreground).wrap().w_full())
            .child(lost)
    });
    let open = open_button(session).control_size(ControlSize::Regular).build(k);
    let open = open.key(format!("attention-answer-open-{id}"));
    let answer = match card {
        Some(card) => {
            // It scrolls where it is higher than the column.
            let room = cx
                .layout_size("attention-detail-column")
                .map_or(f32::INFINITY, |size| size[1] * CARD_HIGHEST);
            col()
                .w_full()
                .max_h(room)
                .gap(INLINE_GAP)
                .child(card)
                .child(row().w_full().justify_end().child(open))
        }
        None if is_gone => row().w_full().justify_end().child(open),
        None => {
            let words = match focus::is_asking(session) {
                true => "Answer in the session.",
                false => "Go on in the session.",
            };
            let words = text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full();
            let words = words.px(INPUT_PADDING).py(INPUT_PADDING);
            floating(Some(words), vec![open], false, k)
        }
    };
    let words = [Some(head), lost, more].into_iter().flatten().collect();
    column(cx, id, words, Some(answer), None, k)
}
