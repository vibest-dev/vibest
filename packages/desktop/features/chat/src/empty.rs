//! What a pane shows without a line of its conversation.

use rune::{Beat, El, LoopSpec, Sequence, Tx, col, el, row, text};
use rune_kit::Kit;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::identity::RowId;
use vibest_state::model::{HERE, environment_down, environment_place};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::parts::{empty_state, pill};
use vibest_ui::style::{
    CARD_ROUNDED, CHAT_BUBBLE_CORNER, CHAT_BUBBLE_ROUNDED, CHAT_MESSAGE_AVATAR, CHAT_MESSAGE_GAP, INLINE_GAP,
    RADIUS_XS, SIZE_ICON_SM, SIZE_TILE_LG, SPACING_1, SPACING_2, SPACING_3, SPACING_4, TEXT_XS, TEXT_XS_MEDIUM,
};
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

/// What stands in place of a conversation that could not be read.
pub fn unread(app: &App, pane: &RowId, why: &str, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    if store.bot(pane).is_none() {
        return empty_state("This conversation cannot be shown", why, p);
    }
    let again = (!store.is_cut_off(pane)).then(|| {
        let of = pane.clone();
        let again = pill("Try again", false).on_press(move |app: &mut App, _: &mut Tx| app[&STORE].refresh_chat(&of));
        again.build(k).key("chat-read-again")
    });
    let words = empty_state("Couldn't load the conversation", why, p).h_fit();
    let page = col().w_full().h_full().center().gap(SPACING_4);
    page.child(words).children(again)
}

/// That nothing gets to a bot now, over its field, as long as what was said before still stands there.
pub fn cut_off(app: &App, pane: &RowId, p: &Palette) -> Option<El> {
    let store = &app[&STORE];
    store.bot(pane)?;
    store.chat(pane).filter(|chat| chat.unread.is_none())?;
    let snapshot = store.snapshot();
    let note = Some(snapshot.note().to_owned()).filter(|note| !note.is_empty());
    let why = note.or_else(|| environment_down(&snapshot.state, pane.environment_id()))?;
    Some(away(&why, p))
}

pub fn away(why: &str, p: &Palette) -> El {
    let words = |words: &str| text(words).wrap_anywhere().w_full();
    let bar = col().key("chat-cut-off").role("status").label(why).w_full();
    bar.px(SPACING_3)
        .py(SPACING_2)
        .gap(SPACING_1)
        .radius(CARD_ROUNDED)
        .fill(p.accent)
        .child(words(why).font(TEXT_XS_MEDIUM).color(p.foreground))
        .child(
            words("What you write stays here.")
                .font(TEXT_XS)
                .color(p.muted_foreground),
        )
}

/// What stands in place of a conversation that is read for longer than a moment.
pub fn opening(column: f32, is_bot: bool, p: &Palette) -> El {
    const COMES: &[Beat] = &[
        Beat::new(0.0).opacity(0.0),
        Beat::new(0.2).opacity(0.0),
        Beat::new(0.32),
    ];
    let line = |share: f32| el().w(column * share).h(SIZE_ICON_SM).radius(RADIUS_XS).fill(p.accent);
    let lines = match is_bot {
        true => bubbles(column, p),
        false => col().w(column).gap(INLINE_GAP).children([0.9, 0.7, 0.8].map(line)),
    };
    row()
        .key("chat-opening")
        .label("Opening the conversation")
        .w_full()
        .pt(SIDE)
        .justify_center()
        .looping(LoopSpec::sequence(Sequence::new(COMES)))
        .child(lines)
}

/// The places of messages in the talk with a bot, as coss ui has them.
pub fn bubbles(column: f32, p: &Palette) -> El {
    let messages = [false, true, false, true].map(|own| bubble(own, p));
    col().w(column).gap(CHAT_MESSAGE_GAP).children(messages)
}

fn bubble(is_own: bool, p: &Palette) -> El {
    let part = |wide: f32, high: f32| el().size(wide, high).radius(RADIUS_XS).fill(p.accent);
    let [left, right] = match is_own {
        true => [CHAT_BUBBLE_ROUNDED, CHAT_BUBBLE_CORNER],
        false => [CHAT_BUBBLE_CORNER, CHAT_BUBBLE_ROUNDED],
    };
    let said = el()
        .size(224.0, 44.0)
        .corners([left, right, CHAT_BUBBLE_ROUNDED, CHAT_BUBBLE_ROUNDED])
        .fill(p.accent);
    let said = col().gap(SPACING_1).child(said).child(part(36.0, 8.0));
    if is_own {
        return row().w_full().justify_end().child(said.items_end());
    }
    let face = el()
        .size(CHAT_MESSAGE_AVATAR, CHAT_MESSAGE_AVATAR)
        .radius(CHAT_MESSAGE_AVATAR / 2.0)
        .fill(p.accent);
    let name = row()
        .pl(CHAT_MESSAGE_AVATAR + SPACING_2 + SPACING_1)
        .child(part(80.0, 12.0));
    let line = row().gap(SPACING_2).items_start().child(face).child(said);
    col().gap(SPACING_1).child(name).child(line)
}
