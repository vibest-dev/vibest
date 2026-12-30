// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/find.rs and crates/opencode-ui/src/find_bar.rs), MIT.
// Changed by vibest: the size, the words and the buttons of the present client
// (apps/vibest-desktop/crates/app/src/terminal/view.rs), and our surface.
//! Finding text in a terminal's screen and history. The terminal's thread searches, and goes on as output comes.

use std::f32::consts::PI;

use rune::{El, Key, KeyEvent, TextEdit, Tx, icon, row, text, text_input};
use rune_kit::{ControlSize, IconButton, IconButtonVariant, Kit, popover};
use vibest_kernel::App;
use vibest_terminal::session::Command;
use vibest_terminal::vt::SearchProgress;
use vibest_ui::icons;
use vibest_ui::style::{BAR_PAD, EDGE, INLINE_GAP, RADIUS_LG, SIZE_ICON_SM, SIZE_TOOLBAR, SPACING_2, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::{TERMINALS, key, send};

const LABEL: &str = "Find in terminal";
const WIDTH: f32 = 460.0;
/// Where the pane's other notes start while the bar is open.
pub(crate) const BELOW: f32 = EDGE + SIZE_TOOLBAR + SPACING_2;

/// The find bar of a terminal. Closed, it keeps its text.
#[derive(Default)]
pub(crate) struct Find {
    pub field: TextEdit,
    pub open: bool,
}

fn field_key(id: &str) -> String {
    format!("{}-find", key(id))
}

/// Opens the bar of the terminal with the keyboard, which goes to the bar.
pub(crate) fn open(app: &mut App, tx: &mut Tx) {
    let terminals = &mut app[&TERMINALS];
    let Some(id) = terminals.keyboard.clone() else { return };
    if let Some(pane) = terminals.open.get_mut(&id) {
        let find = &mut pane.find;
        find.open = true;
        (find.field.anchor, find.field.focus) = (0, find.field.text.len());
    }
    search(app, &id);
    tx.focus(field_key(&id), false);
}

fn close(app: &mut App, id: &str, tx: &mut Tx) {
    if let Some(pane) = app[&TERMINALS].open.get_mut(id) {
        pane.find.open = false;
    }
    send(app, id, Command::Find(None));
    tx.focus(key(id), false);
}

fn search(app: &App, id: &str) {
    if let Some(pane) = app[&TERMINALS].open.get(id) {
        pane.terminal.send(Command::Find(Some(pane.find.field.text.clone())));
    }
}

fn typed(app: &mut App, id: &str, event: &KeyEvent, tx: &mut Tx) -> bool {
    let pane = app[&TERMINALS].open.get(id);
    if pane.is_none_or(|pane| pane.find.field.is_composing()) {
        return false;
    }
    match event.key {
        Key::Escape => close(app, id, tx),
        Key::Enter => send(
            app,
            id,
            Command::FindStep {
                older: !event.mods.shift,
            },
        ),
        _ => return false,
    }
    true
}

fn count(progress: SearchProgress) -> String {
    match progress {
        SearchProgress {
            total: 0,
            complete: false,
            ..
        } => "Searching…".into(),
        SearchProgress {
            total, complete: false, ..
        } => format!("{total}+"),
        SearchProgress { total: 0, .. } => "No matches".into(),
        SearchProgress {
            total,
            selected: Some(at),
            ..
        } => format!("{} / {total}", at + 1),
        SearchProgress { total: 1, .. } => "1 match".into(),
        SearchProgress { total, .. } => format!("{total} matches"),
    }
}

/// The bar over a pane of this width.
pub(crate) fn bar(id: &str, find: &Find, progress: SearchProgress, width: f32, p: &Palette, k: &Kit) -> El {
    let ids: [String; 4] = std::array::from_fn(|_| id.to_owned());
    let [edits, changes, types, closes] = ids;
    let field = text_input(&find.field, TEXT_SM)
        .key(field_key(id))
        .single_line()
        .spellcheck(false)
        .grow(1.0)
        .flex_basis(0.0)
        .min_w(48.0)
        .color(p.foreground)
        .placeholder(LABEL, p.dim)
        .caret(p.foreground, p.terminal_selection)
        .label(LABEL)
        .on_edit_opt(move |app: &mut App| {
            let pane = app[&TERMINALS].open.get_mut(&edits)?;
            Some(&mut pane.find.field)
        })
        .on_input_change(move |app: &mut App, _: &mut Tx| search(app, &changes))
        .on_input_key(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| typed(app, &types, event, tx));
    let count = (!find.field.text.is_empty()).then(|| {
        let count = text(count(progress))
            .key("count")
            .font(TEXT_XS)
            .color(p.muted_foreground);
        count.truncate().shrink().min_w(0.0)
    });
    let step = |older: bool| {
        let (label, turn, name) = match older {
            true => ("Older match", PI, "older"),
            false => ("Newer match", 0.0, "newer"),
        };
        let id = id.to_owned();
        IconButton::from_el_with(move |ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink).icon_rotation(turn))
            .variant(IconButtonVariant::GhostMuted)
            .control_size(ControlSize::Small)
            .help(label)
            .on_press(move |app: &mut App, tx: &mut Tx| {
                send(app, &id, Command::FindStep { older });
                tx.focus(field_key(&id), false);
            })
            .build(k)
            .key(name)
    };
    let done = IconButton::new(&icons::X)
        .variant(IconButtonVariant::GhostMuted)
        .control_size(ControlSize::Small)
        .help("Close")
        .on_press(move |app: &mut App, tx: &mut Tx| close(app, &closes, tx))
        .build(k)
        .key("close");
    let wide = WIDTH.min(width - 2.0 * EDGE);
    let bar = row()
        .key("find")
        .absolute(width - EDGE - wide, EDGE)
        .size(wide, SIZE_TOOLBAR)
        .center_y()
        .gap(INLINE_GAP)
        .pl(SPACING_2)
        .pr(BAR_PAD)
        .preserve_focus_on_press(true)
        .child(field)
        .children(count)
        .child(
            row()
                .key("steps")
                .center_y()
                .child(step(true))
                .child(step(false))
                .child(done),
        );
    popover::raised(k, bar, RADIUS_LG)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bar_says_how_far_the_search_is() {
        let said = |total, selected, complete| {
            count(SearchProgress {
                total,
                selected,
                complete,
            })
        };
        assert_eq!([said(0, None, false), said(4, None, false)], ["Searching…", "4+"]);
        assert_eq!([said(0, None, true), said(1, None, true)], ["No matches", "1 match"]);
        assert_eq!([said(9, None, true), said(9, Some(1), true)], ["9 matches", "2 / 9"]);
    }
}
