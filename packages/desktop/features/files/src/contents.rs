//! The content results in the Files list. The search field keeps the keyboard while the arrows move between lines.

use rune::{El, ScrollSpec, Tx, col, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::content_search::Search;
use vibest_client::files_page::FilesPage;
use vibest_client::folder::Folder;
use vibest_kernel::App;
use vibest_state::content_search::{Hit, Matches};
use vibest_ui::parts::file_glyph;
use vibest_ui::stories::{Story, show};
use vibest_ui::style::{
    BORDER_FOCUS, EDGE, INLINE_GAP, LIST_ROW_HEIGHT, LIST_ROW_PADDING, LIST_ROW_ROUNDED, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::{PAGE, PageId, note, tree, unread};

pub const STORIES: &[Story] = &[("files-contents", |app| {
    show(app, |_, cx, _| {
        let k = cx.kit();
        let hits = Matches::read(
            "README.md\0\x37\0A deck of cards.\nsrc/main.rs\0\x35\0let deck = Deck::shuffled();\nsrc/main.rs\0\x37\0deck.deal(5);",
            "deck",
            false,
        );
        list(&hits, 1, &k, &k.ext::<Palette>(), |_, _, _| {})
    });
})];

pub const LIST: &str = "files-lines";

pub fn hits(page: &FilesPage) -> &[Hit] {
    match page.search.as_ref().and_then(Search::result) {
        Some(Ok(found)) => &found.hits,
        _ => &[],
    }
}

pub fn key(at: usize) -> String {
    format!("files-hit-{at}")
}

pub fn view(app: &App, id: PageId, folder: &Folder, k: &Kit, p: &Palette) -> El {
    let files = &app[&PAGE][id];
    match files.page.search.as_ref().and_then(Search::result) {
        Some(Err(why)) => unread(app, folder, why, p),
        Some(Ok(found)) => list(found, files.tree.chosen, k, p, move |app, at, tx| {
            tree::open_hit(app, id, at, tx)
        }),
        None => note("Searching files…", p),
    }
}

fn list(
    found: &Matches,
    chosen: usize,
    k: &Kit,
    p: &Palette,
    open: impl Fn(&mut App, usize, &mut Tx) + Copy + 'static,
) -> El {
    let mut list = col()
        .key(LIST)
        .role("listbox")
        .label("Matching lines")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(EDGE)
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
                    .px(LIST_ROW_PADDING)
                    .h(LIST_ROW_HEIGHT)
                    .child(file_glyph(path, p))
                    .child(
                        text(path)
                            .font(TEXT_SM)
                            .color(p.foreground)
                            .truncate()
                            .shrink()
                            .min_w(0.0)
                            .help(path),
                    ),
            );
        }
        let (found, rest) = hit.snippet.split_at(hit.end);
        let words = |words: &str| text(words).color(p.foreground).font(TEXT_XS);
        let item = row()
            .key(key(at))
            .role("option")
            .label(format!("{path}:{} {}", hit.line, hit.snippet))
            .w_full()
            .h(LIST_ROW_HEIGHT)
            .gap(INLINE_GAP)
            .px(LIST_ROW_PADDING)
            .center_y()
            .radius(LIST_ROW_ROUNDED)
            .hover_fill(p.accent)
            .focus_selected(at == chosen)
            .child(text(hit.line.to_string()).color(p.muted_foreground).font(TEXT_XS))
            // The words after the match take what is left, so the start is cut only when the match would be out of sight.
            .child(
                row()
                    .grow(1.0)
                    .min_w(0.0)
                    .child(words(found).truncate_head())
                    .children((!rest.is_empty()).then(|| words(rest).truncate().grow(1.0))),
            )
            .help(hit.snippet.as_str())
            .on_press(move |app: &mut App, tx: &mut Tx| open(app, at, tx));
        list = list.child(if at == chosen {
            item.outline(BORDER_FOCUS, -BORDER_FOCUS, p.ring)
        } else {
            item
        });
    }
    if !found.more && found.hits.is_empty() {
        list = list.child(note("No matching lines", p));
    }
    k.scroll_bar(list)
}
