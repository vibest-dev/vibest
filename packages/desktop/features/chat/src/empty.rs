//! What a pane shows without a line of its conversation.

use rune::{Beat, El, LoopSpec, Sequence, col, el, row};
use rune_kit::Kit;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::identity::RowId;
use vibest_state::model::{HERE, environment_place};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::parts::empty_state;
use vibest_ui::style::{INLINE_GAP, RADIUS_XS, SIZE_ICON_SM, SIZE_TILE_LG};
use vibest_ui::theme::Palette;
use vibest_ui::tile::bot_face;

use crate::conversation::SIDE;

/// What a session without a message shows.
pub fn empty(app: &App, pane: &RowId, k: &Kit, p: &Palette) -> El {
    let page = col().w_full().h_full().center().gap(INLINE_GAP);
    if let Some(bot) = app[&STORE].bot(pane) {
        let words = empty_state(&bot.name, "Knows all your projects", p).h_fit();
        return page.child(bot_face(&bot.name, SIZE_TILE_LG)).child(words);
    }
    let Some(session) = app[&STORE].session_at(pane) else {
        return page;
    };
    let place = environment_place(&app[&STORE].snapshot().state, session.environment_id());
    let machine = place.label.unwrap_or_else(|| HERE.into());
    let place = format!("{} · {machine}", session.session.directory.as_str());
    page.child(tile(row_of(&session.session.harness), SIZE_TILE_LG, None, k))
        .child(empty_state(&session.session.title, &place, p).h_fit())
}

/// What stands in place of a conversation that is read for longer than a moment.
pub fn opening(column: f32, p: &Palette) -> El {
    const COMES: &[Beat] = &[
        Beat::new(0.0).opacity(0.0),
        Beat::new(0.2).opacity(0.0),
        Beat::new(0.32),
    ];
    let line = |share: f32| el().w(column * share).h(SIZE_ICON_SM).radius(RADIUS_XS).fill(p.accent);
    let lines = col().w(column).gap(INLINE_GAP).children([0.9, 0.7, 0.8].map(line));
    row()
        .key("chat-opening")
        .label("Opening the conversation")
        .w_full()
        .pt(SIDE)
        .justify_center()
        .looping(LoopSpec::sequence(Sequence::new(COMES)))
        .child(lines)
}
