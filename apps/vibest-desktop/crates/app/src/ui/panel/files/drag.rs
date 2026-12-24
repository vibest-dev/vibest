//! A file or folder dragged out of a list: a terminal takes its path, or a copy of the file when it is on another machine.

use gpui_kit::component::ActiveTheme as _;
use gpui_kit::{
    AppContext as _, Context, IntoElement, ParentElement as _, Pixels, Point, Render, SharedString,
    StatefulInteractiveElement, Styled as _, Window, div, px,
};
use vibest_state::panel_tabs::{PanelFile, file_name};

use crate::glass;
use crate::style::{BODY, CONTROL_INSET_X, INLINE_GAP_TIGHT, RADIUS, color, palette, scaled};
use crate::terminal::drag_paths::DraggedPaths;

/// How far the name is from the pointer.
const BESIDE: Pixels = px(12.);

/// Lets the file be dragged by this row.
pub fn draggable<E: StatefulInteractiveElement>(row: E, file: &PanelFile) -> E {
    let paths = DraggedPaths {
        paths: vec![file.path.clone()],
        on: file.on.clone(),
    };
    let name = SharedString::from(file_name(&file.path).to_string());
    row.on_drag(paths, move |_, grabbed, _, cx| {
        let name = name.clone();
        cx.new(|_| Badge { name, grabbed })
    })
}

/// The name of what is dragged, beside the pointer.
struct Badge {
    name: SharedString,
    /// Where the row was taken: GPUI draws the badge that far up and left of the pointer.
    grabbed: Point<Pixels>,
}

impl Render for Badge {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let name = glass::surface(div(), cx)
            .relative()
            .left(self.grabbed.x + BESIDE)
            .top(self.grabbed.y + BESIDE)
            .px(scaled(CONTROL_INSET_X))
            .py(scaled(INLINE_GAP_TIGHT))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .font_family(cx.theme().font_family.clone())
            .text_size(scaled(BODY))
            .text_color(color(p.foreground))
            .child(self.name.clone());
        div().child(name)
    }
}
