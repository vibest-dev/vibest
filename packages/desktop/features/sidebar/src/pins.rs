use rune::{El, ScrollSpec, col, row, text};
use rune_kit::Kit;
use std::rc::Rc;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::splits::Item;
use vibest_ui::split::{Moved, between};
use vibest_ui::style::{INLINE_GAP, INLINE_GAP_TIGHT, SIZE_ICON_SM, TEXT_XS, TEXT_XS_MEDIUM};
use vibest_ui::theme::Palette;

use super::{PAD, ROW, ROW_GAP, SIDE, name, projects::tile, rows};

const MOST_OF_THE_SIDEBAR: f32 = 0.45;

pub fn view(app: &App, k: &Rc<Kit>) -> Option<El> {
    let store = &app[&STORE];
    let items = store.pinned_items();
    if items.is_empty() {
        return None;
    }
    let p = k.ext::<Palette>();
    let heading = row()
        .w_full()
        .h(ROW)
        .px(SIDE + PAD)
        .center_y()
        .child(text("Pinned").font(TEXT_XS_MEDIUM).color(p.muted_foreground));
    Some(
        col()
            .key("sidebar-pinned")
            .label("Pinned")
            .w_full()
            .max_h_frac(MOST_OF_THE_SIDEBAR)
            .gap(ROW_GAP)
            .pb(INLINE_GAP - ROW_GAP)
            .scroll(ScrollSpec::default())
            .child(heading)
            .child(rows::pinned(store, items, k)),
    )
}

pub fn sortable(app: &App, line: El, id: String, item: &Item, p: &Palette) -> El {
    let (own, target) = (item.clone(), item.clone());
    between(
        app,
        line,
        id,
        p,
        move |app, moved: &Moved| matches!(moved, Moved::Item(item) if *item != own && app[&STORE].is_pinned(item)),
        move |app, moved, after| {
            if let Moved::Item(item) = moved {
                app[&STORE].place_pin(item, &target, after);
            }
        },
    )
}

pub fn owner(app: &App, group: &ProjectGroup, p: &Palette) -> El {
    row()
        .w_full()
        .center_y()
        .gap(INLINE_GAP_TIGHT)
        .child(tile(app, group, SIZE_ICON_SM))
        .child(name(&group.label, p).font(TEXT_XS).grow(1.))
}
