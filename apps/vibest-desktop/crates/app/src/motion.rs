//! How long the window's parts move, and along which curve. GPUI Kit shows the end at once when the system asks for
//! reduced motion.

use std::time::Duration;

use gpui_kit::base::motion::{Easing, Spring, Transition, TransitionId, spring};
use gpui_kit::{App, Window};

/// Colours, and text that takes another's place.
pub const FAST: Duration = Duration::from_millis(120);
/// A row, a menu or a dialog that comes or goes.
pub const BASE: Duration = Duration::from_millis(200);
/// What travels some way, such as the mark behind a tab.
pub const MEDIUM: Duration = Duration::from_millis(240);
/// A fold that opens to its full height.
pub const SLOW: Duration = Duration::from_millis(320);

pub const SPINNER_TURN: Duration = Duration::from_millis(1200);
pub const SHIMMER_SWEEP: Duration = Duration::from_millis(1600);

const fn curve(x1: f32, y1: f32, x2: f32, y2: f32) -> Easing {
    Easing::CubicBezier { x1, y1, x2, y2 }
}

/// Moves to a new place and settles there.
pub const GLIDE: Easing = curve(0.22, 1., 0.36, 1.);
/// Comes in.
pub const ENTER: Easing = curve(0.16, 1., 0.3, 1.);
/// Goes away.
pub const EXIT: Easing = curve(0.4, 0., 1., 1.);
/// Passes its size and comes back, such as the tick of a copy button.
pub const POP: Easing = curve(0.2, 1.4, 0.4, 1.);

/// The window's panes: one turned round on its way goes on from where it is.
const PANEL: Spring = Spring::new(Duration::from_millis(180));

/// How far a pane is open in this frame: 1 when it stands open, 0 when it is gone.
pub fn opened(pane: impl Into<TransitionId>, open: bool, window: &mut Window, cx: &mut App) -> f32 {
    spring(pane, if open { 1. } else { 0. }, PANEL, window, cx)
}

/// A way to a new place that takes this long.
pub fn glide(time: Duration) -> Transition {
    Transition::new(time).easing(GLIDE)
}
