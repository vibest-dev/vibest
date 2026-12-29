//! The bar over the open file that finds words in it. The present client has it from the editor of its kit; Rune's kit has
//! the search and the text field, not the bar.

use std::ops::Range;

use rune::{El, Key, KeyEvent, TextEdit, Tx, row, text};
use rune_kit::markdown::{Case, Dialect, InputTransform, Rendered};
use rune_kit::search::Fold;
use rune_kit::{Kit, TextInput};
use vibest_kernel::App;
use vibest_ui::icons;
use vibest_ui::parts::icon_button;
use vibest_ui::style::{BORDER_LINE, CONTROL_INSET_X, INLINE_GAP_TIGHT, SIZE_TOOLBAR, TEXT_XS};
use vibest_ui::theme::Palette;
use vibest_ui::{markdown_files, reading};

use crate::{PAGE, PageId, preview};

const FIELD: &str = "file-find";

/// One match in a drawn Markdown document, with its raw source byte ranges and top-level block key.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DocumentMatch {
    pub ranges: Vec<Range<usize>>,
    pub block: Option<String>,
}

#[derive(Clone, Default)]
pub struct Find {
    pub is_open: bool,
    words: TextEdit,
    found: Vec<Range<usize>>,
    document: Vec<DocumentMatch>,
    /// The one the page stands at.
    at: usize,
}

impl Find {
    pub fn found(&self) -> &[Range<usize>] {
        &self.found
    }

    pub fn document(&self) -> &[DocumentMatch] {
        &self.document
    }

    pub fn at(&self) -> usize {
        self.at
    }

    pub fn count(&self, is_code: bool) -> usize {
        if is_code { self.found.len() } else { self.document.len() }
    }

    /// Looks for the words in this source text.
    pub fn look_code(&mut self, text: &str) {
        self.document.clear();
        self.found = match self.is_open {
            true => Fold::default().find(text, &self.words.text),
            false => vec![],
        };
        self.at = self.at.min(self.found.len().saturating_sub(1));
    }

    /// Looks for the words in the rendered text of this Markdown document.
    pub fn look_markdown(&mut self, document: &str, md_key: &str, transform: Option<&InputTransform>) {
        self.found.clear();
        self.document = if !self.is_open || self.words.text.is_empty() {
            vec![]
        } else {
            find_in_markdown(document, &self.words.text, md_key, transform)
        };
        self.at = self.at.min(self.document.len().saturating_sub(1));
    }
}

fn find_in_markdown(
    document: &str,
    query: &str,
    md_key: &str,
    transform: Option<&InputTransform>,
) -> Vec<DocumentMatch> {
    let rendered = match transform {
        Some(transform) => Rendered::new_with_transform(document, Dialect::new(), transform),
        None => Rendered::new_with(document, Dialect::new()),
    };
    let matches = rendered.find(document, query, Case::Folded(Fold::default()));
    if matches.is_empty() {
        return vec![];
    }
    let blocks = rendered.block_sources();
    let headings = markdown_files::heading_keys(md_key, document);
    matches
        .into_iter()
        .map(|ranges| {
            let block = ranges.first().and_then(|first| {
                let index = blocks
                    .partition_point(|range| range.start <= first.start)
                    .checked_sub(1)?;
                let start = blocks.get(index)?.start;
                Some(headings.get(&start).cloned().unwrap_or_else(|| format!("b{index}")))
            });
            DocumentMatch { ranges, block }
        })
        .collect()
}

/// Gives the bar the keyboard.
pub fn open(app: &mut App, tx: &mut Tx) {
    let Some(id) = crate::focused(app) else { return };
    let was_open = app[&PAGE][id].preview.find.is_open;
    app[&PAGE][id].preview.find.is_open = true;
    if !was_open {
        sync(app, id);
    }
    tx.focus_when_shown_in(id.key("files"), FIELD, tx.by_keys());
}

/// Refreshes matches for whichever view (code or drawn Markdown) is currently shown.
pub fn sync(app: &mut App, id: PageId) {
    if !app[&PAGE][id].preview.find.is_open {
        return;
    }
    if preview::is_code(app, id) {
        let shown = &mut app[&PAGE][id].preview;
        shown.find.look_code(&shown.code.text);
        return;
    }
    let Some((document, md_key, scope)) = preview::document_search(app, id) else {
        return;
    };
    let transform = markdown_files::input_transform(app, &document, &scope);
    app[&PAGE][id]
        .preview
        .find
        .look_markdown(&document, &md_key, transform.as_ref());
}

