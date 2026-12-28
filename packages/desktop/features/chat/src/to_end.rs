//! The way back to the end of a conversation, over its field while that end is out of sight.

use rune::{El, Tx, icon};
use rune_kit::{Button, ButtonVariant, ControlSize, IconButton, IconButtonVariant, Kit, popover};
use vibest_kernel::App;
use vibest_state::identity::RowId;
use vibest_ui::icons;
use vibest_ui::motion::fade;
use vibest_ui::style::{BUTTON_SM_HEIGHT, BUTTON_SM_ROUNDED, BUTTON_XS_HEIGHT, SIZE_ICON_SM};

use crate::conversation::list_key;
use crate::rows::count;

/// It says when something arrived there.
pub fn view(pane: &RowId, has_new: bool, k: &Kit) -> El {
    let button = match has_new {
        true => with_words(pane, "New", k).label("To the end, where something is new"),
        false => IconButton::from_el_with(|ink| icon(&icons::ARROW_DOWN, SIZE_ICON_SM).color(ink))
            .variant(IconButtonVariant::GhostMuted)
            .help("To the end")
            .on_press(press(pane))
            .build(k),
    };
    let button = button.h(BUTTON_SM_HEIGHT).min_w(BUTTON_SM_HEIGHT);
    float(pane, button, BUTTON_SM_ROUNDED, k)
}

/// The same in the talk with a bot, as coss ui has it: round, with so many `new` messages in words.
pub fn view_of_bot(pane: &RowId, new: usize, k: &Kit) -> El {
    let words = match new {
        0 => "Jump to latest".into(),
        _ => count(new, "new message", "new messages"),
    };
    let button = with_words(pane, &words, k).h(BUTTON_XS_HEIGHT);
    float(pane, button, BUTTON_XS_HEIGHT / 2.0, k)
}

fn with_words(pane: &RowId, words: &str, k: &Kit) -> El {
    Button::new(words)
        .variant(ButtonVariant::Ghost)
        .control_size(ControlSize::Small)
        .leading_with(|ink| icon(&icons::ARROW_DOWN, SIZE_ICON_SM).color(ink))
        .on_press(press(pane))
        .build(k)
}

fn press(pane: &RowId) -> impl Fn(&mut App, &mut Tx) + 'static + use<> {
    let list = list_key(pane);
    move |_: &mut App, tx: &mut Tx| tx.scroll_to_bottom(list.as_str())
}

fn float(pane: &RowId, button: El, corner: f32, k: &Kit) -> El {
    popover::raised(k, button.radius(corner), corner)
        .key(format!("chat-to-end-{pane}"))
        .transition(fade())
}
