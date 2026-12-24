//! Questions the person answers before something is done. They open once what asks is done with: a menu has closed then
//! and given the keyboard back, so that the question gives it back to the same place.

use std::rc::Rc;

use gpui_kit::component::WindowExt as _;
use gpui_kit::component::button::ButtonVariant;
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::{App, AppContext as _, ClickEvent, ParentElement, SharedString, Window, px};

use crate::glass;

const WIDTH: f32 = 400.;

/// Asks before something that cannot be undone. `yes` names what happens then, such as "Stop"; Cancel and Escape do
/// nothing.
pub fn confirm(
    title: impl Into<SharedString>,
    text: impl Into<SharedString>,
    yes: &'static str,
    on_yes: impl Fn(&mut Window, &mut App) + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    let (title, text, on_yes) = (title.into(), text.into(), Rc::new(on_yes));
    window.defer(cx, move |window, cx| {
        window.open_alert_dialog(cx, move |alert, _, cx| {
            let on_yes = on_yes.clone();
            glass::surface(alert, cx)
                .entrance(DialogEntrance::FadeSlide)
                .width(px(WIDTH))
                .title(title.clone())
                .description(text.clone())
                .ok_text(yes)
                .ok_variant(ButtonVariant::Danger)
                .show_cancel(true)
                .on_ok(answered(move |window, cx| on_yes(window, cx)))
        });
    });
}

/// Closes a question before its answer is carried out, so that the keyboard is back where it was. Kit would give it back
/// only once the question has faded, and by then the window has taken it.
fn answered(then: impl Fn(&mut Window, &mut App)) -> impl Fn(&ClickEvent, &mut Window, &mut App) -> bool {
    move |_, window, cx| {
        window.close_dialog(cx);
        then(window, cx);
        false
    }
}

/// Asks for a name, starting with the present one. An empty one is given back too: it takes the name away.
pub fn rename(
    title: impl Into<SharedString>,
    name: impl Into<SharedString>,
    on_name: impl Fn(String, &mut Window, &mut App) + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    let (title, name, on_name) = (title.into(), name.into(), Rc::new(on_name));
    window.defer(cx, move |window, cx| {
        let field = cx.new(|cx| InputState::new(window, cx).default_value(name));
        let typed = field.clone();
        window.open_alert_dialog(cx, move |alert, _, cx| {
            let (on_name, typed) = (on_name.clone(), typed.clone());
            glass::surface(alert, cx)
                .entrance(DialogEntrance::FadeSlide)
                .width(px(WIDTH))
                .title(title.clone())
                .child(Input::new(&typed))
                .ok_text("Rename")
                .show_cancel(true)
                .on_ok(answered(move |window, cx| {
                    let name = typed.read(cx).value().trim().to_string();
                    on_name(name, window, cx);
                }))
        });
        // Kit gives the dialog the keyboard when it opens, so the field asks for it after that.
        field.update(cx, |field, cx| {
            field.focus(window, cx);
            field.select_all(window, cx);
        });
    });
}
