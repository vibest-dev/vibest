//! The conversation and the right panel when they let the desktop through: how much of it, and their ink there.

use rune_kit::{Kit, KitExt};

use crate::look::for_sidebar;
use crate::theme::Palette;

/// How far the blur goes behind the window at its usual value, in points.
pub const BLUR_USUAL: u8 = 24;

/// A pane lets through this much of what the sidebar does. Less in the light, where text loses contrast sooner.
const SHARE_DARK: f32 = 0.5;
const SHARE_LIGHT: f32 = 0.3;

/// How much of a pane's ground is painted; all of it unless the kit is for a see-through pane. The chrome under the pane
/// lets the sidebar's amount through, so what is left out of the ground is the pane's share of that.
#[derive(Clone, Copy)]
pub(crate) struct PaneGround(pub f32);

impl KitExt for PaneGround {
    fn derive(_: &Kit) -> Self {
        Self(1.0)
    }
}

/// The kit for a see-through pane, with the sidebar letting `share` through: the ink of the sidebar, and dim words as
/// grey as the others, which alone keeps them readable.
pub(crate) fn for_pane(k: &Kit, share: f32) -> Kit {
    let mut p = k.ext::<Palette>().into_owned();
    p.dim = p.muted_foreground;
    let mut grey = k.clone();
    grey.extensions.insert(p);
    let mut k = for_sidebar(&grey, share);
    let through = if k.dark { SHARE_DARK } else { SHARE_LIGHT };
    k.extensions.insert(PaneGround(1.0 - through));
    k
}
