//! Shared tree styling and rows from DESIGN.md, used by the Files panel and the "Add project" folder chooser.

use std::f32::consts::FRAC_PI_2;

use rune::{El, el, icon, row, text};
use rune_kit::{Kit, Tree, TreeModel, TreeRow, TreeStyle};

use crate::parts::ringed;
use crate::style::{
    BORDER_FOCUS, INLINE_GAP, LIST_ROW_HEIGHT, LIST_ROW_PADDING, LIST_ROW_ROUNDED, SIZE_ICON, SPACING_4, TEXT_SM,
    TEXT_XS,
};
use crate::theme::Palette;

/// The Vibest tree metrics and colours from DESIGN.md: 28 pt rows, 16 pt per level, 8 pt side padding and gap, no
/// indent guides, chevron-only folders.
pub fn style(k: &Kit, p: &Palette) -> TreeStyle {
    let mut style = TreeStyle::from_kit(k)
        .hover(p.accent)
        .gap(INLINE_GAP)
        .radius(LIST_ROW_ROUNDED)
        .chevron_only_folders(true)
        .label(TEXT_SM, p.foreground, p.foreground);
    style.row_height = LIST_ROW_HEIGHT;
    style.indent = SPACING_4;
    style.padding = LIST_ROW_PADDING;
    style.guides = false;
    style.selected = p.selected;
    style
}

/// Starts a virtualised [`Tree`] configured with Vibest's shared style and scroll bar.
pub fn outline<S: 'static, T: 'static>(
    name: impl Into<String>,
    get: impl for<'a> Fn(&'a S) -> &'a TreeModel<T> + 'static,
    get_mut: impl for<'a> Fn(&'a mut S) -> &'a mut TreeModel<T> + 'static,
    label: impl for<'a> Fn(&'a T) -> &'a str + 'static,
    k: &Kit,
    p: &Palette,
) -> Tree<S, T> {
    Tree::new(get, get_mut, label)
        .name(name)
        .style(style(k, p))
        .scroll_bar(true)
}

/// Where a row's chevron (or leading glyph) begins at `depth`.
pub fn indent_left(depth: u32) -> f32 {
    LIST_ROW_PADDING + depth as f32 * SPACING_4
}

/// Where a row's name and any inline note under it begin at `depth`.
pub fn note_left(depth: u32) -> f32 {
    indent_left(depth) + SIZE_ICON + INLINE_GAP
}

/// Puts the keyboard focus ring on the cursor row of a tree whose focus stays on the tree container.
pub fn cursor_ring(row: &TreeRow<'_>, drawn: El, p: &Palette) -> El {
    match row.cursor {
        true => ringed(drawn, p),
        false => drawn,
    }
}

/// The 16 pt chevron lane before a row's name: a turning chevron for an expandable folder, or empty room so names align.
pub fn chevron_lane(expanded: Option<bool>, k: &Kit, p: &Palette) -> El {
    let lane = el().size(SIZE_ICON, SIZE_ICON).center().a11y_hidden();
    match expanded {
        Some(open) => lane.child(
            icon(k.glyph.chevron_down, SIZE_ICON)
                .color(p.muted_foreground)
                .icon_rotation(if open { 0.0 } else { -FRAC_PI_2 })
                .motion(k.motion.control),
        ),
        None => lane,
    }
}

/// One row drawn inside a Vibest tree or aligned option list.
pub struct Row<'a> {
    pub key: &'a str,
    pub name: &'a str,
    pub sub: Option<&'a str>,
    pub help: Option<&'a str>,
    pub depth: u32,
    pub expanded: Option<bool>,
    pub selected: bool,
    pub is_tree_item: bool,
    pub list_key: &'a str,
    pub trailing: Option<El>,
}

/// Draws a single row with Vibest's shared tree metrics, chevron lane, inline muted subtitle, trailing mark, and ARIA.
pub fn draw_row(spec: Row<'_>, k: &Kit, p: &Palette) -> El {
    let mut line = row()
        .key(spec.key)
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .pl(indent_left(spec.depth))
        .pr(LIST_ROW_PADDING)
        .gap(INLINE_GAP)
        .center_y()
        .radius(LIST_ROW_ROUNDED)
        .label(spec.name)
        .focus_selected(spec.selected);
    line = if spec.is_tree_item {
        let mut item = line.role("treeitem").level(spec.depth + 1);
        if let Some(open) = spec.expanded {
            item = item.expanded(open);
        }
        item
    } else {
        line.role("option")
    };
    if let Some(help) = spec.help {
        line = line.help(help);
    }
    line = if spec.selected {
        line.fill(p.selected)
            .focus_ring_for(spec.list_key, BORDER_FOCUS, -BORDER_FOCUS, p.ring)
    } else {
        line.hover_fill(p.accent)
    };
    let name = text(spec.name)
        .font(TEXT_SM)
        .color(p.foreground)
        .truncate()
        .shrink()
        .min_w(0.0)
        .a11y_hidden();
    let sub = spec.sub.map(|words| {
        text(words)
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .truncate()
            .shrink()
            .min_w(0.0)
            .a11y_hidden()
    });
    line.child(chevron_lane(spec.expanded, k, p))
        .child(name)
        .children(sub)
        .child(el().grow(1.0).shrink().min_w(0.0))
        .children(spec.trailing)
}
