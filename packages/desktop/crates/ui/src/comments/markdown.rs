//! Markdown document comments: mapping text selections to source ranges, highlighting commented passages, and inserting
//! inline comment cards and editors beneath the targeted block or list item.

use std::collections::HashMap;
use std::ops::Range;

use rune::{El, TextSelection, TextStyle, col};
use rune_kit::Kit;
use rune_kit::markdown::{Highlight, Rendered, TextStep};
use vibest_state::comments::{Comment, Place, Review};

use super::{CommentActions, CommentBox, comment_card, editor};
use crate::style::{INLINE_GAP, INLINE_GAP_TIGHT, OPACITY_SCRIM, OPACITY_TINT_DARK, RADIUS_XS};
use crate::theme::Palette;

/// A pointer selection resolved back into the Markdown source.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SelectedPassage {
    pub quote: String,
    pub range: Range<usize>,
    /// The selected words as copying takes them.
    pub copy_text: String,
    /// Key path (`md_key/...`) and byte range when the selection lies within one text element (for `Tx::select_text`).
    pub single_piece: Option<(String, Range<usize>)>,
}

/// Where inline comment notes stand inside a rendered Markdown element tree.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum NoteAnchor {
    /// Immediately after top-level block `b{block}`.
    Block(usize),
    /// Inside list item `i{item}` of top-level block `b{block}`.
    ListItem(usize, usize),
}

/// Resolves a Rune text selection inside a rendered `Markdown` element keyed `md_key` back to its quote and source
/// byte range. Pieces outside `md_key` or inside inserted comment cards are ignored.
pub fn selected_passage(
    rendered: &Rendered,
    doc: &str,
    md_key: &str,
    selection: &TextSelection,
) -> Option<SelectedPassage> {
    let needle = format!("/{md_key}/");
    let root = selection.texts().iter().find_map(|piece| {
        let path = piece.path();
        if path.starts_with(md_key) && path.as_bytes().get(md_key.len()) == Some(&b'/') {
            return Some(md_key);
        }
        path.find(&needle).map(|at| &path[..at + 1 + md_key.len()])
    })?;
    let mut start = usize::MAX;
    let mut end = 0usize;
    let mut quote = String::new();
    let mut last_text_idx = None;
    let mut pieces = vec![];
    for piece in selection.texts() {
        let Some((text_idx, vis_range)) = rendered.text_at(root, piece) else {
            continue;
        };
        let ranges = rendered.source_ranges(doc, text_idx, vis_range);
        if ranges.is_empty() {
            continue;
        }
        for range in ranges {
            start = start.min(range.start);
            end = end.max(range.end);
        }
        let path = piece.path();
        let rel_path = path
            .strip_prefix(root)
            .map(|tail| format!("{md_key}{tail}"))
            .unwrap_or_else(|| path.to_string());
        pieces.push((rel_path, piece.range()));
        let part = piece.text();
        if !part.is_empty() {
            if let Some(prev) = last_text_idx
                && prev != text_idx
                && !quote.is_empty()
                && !quote.ends_with('\n')
            {
                quote.push('\n');
            }
            quote.push_str(part);
            last_text_idx = Some(text_idx);
        }
    }
    let quote = quote.trim().to_string();
    if quote.is_empty() || start >= end || end > doc.len() {
        return None;
    }
    let copy_text = match selection.text().trim().is_empty() {
        true => quote.clone(),
        false => selection.text().to_string(),
    };
    let single_piece = match pieces.len() {
        1 => pieces.into_iter().next(),
        _ => None,
    };
    Some(SelectedPassage {
        quote,
        range: start..end,
        copy_text,
        single_piece,
    })
}

/// Highlights for all placed comments on a Markdown document (saved comments subtle, currently editing stronger).
pub fn doc_highlights(
    review: Option<&Review>,
    places: &HashMap<u64, Place>,
    p: &Palette,
) -> Vec<(Range<usize>, Highlight)> {
    let Some(review) = review else {
        return vec![];
    };
    let writing_id = review.writing.as_ref().map(|comment| comment.id);
    let saved = Highlight::new().bg(p.link.alpha(OPACITY_TINT_DARK)).radius(RADIUS_XS);
    let active = Highlight::new().bg(p.link.alpha(OPACITY_SCRIM)).radius(RADIUS_XS);
    let mut out = vec![];
    for comment in &review.comments {
        if writing_id == Some(comment.id) {
            continue;
        }
        if let Some(range) = places.get(&comment.id).and_then(Place::passage) {
            out.push((range.clone(), saved.clone()));
        }
    }
    if let Some(comment) = &review.writing
        && let Some(range) = places.get(&comment.id).and_then(Place::passage)
    {
        out.push((range.clone(), active));
    }
    out
}

