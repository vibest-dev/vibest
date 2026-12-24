//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/page.rs at c1ba40413; changed: the card of
//! Rune's kit.
//!
//! The changed files of a pull request, while the pointer rests on its Changes.

use rune::{Cx, El, ScrollSpec, Tx, WakeKey, col, text};
use rune_kit::{HoverCard, KitCx as _, Placement};
use vibest_client::pulls_page::Section;
use vibest_kernel::App;
use vibest_state::pulls::shown_of;
use vibest_ui::style::{CARD_INSET_Y, CONTROL_INSET_X, META};
use vibest_ui::theme::Palette;

use crate::PULLS;
use crate::page::{cut, file, section_key};

/// How many seconds the pointer rests on Changes before the card opens, and may be on its way to the card.
const DELAY: f64 = 0.3;
const WAKE: WakeKey = WakeKey::new(0x7669_6265_7072_6673);
const WIDTH: f32 = 360.0;
const HEIGHT: f32 = 320.0;

#[derive(Default)]
pub struct Card {
    /// Whether the pointer is on Changes or on the card, and since when.
    is_over: bool,
    since: f64,
    is_open: bool,
}

pub fn hover(app: &mut App, is_over: bool, tx: &mut Tx) {
    let now = tx.clock();
    let card = &mut app[&PULLS].card;
    (card.is_over, card.since) = (is_over, now);
    tx.wake_at_key(WAKE, now + DELAY);
}

pub fn poll(app: &mut App, now: f64, _: &mut Tx) -> bool {
    let card = &app[&PULLS].card;
    let is_due = card.is_open != card.is_over && now + 1e-3 >= card.since + DELAY;
    if is_due {
        let card = &mut app[&PULLS].card;
        card.is_open = card.is_over;
    }
    is_due
}

pub fn view(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let pulls = &app[&PULLS];
    let detail = pulls.page.page().and_then(|page| page.detail.value.as_ref());
    let Some(detail) = detail.filter(|_| pulls.card.is_open) else {
        return;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let title = text("Changed Files").font(META).color(p.muted);
    let files = col()
        .key("pull-files-card")
        .w_full()
        .max_h(HEIGHT)
        .scroll(ScrollSpec { stick_bottom: false })
        .children(detail.files.iter().map(|each| file("pull-card-file", each, &p)));
    let more = shown_of(detail.files.len(), detail.file_count, "files");
    let body = col()
        .w_full()
        .child(col().px(CONTROL_INSET_X).py(CARD_INSET_Y).child(title))
        .child(files)
        .children(more.map(|more| cut(&more, &p)));
    HoverCard::new("pull-changed-files")
        .anchor_key(section_key(Section::Changes))
        .placement(Placement::BottomStart)
        .width(WIDTH)
        .open(true)
        .on_hover_tx(hover)
        .child(body)
        .build_overlay(&k, over);
}
