//! The page of a bot: its name, and under it the conversation, which nothing stands beside.

use rune::{Cx, El, col, el, row, text};
use rune_kit::KitCx as _;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::watch::{List, is_reading};
use vibest_ui::motion::at_once;
use vibest_ui::parts::empty_state;
use vibest_ui::style::{INLINE_GAP, SIZE_TILE_SM, TEXT_SM_MEDIUM};
use vibest_ui::theme::Palette;
use vibest_ui::tile::bot_face;

use crate::contents;
use crate::split::TERMINAL_INSET;

const ROOM: &str = "bot-room";

pub fn bot(app: &App, cx: &mut Cx<App>, first: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let page = col().w_full().h_full();
    let Some((pane, bot)) = store.bot_pane().and_then(|pane| Some((pane, store.bot(pane)?))) else {
        let state = &store.snapshot().state;
        let is_known =
            state.note.is_empty() && !is_reading(state, &List::Sessions) && !is_reading(state, &List::Earlier);
        let gone = is_known.then(|| empty_state("Not found", "This bot doesn't exist.", &p));
        return page.child(first).children(gone);
    };
    let name = text(bot.name.as_str())
        .font(TEXT_SM_MEDIUM)
        .color(p.foreground)
        .truncate();
    let title = row().grow(1.0).shrink().min_w(0.0).center_y().gap(INLINE_GAP);
    let title = title.child(bot_face(&bot.name, SIZE_TILE_SM)).child(name);
    let room = el().key(ROOM).w_full().grow(1.0).shrink().min_h(0.0);
    let inside = cx.layout_size(ROOM).map(|[width, height]| {
        let size = (width - 2.0 * TERMINAL_INSET, height - 2.0 * TERMINAL_INSET);
        let shown = contents(app, cx, pane, (size.0.max(0.0), size.1.max(0.0)));
        at_once(shown.key(format!("bot-{pane}"))).absolute(TERMINAL_INSET, TERMINAL_INSET)
    });
    page.child(first.child(at_once(title))).child(room.children(inside))
}