/// Finds the block (or list item, when the passage lies inside a single list item) beneath which a comment card stands.
pub fn note_anchor(rendered: &Rendered, doc: &str, range: &Range<usize>) -> Option<NoteAnchor> {
    if range.start >= range.end {
        return None;
    }
    let sources = rendered.block_sources();
    if sources.is_empty() {
        return None;
    }
    let mut first_block: Option<usize> = None;
    let mut last_block: Option<usize> = None;
    let mut list_item: Option<usize> = None;
    let mut mixed_items = false;
    for (idx, text) in rendered.texts().enumerate() {
        if text.is_empty() {
            continue;
        }
        let steps = rendered.place(idx);
        let Some(TextStep::Block(top)) = steps.first().copied() else {
            continue;
        };
        let overlaps = rendered
            .source_ranges(doc, idx, 0..text.len())
            .into_iter()
            .any(|span| span.start < range.end && span.end > range.start);
        if !overlaps {
            continue;
        }
        match first_block {
            None => first_block = Some(top),
            Some(first) if first != top => mixed_items = true,
            Some(_) => {}
        }
        last_block = Some(last_block.map_or(top, |prev| prev.max(top)));
        if !mixed_items {
            match steps.get(1).copied() {
                Some(TextStep::Item(item)) => match list_item {
                    None => list_item = Some(item),
                    Some(prev) if prev == item => {}
                    Some(_) => mixed_items = true,
                },
                _ => mixed_items = true,
            }
        }
    }
    let block = last_block.unwrap_or_else(|| {
        let last_byte = range.end.saturating_sub(1);
        sources.iter().rposition(|span| span.start <= last_byte).unwrap_or(0)
    });
    match (list_item, mixed_items) {
        (Some(item), false) => Some(NoteAnchor::ListItem(block, item)),
        _ => Some(NoteAnchor::Block(block)),
    }
}

/// Inserts inline comment note elements beneath their target top-level blocks or inside target list items.
pub fn insert_doc_notes(root: &mut El, notes: Vec<(NoteAnchor, El)>) {
    if notes.is_empty() {
        return;
    }
    let mut by_block: HashMap<usize, Vec<El>> = HashMap::new();
    let mut by_item: HashMap<(usize, usize), Vec<El>> = HashMap::new();
    for (anchor, el) in notes {
        match anchor {
            NoteAnchor::Block(block) => by_block.entry(block).or_default().push(el),
            NoteAnchor::ListItem(block, item) => by_item.entry((block, item)).or_default().push(el),
        }
    }
    root.expand_memo();
    for ((block, item), cards) in by_item {
        let block_key = format!("b{block}");
        let item_key = format!("i{item}");
        let placed = find_key_mut(root, &block_key)
            .and_then(|block_el| find_key_mut(block_el, &item_key))
            .and_then(|item_el| {
                item_el.expand_memo();
                item_el.children.last_mut()
            });
        match placed {
            Some(body) => {
                body.expand_memo();
                body.children
                    .push(note_group(format!("doc-notes-b{block}-i{item}"), cards));
            }
            None => by_block.entry(block).or_default().extend(cards),
        }
    }
    if by_block.is_empty() {
        return;
    }
    let old = std::mem::take(&mut root.children);
    let mut next = Vec::with_capacity(old.len() + by_block.len());
    for (pos, child) in old.into_iter().enumerate() {
        let block = child
            .key
            .as_deref()
            .and_then(|key| key.strip_prefix('b'))
            .and_then(|digits| digits.parse::<usize>().ok())
            .unwrap_or(pos);
        next.push(child);
        if let Some(cards) = by_block.remove(&block) {
            next.push(note_group(format!("doc-notes-b{block}"), cards));
        }
    }
    for (block, cards) in by_block {
        next.push(note_group(format!("doc-notes-b{block}"), cards));
    }
    root.children = next;
}

fn note_group(key: String, cards: Vec<El>) -> El {
    col()
        .key(key)
        .w_full()
        .mt(INLINE_GAP)
        .mb(INLINE_GAP)
        .gap(INLINE_GAP_TIGHT)
        .preserve_focus_on_press(false)
        .children(cards)
}

