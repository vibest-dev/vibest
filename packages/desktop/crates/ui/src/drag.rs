//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/drag.rs at c1ba40413; changed: Rune's drag,
//! which draws the name beside the pointer and leaves the window with the file.
//!
//! A file or folder dragged out of a list: a terminal takes its path, or a copy of the file when it is on another machine,
//! and another program takes the file.

use rune::{DragItem, El};
use vibest_kernel::App;
use vibest_state::panel_tabs::{PanelFile, file_name};

/// Lets the file be dragged by this row. What takes it here gets the `PanelFile`.
pub fn draggable(row: El, file: PanelFile) -> El {
    // Another program can only read a file of this computer.
    let outside = file.on.is_none().then(|| DragItem::new().file(&file.path));
    row.drag_preview_label(file_name(&file.path))
        .drag_out(move |_: &App| outside.clone())
        .drag_payload(file)
}
