//! The window's views. Each is a type of its own that draws from the [`Store`] and holds what belongs to it alone;
//! [`shell::Shell`] puts them together.

pub mod chat;
pub mod feedback;
pub mod hub;
pub mod live_terminal;
pub mod overlay;
pub mod panel;
pub mod parts;
pub mod session_text;
pub mod settings;
pub mod shell;
pub mod sidebar;
mod widths;
pub mod workspace;

use gpui_kit::{AnyView, App, Entity, Window};

use crate::store::Store;

/// Makes the view of a page. None while the page is not built: nothing offers it then.
pub type Slot = Option<fn(Entity<Store>, &mut Window, &mut App) -> AnyView>;
