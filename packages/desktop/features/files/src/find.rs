//! The bar over the open file that finds words in it. The present client has it from the editor of its kit; Rune's kit has
//! the search and the text field, not the bar.

use std::ops::Range;

use rune::{El, Key, KeyEvent, TextEdit, Tx, row, text};
use rune_kit::search::Fold;
use rune_kit::{Kit, TextInput};
use vibest_kernel::App;
use vibest_ui::icons;
use vibest_ui::parts::icon_button;
use vibest_ui::style::{CONTROL_INSET_X, INLINE_GAP_TIGHT, SIZE_ICON_SM, TAB_HEIGHT, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::{PAGE, PageId};

const BAR: f32 = 36.0;
const FIELD: &str = "file-find";

#[derive(Default)]
pub struct Find {
    pub is_open: bool,
    words: TextEdit,
    found: Vec<Range<usize>>,
    /// The one the page stands at.
    at: usize,
}

impl Find {
    pub fn found(&self) -> &[Range<usize>] {
        &self.found
    }

    pub fn at(&self) -> usize {
        self.at
    }

    /// Looks for the words in this text.
    pub fn look(&mut self, text: &str) {
        self.found = match self.is_open {
            true => Fold::default().find(text, &self.words.text),
            false => vec![],
        };
        self.at = self.at.min(self.found.len().saturating_sub(1));
    }
}

/// Gives the bar the keyboard.
pub fn open(app: &mut App, tx: &mut Tx) {
    let Some(id) = crate::focused(app) else { return };
    app[&PAGE][id].preview.find.is_open = true;
    tx.focus_when_shown_in(id.key("files"), FIELD, tx.by_keys());
}

fn close(app: &mut App, id: PageId) {
    app[&PAGE][id].preview.find = Find::default();
}

fn changed(app: &mut App, id: PageId, _: &mut Tx) {
    let shown = &mut app[&PAGE][id].preview;
    shown.find.at = 0;
    shown.find.look(&shown.code.text);
    step(app, id, 0);
}

/// Goes to the match this many further, around the end.
fn step(app: &mut App, id: PageId, by: isize) {
    let shown = &mut app[&PAGE][id].preview;
    let count = shown.find.found.len() as isize;
    if count == 0 {
        return;
    }
    shown.find.at = (shown.find.at as isize + by).rem_euclid(count) as usize;
    let start = shown.find.found[shown.find.at].start;
    let line = shown.code.text[..start].matches('\n').count();
    shown.go_to(line);
}

fn key(app: &mut App, id: PageId, event: &KeyEvent, _: &mut Tx) -> bool {
    match event.key {
        Key::Escape => close(app, id),
        Key::Enter if event.mods.shift => step(app, id, -1),
        _ => return false,
    }
    true
}

pub fn view(id: PageId, find: &Find, k: &Kit, p: &Palette) -> El {
    let count = match (find.words.text.is_empty(), find.found.len()) {
        (true, _) => String::new(),
        (false, 0) => "No results".into(),
        (false, count) => format!("{} of {count}", find.at + 1),
    };
    let field = TextInput::new(&find.words)
        .placeholder("Find")
        .label("Find in file")
        .leading_icon(&icons::SEARCH)
        .leading_icon_size(SIZE_ICON_SM)
        .text_style(TEXT_XS)
        .height(TAB_HEIGHT)
        .width(None)
        .on_edit(move |app: &mut App| &mut app[&PAGE][id].preview.find.words)
        .on_change(move |app: &mut App, tx: &mut Tx| changed(app, id, tx))
        .on_submit(move |app: &mut App, _: &mut Tx| step(app, id, 1))
        .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| key(app, id, event, tx))
        .build(k)
        .key(FIELD);
    let back =
        icon_button(&icons::CHEVRON_LEFT, "Previous match", false).on_press(move |app: &mut App| step(app, id, -1));
    let on = icon_button(&icons::CHEVRON_RIGHT, "Next match", false).on_press(move |app: &mut App| step(app, id, 1));
    let away = icon_button(&icons::X, "Close", false).on_press(move |app: &mut App| close(app, id));
    row()
        .w_full()
        .h(BAR)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], p.border)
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
