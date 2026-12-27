//! The card of the page Attention: that of the conversation, with a field of its own for the person's words. It has its
//! own place, so that what is written there is not the message that waits in the conversation.

use rune::{Cx, El, Tx, col};
use rune_kit::{KitCx as _, TextArea};
use vibest_kernel::App;
use vibest_ui::style::{BORDER_LINE, COMPOSER_PADDING, COMPOSER_ROUNDED, SPACING_1};
use vibest_ui::theme::Palette;

use crate::field::{self, DRAFTS, MAX_ROWS};
use crate::request::{self, CARDS};

const PLACE: &str = "attention:";

fn place(pane: &str) -> String {
    format!("{PLACE}{pane}")
}

/// The pane of a place on the page Attention; None for a pane itself.
pub fn pane_at(place: &str) -> Option<&str> {
    place.strip_prefix(PLACE)
}

/// Keeps the card of what the agent in a pane asks, as the page Attention read it.
pub fn follow(app: &mut App, pane: &str, tx: &mut Tx) -> bool {
    request::follow(app, &place(pane), tx)
}

/// The words that were not sent, since what they answer was answered elsewhere.
pub fn lost<'a>(app: &'a App, pane: &str) -> Option<&'a str> {
    app[&CARDS].lost.get(&place(pane)).map(String::as_str)
}

/// Forgets them.
pub fn leave(app: &mut App, pane: &str) {
    app[&CARDS].lost.remove(&place(pane));
}

/// The card, with a field over its buttons where its answer takes words; None when nothing is read that the agent asks.
pub fn view(app: &App, cx: &Cx<App>, pane: &str) -> Option<El> {
    let place = place(pane);
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let words = request::takes_words(app, &place).map(|asks| {
        let fresh = Default::default();
        let draft = app[&DRAFTS].by_pane.get(&place).unwrap_or(&fresh);
        let [edits, changes, submits] = std::array::from_fn(|_| place.clone());
        let area = TextArea::new(&draft.edit)
            .label(asks)
            .placeholder(asks)
            .auto_grow(1, MAX_ROWS)
            .plain()
            .width(None)
            .on_edit(move |app: &mut App| &mut app[&DRAFTS].of(&edits).edit)
            .on_change(move |app: &mut App, _: &mut Tx| {
                app[&DRAFTS].of(&changes).changed();
                request::wrote(app, &changes);
            })
            .on_submit(move |app: &mut App, tx: &mut Tx| {
                // Enter in an empty field is no answer: it would stop the agent.
                if field::words(app, &submits).is_some() {
                    request::answer(app, &submits, tx);
                }
            })
            .build(&k)
            .key(field::name("field", &place));
        col()
            .w_full()
            .px(COMPOSER_PADDING)
            .py(SPACING_1)
            .radius(COMPOSER_ROUNDED)
            .border(BORDER_LINE, p.border)
            .fill(p.raised)
            .child(area)
    });
    Some(
        col()
            .w_full()
            .shrink()
            .min_h(0.0)
            .gap(INLINE_GAP)
            .child(card)
            .children(words),
    )
}
