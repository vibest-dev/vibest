//! The bar over the open file that finds words in it. The present client has it from the editor of its kit; Rune's kit has
//! the search and the text field, not the bar.

use std::cell::{Cell, Ref, RefCell};
use std::ops::Range;

use rune::{El, Key, KeyEvent, TextEdit, TextHighlight, Tx, row, text};
use rune_kit::markdown::{Highlight, Rendered};
use rune_kit::search::Fold;
use rune_kit::{Kit, Markdown, TextInput};
use vibest_client::preview::Content;
use vibest_kernel::App;
use vibest_ui::icons;
use vibest_ui::markdown_files::DocumentSearch;
use vibest_ui::parts::inline_icon_button;
use vibest_ui::style::{BORDER_LINE, CONTROL_INSET_X, INLINE_GAP_TIGHT, SIZE_TOOLBAR, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::{PAGE, PageId, preview};

const FIELD: &str = "file-find";

#[derive(Clone, Default)]
struct CachedSearch {
    as_code: bool,
    source: (u64, u64),
    query: String,
    doc: DocumentSearch,
    code: Vec<Range<usize>>,
    markdown: Vec<Vec<Range<usize>>>,
}

#[derive(Clone, Default)]
pub struct Find {
    pub is_open: bool,
    words: TextEdit,
    /// The match the page stands at.
    at: Cell<usize>,
    cache: RefCell<CachedSearch>,
}

impl Find {
    pub fn count(&self, is_code: bool) -> usize {
        let cache = self.cache.borrow();
        if is_code {
            cache.code.len()
        } else {
            cache.markdown.len()
        }
    }

    pub fn active(&self) -> usize {
        self.at.get()
    }

    pub fn rendered(&self) -> Ref<'_, Rendered> {
        Ref::map(self.cache.borrow(), |cache| cache.doc.rendered())
    }

    /// Keeps code-view matches aligned with the currently shown code text and version.
    pub fn sync_code(&self, version: u64, text: &str) {
        let mut cache = self.cache.borrow_mut();
        if !self.is_open {
            clear_matches(&mut cache, &self.at);
            return;
        }
        let source = (version, 0);
        if cache.as_code && cache.source == source && cache.query == self.words.text {
            return;
        }
        cache.as_code = true;
        cache.source = source;
        cache.query.clone_from(&self.words.text);
        cache.markdown.clear();
        cache.code = if self.words.text.is_empty() {
            vec![]
        } else {
            Fold::default().find(text, &self.words.text)
        };
        self.at.set(self.at.get().min(cache.code.len().saturating_sub(1)));
    }

    /// Configures a drawn Markdown builder while keeping the prepared `DocumentSearch` index and active matches aligned
    /// with the current document text and loaded/missing picture state.
    pub fn prepare_markdown(&self, document: &str, attach: impl FnOnce(&mut DocumentSearch) -> Markdown) -> Markdown {
        let mut cache = self.cache.borrow_mut();
        let drawn = attach(&mut cache.doc);
        if !self.is_open {
            clear_matches(&mut cache, &self.at);
            return drawn;
        }
        rescan_cached(&mut cache, &self.at, document, &self.words.text);
        drawn
    }

    /// Re-runs the query against the already-prepared `DocumentSearch` index (used while typing without re-parsing).
    pub fn rescan_markdown(&self, document: &str) {
        let mut cache = self.cache.borrow_mut();
        if !self.is_open {
            clear_matches(&mut cache, &self.at);
            return;
        }
        if cache.doc.signature() == (0, 0) {
            return;
        }
        rescan_cached(&mut cache, &self.at, document, &self.words.text);
    }

    pub fn code_highlights(&self, p: &Palette) -> Vec<TextHighlight> {
        let (this, other) = (p.link.alpha(0.5), p.link.alpha(0.2));
        let active = self.at.get();
        self.cache
            .borrow()
            .code
            .iter()
            .enumerate()
            .map(|(at, range)| TextHighlight::new(range.clone(), if at == active { this } else { other }))
            .collect()
    }

    pub fn markdown_highlights(&self, p: &Palette) -> Vec<(Vec<Range<usize>>, Highlight)> {
        let cache = self.cache.borrow();
        if cache.markdown.is_empty() {
            return vec![];
        }
        let other = Highlight::new().bg(p.link.alpha(0.2));
        let active = Highlight::current()
            .bg(p.link.alpha(0.5))
            .ring(p.link, BORDER_LINE)
            .key(preview::ACTIVE_MATCH);
        let current = self.at.get();
        cache
            .markdown
            .iter()
            .enumerate()
            .map(|(at, ranges)| {
                let look = if at == current { active.clone() } else { other.clone() };
                (ranges.clone(), look)
            })
            .collect()
    }

    fn code_start(&self, index: usize) -> Option<usize> {
        self.cache.borrow().code.get(index).map(|range| range.start)
    }
}

fn clear_matches(cache: &mut CachedSearch, at: &Cell<usize>) {
    cache.code.clear();
    cache.markdown.clear();
    cache.query.clear();
    at.set(0);
}

fn rescan_cached(cache: &mut CachedSearch, at: &Cell<usize>, document: &str, query: &str) {
    let source = cache.doc.signature();
    if !cache.as_code && cache.source == source && cache.query == query {
        return;
    }
    cache.as_code = false;
    cache.source = source;
    cache.query.clear();
    cache.query.push_str(query);
    cache.code.clear();
    cache.markdown = cache.doc.find(document, query);
    at.set(at.get().min(cache.markdown.len().saturating_sub(1)));
}

