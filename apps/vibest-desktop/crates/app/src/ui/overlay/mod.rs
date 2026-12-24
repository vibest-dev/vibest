//! What floats over the window. A view opens these through their functions and draws no floating surface itself: the
//! glass, the keyboard and Escape are done here.

pub mod confirm;
pub mod go_to;
pub mod image;
pub mod list;
pub mod machine;
pub mod palette;
pub mod peek;
pub mod shortcuts;
pub mod switcher;
pub mod toast;

use gpui_kit::{App, Entity, Window};

use crate::store::Store;

/// Opens an overlay. None while it is not built: nothing offers it then.
pub type Opens = Option<fn(Entity<Store>, &mut Window, &mut App)>;