fn find_key_mut<'a>(parent: &'a mut El, target: &str) -> Option<&'a mut El> {
    parent.expand_memo();
    let idx = parent
        .children
        .iter()
        .position(|child| child.key.as_deref() == Some(target));
    if let Some(idx) = idx {
        return Some(&mut parent.children[idx]);
    }
    for child in &mut parent.children {
        let is_chunk = child
            .key
            .as_deref()
            .is_some_and(|key| key.starts_with('g') || key.starts_with('c'));
        if is_chunk && let Some(found) = find_key_mut(child, target) {
            return Some(found);
        }
    }
    None
}

/// Builds all inline comment cards and the inline editor for a Markdown document, and says whether the active editor
/// was placed inline (when false, the bottom bar shows it instead).
#[allow(clippy::too_many_arguments)]
pub fn doc_notes(
    review: Option<&Review>,
    places: &HashMap<u64, Place>,
    rendered: &Rendered,
    doc: &str,
    state: &CommentBox,
    code_font: TextStyle,
    copy_on_empty: Option<String>,
    actions: &CommentActions,
    k: &Kit,
) -> (Vec<(NoteAnchor, El)>, bool) {
    let Some(review) = review else {
        return (vec![], false);
    };
    let writing = review.writing.as_ref();
    let mut notes = vec![];
    let mut writing_placed = false;
    for comment in &review.comments {
        let Some(place) = places.get(&comment.id) else { continue };
        let Some(range) = place.passage() else { continue };
        let Some(anchor) = note_anchor(rendered, doc, range) else {
            continue;
        };
        if let Some(editing) = writing.filter(|editing| editing.id == comment.id) {
            notes.push((
                anchor,
                editor(editing, Some(place), &state.words, code_font, None, actions, k),
            ));
            writing_placed = true;
        } else {
            notes.push((anchor, comment_card(comment, Some(place), false, code_font, actions, k)));
        }
    }
    if let Some(new) = writing.filter(|new| new.id == 0)
        && let Some(place) = places.get(&0)
        && let Some(range) = place.passage()
        && let Some(anchor) = note_anchor(rendered, doc, range)
    {
        notes.push((
            anchor,
            editor(new, Some(place), &state.words, code_font, copy_on_empty, actions, k),
        ));
        writing_placed = true;
    }
    (notes, writing_placed)
}

/// The scroll target key for a comment placed in a Markdown document.
pub fn scroll_key(comment: &Comment, writing_id: Option<u64>) -> String {
    if writing_id == Some(comment.id) {
        super::EDITOR.into()
    } else {
        format!("shown-comment-{}", comment.id)
    }
}

#[cfg(test)]
mod tests {
    use rune::text;
    use rune_kit::{Kit, Markdown};

    use super::*;

    #[test]
    fn anchors_and_inserts_notes_after_blocks_and_inside_list_items() {
        let doc = "# Heading\n\nFirst paragraph with **bold** words.\n\n- Alpha item\n- Beta item\n";
        let rendered = Rendered::new(doc);

        let p_start = doc.find("bold").unwrap();
        let p_anchor = note_anchor(&rendered, doc, &(p_start..p_start + 4));
        assert_eq!(p_anchor, Some(NoteAnchor::Block(1)));

        let i_start = doc.find("Beta").unwrap();
        let i_anchor = note_anchor(&rendered, doc, &(i_start..i_start + 4));
        assert_eq!(i_anchor, Some(NoteAnchor::ListItem(2, 1)));

        // Spanning two list items anchors after the list block itself.
        let a_start = doc.find("Alpha").unwrap();
        let span_anchor = note_anchor(&rendered, doc, &(a_start..i_start + 4));
        assert_eq!(span_anchor, Some(NoteAnchor::Block(2)));

        let kit = Kit::neutral(false);
        let mut el = Markdown::new(doc).key("doc").selectable(true).build(&kit);
        insert_doc_notes(
            &mut el,
            vec![
                (NoteAnchor::Block(1), text("Note on bold").key("n1")),
                (NoteAnchor::ListItem(2, 1), text("Note on beta").key("n2")),
            ],
        );
        let keys: Vec<_> = el.children.iter().filter_map(|child| child.key.as_deref()).collect();
        assert_eq!(keys, ["b0", "b1", "doc-notes-b1", "b2"]);
        let list = &el.children[3];
        let item_1 = list
            .children
            .iter()
            .find(|child| child.key.as_deref() == Some("i1"))
            .unwrap();
        let body = item_1.children.last().unwrap();
        assert!(
            body.children
                .iter()
                .any(|child| child.key.as_deref() == Some("doc-notes-b2-i1"))
        );
    }