/// Gives the bar the keyboard.
pub fn open(app: &mut App, tx: &mut Tx) {
    let Some(id) = crate::focused(app) else { return };
    app[&PAGE][id].preview.find.is_open = true;
    tx.focus_when_shown_in(id.key("files"), FIELD, tx.by_keys());
}

fn sync_active(app: &App, id: PageId) {
    let files = &app[&PAGE][id];
    if preview::is_code(app, id) {
        files
            .preview
            .find
            .sync_code(files.preview.version(), &files.preview.code.text);
    } else if let Content::Text {
        document: Some(document),
        ..
    } = files.page.preview().content()
    {
        files.preview.find.rescan_markdown(document);
    }
}

fn close(app: &mut App, id: PageId) {
    let find = &mut app[&PAGE][id].preview.find;
    find.is_open = false;
    find.words = TextEdit::default();
    clear_matches(&mut find.cache.borrow_mut(), &find.at);
}

fn changed(app: &mut App, id: PageId, tx: &mut Tx) {
    app[&PAGE][id].preview.find.at.set(0);
    step(app, id, 0, tx);
}

/// Goes to the match this many further, around the end.
fn step(app: &mut App, id: PageId, by: isize, tx: &mut Tx) {
    sync_active(app, id);
    let is_code = preview::is_code(app, id);
    let shown = &mut app[&PAGE][id].preview;
    let count = shown.find.count(is_code) as isize;
    if count == 0 {
        return;
    }
    let next = (shown.find.at.get() as isize + by).rem_euclid(count) as usize;
    shown.find.at.set(next);
    if is_code {
        if let Some(start) = shown.find.code_start(next) {
            let line = shown.lines.byte_to_line(start);
            shown.go_to(line);
        }
    } else {
        tx.scroll_center_in_instant(shown.document_scroll(), preview::ACTIVE_MATCH);
    }
}

fn key(app: &mut App, id: PageId, event: &KeyEvent, tx: &mut Tx) -> bool {
    match event.key {
        Key::Escape => close(app, id),
        Key::Enter if event.mods.shift => step(app, id, -1, tx),
        _ => return false,
    }
    true
}

pub fn view(id: PageId, find: &Find, is_code: bool, k: &Kit, p: &Palette) -> El {
    let count = match (find.words.text.is_empty(), find.count(is_code)) {
        (true, _) => String::new(),
        (false, 0) => "No results".into(),
        (false, count) => format!("{} of {count}", find.active() + 1),
    };
    let field = TextInput::new(&find.words)
        .placeholder("Find")
        .label("Find in file")
        .leading_icon(&icons::SEARCH)
        .width(None)
        .on_edit(move |app: &mut App| &mut app[&PAGE][id].preview.find.words)
        .on_change(move |app: &mut App, tx: &mut Tx| changed(app, id, tx))
        .on_submit(move |app: &mut App, tx: &mut Tx| step(app, id, 1, tx))
        .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| key(app, id, event, tx))
        .build(k)
        .key(FIELD);
    let back = inline_icon_button(&icons::CHEVRON_LEFT, "Previous match", false)
        .on_press(move |app: &mut App, tx: &mut Tx| step(app, id, -1, tx));
    let on = inline_icon_button(&icons::CHEVRON_RIGHT, "Next match", false)
        .on_press(move |app: &mut App, tx: &mut Tx| step(app, id, 1, tx));
    let away = inline_icon_button(&icons::X, "Close", false).on_press(move |app: &mut App| close(app, id));
    row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .child(field.grow(1.0).shrink().min_w(0.0))
        .child(
            text(count)
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .key("file-find-count"),
        )
        .child(back.build(k).key("file-find-back"))
        .child(on.build(k).key("file-find-on"))
        .child(away.build(k).key("file-find-close"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn find_follows_view_switches_between_markdown_and_code() {
        let doc = "# The Deck\n\nA **deck** with [rules](https://example.com/deck-url) and `deck`.\n";
        let find = Find {
            is_open: true,
            words: TextEdit::new("deck"),
            at: Cell::new(5),
            cache: RefCell::default(),
        };
        let _ = find.prepare_markdown(doc, |search| {
            let md = Markdown::new(doc);
            *search = DocumentSearch::from_markdown(&md, vec![]);
            md
        });
        assert_eq!(find.count(false), 3);
        assert_eq!(find.active(), 2);

        // Switching to Source (e.g. via folder search hit) updates matches automatically without clearing the query.
        find.sync_code(1, doc);
        assert_eq!(find.count(true), 4);
        assert_eq!(find.active(), 2);

        // Switching back to Preview reuses the prepared DocumentSearch and updates matches again.
        find.rescan_markdown(doc);
        assert_eq!(find.count(false), 3);
        assert_eq!(find.active(), 2);
    }

    #[test]
    fn find_clears_when_closed_or_empty() {
        let doc = "First deck, second deck, third deck.";
        let mut find = Find {
            is_open: true,
            words: TextEdit::new("deck"),
            at: Cell::new(5),
            cache: RefCell::default(),
        };
        let _ = find.prepare_markdown(doc, |search| {
            let md = Markdown::new(doc);
            *search = DocumentSearch::from_markdown(&md, vec![]);
            md
        });
        assert_eq!(find.count(false), 3);
        assert_eq!(find.active(), 2);

        find.words = TextEdit::new("");
        find.rescan_markdown(doc);
        assert_eq!(find.count(false), 0);
        assert_eq!(find.active(), 0);

        find.words = TextEdit::new("deck");
        find.is_open = false;
        find.rescan_markdown(doc);
        assert_eq!(find.count(false), 0);
    }
}
