//! Short messages in the corner of the window. Kit brings them in and takes them away.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::notification::Notification;
use gpui_kit::component::{WindowExt as _, h_flex};
use gpui_kit::{App, InteractiveElement, IntoElement, ParentElement, SharedString, Styled, Window, div};

use crate::style::{color, palette, scaled};
use crate::ui::feedback::{Tick, shaken};

/// Between the tick and the words, as in Kit's other messages.
const GAP: f32 = 12.;

/// Says that something was done. Its tick pops in.
pub fn done(text: impl Into<SharedString>, window: &mut Window, cx: &mut App) {
    let text = text.into();
    let note = Notification::new().content(move |_, _, cx| {
        h_flex()
            .gap(scaled(GAP))
            .text_sm()
            .child(div().text_color(color(palette(cx).done)).child(Tick("circle-check")))
            .child(div().flex_1().min_w_0().child(text.clone()))
            .into_any_element()
    });
    window.push_notification(note, cx);
}

/// Says that something the person asked for did not work, and why. It shakes its head.
pub fn failed(title: impl Into<SharedString>, why: impl Into<SharedString>, window: &mut Window, cx: &mut App) {
    let note = Notification::error(why).title(title).content(|note, window, cx| {
        note.style().inset.left = Some(shaken(window, cx).into());
        div().id("failed").test_support().into_any_element()
    });
    window.push_notification(note, cx);
}
