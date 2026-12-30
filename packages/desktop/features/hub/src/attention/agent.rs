//! The part of Attention that is about an agent waiting in its terminal: what it asks, and the card to answer it with,
//! shared by the Attention page and a project's Overview.

use rune::{Cx, El, Tx, col, row, text};
use rune_kit::Kit;
use vibest_client::store::{AskKey, Page, STORE, Store};
use vibest_kernel::App;
use vibest_state::asked::{Asked, asked};
use vibest_state::focus;
use vibest_state::identity::RowId;
use vibest_state::model::Session;
use vibest_ui::parts::pill;
use vibest_ui::style::{SPACING_2, SPACING_3, SPACING_4, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS};
use vibest_ui::theme::Palette;

use super::ATTENTION;
use super::links::attention_markdown;
use super::state::{Known, Place};
use crate::form::{CLOSED, tells_closed};

/// Keeps the cards of shown agents following what they ask, and preserves unsent text when answered elsewhere.
pub(super) fn follow_cards(app: &mut App, tx: &mut Tx) {
    let Some(asking) = app[&ATTENTION].asking else { return };
    let agents: Vec<AskKey> = app[&ATTENTION]
        .known
        .iter()
        .filter(|(_, known)| known.is_agent())
        .map(|(key, _)| key.clone())
        .collect();
    for key in agents {
        let lost = (asking.follow)(app, &RowId::session(&key.0, &key.1), tx);
        if let Some(known) = app[&ATTENTION].known.get_mut(&key).filter(|_| lost.is_some()) {
            known.lost = lost;
        }
    }
}

pub(super) fn asked_by_agent(app: &App, session: &Session) -> Asked {
    asked_by_agent_in(&app[&STORE], session)
}

pub(super) fn asked_by_agent_in(store: &Store, session: &Session) -> Asked {
    asked(session, store.asked(&session.key()))
}

pub(super) fn can_open_session(store: &Store, session: &Session) -> bool {
    *store.page() == Page::Attention || store.shown_key() != Some(session.key())
}

pub(super) fn open_session_button(store: &Store, session: &Session, key: String, k: &Kit) -> Option<El> {
    if !can_open_session(store, session) {
        return None;
    }
    let (on, sid) = (session.environment_id().to_owned(), session.id().to_owned());
    Some(
        pill("Open session", false)
            .on_press(move |app: &mut App| app[&STORE].open_session(&on, &sid))
            .build(k)
            .key(key),
    )
}

/// Renders the body of a waiting coding agent (permission, plan, or question) inside the Attention question flow.
pub(super) fn body(app: &App, cx: &Cx<App>, place: &Place, session: &Session, known: Option<&Known>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let id = session.id();
    let key = (session.environment_id().to_owned(), id.to_owned());
    let pane = session.key();
    let asked = asked_by_agent(app, session);
    let card = app[&ATTENTION].asking.and_then(|asking| (asking.view)(app, cx, &pane));
    let before = known.and_then(Known::asked);
    let (facts, why, more) = match card {
        Some(_) => Default::default(),
        None => (asked.facts, asked.why, asked.more),
    };
    let more = more.map(|more| attention_markdown(app, &format!("attention-asked-{id}"), &more, false, place, &key, k));
    let why = why.map(|why| text(why).font(TEXT_XS).color(p.muted_foreground).truncate().w_full());
    let facts = facts
        .into_iter()
        .map(|fact| text(fact).font(TEXT_XS).color(p.muted_foreground).wrap().w_full());
    let details: Vec<El> = [more, why].into_iter().flatten().chain(facts).collect();
    let details = (!details.is_empty()).then(|| col().w_full().gap(SPACING_3).children(details));
    let lost = known.and_then(|known| known.lost.as_deref()).map(|lost| {
        let told = tells_closed(text(CLOSED), &key).font(TEXT_SM_MEDIUM);
        let lost = text(lost).font(TEXT_SM).color(p.muted_foreground).wrap().w_full();
        col()
            .w_full()
            .gap(SPACING_3)
            .child(told.color(p.foreground).wrap().w_full())
            .child(lost)
    });
    let fallback = (card.is_none() && before.is_none()).then(|| {
        let words = match focus::is_asking(session) {
            true => "Answer in the session.",
            false => "Go on in the session.",
        };
        let open = open_session_button(&app[&STORE], session, format!("attention-answer-open-{id}"), k);
        row()
            .w_full()
            .flex_wrap()
            .center_y()
            .gap(SPACING_2)
            .child(
                text(words)
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .wrap()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0),
            )
            .children(open)
    });
    let recovery = vibest_ui::recovery::recovery(session, app[&STORE].at_reset(session), k);
    let card_open = card
        .is_some()
        .then(|| open_session_button(&app[&STORE], session, format!("attention-answer-open-{id}"), k))
        .flatten()
        .map(|btn| row().w_full().child(btn));
    let card = card.map(|card| {
        col()
            .key(format!("attention-answer-{id}"))
            .w_full()
            .shrink()
            .min_h(0.0)
            .child(card)
    });
    col()
        .w_full()
        .gap(SPACING_4)
        .children(recovery)
        .children(lost)
        .children(details)
        .children(card)
        .children(card_open)
        .children(fallback)
}
