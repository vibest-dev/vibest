//! A look at a session's conversation without leaving the page.

use gpui_kit::{App, Entity, Window};

use crate::store::Store;

/// Opens it for the session with this environment and id. None while it is not built: nothing offers it then.
pub type Peeks = Option<fn(Entity<Store>, &str, &str, &mut Window, &mut App)>;

pub const OPEN: Peeks = None;
