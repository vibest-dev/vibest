//! Short messages in the corner of the window.

use gpui_kit::component::WindowExt as _;
use gpui_kit::component::notification::Notification;
use gpui_kit::{App, SharedString, Window};

/// Says that something was done.
pub fn done(text: impl Into<SharedString>, window: &mut Window, cx: &mut App) {
    window.push_notification(Notification::success(text), cx);
}

/// Says that something the person asked for did not work, and why.
pub fn failed(title: impl Into<SharedString>, why: impl Into<SharedString>, window: &mut Window, cx: &mut App) {
    window.push_notification(Notification::error(why).title(title), cx);
}
