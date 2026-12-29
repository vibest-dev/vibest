//! The part of Attention that is about an agent which waits in its terminal: what it asks, and the card to answer it
//! with, shared by the page Attention and Overview.

use rune::{Cx, El, Tx, col, text};
use rune_kit::{ControlSize, Kit};
use vibest_client::store::{AskKey, STORE, Store};
use vibest_kernel::App;
use vibest_state::asked::{Asked, asked};
use vibest_state::focus;
use vibest_state::identity::RowId;
use vibest_state::model::Session;
use vibest_ui::prose::readable;
use vibest_ui::style::{INPUT_PADDING, SPACING_3, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XL_SEMIBOLD};
use vibest_ui::theme::Palette;

use super::item::{answer_bar, answer_key, asked_by, open_button, open_link};
use super::{ATTENTION, Known, TEXT_GAP, column};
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

pub(super) struct Parts {
    pub line: String,
    pub names_agent: bool,
    pub open: Option<El>,
    pub words: Vec<El>,
    pub answer: Option<El>,
}

/// The shared content of a waiting agent for both the page Attention and an unfolded card in Overview.
pub(super) fn parts(app: &App, cx: &Cx<App>, session: &Session, known: Option<&Known>, inline: bool, k: &Kit) -> Parts {
    let p = k.ext::<Palette>();
    let id = session.id();
    let pane = session.key();
    let asked = asked_by_agent(app, session);
    // The card says what would run or what is asked, and what a yes allows: each stands once.
    let asking = app[&ATTENTION].asking;
    let card = asking.and_then(|asking| (asking.view)(app, cx, &pane, !inline));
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
    let more = more.map(|more| prose(app, &format!("attention-asked-{id}"), &more, k));
    let why = why.map(|why| text(why).font(TEXT_SM).color(p.muted_foreground).truncate().w_full());
    // What would run, and right under it why and what else a yes allows.
    let facts = facts.into_iter();
    let facts = facts.map(|fact| text(fact).font(TEXT_SM).color(p.muted_foreground).wrap().w_full());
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
    // The card stands where the form of an item does, with the way to the session beside it.
    let is_below = card.is_none() && before.is_none();
    let open_key = format!("attention-answer-open-{id}");
    let open = match (is_below, inline) {
        (false, true) => open_link(&app[&STORE], session, open_key, &p),
        _ => open_button(&app[&STORE], session).map(|open| {
            let open = match is_below && !inline {
                true => open.control_size(ControlSize::Regular),
                false => open,
            };
            open.build(k).key(open_key)
        }),
    };
    let (open, answer) = if is_below {
        let words = match focus::is_asking(session) {
            true => "Answer in the session.",
            false => "Go on in the session.",
        };
        let words = text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full();
        let words = match inline {
            true => words,
            false => words.px(INPUT_PADDING).py(INPUT_PADDING),
        };
        (
            None,
            Some(answer_bar(
                Some(words),
                open.into_iter().collect(),
                false,
                None,
                inline,
                k,
            )),
        )
    } else {
        (open, None)
    };
    // Messages keep off it, as off the answer of an item.
    let card = card.map(|card| col().key(answer_key(id)).w_full().child(card));
    let words = [lost, more, card].into_iter().flatten().collect();
    Parts {
        line,
        names_agent,
        open,
        words,
        answer,
    }
}

/// The chosen agent on the page Attention: what it asks, the card to answer it with, and the way to it.
pub(super) fn view(app: &App, cx: &Cx<App>, session: &Session, known: Option<&Known>, k: &Kit) -> (Option<El>, El) {
    let p = k.ext::<Palette>();
    let id = session.id();
    let parts = parts(app, cx, session, known, false, k);
    let head = col()
        .w_full()
        .gap(TEXT_GAP)
        .child(
            text(parts.line)
                .font(TEXT_XL_SEMIBOLD)
                .color(p.foreground)
                .wrap()
                .w_full(),
        )
        .child(asked_by(
            app,
            Some(session),
            session.environment_id(),
            session.active_at(),
            parts.names_agent,
            None,
            k,
        ));
    let recovery = vibest_ui::recovery::recovery(session, app[&STORE].at_reset(session), k);
    let words = [Some(head), recovery]
        .into_iter()
        .flatten()
        .chain(parts.words)
        .collect();
    (parts.open, column(cx, id, words, parts.answer, k))
}

/// The body of an unfolded agent card in Overview (its title, quiet line and open link are in the card head).
pub(super) fn inline_body(id: &str, parts: Parts) -> El {
    let words = (!parts.words.is_empty()).then(|| readable(col().w_full().gap(SPACING_3).children(parts.words)));
    let answer = parts
        .answer
        .map(|answer| col().key(answer_key(id)).w_full().child(answer));
    col().w_full().gap(SPACING_3).children(words).children(answer)
}
