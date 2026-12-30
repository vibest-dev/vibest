//! Standalone per-slot file previews for the page Attention (front and right split), reusing `preview`'s rendering
//! body with independent Markdown source toggles and fresh disk reads whenever reopened.

use std::collections::HashMap;

use rune::{Cx, El, KeyEvent, Tx, row, text};
use rune_kit::{KitCx as _, SegmentedControl};
use vibest_client::preview::{Content, Preview};
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_state::comments::Place;
use vibest_state::panel_tabs::{PanelFile, file_name};
use vibest_ui::comments::CommentBox;
use vibest_ui::icons;
use vibest_ui::motion::at_once;
use vibest_ui::parts::{file_glyph, icon_button, segmented};
use vibest_ui::style::{
    BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_TOOLBAR, SPACING_0_5, SPACING_4, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::Arriving;

use crate::{MACHINE, comments, preview, web};

#[derive(Default)]
pub(crate) struct Standalone {
    /// The file Attention asked this slot to show, so periodic sync does not undo in-viewer link navigation.
    synced: Option<PanelFile>,
    wanted: Option<PanelFile>,
    pub preview: Preview,
    pub shown: preview::Shown,
    arriving: Option<Arriving>,
    pub md_source: bool,
    pub comments: CommentBox,
    pub places: HashMap<u64, Place>,
    pub data_version: u64,
}

impl Standalone {
    pub(crate) fn is_open(&self) -> bool {
        self.wanted.is_some()
    }
}

pub(crate) static SLOTS: Slot<[Standalone; 2]> = Slot::new();

/// Points standalone slot `slot` (0 = front, 1 = right) at `file`, or clears it on `None` so reopening reads fresh.
pub fn sync(app: &mut App, slot: usize, file: Option<PanelFile>) -> bool {
    let Some(current) = app[&SLOTS].get(slot) else {
        return false;
    };
    if current.synced == file {
        return false;
    }
    comments::flush_target(app, preview::Target::Slot(slot));
    let Some(file) = file else {
        app[&SLOTS][slot] = Standalone::default();
        return true;
    };
    let mut entry = Standalone {
        synced: Some(file.clone()),
        wanted: Some(file.clone()),
        data_version: 1,
        ..Standalone::default()
    };
    entry.preview.show(&app[&STORE], Some(&file));
    entry.preview.turn();
    entry.shown.follow_preview(&entry.preview, None);
    app[&SLOTS][slot] = entry;
    comments::sync_target(app, preview::Target::Slot(slot));
    true
}

/// Navigates an open Attention standalone viewer to another confined file while keeping Attention's synced anchor.
pub(crate) fn navigate(app: &mut App, slot: usize, file: PanelFile) {
    let Some(synced) = app[&SLOTS].get(slot).and_then(|entry| entry.synced.clone()) else {
        return;
    };
    comments::flush_target(app, preview::Target::Slot(slot));
    let mut entry = Standalone {
        synced: Some(synced),
        wanted: Some(file.clone()),
        data_version: 1,
        ..Standalone::default()
    };
    entry.preview.show(&app[&STORE], Some(&file));
    entry.preview.turn();
    entry.shown.follow_preview(&entry.preview, None);
    app[&SLOTS][slot] = entry;
    comments::sync_target(app, preview::Target::Slot(slot));
}

pub(crate) fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let mut changed = false;
    for slot in 0..2 {
        if app[&SLOTS][slot].wanted.is_none() {
            continue;
        }
        if app[&SLOTS][slot].preview.has_news() {
            let mut preview = std::mem::take(&mut app[&SLOTS][slot].preview);
            preview.poll();
            if preview.is_ready() {
                preview.turn();
            }
            let entry = &mut app[&SLOTS][slot];
            let is_behind = entry.shown.is_behind_preview(&preview);
            let arrived = match preview.content() {
                Content::Image(_) if is_behind => entry.arriving.take(),
                _ => None,
            };
            entry
                .shown
                .follow_preview(&preview, arrived.and_then(|arrived| arrived.image));
            entry.preview = preview;
            if is_behind {
                entry.data_version += 1;
                comments::sync_target(app, preview::Target::Slot(slot));
            }
            changed = true;
        }
        changed |= decode(app, slot);
        changed |= comments::poll_target(app, preview::Target::Slot(slot), tx);
    }
    changed
}

fn decode(app: &mut App, slot: usize) -> bool {
    let entry = &app[&SLOTS][slot];
    let Some(bytes) = entry.preview.undecoded().cloned() else {
        return false;
    };
    let started = entry.arriving.clone().filter(|arriving| arriving.is_of(&bytes));
    let arriving = started.unwrap_or_else(|| {
        let arriving = Arriving::new(app, bytes);
        app[&SLOTS][slot].arriving = Some(arriving.clone());
        arriving
    });
    if arriving.is_ready() {
        let mut preview = std::mem::take(&mut app[&SLOTS][slot].preview);
        preview.decoded();
        if preview.is_ready() {
            preview.turn();
        }
        let entry = &mut app[&SLOTS][slot];
        let arrived = entry.arriving.take();
        entry
            .shown
            .follow_preview(&preview, arrived.and_then(|arrived| arrived.image));
        entry.preview = preview;
    }
    arriving.is_ready()
}

pub fn view(app: &App, cx: &mut Cx<App>, slot: usize, is_right: bool, on_close: fn(&mut App)) -> El {
    let Some(entry) = app[&SLOTS].get(slot) else {
        return rune::col();
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let file = entry.preview.file().or(entry.wanted.as_ref());
    let path = file.map_or("", |file| file.path.as_str());
    let machine = file.and_then(|file| file.on.as_deref());
    let close = match is_right {
        false => icon_button(&icons::CHEVRON_LEFT, "Back to list", false)
            .on_press(on_close)
            .build(&k)
            .key("attention-ev-back"),
        true => icon_button(&icons::X, "Close split", false)
            .on_press(on_close)
            .build(&k)
            .key("attention-ev-close-right"),
    };
    let title = row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .pl(SPACING_0_5)
        .gap(INLINE_GAP)
        .center_y()
        .child(file_glyph(path, &p))
        .child(text(file_name(path)).font(TEXT_SM).color(p.foreground).truncate());
    let target = preview::Target::Slot(slot);
    let is_document =
        matches!(entry.preview.content(), Content::Text { document: Some(_), .. }) || web::has_page(app, target);
    let modes = SegmentedControl::new(&["Preview", "Source"], Some(usize::from(entry.md_source)))
        .key(format!("hub-file-md-{slot}"))
        .segment_key(0, format!("hub-file-md-{slot}-Preview"))
        .segment_key(1, format!("hub-file-md-{slot}-Source"))
        .label("View")
        .fit()
        .on_pick(move |app: &mut App, at, _| app[&SLOTS][slot].md_source = at == 1);
    let toolbar = row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .pl(SPACING_4)
        .pr(EDGE)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .child(close)
        .child(title)
        .children(machine.map(|machine| {
            text(machine)
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .truncate()
                .max_w(MACHINE)
        }))
        .children(web::button(app, target, &k))
        .children(is_document.then(|| segmented(modes, &k)));
    let body = preview::view_target(app, target, cx, &k, &p);
    at_once(
        rune::col()
            .key(format!("hub-file-{slot}"))
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .on_key(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| web::on_key(app, target, event, tx))
            .child(toolbar)
            .child(body)
            .children(comments::bar_target(app, target, &k, &p)),
    )
}
