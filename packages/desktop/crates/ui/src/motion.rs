//! From the present client, apps/vibest-desktop/crates/app/src/motion.rs at 1761c6f50; changed: the times as Rune's
//! springs and curves. A row that comes or goes needs no code of its own: it has a key and a transition.
//!
//! How long the window's parts move, and along which curve. With "Reduce motion" Rune shows the end at once.

use std::time::Duration;

use rune::{Anim, Curve, Easing, Edge, El, Spring, SpringPair, Transition};

use crate::style::SPACING_2;

/// Colours, and text that takes another's place, in seconds.
pub const FAST: f32 = 0.12;
/// A row, a menu or a dialog that comes or goes.
pub const BASE: f32 = 0.2;
/// What travels some way, such as the mark behind a tab.
pub const MEDIUM: f32 = 0.24;
/// A fold that opens to its full height.
pub const SLOW: f32 = 0.32;

/// Moves to a new place and settles there.
pub const GLIDE: Easing = Easing::cubic(0.22, 1.0, 0.36, 1.0);
/// Passes its size and comes back, such as the tick of a copy button.
pub const POP: Easing = Easing::cubic(0.2, 1.4, 0.4, 1.0);

/// The window's panes. One turned round on its way goes on from where it is.
pub const PANEL: Spring = Spring::new(0.09, 0.0);
/// When a pane that moves so is there, but for a point or two.
pub const PANEL_TIME: Duration = Duration::from_millis(100);

/// A way to a new place that takes this long.
pub const fn glide(seconds: f32) -> Anim {
    Anim::new(Curve::tween(seconds, GLIDE))
}

/// What takes another's place whole, without a moment in which both are there: a page, or the name over a conversation.
pub fn at_once(el: El) -> El {
    el.mount_whole().transition(Transition::none())
}

/// What is on screen while something else is on its way to its place: it stays, and pales when that takes long.
pub fn until_turned(el: El, is_late: bool) -> El {
    el.layer_opacity(if is_late { 0.5 } else { 1.0 })
}

/// How a row, a menu or a dialog comes and goes.
pub fn fade() -> Transition {
    Transition::opacity().springs(SpringPair::new(Spring::new(BASE, 0.0), Spring::new(FAST, 0.0)))
}

/// How what stands at the window's left edge comes and goes: from beyond it, in step with the panes.
pub fn from_left() -> Transition {
    Transition::move_edge(Edge::Leading)
        .springs(SpringPair::new(PANEL, PANEL))
        .fade_last(0.01)
}

/// How a sheet over the window comes and goes: from a little above its place.
pub fn sheet() -> Transition {
    fade().combined(Transition::offset(0.0, -SPACING_2))
}
