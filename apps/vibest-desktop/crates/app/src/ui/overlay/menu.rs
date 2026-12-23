//! The menu below a button. The menu of the right mouse button is Kit's `context_menu`, on any element. Both are filled
//! the same way: `menu.item(PopupMenuItem::new("Rename").on_click(…))`, with `.danger()` for what cannot be undone.

use gpui_kit::base::Selectable;
use gpui_kit::component::menu::{DropdownMenu, PopupMenu};
use gpui_kit::{
    App, Context, Div, InteractiveElement, Interactivity, IntoElement, RenderOnce, Stateful, StyleRefinement, Styled,
    Window,
};

/// Opens a menu below this button when it is clicked. `fill` runs each time it opens.
pub fn menu_below(
    button: Stateful<Div>,
    fill: impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static,
) -> impl IntoElement {
    let open = false;
    Trigger { button, open }.dropdown_menu(fill)
}

/// The button as Kit's menus take one.
#[derive(IntoElement)]
struct Trigger {
    button: Stateful<Div>,
    open: bool,
}

impl DropdownMenu for Trigger {}

impl RenderOnce for Trigger {
    fn render(self, _: &mut Window, _: &mut App) -> impl IntoElement {
        self.button
    }
}

impl Styled for Trigger {
    fn style(&mut self) -> &mut StyleRefinement {
        self.button.style()
    }
}

impl InteractiveElement for Trigger {
    fn interactivity(&mut self) -> &mut Interactivity {
        self.button.interactivity()
    }
}

impl Selectable for Trigger {
    fn selected(mut self, selected: bool) -> Self {
        self.open = selected;
        self
    }

    fn is_selected(&self) -> bool {
        self.open
    }
}
