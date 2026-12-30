//! Standalone file preview for Attention: reuses `preview`'s rendering body (Markdown, code, pictures, live HTML
//! pages) with fresh disk reads whenever reopened and bottom padding to clear the floating question card.

use std::collections::HashMap;

use rune::{Cx, El, Tx, col};
use rune_kit::KitCx as _;
use vibest_client::preview::{Content, Preview};
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_state::comments::Place;
use vibest_state::panel_tabs::{FileMark, PanelFile};
use vibest_ui::comments::CommentBox;
use vibest_ui::motion::at_once;
use vibest_ui::theme::Palette;
use vibest_ui::tile::Arriving;

use crate::{comments, preview};

#[derive(Default)]
pub(crate) struct Standalone {
    /// The file Attention asked this slot to show, so periodic sync does not undo in-viewer link navigation.
    synced: Option<(PanelFile, Option<FileMark>)>,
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

pub(crate) static SLOT: Slot<Standalone> = Slot::new();

/// Points Attention's standalone file viewer at `file`, or clears it on `None` so reopening reads fresh.
pub fn sync(app: &mut App, file: Option<(PanelFile, Option<FileMark>)>) -> bool {
    if app[&SLOT].synced == file {
        return false;
    }
    comments::flush_target(app, preview::Target::Slot);
    let Some((file, mark)) = file else {
        app[&SLOT] = Standalone::default();
        return true;
    };
    let as_source = mark.is_some()
        && (vibest_client::preview::is_markdown(&file.path) || vibest_client::preview::is_html(&file.path));
    let mut entry = Standalone {
        synced: Some((file.clone(), mark.clone())),
        wanted: Some(file.clone()),
        md_source: as_source,
        data_version: 1,
        ..Standalone::default()
    };
    entry.preview.show(&app[&STORE], Some(&file));
    entry.preview.turn();
    entry.shown.follow_preview(&entry.preview, None);
    if let Some(mark) = mark {
        entry.shown.mark(mark);
    }
    app[&SLOT] = entry;
    comments::sync_target(app, preview::Target::Slot);
    true
}

/// Navigates Attention's open standalone viewer to another confined file while keeping Attention's synced anchor.
pub(crate) fn navigate(app: &mut App, file: PanelFile) {
    let Some(synced) = app[&SLOT].synced.clone() else {
        return;
    };
    comments::flush_target(app, preview::Target::Slot);
    let mut entry = Standalone {
        synced: Some(synced),
        wanted: Some(file.clone()),
        data_version: 1,
        ..Standalone::default()
    };
    entry.preview.show(&app[&STORE], Some(&file));
    entry.preview.turn();
    entry.shown.follow_preview(&entry.preview, None);
    app[&SLOT] = entry;
    comments::sync_target(app, preview::Target::Slot);
}

pub(crate) fn poll(app: &mut App, tx: &mut Tx) -> bool {
    if app[&SLOT].wanted.is_none() {
        return false;
    }
    let mut changed = false;
    if app[&SLOT].preview.has_news() {
        let mut preview = std::mem::take(&mut app[&SLOT].preview);
        preview.poll();
        if preview.is_ready() {
            preview.turn();
        }
        let entry = &mut app[&SLOT];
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
            comments::sync_target(app, preview::Target::Slot);
        }
        changed = true;
    }
    changed |= decode(app);
    changed | comments::poll_target(app, preview::Target::Slot, tx)
}

fn decode(app: &mut App) -> bool {
    let entry = &app[&SLOT];
    let Some(bytes) = entry.preview.undecoded().cloned() else {
        return false;
    };
    let started = entry.arriving.clone().filter(|arriving| arriving.is_of(&bytes));
    let arriving = started.unwrap_or_else(|| {
        let arriving = Arriving::new(app, bytes);
        app[&SLOT].arriving = Some(arriving.clone());
        arriving
    });
    if arriving.is_ready() {
        let mut preview = std::mem::take(&mut app[&SLOT].preview);
        preview.decoded();
        if preview.is_ready() {
            preview.turn();
        }
        let entry = &mut app[&SLOT];
        let arrived = entry.arriving.take();
        entry
            .shown
            .follow_preview(&preview, arrived.and_then(|arrived| arrived.image));
        entry.preview = preview;
    }
    arriving.is_ready()
}

pub fn view(app: &App, cx: &mut Cx<App>, bottom_inset: f32) -> El {
    if app[&SLOT].wanted.is_none() {
        return col();
    }
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let target = preview::Target::Slot;
    let body = preview::view_target(app, target, true, cx, bottom_inset, &k, &p);
    at_once(
        col()
            .key("attention-file-view")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .child(body),
    )
}
