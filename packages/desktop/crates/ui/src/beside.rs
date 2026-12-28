//! From the Files page, features/files/src/lib.rs, whose tree this was; changed: a list of any page.
//!
//! A page with a list of files at its right: a drag on the edge between them makes the list wider, and a button hides it.

use rune::{Cx, Drag, El, Phase, Tx, col, row};
use rune_kit::IconButton;
use vibest_kernel::App;

use crate::icons;
use crate::parts::{divider, icon_button};

const FIRST: f32 = 211.0;
const LEAST: f32 = 176.0;
const MOST: f32 = 420.0;

/// How wide the person made the list.
#[derive(Clone, Copy)]
pub struct ListWidth(f32);

impl Default for ListWidth {
    fn default() -> ListWidth {
        ListWidth(FIRST)
    }
}

/// The list and the file take turns when they cannot stand side by side.
pub fn narrow(cx: &Cx<App>, page: &str, has_content: bool) -> bool {
    let needed = if has_content { 400. } else { 300. };
    cx.layout_size(page).is_some_and(|[width, _]| width < needed)
}

impl ListWidth {
    pub fn reaches(self, width: f32) -> bool {
        self.0 >= width
    }
}

/// What a page shows, with the list at its right unless that is hidden. `edge` is the key of what is dragged, and `kept`
/// where the page keeps the width.
pub fn beside(
    shown: El,
    list: Option<El>,
    edge: &'static str,
    ListWidth(wide): ListWidth,
    kept: impl Fn(&mut App) -> &mut ListWidth + 'static,
) -> El {
    let list = list.map(|list| {
        let edge = divider(edge).on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
            let wanted = match drag.phase {
                Phase::Down => {
                    drag.data = wide;
                    return;
                }
                Phase::Move => drag.data - drag.dx,
                Phase::Up if drag.cancelled() => drag.data,
                Phase::Up => return,
            };
            *kept(app) = ListWidth(wanted.clamp(LEAST, MOST));
        });
        row()
            .key("beside")
            .h_full()
            .child(edge)
            .child(col().w(wide).h_full().child(list))
    });
    let room = col().grow(1.0).shrink().min_w(0.0).h_full().child(shown);
    row().w_full().grow(1.0).shrink().min_h(0.0).child(room).children(list)
}

/// The button that hides and shows the list.
pub fn list_button(is_shown: bool) -> IconButton {
    let label = if is_shown { "Hide files" } else { "Show files" };
    icon_button(&icons::PANEL_RIGHT, label, is_shown)
}
