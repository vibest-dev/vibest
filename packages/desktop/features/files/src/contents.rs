//! The content results in the Files list. The search field keeps the keyboard while the arrows move between lines.

use rune::{El, ScrollSpec, col, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::content_search::Search;
use vibest_client::files_page::FilesPage;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::content_search::{Hit, Matches};
use vibest_state::panel_tabs::FileMark;
use vibest_ui::parts::file_glyph;
use vibest_ui::stories::{Story, show};
use vibest_ui::style::{BODY, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS, ROW_HEIGHT};
use vibest_ui::theme::Palette;

use crate::{PAGE, note};

pub const STORIES: &[Story] = &[("files-contents", |app| {
    show(app, |_, cx, _| {
        let k = cx.kit();
        let hits = Matches::read(
            "README.md\0\x37\0A deck of cards.\nsrc/main.rs\0\x35\0let deck = Deck::shuffled();\nsrc/main.rs\0\x37\0deck.deal(5);",
            "deck",
            false,
        );
        list(&hits, 1, &k, &k.ext::<Palette>())
    });
})];

pub const LIST: &str = "files-lines";

pub fn hits(page: &FilesPage) -> &[Hit] {
    match page.search.as_ref().and_then(Search::result) {
        Some(Ok(found)) => &found.hits,
        _ => &[],
    }
}

pub fn open(app: &mut App, at: usize) {
    let files = &mut app[&PAGE];
    let Some(folder) = files.page.folder() else { return };
    let Some(hit) = hits(&files.page).get(at) else { return };
    files.tree.chosen = at;
    let file = folder.root().file(&hit.path);
    let mark = FileMark::Hit(hit.clone());
    app[&STORE].open_file(file, Some(mark));
}

pub fn key(at: usize) -> String {
    format!("files-hit-{at}")
}

pub fn view(page: &FilesPage, chosen: usize, k: &Kit, p: &Palette) -> El {
    match page.search.as_ref().and_then(Search::result) {
        Some(Err(why)) => note(why, p),
        Some(Ok(found)) => list(found, chosen, k, p),
        None => note("Searching files…", p),
    }
}

fn list(found: &Matches, chosen: usize, k: &Kit, p: &Palette) -> El {
    let mut list = col()
        .key(LIST)
        .role("listbox")
        .label("Matching lines")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(INLINE_GAP_TIGHT)
        .scroll(ScrollSpec { stick_bottom: false });
    if found.more {
        let message = if found.hits.len() == vibest_state::content_search::LIMIT {
            "Showing the first 100 matches. Narrow your search to see fewer."
        } else {
            "Some matches aren’t shown. Narrow your search."
        };
        list = list.child(note(message, p));
    }
    let mut previous = None;
    for (at, hit) in found.hits.iter().enumerate() {
        let path = hit.path.as_str();
        if previous != Some(path) {
            previous = Some(path);
            list = list.child(
                row()
                    .w_full()
                    .center_y()
                    .gap(INLINE_GAP)
                    .px(CONTROL_INSET_X)
                    .h(ROW_HEIGHT)
                    .child(file_glyph(path, p))
                    .child(
                        text(path)
                            .font(BODY)
                            .color(p.foreground)
                            .truncate()
                            .shrink()
                            .min_w(0.0)
                            .help(path),
                    ),
            );
        }
        let item = row()
            .key(key(at))
            .role("option")
            .label(format!("{path}:{} {}", hit.line, hit.snippet))
            .w_full()
            .h(ROW_HEIGHT)
            .gap(INLINE_GAP)
            .px(CONTROL_INSET_X)
            .center_y()
            .radius(RADIUS)
            .hover_fill(p.hover)
            .focus_selected(at == chosen)
            .child(text(hit.line.to_string()).color(p.dim).font(META))
            .child(
                text(hit.snippet.as_str())
                    .color(p.foreground)
                    .font(META)
                    .truncate()
                    .shrink()
                    .min_w(0.0),
            )
            .help(hit.snippet.as_str())
            .on_press(move |app: &mut App| open(app, at));
        list = list.child(if at == chosen {
            item.fill(p.hover).outline(1.0, -1.0, p.accent)
        } else {
            item
        });
    }
    if !found.more && found.hits.is_empty() {
        list = list.child(note("No matching lines", p));
    }
    k.scroll_bar(list)
}
