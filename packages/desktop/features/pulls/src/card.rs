//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/page.rs at c1ba40413; changed: the card of
//! Rune's kit.
//!
//! The changed files of a pull request, while the pointer rests on its Changes.

use rune::{Cx, El, ScrollSpec, col, text};
use rune_kit::{HoverCard, KitCx as _, Placement};
use vibest_client::pulls_page::Section;
use vibest_kernel::App;
use vibest_state::pulls::shown_of;
use vibest_ui::hover;
use vibest_ui::look::for_tooltip;
use vibest_ui::style::{CONTROL_INSET_X, SIZE_POPOVER, SPACING_1_5, TEXT_XS_MEDIUM};
use vibest_ui::theme::Palette;

use crate::page::{cut, file, section_key};
use crate::{PULLS, Target, standalone};

const HEIGHT: f32 = 320.0;

pub fn view(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(anchor) = hover::open(app) else {
        return;
    };
    let changes_key = section_key(Section::Changes);
    let target = app[&PULLS]
        .visible()
        .map(Target::Page)
        .chain(
            (0..2)
                .filter(|&s| app[&standalone::SLOTS][s].pull.is_some())
                .map(Target::Slot),
        )
        .find(|target| target.key(&changes_key) == anchor);
    let Some(target) = target else {
        return;
    };
    let pulls = target.pulls(app);
    let detail = pulls.page.page().and_then(|page| page.detail.value.as_ref());
    let Some(detail) = detail else {
        return;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let title = text("Changed Files").font(TEXT_XS_MEDIUM).color(p.muted_foreground);
    let files = col()
        .key("pull-files-card")
        .w_full()
        .max_h(HEIGHT)
        .scroll(ScrollSpec { stick_bottom: false })
        .children(detail.files.iter().map(|each| file("pull-card-file", each, &p)));
    let more = shown_of(detail.files.len(), detail.file_count, "files");
    let body = col()
        .w_full()
        .child(col().px(CONTROL_INSET_X).py(SPACING_1_5).child(title))
        .child(files)
        .children(more.map(|more| cut(&more, p.muted_foreground)));
    HoverCard::new("pull-changed-files")
        .anchor_key(anchor.to_owned())
        .placement(Placement::BottomStart)
        .width(SIZE_POPOVER)
        .open(true)
        .on_hover_tx(hover::content)
        .child(body)
        .build_overlay(&for_tooltip(&k), over);
}
