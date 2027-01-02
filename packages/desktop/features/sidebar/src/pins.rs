use rune::{El, ScrollSpec, col, row, text};
use rune_kit::Kit;
use std::rc::Rc;
use vibest_client::store::sidebar::Row;
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_ui::parts::list_line;
use vibest_ui::style::{INLINE_GAP, PANE_GAP, SIZE_TILE_SM, TEXT_XS, TEXT_XS_MEDIUM};
use vibest_ui::theme::Palette;

use super::{PAD, ROW, ROW_GAP, name, projects::tile, rows};

const MOST_OF_THE_SIDEBAR: f32 = 0.45;

pub fn view(pinned: Vec<Row>, window: (f32, f32), k: &Rc<Kit>) -> Option<El> {
    if pinned.is_empty() {
        return None;
    }
    let p = k.ext::<Palette>();
    let heading = list_line()
        .h(ROW)
        .px(PAD)
        .child(text("Pinned").font(TEXT_XS_MEDIUM).color(p.muted_foreground));
    Some(
        col()
            .key("sidebar-pinned")
            .label("Pinned")
            .w_full()
            .px(PANE_GAP)
            .max_h_frac(MOST_OF_THE_SIDEBAR)
            .gap(ROW_GAP)
            .pb(INLINE_GAP - ROW_GAP)
            .scroll(ScrollSpec::default())
            .child(heading)
            .child(rows::pinned(pinned, window, k)),
    )
}

pub fn owner(app: &App, group: &ProjectGroup, k: &Kit, p: &Palette) -> El {
    row()
        .w_full()
        .center_y()
        .gap(INLINE_GAP)
        .child(tile(app, group, SIZE_TILE_SM, k.dark))
        .child(name(&group.label, p).font(TEXT_XS).color(p.muted_foreground).grow(1.))
}