/// Re-runs the open search after switching between Preview and Source, and scrolls to the first match.
pub fn refresh(app: &mut App, id: PageId, tx: &mut Tx) {
    app[&PAGE][id].preview.find.at = 0;
    sync(app, id);
    if !preview::is_code(app, id) && !app[&PAGE][id].preview.find.document().is_empty() {
        let scroll = app[&PAGE][id].preview.markdown_scroll();
        reading::forget(app, "files", &scroll);
    }
    step(app, id, 0, tx);
}

fn close(app: &mut App, id: PageId) {
    app[&PAGE][id].preview.find = Find::default();
}

fn changed(app: &mut App, id: PageId, tx: &mut Tx) {
    app[&PAGE][id].preview.find.at = 0;
    sync(app, id);
    step(app, id, 0, tx);
}

/// Goes to the match this many further, around the end.
fn step(app: &mut App, id: PageId, by: isize, tx: &mut Tx) {
    let is_code = preview::is_code(app, id);
    let shown = &mut app[&PAGE][id].preview;
    let count = shown.find.count(is_code) as isize;
    if count == 0 {
        return;
    }
    shown.find.at = (shown.find.at as isize + by).rem_euclid(count) as usize;
    if is_code {
        let start = shown.find.found[shown.find.at].start;
        let line = shown.code.text[..start].matches('\n').count();
        shown.go_to(line);
        return;
    }
    let scope = id.key(preview::ROOM);
    match shown.find.document[shown.find.at].block.clone() {
        Some(block) => tx.scroll_center_highlight_in_instant(scope, block, preview::ACTIVE_MATCH),
        None => tx.scroll_center_in_instant(scope, preview::ACTIVE_MATCH),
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
        (false, count) => format!("{} of {count}", find.at + 1),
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
    let back = icon_button(&icons::CHEVRON_LEFT, "Previous match", false)
        .on_press(move |app: &mut App, tx: &mut Tx| step(app, id, -1, tx));
    let on = icon_button(&icons::CHEVRON_RIGHT, "Next match", false)
        .on_press(move |app: &mut App, tx: &mut Tx| step(app, id, 1, tx));
    let away = icon_button(&icons::X, "Close", false).on_press(move |app: &mut App| close(app, id));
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
    fn markdown_find_matches_rendered_text_skips_urls_and_tracks_block_keys() {
        let doc = "# The Deck\n\nA **deck** with [cards](https://example.com/deck-url) and `deck`.\n\n| Name | Kind |\n| --- | --- |\n| Shuffled | Deck |\n";
        let md_key = "file-/work/README.md";
        let mut find = Find {
            is_open: true,
            words: TextEdit::new("deck"),
            ..Find::default()
        };
        find.look_markdown(doc, md_key, None);
        assert_eq!(find.count(false), 4);
        assert_eq!(find.count(true), 0);
        let texts: Vec<String> = find
            .document()
            .iter()
            .map(|matched| {
                matched
                    .ranges
                    .iter()
                    .map(|range| &doc[range.clone()])
                    .collect::<String>()
            })
            .collect();
        assert_eq!(texts, ["Deck", "deck", "deck", "Deck"]);
        assert!(
            find.document()[0]
                .block
                .as_deref()
                .is_some_and(|key| key.ends_with("-the-deck"))
        );
        assert_eq!(find.document()[1].block.as_deref(), Some("b1"));
        assert_eq!(find.document()[2].block.as_deref(), Some("b1"));
        assert_eq!(find.document()[3].block.as_deref(), Some("b2"));
    }

    #[test]
    fn markdown_find_clears_when_closed_or_empty_and_clamps_index() {
        let doc = "First deck, second deck, third deck.";
        let mut find = Find {
            is_open: true,
            words: TextEdit::new("deck"),
            at: 5,
            ..Find::default()
        };
        find.look_markdown(doc, "file-/work/README.md", None);
        assert_eq!(find.count(false), 3);
        assert_eq!(find.at(), 2);

        find.words = TextEdit::new("");
        find.look_markdown(doc, "file-/work/README.md", None);
        assert_eq!(find.count(false), 0);
        assert_eq!(find.at(), 0);

        find.words = TextEdit::new("deck");
        find.is_open = false;
        find.look_markdown(doc, "file-/work/README.md", None);
        assert_eq!(find.count(false), 0);
    }
}
