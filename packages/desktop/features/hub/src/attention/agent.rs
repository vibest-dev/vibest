//! The part of the page that is about an agent which waits in its terminal: what it asks, and the card to answer it
//! with.

use rune::{Cx, El, Tx, col, text};
use rune_kit::{ControlSize, Kit};
use vibest_client::store::{AskKey, STORE, Store};
use vibest_kernel::App;
use vibest_state::asked::{Asked, asked};
use vibest_state::focus;
use vibest_state::identity::RowId;
use vibest_state::model::Session;
use vibest_ui::style::{INPUT_PADDING, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS};
use vibest_ui::theme::Palette;

use super::{ATTENTION, Known, TEXT_GAP, answer_key, asked_by, column, floating, open_button};
use crate::form::{CLOSED, tells_closed};
use crate::prose;

/// Has the cards of the agents that were shown follow what they ask, and keeps what was written for a question that was
/// answered elsewhere.
pub(super) fn follow_cards(app: &mut App, tx: &mut Tx) {
    let Some(asking) = app[&ATTENTION].asking else { return };
    let agents = app[&ATTENTION].known.iter().filter(|(_, known)| known.is_agent());
    let agents: Vec<AskKey> = agents.map(|(key, _)| key.clone()).collect();
    for key in agents {
        let lost = (asking.follow)(app, &RowId::session(&key.0, &key.1), tx);
        let known = app[&ATTENTION].known.get_mut(&key).filter(|_| lost.is_some());
        if let Some(known) = known {
            known.lost = lost;
        }
    }
}

/// What an agent asks in its terminal.
pub(super) fn asked_by_agent(app: &App, session: &Session) -> Asked {
    asked_by_agent_in(&app[&STORE], session)
}

pub(super) fn asked_by_agent_in(store: &Store, session: &Session) -> Asked {
    asked(session, store.asked(&session.key()))
}

/// The chosen agent: what it asks, the card to answer it with, and the way to it.
pub(super) fn view(app: &App, cx: &Cx<App>, session: &Session, known: Option<&Known>, top: El, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let id = session.id();
    let pane = session.key();
    let asked = asked_by_agent(app, session);
    // The card says what would run or what is asked, and what a yes allows: each stands once.
    let asking = app[&ATTENTION].asking;
    let card = asking.and_then(|asking| (asking.view)(app, cx, &pane));
    let is_question = app[&STORE]
        .asked(&pane)
        .is_some_and(|ask| !ask.questions().is_empty() && ask.plan().is_none());
    let before = known.and_then(Known::asked);
    let (line, names_agent) = match (before, asked.head) {
        (Some(line), _) => (line.into(), false),
        _ if card.is_some() && is_question => (format!("{} asks", session.session.title), true),
        (_, Some(head)) => (head.into(), asked.names_agent),
        (_, None) => (asked.line, asked.names_agent),
    };
    let (facts, why, more) = match card {
        Some(_) => Default::default(),
        None => (asked.facts, asked.why, asked.more),
    };
    let head = col()
        .w_full()
        .gap(TEXT_GAP)
        .child(text(line).font(TEXT_BASE_SEMIBOLD).color(p.foreground).wrap().w_full())
        .child(asked_by(
            app,
            Some(session),
            session.environment_id(),
            session.active_at(),
            names_agent,
            k,
        ));
    let more = more.map(|more| prose(app, &format!("attention-asked-{id}"), &more, k));
    let why = why.map(|why| text(why).font(TEXT_XS).color(p.muted_foreground).truncate().w_full());
    // What would run, and right under it why and what else a yes allows.
    let facts = facts.into_iter();
    let facts = facts.map(|fact| text(fact).font(TEXT_XS).color(p.muted_foreground).wrap().w_full());
    let more = [more, why].into_iter().flatten().chain(facts).collect::<Vec<_>>();
    let more = (!more.is_empty()).then(|| col().w_full().gap(TEXT_GAP).children(more));
    let lost = known.and_then(|known| known.lost.as_deref()).map(|lost| {
        let told = tells_closed(text(CLOSED), &(session.environment_id().into(), id.into()));
        let told = told.font(TEXT_SM_MEDIUM);
        let lost = text(lost).font(TEXT_SM).color(p.muted_foreground).wrap().w_full();
        col()
            .w_full()
            .gap(TEXT_GAP)
            .child(told.color(p.foreground).wrap().w_full())
            .child(lost)
    });
    // The card stands where the form of an item does, with the way to the session at the top right, as there.
    let is_below = card.is_none() && before.is_none();
    let open = open_button(&app[&STORE], session).map(|open| {
        let open = match is_below {
            true => open.control_size(ControlSize::Large),
            false => open,
        };
        open.build(k).key(format!("attention-answer-open-{id}"))
    });
    let (open, answer) = if is_below {
        let words = match focus::is_asking(session) {
            true => "Answer in the session.",
            false => "Go on in the session.",
        };
        let words = text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full();
        let words = words.px(INPUT_PADDING).py(INPUT_PADDING);
        (
            None,
            Some(floating(Some(words), open.into_iter().collect(), false, None, k)),
        )
    } else {
        (open, None)
    };
    // Messages keep off it, as off the answer of an item.
    let card = card.map(|card| col().key(answer_key(id)).w_full().child(card));
    let words = [Some(head), lost, more, card].into_iter().flatten().collect();
    column(cx, id, words, answer, top.children(open), k)
}