    #[test]
    fn notes_anchor_beneath_headings_with_custom_block_keys_and_shared_highlights() {
        let doc = "# Heading\n\nParagraph with deck words.\n";
        let kit = Kit::neutral(false);
        let p = kit.ext::<Palette>();
        let heading_at = doc.find("Heading").unwrap();
        let heading = heading_at..heading_at + 7;
        let deck_at = doc.find("deck").unwrap();
        let deck = deck_at..deck_at + 4;
        let highlights: Vec<(Vec<Range<usize>>, Highlight)> = vec![
            (
                std::iter::once(heading.clone()).collect(),
                Highlight::new().bg(p.link.alpha(OPACITY_TINT_DARK)).radius(RADIUS_XS),
            ),
            (
                std::iter::once(deck).collect(),
                Highlight::current()
                    .bg(p.link.alpha(OPACITY_SCRIM))
                    .key("file-find-active"),
            ),
        ];
        let drawn = Markdown::new(doc)
            .key("doc")
            .dialect(crate::prose::markdown_dialect())
            .selectable(true)
            .block_keys([(0usize, "md-h-heading".to_string())])
            .highlights(highlights);
        let rendered = drawn.rendered();
        let anchor = note_anchor(&rendered, doc, &heading);
        assert_eq!(anchor, Some(NoteAnchor::Block(0)));

        let mut el = drawn.build(&kit);
        insert_doc_notes(&mut el, vec![(NoteAnchor::Block(0), text("Note on heading").key("n0"))]);
        let keys: Vec<_> = el.children.iter().filter_map(|child| child.key.as_deref()).collect();
        assert_eq!(keys, ["md-h-heading", "doc-notes-b0", "b1"]);
    }

    #[test]
    fn long_unwindowed_document_keeps_block_children_for_inline_notes() {
        let mut doc: String = (0..36)
            .map(|i| format!("Paragraph {i} with searchable words.\n\n"))
            .collect();
        doc.push_str("- First tail item\n- Second tail item with anchor target\n\nClosing paragraph.\n");

        let app = vibest_kernel::App::new(&[crate::register]);
        let kit = Kit::neutral(false);

        // Default `prose::markdown` windows >32 blocks under `"vblocks"`.
        let mut windowed = crate::prose::markdown(&app, "long-win", &doc, &kit).build(&kit);
        fn has_key(el: &mut El, target: &str) -> bool {
            el.expand_memo();
            el.key_ref() == Some(target) || el.children.iter_mut().any(|child| has_key(child, target))
        }
        assert!(
            has_key(&mut windowed, "vblocks"),
            "expected >32-block prose::markdown to default to windowed vblocks"
        );

        // Document reader disables windowing so inline notes splice directly after b35 and inside b36/i1.
        let drawn = crate::prose::markdown(&app, "long-doc", &doc, &kit).windowed(false);
        let rendered = drawn.rendered();
        let p35 = doc.find("Paragraph 35").unwrap();
        let item1 = doc.find("anchor target").unwrap();
        assert_eq!(
            note_anchor(&rendered, &doc, &(p35..p35 + 12)),
            Some(NoteAnchor::Block(35))
        );
        assert_eq!(
            note_anchor(&rendered, &doc, &(item1..item1 + 13)),
            Some(NoteAnchor::ListItem(36, 1))
        );

        let mut el = drawn.build(&kit);
        insert_doc_notes(
            &mut el,
            vec![
                (NoteAnchor::Block(35), text("Note on block 35").key("n35")),
                (NoteAnchor::ListItem(36, 1), text("Note on list item").key("n36")),
            ],
        );
        let keys: Vec<_> = el.children.iter().filter_map(|child| child.key.as_deref()).collect();
        let pos_b35 = keys.iter().position(|&k| k == "b35").expect("b35 mounted");
        assert_eq!(keys.get(pos_b35 + 1).copied(), Some("doc-notes-b35"));
        let list = &el.children[pos_b35 + 2];
        assert_eq!(list.key.as_deref(), Some("b36"));
        let item = list
            .children
            .iter()
            .find(|child| child.key.as_deref() == Some("i1"))
            .expect("i1 mounted");
        let body = item.children.last().expect("i1 body");
        assert!(
            body.children
                .iter()
                .any(|child| child.key.as_deref() == Some("doc-notes-b36-i1"))
        );
    }
}
